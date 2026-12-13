// Encrypted, content-addressed MY LIB recovery points. No production restore calls.
import {createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes} from 'node:crypto';
import {gzipSync, gunzipSync, createGzip} from 'node:zlib';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
const MAGIC=Buffer.from('MYLIBB01');
const HASH=/^[a-f0-9]{64}$/;
const SNAP=/^snap-\d{4}-\d{2}-\d{2}\.enc$/;
const BLOB=/^blob-[a-f0-9]{64}\.enc$/;
const DB=/^db-[a-f0-9]{64}\.enc$/;
const fail=m=>{throw new Error(m)};
export const sha=b=>createHash('sha256').update(b).digest('hex');
export function keyFromEnvironment(value) {
  if (!/^[a-fA-F0-9]{64}$/.test(value||'')) fail('Backup requires a securely generated 32-byte hex encryption key');
  return Buffer.from(value,'hex');
}
export function cryptography(master) {
  if(!Buffer.isBuffer(master)||master.length!==32) fail('Invalid backup key');
  const derive=purpose=>Buffer.from(hkdfSync('sha256',master,Buffer.from('MYLIB backup v1'),Buffer.from(purpose),32));
  const aes=derive('encryption'), names=derive('object names');
  return {
    name:(kind,hash)=>kind+'-'+createHmac('sha256',names).update(kind+':'+hash).digest('hex')+'.enc',
    seal(name,plain) {
      const nonce=randomBytes(12), c=createCipheriv('aes-256-gcm',aes,nonce);
      c.setAAD(Buffer.from(name));
      return Buffer.concat([MAGIC,nonce,c.update(plain),c.final(),c.getAuthTag()]);
    },
    open(name,encrypted) {
      if(!Buffer.isBuffer(encrypted)||encrypted.length<36||!encrypted.subarray(0,8).equals(MAGIC))fail('Invalid encrypted backup file');
      const d=createDecipheriv('aes-256-gcm',aes,encrypted.subarray(8,20));
      d.setAAD(Buffer.from(name)); d.setAuthTag(encrypted.subarray(-16));
      return Buffer.concat([d.update(encrypted.subarray(20,-16)),d.final()]);
    }
  };
}
const json=b=>JSON.parse(b.toString('utf8'));
const asJSON=v=>Buffer.from(JSON.stringify(v));
const identity=o=>JSON.stringify([o.bucket,o.path]);
function validObject(o) {
  return o && typeof o.bucket==='string' && o.bucket.length && typeof o.path==='string' && o.path.length &&
    Number.isSafeInteger(o.size) && o.size>=0;
}
function fingerprint(o) {
  // Both are required: no trustworthy ETag or modification timestamp means download again.
  return o.etag && o.last_modified
    ? JSON.stringify([o.etag,o.last_modified,o.size,o.content_type,o.cache_control,o.user_metadata,o.storage_metadata,o.owner_id,o.created_at])
    : null;
}
const inventorySignature=inv=>JSON.stringify({
  buckets:[...inv.buckets].sort((a,b)=>a.name.localeCompare(b.name)),
  objects:[...inv.objects].sort((a,b)=>identity(a).localeCompare(identity(b)))
});
function checkInventory(inv) {
  if (!Array.isArray(inv?.buckets)||!Array.isArray(inv?.objects))fail('Invalid Storage inventory');
  const buckets=new Set(inv.buckets.map(b=>b.name));
  if(buckets.size!==inv.buckets.length||[...buckets].some(b=>typeof b!=='string'||!b))fail('Invalid or duplicate Storage buckets');
  const keys=new Set();
  for(const o of inv.objects) {
    if(!validObject(o)||!buckets.has(o.bucket)||keys.has(identity(o)))fail('Invalid or duplicate Storage object metadata');
    keys.add(identity(o));
  }
}
function validateDatabase(bytes) {
  const db=json(bytes), m=db?.manifest;
  if(db?.format!=='MYLIB_FULL_BACKUP'||db.version!==1||m?.format!==db.format||m.schema!=='public'||!Array.isArray(m.tables)||!m.tables.length||!db.tables)fail('Invalid database snapshot');
  const names=new Set();
  let rows=0;
  for(const t of m.tables) {
    if(typeof t.table!=='string'||!t.table||names.has(t.table)||!Array.isArray(t.columns)||!Number.isSafeInteger(Number(t.row_count))||Number(t.row_count)<0)fail('Invalid database table manifest');
    names.add(t.table);
    const table=db.tables[t.table];
    if(!Array.isArray(table)||table.length!==Number(t.row_count)||table.some(r=>!r||typeof r!=='object'||Array.isArray(r)||t.columns.some(c=>!Object.hasOwn(r,c))))fail('Incomplete database snapshot');
    rows+=table.length;
  }
  if(Object.keys(db.tables).length!==names.size)fail('Unexpected database table');
  return {tables:names.size,rows,exclusions:m.tables.filter(t=>t.excluded_columns?.length).map(t=>({table:t.table,columns:t.excluded_columns}))};
}
function validateManifest(m,name,c) {
  if(m?.format!=='MYLIB_ENCRYPTED_RECOVERY_POINT'||m.version!==1||'snap-'+m.day+'.enc'!==name||!SNAP.test(name)||
    !['full','incremental'].includes(m.kind)||!Number.isFinite(Date.parse(m.created_at))||
    !m.database||!HASH.test(m.database.sha256)||c.name('db',m.database.sha256)!==m.database.name||
    !Number.isSafeInteger(m.database.encrypted_size)||m.database.encrypted_size<36||
    !Number.isSafeInteger(m.database.tables)||!Number.isSafeInteger(m.database.rows))fail('Invalid recovery point manifest');
  checkInventory(m.storage);
  for(const o of m.storage.objects)
    if(!HASH.test(o.sha256)||o.blob!==c.name('blob',o.sha256)||o.encrypted_size!==o.size+36)fail('Invalid Storage blob reference');
  return m;
}
async function loadManifest(store,c,name) {
  return validateManifest(json(c.open(name,await store.get(name))),name,c);
}
function dependencies(m) {
  const out=new Map([[m.database.name,m.database.encrypted_size]]);
  for(const o of m.storage.objects) {
    if(out.has(o.blob)&&out.get(o.blob)!==o.encrypted_size)fail('Inconsistent blob reference');
    out.set(o.blob,o.encrypted_size);
  }
  return out;
}
function verifyDependencies(m,listing) {
  for(const [name,size] of dependencies(m)) if(listing.get(name)!==size)fail('A retained encrypted backup dependency is missing or has an unexpected size');
}
async function readVerified(store,c,name,hash,compressed=false) {
  const raw=c.open(name,await store.get(name));
  const plain=compressed?gunzipSync(raw):raw;
  if(sha(plain)!==hash)fail('Backup content integrity check failed');
  return plain;
}
async function putVerified(store,c,name,plain,hash,compressed=false,listing) {
  const existing=listing.get(name);
  if(existing!==undefined) {
    await readVerified(store,c,name,hash,compressed);
    return existing;
  }
  const encrypted=c.seal(name,compressed?gzipSync(plain):plain);
  await store.putNew(name,encrypted);
  const downloaded=await store.get(name);
  if(!downloaded.equals(encrypted))fail('OneDrive read-back verification failed');
  listing.set(name,encrypted.length);
  return encrypted.length;
}
async function history(store,c,listing) {
  const names=[...listing.keys()].filter(n=>SNAP.test(n)).sort().reverse();
  const points=[];
  for(const name of names) {
    const manifest=await loadManifest(store,c,name);
    verifyDependencies(manifest,listing);
    points.push({name,manifest});
  }
  return points;
}
function istDay(now) {
  if(!(now instanceof Date)||!Number.isFinite(now.valueOf()))fail('Invalid backup time');
  return new Date(now.valueOf()+330*60000).toISOString().slice(0,10);
}
function isSunday(day) {return new Date(day+'T00:00:00Z').getUTCDay()===0;}
export async function runBackup({source,store,key,now=new Date(),retain=30,allowRetention=false,forceFull=false}) {
  if(retain!==30)fail('Retention must be 30 successful daily recovery points');
  const c=cryptography(key), day=istDay(now), snap='snap-'+day+'.enc';
  const listed=await store.list();
  const previous=await history(store,c,listed);
  // Same day reruns are idempotent: never overwrite a committed point.
  if(previous[0]?.manifest.day>day)fail('Backup clock precedes latest recovery point');
  if(listed.has(snap)) {
    const manifest=previous.find(x=>x.name===snap)?.manifest;
    if(!manifest)fail('Existing same-day snapshot is not valid');
    return {day,alreadyComplete:true,kind:manifest.kind,downloaded:0,reused:manifest.storage.objects.length,retained:previous.length};
  }
  const prior=previous[0]?.manifest;
  // A missed Sunday is recovered automatically on the next successful run.
  const lastFull=previous.find(x=>x.manifest.kind==='full')?.manifest.day;
  const full=forceFull||!prior||isSunday(day)||!lastFull||Date.parse(day)-Date.parse(lastFull)>=7*86400000;
  const inv=await source.inventory();
  checkInventory(inv);
  const database=await source.database();
  const counts=validateDatabase(database), dh=sha(database), dn=c.name('db',dh);
  const dbSize=await putVerified(store,c,dn,database,dh,true,listed);
  const lookup=new Map((prior?.storage.objects||[]).map(o=>[identity(o),o]));
  const objects=[];
  let downloaded=0,reused=0,downloadedBytes=0;
  for(const o of inv.objects) {
    const old=lookup.get(identity(o));
    const f=fingerprint(o);
    if(!full&&old&&f&&f===fingerprint(old)&&listed.get(old.blob)===old.encrypted_size) {
      objects.push({...o,sha256:old.sha256,blob:old.blob,encrypted_size:old.encrypted_size});
      reused++;continue;
    }
    const bytes=await source.download(o);
    if(!Buffer.isBuffer(bytes)||bytes.length!==o.size)fail('Storage object changed while being backed up');
    const hash=sha(bytes), name=c.name('blob',hash);
    const size=await putVerified(store,c,name,bytes,hash,false,listed);
    objects.push({...o,sha256:hash,blob:name,encrypted_size:size});
    downloaded++;downloadedBytes+=bytes.length;
  }
  // We can't atomically snapshot PostgreSQL and Storage together. Re-list to detect
  // a concurrent file change; fail closed rather than commit a mismatched inventory.
  const after=await source.inventory();
  checkInventory(after);
  if(inventorySignature(inv)!==inventorySignature(after))fail('Storage inventory changed during backup; retry later');
  const manifest={format:'MYLIB_ENCRYPTED_RECOVERY_POINT',version:1,day,created_at:now.toISOString(),kind:full?'full':'incremental',
    database:{name:dn,sha256:dh,encrypted_size:dbSize,tables:counts.tables,rows:counts.rows},
    storage:{buckets:inv.buckets,objects},stats:{downloaded,reused,downloadedBytes},exclusions:{sensitive_columns:counts.exclusions,
      auth_credentials:'Supabase Auth passwords and password hashes are excluded; corresponding Auth users must already exist.'}};
  validateManifest(manifest,snap,c);verifyDependencies(manifest,listed);
  // Commit point: manifest last, encrypted and byte-verified. All file dependencies
  // must be durable before the day is visible as successful.
  const encrypted=c.seal(snap,asJSON(manifest));
  await store.putNew(snap,encrypted);
  if(!(await store.get(snap)).equals(encrypted))fail('Recovery point manifest verification failed');
  listed.set(snap,encrypted.length);
  const removed=allowRetention?(await pruneRecoveryPoints({store,key,retain,expectedLatest:snap})).removed:0;
  return {day,kind:manifest.kind,tables:counts.tables,rows:counts.rows,files:objects.length,downloaded,reused,downloadedBytes,removed,retained:previous.length+1-removed};
}
// A local sync adapter supplies a provider-confirmation gate. The previous
// recovery points stay intact if the newest 30 points are not fully synced.
export async function pruneRecoveryPoints({store,key,retain=30,expectedLatest,confirmSynced}) {
  if(retain!==30)fail('Retention must be 30 successful daily recovery points');
  const c=cryptography(key), listing=await store.list(), all=await history(store,c,listing);
  if(expectedLatest&&all[0]?.name!==expectedLatest)fail('Unexpected recovery point ordering; skipping retention');
  if(all.length<retain)return {removed:0,retained:all.length,waitingForSync:false};
  const keep=all.slice(0,retain), obsolete=all.slice(retain);
  const protectedNames=new Set(keep.flatMap(p=>[p.name,...dependencies(p.manifest).keys()]));
  // Never prune on the strength of local file existence alone.
  if(confirmSynced&&!(await confirmSynced([...protectedNames])))return {removed:0,retained:all.length,waitingForSync:true};
  let removed=0;
  for(const point of obsolete){await store.remove(point.name);removed++;}
  const remaining=await store.list(), verified=await history(store,c,remaining);
  for(const p of verified)for(const name of dependencies(p.manifest).keys())protectedNames.add(name);
  for(const name of remaining.keys())if((BLOB.test(name)||DB.test(name))&&!protectedNames.has(name))await store.remove(name);
  return {removed,retained:all.length-removed,waitingForSync:false};
}
export async function latestRecoverySyncStatus({store,key,confirmSynced}) {
  const c=cryptography(key), all=await history(store,c,await store.list()), newest=all[0];
  if(!newest)return {day:null,synced:false};
  return {day:newest.manifest.day,synced:!!(await confirmSynced([newest.name,...dependencies(newest.manifest).keys()]))};
}
export async function recoveryHistory({store,key}) {
  const c=cryptography(key), points=await history(store,c,await store.list());
  return points.map(({manifest:m})=>({day:m.day,created_at:m.created_at,kind:m.kind,tables:m.database.tables,rows:m.database.rows,files:m.storage.objects.length,
    storageBytes:m.storage.objects.reduce((sum,o)=>sum+o.size,0),
    downloaded:m.stats?.downloaded??null,reused:m.stats?.reused??null,downloadedBytes:m.stats?.downloadedBytes??null}));
}
// Verify the complete recovery point without writing any plaintext to disk.
export async function verifyRecoveryPoint({store,key,day}) {
  const c=cryptography(key), snap='snap-'+day+'.enc';
  if(!SNAP.test(snap))fail('Invalid recovery date');
  const m=await loadManifest(store,c,snap);
  verifyDependencies(m,await store.list());
  const db=await readVerified(store,c,m.database.name,m.database.sha256,true);
  const counts=validateDatabase(db);
  if(counts.tables!==m.database.tables||counts.rows!==m.database.rows)fail('Database counts do not match recovery point');
  const seen=new Set();
  for(const o of m.storage.objects) {
    if(seen.has(o.blob))continue;
    const bytes=await readVerified(store,c,o.blob,o.sha256);
    if(bytes.length!==o.size)fail('Recovered file size does not match manifest');
    seen.add(o.blob);
  }
  return {day,tables:counts.tables,rows:counts.rows,files:m.storage.objects.length,
    storageBytes:m.storage.objects.reduce((n,o)=>n+o.size,0),uniqueBlobs:seen.size};
}
export async function restorePackage({store,key,day,output}) {
  const c=cryptography(key), snap='snap-'+day+'.enc';
  if(!SNAP.test(snap))fail('Invalid recovery date');
  const m=await loadManifest(store,c,snap);
  const listing=await store.list();verifyDependencies(m,listing);
  const db=await readVerified(store,c,m.database.name,m.database.sha256,true);
  const counts=validateDatabase(db);
  if(counts.tables!==m.database.tables||counts.rows!==m.database.rows)fail('Database counts do not match recovery point');
  const buckets=m.storage.buckets.map(b=>{
    const files=m.storage.objects.filter(o=>o.bucket===b.name);
    return {...b,object_count:files.length,object_bytes:files.reduce((s,o)=>s+o.size,0)};
  });
  const head={format:'MYLIB_COMPLETE_BACKUP_PACKAGE',version:1,created_at:m.created_at,application:'MY LIB'};
  const end={integrity:{database_table_count:counts.tables,database_row_count:counts.rows,storage_bucket_count:buckets.length,
    storage_object_count:m.storage.objects.length,storage_bytes:m.storage.objects.reduce((s,o)=>s+o.size,0)},exclusions:m.exclusions};
  async function* chunks() {
    yield JSON.stringify(head).slice(0,-1)+',"database":';
    yield db; // preserve the exact DB number representations
    yield ',"storage":{"buckets":'+JSON.stringify(buckets)+',"objects":[';
    let first=true;
    for(const o of m.storage.objects) {
      const bytes=await readVerified(store,c,o.blob,o.sha256);
      if(bytes.length!==o.size)fail('Recovered file size does not match manifest');
      const {blob,encrypted_size,...metadata}=o;
      yield (first?'':',')+JSON.stringify({...metadata,base64:bytes.toString('base64')});
      first=false;
    }
    yield ']},'+JSON.stringify(end).slice(1);
  }
  // Explicit local destination only, no overwrite, no automatic database restore.
  const {open,unlink}=await import('node:fs/promises');
  const fd=await open(output,'wx',0o600);
  try {await pipeline(Readable.from(chunks()),createGzip(),fd.createWriteStream());}
  catch(e){await fd.close().catch(()=>{});await unlink(output).catch(()=>{});throw e;}
  return {day,tables:counts.tables,rows:counts.rows,files:m.storage.objects.length};
}
