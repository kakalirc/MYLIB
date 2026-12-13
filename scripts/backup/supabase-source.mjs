// Dedicated authenticated backup identity. Never use the service-role key.
const MAX_PAGE=500;
const esc=encodeURIComponent;
const objectPath=s=>s.split('/').map(x=>{if(!x||x==='.'||x==='..')throw new Error('Invalid Storage path segment');return esc(x)}).join('/');
const requireValue=(v,n)=>{if(!v)throw new Error('Missing '+n);return v};
const parseNumbersExactly=text=>JSON.parse(text, (key,value,ctx)=>
  typeof value==='number' && ctx?.source ? JSON.rawJSON(ctx.source) : value);
export class SupabaseSource {
  constructor({url,anonKey,email,password,fetcher=fetch}) {
    const u=new URL(requireValue(url,'Supabase URL'));
    if(u.protocol!=='https:'||!u.hostname.endsWith('.supabase.co')||u.pathname!=='/'||u.username||u.password||u.search||u.hash)throw new Error('Unexpected Supabase project URL');
    if(!/^(sb_publishable_|eyJ)/.test(requireValue(anonKey,'Supabase public key')))throw new Error('Expected a publishable Supabase key, not an administrator key');
    if(anonKey.startsWith('eyJ')) {
      const claims=JSON.parse(Buffer.from(anonKey.split('.')[1],'base64url'));
      if(claims.role!=='anon')throw new Error('Only the Supabase anon key is permitted');
    }
    this.url=u.origin;this.anonKey=anonKey;this.email=requireValue(email,'backup identity email');this.password=requireValue(password,'backup identity password');this.fetcher=fetcher;
  }
  async token() {
    if(this.access&&Date.now()<this.expires)return this.access;
    const refresh=!!this.refresh;
    const grant=refresh?'refresh_token':'password';
    const body=refresh?{refresh_token:this.refresh}:{email:this.email,password:this.password};
    const r=await this.fetcher(this.url+'/auth/v1/token?grant_type='+grant,{
      method:'POST',headers:{apikey:this.anonKey,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
    if(!r.ok)throw new Error('Backup identity authentication failed ('+r.status+')');
    const auth=await r.json();
    if(!auth.access_token||!auth.refresh_token||!auth.user?.id)throw new Error('Invalid backup identity session');
    this.access=auth.access_token;this.refresh=auth.refresh_token;this.expires=Date.now()+Math.max(0,Number(auth.expires_in)-60)*1000;
    return this.access;
  }
  async request(path,{method='GET',body,raw=false}={}) {
    const access=await this.token();
    const r=await this.fetcher(this.url+path,{method,headers:{apikey:this.anonKey,Authorization:'Bearer '+access,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(120000),redirect:'error'});
    if(!r.ok)throw new Error('Supabase backup request failed ('+r.status+')');
    return raw?Buffer.from(await r.arrayBuffer()):r.text();
  }
  async rpc(name,args={}) {
    return this.request('/rest/v1/rpc/'+name,{method:'POST',body:args});
  }
  async assertIdentity() {
    // Explicit capability check prevents accidentally using an ordinary Superadmin account.
    if(JSON.parse(await this.rpc('mylib_is_backup_automation_identity'))!==true)throw new Error('Dedicated backup identity is not provisioned');
  }
  async database() {
    await this.assertIdentity();
    let job;
    try {
      const snapshot=JSON.parse(await this.rpc('superadmin_backup_start'));
      job=snapshot?.job_id;
      const manifest=snapshot?.manifest;
      if(!job||manifest?.format!=='MYLIB_FULL_BACKUP'||manifest.version!==1||manifest.schema!=='public'||!Array.isArray(manifest.tables)||!manifest.tables.length)throw new Error('Invalid consistent snapshot result');
      const tables=Object.create(null);
      for(const t of manifest.tables) {
        const name=t.table,n=Number(t.row_count);
        if(typeof name!=='string'||!name||Object.hasOwn(tables,name)||!Number.isSafeInteger(n)||n<0||!Array.isArray(t.columns))throw new Error('Invalid table metadata');
        const rows=[];
        for(let offset=0;offset<n;offset+=MAX_PAGE) {
          const raw=await this.rpc('superadmin_backup_snapshot_page',{p_job_id:job,p_table:name,p_limit:MAX_PAGE,p_offset:offset});
          const page=JSON.parse(raw);
          if(page.table!==name||Number(page.total)!==n||Number(page.offset)!==offset||!Array.isArray(page.rows)||page.rows.length!==Math.min(MAX_PAGE,n-offset))throw new Error('Incomplete snapshot page');
          // Preserve PostgreSQL numeric literals beyond JavaScript's precision.
          const exact=parseNumbersExactly(raw).rows;
          rows.push(...exact);
        }
        tables[name]=rows;
      }
      const finished=JSON.parse(await this.rpc('superadmin_backup_finish',{p_job_id:job}));
      if(finished!==true)throw new Error('Snapshot cleanup could not be confirmed');
      job=null;
      return Buffer.from(JSON.stringify({format:manifest.format,version:manifest.version,manifest,tables,consistency:snapshot.consistency||'snapshot'}));
    } finally {
      if(job)try{await this.rpc('superadmin_backup_finish',{p_job_id:job})}catch{/* expires automatically */}
    }
  }
  async inventory() {
    const raw=JSON.parse(await this.request('/storage/v1/bucket'));
    if(!Array.isArray(raw))throw new Error('Invalid Storage bucket list');
    const buckets=raw.map(b=>({name:b.name,id:b.id,public:!!b.public,file_size_limit:b.file_size_limit??null,allowed_mime_types:b.allowed_mime_types??null})).sort((a,b)=>a.name.localeCompare(b.name));
    const objects=[];
    for(const b of buckets) {
      const pending=[''],seen=new Set();
      while(pending.length) {
        const prefix=pending.pop();
        if(seen.has(prefix))throw new Error('Storage inventory repeated a folder');
        seen.add(prefix);
        for(let offset=0;;offset+=1000) {
          const entries=JSON.parse(await this.request('/storage/v1/object/list/'+esc(b.name),{method:'POST',body:{prefix,limit:1000,offset,sortBy:{column:'name',order:'asc'}}}));
          if(!Array.isArray(entries))throw new Error('Invalid Storage list');
          for(const e of entries) {
            if(typeof e.name!=='string'||!e.name||e.name.includes('/'))throw new Error('Invalid Storage entry name');
            const path=prefix?prefix+'/'+e.name:e.name;
            if(path==='__mylib_restore_staging'||path.startsWith('__mylib_restore_staging/'))continue;
            if(e.id==null&&e.metadata==null){pending.push(path);continue}
            const m=e.metadata||{};
            const size=m.size??m.contentLength;
            if(size===undefined||size===null||!Number.isSafeInteger(Number(size))||Number(size)<0)throw new Error('Storage object has no reliable size');
            objects.push({bucket:b.name,path,content_type:m.mimetype||'application/octet-stream',size:Number(size),last_modified:e.updated_at||e.created_at||null,created_at:e.created_at||null,owner_id:e.owner||e.owner_id||null,etag:m.eTag||m.etag||null,cache_control:m.cacheControl||null,user_metadata:e.user_metadata||m.userMetadata||null,storage_metadata:m});
          }
          if(entries.length<1000)break;
        }
      }
    }
    // An RLS-filtered list can appear valid while silently omitting files.
    // Independently compare every bucket, including empty buckets, against
    // authoritative server-side control totals. Never commit a partial point.
    const totals=JSON.parse(await this.rpc('mylib_backup_storage_totals'));
    if(!Array.isArray(totals)||totals.length!==buckets.length)throw new Error('Storage completeness check failed: bucket count mismatch');
    const expected=new Map();
    for(const t of totals) {
      if(typeof t.bucket!=='string'||!t.bucket||expected.has(t.bucket)||!Number.isSafeInteger(t.object_count)||t.object_count<0||
        !Number.isSafeInteger(t.object_bytes)||t.object_bytes<0||t.unknown_sizes!==0)throw new Error('Storage completeness check failed: invalid server totals');
      expected.set(t.bucket,t);
    }
    for(const b of buckets) {
      const t=expected.get(b.name);
      const files=objects.filter(o=>o.bucket===b.name);
      const bytes=files.reduce((sum,o)=>sum+o.size,0);
      if(!t||files.length!==t.object_count||bytes!==t.object_bytes)throw new Error('Storage completeness check failed: object count or size mismatch');
    }
    return {buckets,objects:objects.sort((a,b)=>JSON.stringify([a.bucket,a.path]).localeCompare(JSON.stringify([b.bucket,b.path])))};
  }
  async download(o) {
    return this.request('/storage/v1/object/authenticated/'+esc(o.bucket)+'/'+objectPath(o.path),{raw:true});
  }
}
