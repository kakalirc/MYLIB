import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {receiptPayload,attemptPayload,heartbeatPayload,api,report} from './cloud-telemetry.mjs';
const day='2026-12-13',time='2026-12-13T08:26:57.034Z',started='2026-12-13T08:25:10.1753565Z';
const receipt={state:'verified',day,tables:125,rows:40951,files:218,storageBytes:299877765,uniqueBlobs:204,cloudBackup:'verified',method:'onedrive_sha256_readback',verifiedAt:time,verifiedEncryptedFiles:206,verifiedEncryptedBytes:296329798,mode:'acceptance',runStartedUtc:started,secret:'MUST_NOT_SEND'};
const status={State:'verified',Mode:'acceptance',LatestLocalDay:day,StartedUtc:started,CheckedAtUtc:'2026-12-13T08:26:57.1594886Z',ExpectedDay:day,Reason:'sha256_match',LastVerified:receipt,RetentionEnabled:false};
assert(!('secret' in receiptPayload(receipt)));assert(!('LastVerified' in attemptPayload(status)));
assert.throws(()=>receiptPayload({...receipt,method:'manual'}));assert.throws(()=>receiptPayload({...receipt,verifiedEncryptedFiles:221}));
assert.throws(()=>attemptPayload({...status,LastVerified:null}));
assert.equal(attemptPayload({...status,State:'failed',Reason:'local_or_cloud_integrity_unconfirmed'}).verifiedDay,null);
assert.throws(()=>heartbeatPayload(time,'disabled',true));
const root=await mkdtemp(join(tmpdir(),'mylib-telemetry-'));
try{
  const verifier=join(root,'verifier'),reporter=join(root,'reporter');
  await mkdir(verifier);await mkdir(reporter);await writeFile(join(verifier,'CloudReceipt-'+day+'.json'),JSON.stringify(receipt));await writeFile(join(verifier,'LastCloudStatus.json'),JSON.stringify(status));
  let fail=false;const sent=[];
  const client={async signIn(){},async send(kind,payload){sent.push({kind,payload});if(kind==='receipt'&&fail)throw Error('not yet reported');}};
  const heartbeat=heartbeatPayload(time,'ready',true);
  fail=true;const pending=await report({verificationRoot:verifier,reporterRoot:reporter,client,heartbeat});
  assert(pending.pending>0);
  // Mock the real server's rule: no attempt accepted until its receipt exists.
  await rm(join(reporter,'Acknowledged.json'));
  fail=false;sent.length=0;const result=await report({verificationRoot:verifier,reporterRoot:reporter,client,heartbeat});
  assert.deepEqual(result,{state:'reported',submitted:2,pending:0});
  assert.deepEqual(sent.map(x=>x.kind),['heartbeat','receipt','attempt']);assert(!JSON.stringify(sent).includes('MUST_NOT_SEND'));
  sent.length=0;await report({verificationRoot:verifier,reporterRoot:reporter,client,heartbeat});assert.deepEqual(sent.map(x=>x.kind),['heartbeat']);
  assert(JSON.parse(await readFile(join(reporter,'Acknowledged.json'),'utf8')).days[day]===time);
}finally{await rm(root,{recursive:true,force:true})}
const paths=[];
const client=api({publicKey:'sb_publishable_test',email:'fixture',password:'fixture',fetcher:async(url,options)=>{paths.push(url);return {ok:true,json:async()=>url.includes('/auth/')?{access_token:'fixture'}:true}}});
await client.signIn();await client.send('receipt',receiptPayload(receipt));
assert.deepEqual(paths.map(x=>new URL(x).pathname),['/auth/v1/token','/rest/v1/rpc/mylib_is_backup_automation_identity','/rest/v1/rpc/mylib_backup_cloud_report']);
assert.throws(()=>api({publicKey:'sb_secret_test',email:'fixture',password:'fixture'}));
console.log('Cloud reporter: scoped API, sanitized payloads, heartbeat, receipt retry and deduplication passed.');
