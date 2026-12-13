import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {SupabaseSource} from './supabase-source.mjs';
import {EncryptedTokenStore,OneDriveAuth,OneDriveStore} from './onedrive.mjs';
import tokenWorker from './token-state-worker.mjs';
const J=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json'}});
const sourceCalls=[];
let authorized=true, expectedCount=1, expectedBytes=15;
const file=Buffer.from('synthetic bytes'); expectedBytes=file.length;
const supabase=new SupabaseSource({url:'https://fixture.supabase.co',anonKey:'sb_publishable_fixture',email:'fixture@example.invalid',password:'fixture-password',fetcher:async(url,options)=>{
  const u=new URL(url),p=u.pathname;
  sourceCalls.push(p);
  if(p==='/auth/v1/token')return J({access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:3600,user:{id:'fixture'}});
  assert.equal(options.headers.Authorization,'Bearer fixture-access');
  if(p.endsWith('/mylib_is_backup_automation_identity'))return J(authorized);
  if(p.endsWith('/superadmin_backup_start'))return J({job_id:'job',manifest:{format:'MYLIB_FULL_BACKUP',version:1,schema:'public',tables:[{table:'test',row_count:1,columns:['id','n']}]},consistency:'fixture'});
  if(p.endsWith('/superadmin_backup_snapshot_page'))return new Response('{"table":"test","offset":0,"total":1,"rows":[{"id":"x","n":1234567890123456789012345}]}');
  if(p.endsWith('/superadmin_backup_finish'))return J(true);
  if(p.endsWith('/mylib_backup_storage_totals'))return J([{bucket:'fixture',object_count:expectedCount,object_bytes:expectedBytes,unknown_sizes:0}]);
  if(p==='/storage/v1/bucket')return J([{id:'fixture',name:'fixture',public:false}]);
  if(p==='/storage/v1/object/list/fixture'){
    const args=JSON.parse(options.body);
    return J(args.prefix==='folder'?[{name:'a.txt',id:'f',updated_at:'2026-01-01T00:00:00Z',metadata:{size:file.length,eTag:'v1'}}]:
      [{name:'folder',id:null,metadata:null},{name:'__mylib_restore_staging',id:null,metadata:null}]);
  }
  if(p==='/storage/v1/object/authenticated/fixture/folder/a.txt')return new Response(file);
  throw new Error('Unexpected fixture URL');
}});
authorized=false;
await assert.rejects(()=>supabase.assertIdentity(),/not provisioned/);
assert(!sourceCalls.includes('/storage/v1/bucket'));
authorized=true;
const db=await supabase.database();
assert(db.toString().includes('1234567890123456789012345'));
assert(sourceCalls.some(x=>x.endsWith('/superadmin_backup_finish')));
const inv=await supabase.inventory();
assert.equal(inv.objects.length,1);assert.equal(inv.objects[0].path,'folder/a.txt');
assert.deepEqual(await supabase.download(inv.objects[0]),file);
expectedCount=2;
await assert.rejects(()=>supabase.inventory(),/completeness check failed/);
expectedCount=1;expectedBytes=file.length+1;
await assert.rejects(()=>supabase.inventory(),/completeness check failed/);
expectedBytes=file.length;
assert.throws(()=>new SupabaseSource({url:'https://fixture.supabase.co',anonKey:'sb_secret_fixture',email:'a',password:'p'}));
let kv;
const stateToken='a'.repeat(64),stateURL='https://mylib-backup-token-state.fixture.workers.dev/v1/refresh';
const workerEnv={MYLIB_STATE_TOKEN:stateToken,BACKUP_TOKEN_STATE:{
  async get(name,type){assert.equal(name,'mylib-onedrive-refresh-v1');assert.equal(type,'arrayBuffer');return kv?kv.buffer.slice(kv.byteOffset,kv.byteOffset+kv.byteLength):null},
  async put(name,value){assert.equal(name,'mylib-onedrive-refresh-v1');kv=Buffer.from(value)}
}};
const workerFetch=(url,opts)=>tokenWorker.fetch(new Request(url,{...opts}),workerEnv);
const kvstore=new EncryptedTokenStore({url:stateURL,token:stateToken,key:randomBytes(32),fetcher:workerFetch});
assert.equal((await tokenWorker.fetch(new Request(stateURL),workerEnv)).status,401);
assert.equal((await tokenWorker.fetch(new Request(stateURL,{headers:{Authorization:'Bearer '+stateToken}}),{BACKUP_TOKEN_STATE:workerEnv.BACKUP_TOKEN_STATE})).status,401);
assert.equal((await tokenWorker.fetch(new Request(stateURL,{method:'PUT',headers:{Authorization:'Bearer '+stateToken,'Content-Type':'application/octet-stream'},body:'plaintext'}),workerEnv)).status,400);
assert.equal((await tokenWorker.fetch(new Request(stateURL,{method:'DELETE',headers:{Authorization:'Bearer '+stateToken}}),workerEnv)).status,405);
await kvstore.put('fixture-old-token');
assert(!kv.includes(Buffer.from('fixture-old-token')));
const auth=new OneDriveAuth({clientId:'11111111-1111-4111-8111-111111111111',tokenStore:kvstore,fetcher:async(url,options)=>{
  assert.equal(new URL(url).hostname,'login.microsoftonline.com');
  assert.equal(options.body.get('refresh_token'),'fixture-old-token');
  assert(options.body.get('scope').includes('Files.ReadWrite.AppFolder'));
  return J({access_token:'fixture-graph',refresh_token:'fixture-rotated-token',scope:'Files.ReadWrite.AppFolder',expires_in:3600});
}});
assert.equal(await auth.token(),'fixture-graph');
assert.equal(await kvstore.get(),'fixture-rotated-token');
await assert.rejects(()=>auth.accept({access_token:'x',refresh_token:'x',scope:'Files.ReadWrite.All',expires_in:3600}),/scope/);
const files=new Map();
const folder={id:'backupfolder',name:'MYLIB-backups-v1',folder:{}};
const api=async(url,opts)=>{
  const u=new URL(url);
  if(u.hostname==='fixture-download.invalid'){
    assert(!opts.headers?.Authorization);
    return new Response(files.get(u.pathname.slice(1)).bytes);
  }
  assert.equal(u.hostname,'graph.microsoft.com');
  assert.equal(opts.headers.Authorization,'Bearer fixture-graph');
  const p=u.pathname.replace('/v1.0','');
  if(p==='/me/drive/special/approot')return J({id:'root',folder:{}});
  if(p==='/me/drive/items/root/children')return J({value:[folder]});
  if(p==='/me/drive/items/backupfolder/children')return J({value:[...files.values()].map(x=>x.item)});
  if(p.startsWith('/me/drive/items/backupfolder:/')){
    const name=p.slice('/me/drive/items/backupfolder:/'.length).split(':/')[0];
    if(opts.method==='PUT'){
      assert.equal(u.searchParams.get('@microsoft.graph.conflictBehavior'),'fail');
      assert.equal(opts.headers['If-None-Match'],'*');
      assert(!files.has(name));
      const item={id:name,name,size:opts.body.length,eTag:'fixture-etag',file:{},parentReference:{id:'backupfolder'}};
      files.set(name,{item,bytes:Buffer.from(opts.body)});
      return J(item,201);
    }
    return files.has(name)?J(files.get(name).item):new Response(null,{status:404});
  }
  if(p.startsWith('/me/drive/items/')){
    const name=p.slice('/me/drive/items/'.length).split('/')[0];
    if(p.endsWith('/content'))return new Response(null,{status:302,headers:{location:'https://fixture-download.invalid/'+name}});
    if(opts.method==='DELETE'){assert.equal(opts.headers['If-Match'],'fixture-etag');files.delete(name);return new Response(null,{status:204})}
  }
  throw new Error('Unexpected mock Graph API request');
};
const drive=new OneDriveStore({auth,expectedRootId:'root',fetcher:api});
const wrongDrive=new OneDriveStore({auth,expectedRootId:'other',fetcher:api});
await assert.rejects(()=>wrongDrive.list(),/approved destination/);
const name='blob-'+'c'.repeat(64)+'.enc';
assert.equal((await drive.list()).size,0);
await drive.putNew(name,file);
await assert.rejects(()=>drive.putNew(name,file),/overwrite/);
assert.deepEqual(await drive.get(name),file);
assert.equal((await drive.list()).get(name),file.length);
await assert.rejects(()=>drive.remove('personal.txt'),/Invalid/);
await drive.remove(name);assert.equal(files.size,0);
console.log('Mock API adapter checks passed: dedicated source, exact numeric literals, token rotation, app-folder confinement, verified upload, no overwrite and conditional retention delete.');
