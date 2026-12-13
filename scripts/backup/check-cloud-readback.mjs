import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {runBackup} from './engine.mjs';
import {MemoryStore,fixtureSource} from './fixtures.mjs';
import {checkRcloneFiles,verifyCloudReadback,retentionPreview,minimalRcloneEnvironment} from './cloud-readback.mjs';
const exe=process.env.RCLONE_TEST_EXE||'/usr/bin/rclone';
const dir=await mkdtemp(join(tmpdir(),'mylib-test-readback-'));
try{
 const remote=join(dir,'remote'),config=join(dir,'empty.conf');
 await mkdir(remote);await writeFile(config,'');
 const store=new MemoryStore(),key=randomBytes(32),source=fixtureSource();
 for(let day=1;day<=32;day++)await runBackup({source,store,key,now:new Date(Date.UTC(2026,0,day,6)),allowRetention:false});
 for(const [name,bytes] of store.files)await writeFile(join(remote,name),bytes);
 await writeFile(join(remote,'unrelated.txt'),'DO NOT MODIFY');
 const filesBefore=[...store.files.keys()].sort(), remoteBefore=(await readdir(remote)).sort();
 const verifyRemote=files=>checkRcloneFiles({files,exe,config,testTarget:remote});
 const latest='2026-02-01';
 const out=await verifyCloudReadback({store,key,days:[latest],verifyRemote});
 assert.equal(out.cloudBackup,'verified');assert.equal(out.method,'onedrive_sha256_readback');
 assert.equal(out.days[0].files,2);assert.equal(out.verifiedEncryptedFiles,4);
 const preview=await retentionPreview({store,key});
 assert.equal(preview.successfulPoints,32);assert.equal(preview.plannedRetained,30);assert.equal(preview.eligibleOlderPoints,2);assert.equal(preview.retentionEnabled,false);
 // Verify precisely the union of newest 30, including distinct dates and DB
 // snapshots; duplicates shared across dates are read back only once.
 const union=await verifyCloudReadback({store,key,days:preview.retainDays,verifyRemote});
 assert.equal(union.days.length,30);assert.equal(union.verifiedEncryptedFiles,62);
 const target=[...store.files.keys()].find(x=>x.startsWith('blob-'));
 const bytes=await readFile(join(remote,target)),corrupt=Buffer.from(bytes);corrupt[0]^=1;
 await writeFile(join(remote,target),corrupt);
 await assert.rejects(()=>verifyCloudReadback({store,key,days:[latest],verifyRemote}),/incomplete|match/);
 await rm(join(remote,target));
 await assert.rejects(()=>verifyCloudReadback({store,key,days:[latest],verifyRemote}),/incomplete|match/);
 await writeFile(join(remote,target),bytes);
 await assert.rejects(()=>verifyCloudReadback({store,key:randomBytes(32),days:[latest],verifyRemote}));
 await assert.rejects(()=>verifyCloudReadback({store,key,days:[latest],verifyRemote:async()=>false}));
 await assert.rejects(()=>verifyCloudReadback({store,key,days:[latest],verifyRemote:async()=>{throw Error('simulated offline');}}),/offline/);
 assert.deepEqual([...store.files.keys()].sort(),filesBefore);assert.deepEqual((await readdir(remote)).sort(),remoteBefore);
 assert.equal((await readFile(join(remote,'unrelated.txt'),'utf8')),'DO NOT MODIFY');assert.equal(store.removed.length,0);
 const e=minimalRcloneEnvironment('separate-test-password',{PATH:'/usr/bin',MYLIB_BACKUP_KEY:'do-not-inherit',RCLONE_CONFIG_MYLIBVERIFY_TYPE:'local',RCLONE_LOG_FILE:'bad',SystemRoot:'C:\\Windows',MYLIB_BACKUP_SOURCE_PASSWORD:'do-not-inherit'});
 assert.deepEqual(e,{PATH:'/usr/bin',SystemRoot:'C:\\Windows',RCLONE_CONFIG_PASS:'separate-test-password'});
 console.log('Independent rclone SHA-256 read-back, retention union, missing/tampered files, wrong key, network failure, restricted environment, and non-deletion passed.');
}finally{await rm(dir,{recursive:true,force:true});}
