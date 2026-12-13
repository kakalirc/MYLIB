// Read-only verification of an explicit independently downloaded OneDrive
// synthetic test folder. No native helper, compilation, or automatic deletion.
import {mkdtemp,rm,readFile,lstat,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {gunzipSync} from 'node:zlib';
import {LocalOneDriveStore} from './local-onedrive.mjs';
import {recoveryHistory,restorePackage,verifyRecoveryPoint} from './engine.mjs';

export async function verifyCloudTestCopy({sourceStore,downloadDir,key}) {
  const raw=resolve(downloadDir),info=await lstat(raw),actual=await realpath(raw);
  if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Cloud test download must be an ordinary folder');
  const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
  if(same(actual,sourceStore.folder))throw new Error('Use the separate download from OneDrive web, not the synced source folder');
  const downloaded=new LocalOneDriveStore(actual);
  const expected=await recoveryHistory({store:sourceStore,key});
  const remote=await recoveryHistory({store:downloaded,key});
  if(!expected.length||!remote.length||remote[0].day!==expected[0].day)throw new Error('Download the latest synthetic test folder from OneDrive web');
  const original=await sourceStore.list(),cloud=await downloaded.list();
  if(cloud.size<4)throw new Error('The cloud test is missing encrypted files');
  for(const [name,size] of cloud){
    if(original.get(name)!==size)throw new Error('Downloaded cloud test differs from local encrypted files');
    const [a,b]=await Promise.all([sourceStore.get(name),downloaded.get(name)]);
    if(!a.equals(b))throw new Error('Downloaded cloud test differs from local encrypted files');
  }
  const dir=await mkdtemp(join(tmpdir(),'mylib-cloud-verified-'));
  try {
    const path=join(dir,'fixture.json.gz');
    await restorePackage({store:downloaded,key,day:remote[0].day,output:path});
    const p=JSON.parse(gunzipSync(await readFile(path)));
    if(p.storage.objects.length!==2||p.database.manifest.tables[0]?.table!=='fixture_table')throw new Error('Cloud copy is not the expected synthetic recovery fixture');
    return {cloudTest:'verified',day:remote[0].day,encryptedFiles:cloud.size};
  }finally{await rm(dir,{recursive:true,force:true})}
}


export async function verifyCloudProductionCopy({sourceStore,downloadDir,key}) {
  const raw=resolve(downloadDir),info=await lstat(raw),actual=await realpath(raw);
  if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Cloud download must be an ordinary folder');
  const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
  if(same(actual,sourceStore.folder))throw new Error('Use a separate download from OneDrive web');
  const downloaded=new LocalOneDriveStore(actual);
  const history=await recoveryHistory({store:sourceStore,key});
  if(!history.length)throw new Error('No verified production recovery point exists');
  const day=history[0].day,snap='snap-'+day+'.enc';
  if(!(await sourceStore.get(snap)).equals(await downloaded.get(snap)))throw new Error('Cloud manifest differs from latest local manifest');
  const verified=await verifyRecoveryPoint({store:downloaded,key,day});
  return {cloudBackup:'verified',...verified};
}
