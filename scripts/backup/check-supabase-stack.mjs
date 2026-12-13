// Real local Supabase service stack, only synthetic fixture data.
// Fail closed on any non-local URL. Never accept production credentials.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
const api=new URL(process.env.API_URL),db=new URL(process.env.DB_URL);
if(!['localhost','127.0.0.1'].includes(api.hostname)||!['localhost','127.0.0.1'].includes(db.hostname)||api.protocol!=='http:'||db.protocol!=='postgresql:')throw new Error('LOCAL SUPABASE FIXTURE ONLY');
const anon=process.env.ANON_KEY,service=process.env.SERVICE_ROLE_KEY;
assert.ok(anon&&service);
async function req(path,{token=service,method='GET',body,binary=false}={}){
  const r=await fetch(api.origin+path,{method,headers:{apikey:token===service?service:anon,Authorization:'Bearer '+token,'Content-Type':Buffer.isBuffer(body)?'application/octet-stream':'application/json'},body:body===undefined?undefined:Buffer.isBuffer(body)?body:JSON.stringify(body)});
  const data=binary?Buffer.from(await r.arrayBuffer()):await r.json().catch(()=>null);
  return {status:r.status,data};
}
const ok=r=>{assert.ok(r.status>=200&&r.status<300,'unexpected status '+r.status);return r.data};
async function create(name){
  const email=name+'@fixture.invalid',password=randomBytes(32).toString('hex');
  const u=ok(await req('/auth/v1/admin/users',{method:'POST',body:{email,password,email_confirm:true}}));
  assert.match(u.id,/^[0-9a-f-]{36}$/i);
  const auth=ok(await req('/auth/v1/token?grant_type=password',{token:anon,method:'POST',body:{email,password}}));
  assert.ok(auth.access_token);
  return {id:u.id,token:auth.access_token};
}
const admin=await create('synthetic-admin'),teacher=await create('synthetic-teacher'),backup=await create('synthetic-backup');
const sql=`insert into public.profiles values ('${admin.id}','Admin',true),('${teacher.id}','Teacher',false);
insert into backup_private.automation_principals(user_id) values ('${backup.id}');`;
function psql(s){const proc=spawnSync('psql',[process.env.DB_URL,'-v','ON_ERROR_STOP=1','-c',s],{encoding:'utf8'});if(proc.status!==0)throw new Error('Fixture SQL failed: '+proc.stderr);}
psql(sql);
await new Promise(r=>setTimeout(r,1500));
const rpc=(name,body={},token=backup.token)=>req('/rest/v1/rpc/'+name,{token,method:'POST',body});
assert.equal(ok(await rpc('mylib_is_backup_automation_identity')),true);
const runId='30000000-0000-4000-8000-000000000001';
assert.equal(ok(await rpc('mylib_backup_monitor_event',{p_run_id:runId,p_state:'running'})),true);
const stamp=new Date(),day=new Date(stamp.valueOf()+330*60000).toISOString().slice(0,10);
const point={day,created_at:stamp.toISOString(),kind:'full',tables:2,rows:1,files:1,downloaded:1,reused:0,downloadedBytes:20,storageBytes:20};
assert.equal(ok(await rpc('mylib_backup_monitor_event',{p_run_id:runId,p_state:'local_verified',p_point:point})),true);
assert.equal(ok(await rpc('mylib_backup_monitor_view',{},admin.token)).reported_point_count,1);
assert.equal((await rpc('mylib_backup_monitor_view',{},teacher.token)).status,403);
assert.equal((await rpc('mylib_backup_monitor_view')).status,403);
assert.equal(ok(await rpc('mylib_backup_monitor_confirm_cloud',{p_day:day,p_tables:2,p_rows:1,p_files:1,p_storage_bytes:20},admin.token)),true);

assert.equal((await req('/rest/v1/fixture_rows',{token:backup.token})).status,403);
assert.equal((await rpc('fixture_mutation',{p_id:1})).status,403);
assert.equal(ok(await rpc('fixture_mutation',{p_id:1},teacher.token)),true);
assert.equal(ok(await req('/rest/v1/fixture_rows',{token:teacher.token}))[0].label,'changed');
const start=ok(await rpc('superadmin_backup_start'));
const pg=ok(await rpc('superadmin_backup_snapshot_page',{p_job_id:start.job_id,p_table:'fixture_rows',p_limit:10,p_offset:0}));
assert.equal(pg.rows[0].label,'changed');assert.equal(Object.hasOwn(pg.rows[0],'api_key'),false);
assert.equal(ok(await rpc('superadmin_backup_finish',{p_job_id:start.job_id})),true);
assert.equal((await rpc('superadmin_restore_start',{p_manifest:start.manifest})).status,403);
const name='backup-fixture',bytes=Buffer.from('synthetic backup object bytes');
ok(await req('/storage/v1/bucket',{method:'POST',body:{id:name,name,public:false}}));
ok(await req('/storage/v1/object/'+name+'/synthetic.bin',{method:'POST',body:bytes,token:teacher.token}));
const totals=ok(await rpc('mylib_backup_storage_totals'));
assert.deepEqual(totals.find(x=>x.bucket===name),{bucket:name,object_count:1,object_bytes:bytes.length,unknown_sizes:0});
assert.equal((await rpc('mylib_backup_storage_totals',{},teacher.token)).status,403);
const bucketList=ok(await req('/storage/v1/bucket',{token:backup.token}));
assert.ok(bucketList.some(b=>b.name===name));
const list=ok(await req('/storage/v1/object/list/'+name,{token:backup.token,method:'POST',body:{prefix:'',limit:100}}));
assert.ok(list.some(o=>o.name==='synthetic.bin'));
const download=ok(await req('/storage/v1/object/authenticated/'+name+'/synthetic.bin',{token:backup.token,binary:true}));assert.deepEqual(download,bytes);
assert.ok((await req('/storage/v1/object/'+name+'/forbidden.bin',{method:'POST',body:bytes,token:backup.token})).status>=400);
await req('/storage/v1/object/'+name+'/synthetic.bin',{method:'PUT',body:Buffer.from('modified'),token:backup.token});
await req('/storage/v1/object/'+name,{method:'DELETE',body:{prefixes:['synthetic.bin']},token:backup.token});
assert.deepEqual(ok(await req('/storage/v1/object/authenticated/'+name+'/synthetic.bin',{token:backup.token,binary:true})),bytes);
const a=ok(await rpc('superadmin_backup_start',{},admin.token));assert.equal(ok(await rpc('superadmin_backup_finish',{p_job_id:a.job_id},admin.token)),true);
psql(`update backup_private.automation_principals set enabled=false where user_id='${backup.id}';`);
assert.equal((await rpc('superadmin_backup_start')).status,403);
assert.equal((await rpc('mylib_backup_storage_totals')).status,403);
assert.equal((await rpc('mylib_backup_monitor_event',{p_run_id:runId,p_state:'running'})).status,403);
// A permissive existing Storage read policy must not allow the revoked
// identity to continue reading. This is an additional rollout requirement.
assert.ok((await req('/storage/v1/object/authenticated/'+name+'/synthetic.bin',{token:backup.token,binary:true})).status>=400);
console.log('Real local Supabase Auth + REST + Storage checks passed: scoped identity, download, backup snapshot, normal users, mutation denial and immediate revocation.');
