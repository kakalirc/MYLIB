import assert from 'node:assert/strict';
import {mkdtemp,rm,cp,readFile,writeFile,mkdir,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {LocalOneDriveStore} from './local-onedrive.mjs';
import {runBackup,pruneRecoveryPoints,recoveryHistory,restorePackage,latestRecoverySyncStatus} from './engine.mjs';
import {fixtureSource} from './fixtures.mjs';
const root=await mkdtemp(join(tmpdir(),'mylib-local-sync-'));
try{
 const first=join(root,'first-laptop'),second=join(root,'new-laptop');
 await mkdir(first);await mkdir(second);
 const store=await LocalOneDriveStore.create(first),key=randomBytes(32),source=fixtureSource();
 const at=day=>new Date(Date.UTC(2026,0,day,6));
 for(let day=1;day<=32;day++)await runBackup({source,store,key,now:at(day),allowRetention:false});
 assert.equal((await recoveryHistory({store,key})).length,32);
 let result=await pruneRecoveryPoints({store,key,confirmSynced:async()=>false});
 assert.equal(result.waitingForSync,true);assert.equal(result.removed,0);
 assert.equal((await recoveryHistory({store,key})).length,32);
 assert.equal((await latestRecoverySyncStatus({store,key,confirmSynced:async()=>false})).synced,false);
 result=await pruneRecoveryPoints({store,key,confirmSynced:async(names)=>{
   assert(names.includes('snap-2026-02-01.enc'));assert(names.some(n=>n.startsWith('blob-')));assert(names.some(n=>n.startsWith('db-')));return true;
 }});
 assert.equal(result.retained,30);assert.equal(result.removed,2);
 // Simulate a fully synced OneDrive folder on a replacement laptop.
 await cp(store.folder,join(second,'MYLIB-Encrypted-Backups'),{recursive:true});
 const replacement=await LocalOneDriveStore.create(second);
 assert.equal((await recoveryHistory({store:replacement,key})).length,30);
 await assert.rejects(()=>recoveryHistory({store:replacement,key:randomBytes(32)}));
 const output=join(root,'complete-recovered.json.gz');
 await restorePackage({store:replacement,key,day:'2026-02-01',output});
 const pkg=JSON.parse(gunzipSync(await readFile(output)));
 assert.equal(pkg.storage.objects.length,2);
 const n=source.downloads.length;
 const next=await runBackup({source,store:replacement,key,now:at(33)});
 assert.equal(next.downloaded,0); // non-Sunday; new laptop reused prior file blobs
 assert.equal(source.downloads.length,n);
 const existing=[...(await replacement.list()).keys()].find(name=>name.startsWith('blob-'));
 await assert.rejects(()=>replacement.putNew(existing,Buffer.from('never overwrite')));
 await assert.rejects(()=>replacement.get('../private.txt'));
 const unknown=join(replacement.folder,'personal.txt');await writeFile(unknown,'keep');
 const badCopy=join(replacement.folder,'snap-2026-02-01-LAPTOP.enc');
 await writeFile(badCopy,'conflict');
 await assert.rejects(()=>recoveryHistory({store:replacement,key}),/conflict/);
 await rm(badCopy);
 await pruneRecoveryPoints({store:replacement,key,confirmSynced:async()=>true});
 assert.equal((await readFile(unknown)).toString(),'keep');
 console.log('Laptop portability, independent key recovery, idempotency, sync-gated retention, conflict safety and path restrictions passed.');
}finally{await rm(root,{recursive:true,force:true})}
