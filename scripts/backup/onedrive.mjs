// Microsoft Graph app-folder only. Rotating delegated tokens live encrypted in a
// dedicated Cloudflare KV key; credentials and OAuth response bodies are never logged.
import {cryptography} from './engine.mjs';
const GRAPH='https://graph.microsoft.com/v1.0';
const TOKEN='https://login.microsoftonline.com/consumers/oauth2/v2.0/token';
const DEVICE='https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode';
const SCOPE='https://graph.microsoft.com/Files.ReadWrite.AppFolder offline_access';
const SAFE=/^(?:snap-\d{4}-\d{2}-\d{2}|(?:blob|db)-[a-f0-9]{64})\.enc$/;
const esc=encodeURIComponent;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const requireString=(s,label)=>{if(typeof s!=='string'||!s)throw new Error('Missing '+label);return s};
export class EncryptedTokenStore {
  constructor({url,token,key,fetcher=fetch}) {
    const u=new URL(requireString(url,'dedicated token state URL'));
    if(u.protocol!=='https:'||!/^mylib-backup-token-state\.[a-z0-9-]+\.workers\.dev$/.test(u.hostname)||
      u.pathname!=='/v1/refresh'||u.search||u.hash||u.username||u.password)throw new Error('Invalid dedicated token state URL');
    if(!/^[a-f0-9]{64}$/i.test(token||''))throw new Error('Missing dedicated token state credential');
    this.url=u.href;
    this.headers={Authorization:'Bearer '+token};
    this.c=cryptography(key);this.fetcher=fetcher;this.name='mylib-onedrive-refresh-v1';
  }
  async get(){
    const r=await this.fetcher(this.url,{headers:this.headers,redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!r.ok)throw new Error('OneDrive authorization state unavailable ('+r.status+')');
    return requireString(this.c.open(this.name,Buffer.from(await r.arrayBuffer())).toString('utf8'),'stored refresh token');
  }
  async put(token){
    const encrypted=this.c.seal(this.name,Buffer.from(requireString(token,'refresh token')));
    const r=await this.fetcher(this.url,{method:'PUT',headers:{...this.headers,'Content-Type':'application/octet-stream'},body:encrypted,redirect:'error',signal:AbortSignal.timeout(20000)});
    if(r.status!==204)throw new Error('Could not persist rotating OneDrive authorization');
  }
}
export class OneDriveAuth {
  constructor({clientId,tokenStore,fetcher=fetch}) {
    if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(clientId||''))throw new Error('Invalid Microsoft application client ID');
    this.clientId=clientId;this.store=tokenStore;this.fetcher=fetcher;
  }
  async exchange(body,url=TOKEN) {
    const r=await this.fetcher(url,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:this.clientId,...body}),signal:AbortSignal.timeout(30000),redirect:'error'});
    return {ok:r.ok,status:r.status,data:await r.json()};
  }
  async accept(data) {
    if(!data.access_token||!data.refresh_token||!Number.isFinite(Number(data.expires_in)))throw new Error('Microsoft did not return a refreshable session');
    const scopes=(data.scope||'').toLowerCase().split(/\s+/);
    if(!scopes.some(x=>x==='files.readwrite.appfolder'||x==='https://graph.microsoft.com/files.readwrite.appfolder')||scopes.some(x=>/files\.readwrite(?:\.all)?$/.test(x)))throw new Error('Unexpected OneDrive authorization scope');
    await this.store.put(data.refresh_token);
    this.access=data.access_token;this.expires=Date.now()+Math.max(0,Number(data.expires_in)-120)*1000;
    return this.access;
  }
  async token() {
    if(this.access&&Date.now()<this.expires)return this.access;
    const r=await this.exchange({grant_type:'refresh_token',refresh_token:await this.store.get(),scope:SCOPE});
    if(!r.ok)throw new Error('OneDrive authorization expired or was revoked; reconnect securely ('+r.status+')');
    return this.accept(r.data);
  }
  async connectInteractive(onCode) {
    const r=await this.exchange({scope:SCOPE},DEVICE);
    if(!r.ok||!r.data.device_code||!r.data.user_code||!r.data.verification_uri)throw new Error('Microsoft device authorization could not be started');
    const d=r.data;
    // Only the person authorizing the app sees the short-lived code. Never use in CI.
    onCode({url:d.verification_uri,code:d.user_code});
    const deadline=Date.now()+Number(d.expires_in)*1000;
    let interval=Math.max(5,Number(d.interval)||5)*1000;
    while(Date.now()<deadline){
      await sleep(interval);
      const x=await this.exchange({grant_type:'urn:ietf:params:oauth:grant-type:device_code',device_code:d.device_code});
      if(x.ok){await this.accept(x.data);return}
      if(x.data.error==='authorization_pending')continue;
      if(x.data.error==='slow_down'){interval+=5000;continue}
      throw new Error('Microsoft authorization was not completed');
    }
    throw new Error('Microsoft device authorization expired');
  }
}
export class OneDriveStore {
  constructor({auth,folder='MYLIB-backups-v1',expectedRootId,fetcher=fetch}) {
    if(!['MYLIB-backups-v1','MYLIB-backup-integration-test-v1'].includes(folder))throw new Error('Invalid backup destination folder');
    this.auth=auth;this.folder=folder;this.expectedRootId=expectedRootId;this.fetcher=fetcher;this.items=new Map();
  }
  async graph(path,{method='GET',body,headers={},allow404=false,raw=false}={}) {
    const url=path.startsWith('https://')?new URL(path):new URL(GRAPH+path);
    if(url.origin!=='https://graph.microsoft.com'||!url.pathname.startsWith('/v1.0/'))throw new Error('Unexpected Graph URL');
    for(let attempt=0;attempt<4;attempt++){
      const r=await this.fetcher(url,{method,headers:{Authorization:'Bearer '+await this.auth.token(),...headers},body,redirect:'manual',signal:AbortSignal.timeout(180000)});
      if(raw&&[301,302,303,307,308].includes(r.status)){
        const redirect=new URL(r.headers.get('location'));
        if(redirect.protocol!=='https:'||redirect.username||redirect.password)throw new Error('Invalid OneDrive download URL');
        // Never forward Graph credentials to the pre-authorized download host.
        const d=await this.fetcher(redirect,{redirect:'follow',signal:AbortSignal.timeout(180000)});
        if(!d.ok)throw new Error('OneDrive download failed ('+d.status+')');
        return Buffer.from(await d.arrayBuffer());
      }
      if(allow404&&r.status===404)return null;
      if(r.ok)return raw?Buffer.from(await r.arrayBuffer()):r.status===204?null:r.json();
      if(method==='GET'&&[429,500,502,503,504].includes(r.status)&&attempt<3) {
        const wait=Math.min(60000,Math.max(1000,(Number(r.headers.get('Retry-After'))||2**attempt)*1000));
        await sleep(wait);continue;
      }
      throw new Error('Microsoft Graph backup request failed ('+r.status+')');
    }
  }
  async children(id){
    const entries=[];let path='/me/drive/items/'+esc(id)+'/children?$select=id,name,size,eTag,folder,file,parentReference';
    while(path){
      const r=await this.graph(path);
      if(!Array.isArray(r?.value))throw new Error('Invalid OneDrive folder listing');
      entries.push(...r.value);
      path=r['@odata.nextLink']||null;
    }
    return entries;
  }
  async ensureFolder() {
    if(this.folderId)return this.folderId;
    const root=await this.graph('/me/drive/special/approot');
    if(!root?.id||!root.folder)throw new Error('Microsoft app folder not available');
    if(this.expectedRootId&&root.id!==this.expectedRootId)throw new Error('OneDrive app root does not match approved destination');
    let dest=(await this.children(root.id)).find(x=>x.name===this.folder);
    if(!dest){
      dest=await this.graph('/me/drive/items/'+esc(root.id)+'/children',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:this.folder,folder:{},'@microsoft.graph.conflictBehavior':'fail'})});
    }
    if(!dest?.id||!dest.folder||dest.name!==this.folder)throw new Error('Backup destination is not a dedicated folder');
    this.folderId=dest.id;return dest.id;
  }
  async list() {
    const entries=await this.children(await this.ensureFolder()),out=new Map();
    this.items.clear();
    for(const item of entries){
      if(!SAFE.test(item.name))continue; // never access/delete unrelated files
      if(!item.file||!item.id||!item.eTag||!Number.isSafeInteger(item.size)||out.has(item.name))throw new Error('Invalid or duplicate backup file');
      out.set(item.name,item.size);this.items.set(item.name,item);
    }
    return out;
  }
  async item(name){
    if(!SAFE.test(name))throw new Error('Invalid encrypted backup filename');
    const item=await this.graph('/me/drive/items/'+esc(await this.ensureFolder())+':/'+esc(name)+'?$select=id,name,size,eTag,file,parentReference',{allow404:true});
    if(!item)return null;
    if(item.name!==name||!item.file||!item.id||!item.eTag||item.parentReference?.id!==this.folderId)throw new Error('Unexpected backup file identity');
    return item;
  }
  async get(name){
    const item=await this.item(name);
    if(!item)throw new Error('Encrypted backup file is missing');
    return this.graph('/me/drive/items/'+esc(item.id)+'/content',{raw:true});
  }
  async putNew(name,bytes) {
    if(!SAFE.test(name)||!Buffer.isBuffer(bytes))throw new Error('Invalid encrypted file');
    if(await this.item(name))throw new Error('Refusing to overwrite a committed backup file');
    const path='/me/drive/items/'+esc(await this.ensureFolder())+':/'+esc(name)+':';
    let item;
    if(bytes.length<=200*1024*1024){
      item=await this.graph(path+'/content?@microsoft.graph.conflictBehavior=fail',{method:'PUT',headers:{'Content-Type':'application/octet-stream','If-None-Match':'*'},body:bytes});
    } else {
      const session=await this.graph(path+'/createUploadSession',{method:'POST',headers:{'Content-Type':'application/json','If-None-Match':'*'},body:JSON.stringify({item:{'@microsoft.graph.conflictBehavior':'fail',name}})});
      const url=new URL(session.uploadUrl);
      if(url.protocol!=='https:'||url.username||url.password)throw new Error('Invalid OneDrive upload URL');
      const size=10*320*1024;
      for(let offset=0;offset<bytes.length;offset+=size){
        const chunk=bytes.subarray(offset,Math.min(offset+size,bytes.length));
        // Upload-session URLs are pre-authorized; do not send a Graph access token.
        const r=await this.fetcher(url,{method:'PUT',headers:{'Content-Length':String(chunk.length),'Content-Range':'bytes '+offset+'-'+(offset+chunk.length-1)+'/'+bytes.length},body:chunk,redirect:'error',signal:AbortSignal.timeout(180000)});
        if(![200,201,202].includes(r.status))throw new Error('OneDrive chunk upload failed ('+r.status+')');
        if(r.status!==202)item=await r.json();
      }
    }
    if(!item?.id||item.name!==name||item.size!==bytes.length)throw new Error('OneDrive upload confirmation does not match');
  }
  async remove(name) {
    const item=await this.item(name);
    if(!item)return;
    await this.graph('/me/drive/items/'+esc(item.id),{method:'DELETE',headers:{'If-Match':item.eTag}});
  }
}
