import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {randomBytes} from 'node:crypto';
import {runBackup,restorePackage,cryptography} from './engine.mjs';
import {fixtureSource,MemoryStore} from './fixtures.mjs';
const key=randomBytes(32),source=fixtureSource(),store=new MemoryStore();
const at=day=>new Date(Date.UTC(2026,0,day,0));
const run=(day,options={})=>runBackup({source,store,key,now:at(day),allowRetention:true,...options});
let info=await run(1);
assert.equal(info.kind,'full');assert.equal(info.downloaded,2);
assert.equal([...store.files.values()].some(b=>b.includes(Buffer.from('fixture unchanged'))),false);
info=await run(2);assert.equal(info.kind,'incremental');assert.equal(info.downloaded,0);assert.equal(info.reused,2);
const oldFiles=new Set(store.files.keys());
info=await run(2);assert.equal(info.alreadyComplete,true);assert.deepEqual(new Set(store.files.keys()),oldFiles);
source.files.set('changed.txt',Buffer.from('fixture second version'));source.versions.set('changed.txt','v2');
info=await run(3);assert.equal(info.downloaded,1);assert.equal(info.reused,1);
info=await run(4);assert.equal(info.kind,'full');assert.equal(info.downloaded,2); // Sunday
source.files.delete('changed.txt');
info=await run(5);assert.equal(info.files,1);assert.equal(info.downloaded,0);
const dir=await mkdtemp(join(tmpdir(),'mylib-backup-test-'));
try {
  const output=join(dir,'recovered.json.gz');
  await restorePackage({store,key,day:'2026-01-02',output});
  const raw=gunzipSync(await readFile(output)).toString();
  assert(raw.includes('123456789012345678901234567890'));
  const pkg=JSON.parse(raw);
  assert.equal(pkg.format,'MYLIB_COMPLETE_BACKUP_PACKAGE');
  assert.equal(pkg.storage.objects.length,2);
  assert.equal(Buffer.from(pkg.storage.objects.find(o=>o.path==='changed.txt').base64,'base64').toString(),'fixture first version');
  assert.equal(pkg.integrity.database_row_count,1);
  await assert.rejects(()=>restorePackage({store,key:randomBytes(32),day:'2026-01-02',output:join(dir,'wrong.gz')}));
  await assert.rejects(()=>restorePackage({store,key,day:'2026-01-02',output}),/EEXIST/);
  // Failure while a new copy is in progress never truncates previous recovery points.
  const broken=Object.create(source);broken.download=async()=>{throw new Error('Synthetic download interrupted')};
  source.files.set('new.txt',Buffer.from('new'));source.versions.set('new.txt','new');
  const before=[...store.files.keys()].filter(n=>n.startsWith('snap-'));
  const deleted=store.removed.length;
  await assert.rejects(()=>run(6,{source:broken}),/interrupted/);
  assert.deepEqual([...store.files.keys()].filter(n=>n.startsWith('snap-')),before);
  assert.equal(store.removed.length,deleted);
  for(let day=6;day<=36;day++)await run(day);
  assert.equal([...store.files.keys()].filter(n=>n.startsWith('snap-')).length,30);
  assert.equal(store.files.has('snap-2026-01-01.enc'),false);
  await restorePackage({store,key,day:'2026-01-07',output:join(dir,'oldest.gz')});
  await restorePackage({store,key,day:'2026-02-05',output:join(dir,'latest.gz')});
  // Retention must fail closed if any retained dependency disappears.
  const blob=[...store.files.keys()].find(n=>n.startsWith('blob-'));
  const original=store.files.get(blob);store.files.delete(blob);
  const snapshots=[...store.files.keys()].filter(n=>n.startsWith('snap-'));
  await assert.rejects(()=>run(37),/dependency/);
  assert.deepEqual([...store.files.keys()].filter(n=>n.startsWith('snap-')),snapshots);
  store.files.set(blob,original);
  const tampered=Buffer.from(original);tampered[25]^=1;store.files.set(blob,tampered);
  // Weekly check reads existing blobs and rejects tampering, even of equal size.
  await assert.rejects(()=>run(37,{forceFull:true}));
  store.files.set(blob,original);
  const c=cryptography(key),sample=c.seal('name',Buffer.from('test'));
  assert.throws(()=>c.open('different',sample));
} finally {await rm(dir,{recursive:true,force:true})}
console.log('Backup tests passed: no-change reuse, changed/deleted objects, weekly full, encrypted files, exact numbers, failed run safety, 30-day retention and recovery.');
