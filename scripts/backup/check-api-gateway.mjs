// Run ONLY against disposable local PostgREST with a test-only signing secret.
// Prove request path/method enforcement and normal-account behavior over HTTP.
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
const base='http://127.0.0.1:3000';
const secret='mylib-test-only-postgrest-jwt-secret-1234567890';
const enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt=(id)=>{
  const claims=enc({sub:'00000000-0000-4000-8000-00000000000'+id,role:'authenticated',exp:Math.floor(Date.now()/1000)+600});
  const body=enc({alg:'HS256',typ:'JWT'})+'.'+claims;
  return body+'.'+createHmac('sha256',secret).update(body).digest('base64url');
};
async function req(path,{id=3,method='GET',body}={}){
  const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+jwt(id),'Content-Type':'application/json','Prefer':'return=representation'},body:body===undefined?undefined:JSON.stringify(body)});
  return {status:r.status,data:await r.json().catch(()=>null)};
}
const rpc=(name,body={},id=3)=>req('/rpc/'+name,{id,method:'POST',body});
const forbidden=async(p,opts)=>{const r=await req(p,opts);assert.equal(r.status,403,JSON.stringify(r));assert.match(r.data.message,/restricted to backup download APIs/);};
const get=await rpc('mylib_is_backup_automation_identity');
assert.equal(get.status,200,JSON.stringify(get));assert.equal(get.data,true);
const monitorRun='20000000-0000-4000-8000-000000000001';
assert.equal((await rpc('mylib_backup_monitor_event',{p_run_id:monitorRun,p_state:'running'})).data,true);
assert.equal((await rpc('mylib_backup_monitor_event',{p_run_id:monitorRun,p_state:'failed',p_error_code:'backup_failed'})).data,true);
await forbidden('/rpc/mylib_backup_monitor_view',{method:'POST',body:{}});
assert.equal((await rpc('mylib_backup_monitor_view',{},2)).status,403);
assert.equal((await rpc('mylib_backup_monitor_view',{},1)).status,200);

const totals=await rpc('mylib_backup_storage_totals');
assert.equal(totals.status,200,JSON.stringify(totals));
assert.deepEqual(totals.data,[{bucket:'fixture',object_count:1,object_bytes:12,unknown_sizes:0}]);
assert.equal((await rpc('mylib_backup_storage_totals',{},2)).status,403);
await forbidden('/fixture_rows');
await forbidden('/fixture_rows',{method:'POST',body:{id:99,label:'denied'}});
await forbidden('/fixture_rows?id=eq.1',{method:'PATCH',body:{label:'denied'}});
await forbidden('/fixture_rows?id=eq.1',{method:'DELETE'});
await forbidden('/rpc/fixture_mutation',{method:'POST',body:{p_id:1}});
await forbidden('/rpc/mylib_is_backup_automation_identity');
const started=await rpc('superadmin_backup_start');
assert.equal(started.status,200,JSON.stringify(started));const job=started.data.job_id;assert.ok(job);
const page=await rpc('superadmin_backup_snapshot_page',{p_job_id:job,p_table:'fixture_rows',p_limit:2,p_offset:0});
assert.equal(page.status,200,JSON.stringify(page));assert.equal(page.data.rows.length,2);
assert.equal(page.data.rows[0].label,'test');
assert.equal((await rpc('superadmin_backup_finish',{p_job_id:job})).data,true);
assert.equal((await req('/fixture_rows',{id:2})).status,200);
assert.equal((await rpc('fixture_mutation',{p_id:1},2)).data,true);
assert.equal((await req('/fixture_rows?id=eq.1',{id:2})).data[0].label,'changed');
assert.equal((await rpc('mylib_is_backup_automation_identity',{},2)).data,false);
assert.notEqual((await rpc('superadmin_backup_start',{},2)).status,200);
const admin=await rpc('superadmin_backup_start',{},1);assert.equal(admin.status,200,JSON.stringify(admin));
assert.equal((await rpc('superadmin_backup_finish',{p_job_id:admin.data.job_id},1)).data,true);
await forbidden('/rpc/superadmin_backup_start',{method:'POST',body:{},id:4});
console.log('Isolated live PostgREST gateway: backup-only paths allowed; direct app read/write and legacy SECURITY DEFINER mutation denied; normal users and Superadmin unaffected.');
