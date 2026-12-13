// Independent encrypted OneDrive read-back. Read-only: no upload, delete, or
// Supabase calls. The trusted local manifest determines the exact set to read.
import {createHash} from 'node:crypto';
import {mkdtemp,writeFile,readFile,rm,lstat} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {isAbsolute,join} from 'node:path';
import {tmpdir} from 'node:os';
import {verifyRecoveryPoint,recoveryHistory} from './engine.mjs';

const safeName=/^(?:snap-\d{4}-\d{2}-\d{2}|(?:db|blob)-[a-f0-9]{64})\.enc$/;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=message=>{throw new Error(message);};

export function minimalRcloneEnvironment(password, source=process.env){
  // Never inherit the Supabase password, MY LIB recovery key, external rclone
  // remote overrides, debug flags, or miscellaneous token variables.
  const e={};
  const allowed=new Set(['systemroot','windir','systemdrive','comspec','path','pathext','temp','tmp','home','userprofile','localappdata','appdata','programdata','lang','lc_all']);
  for(const [k,v] of Object.entries(source))if(allowed.has(k.toLowerCase())&&typeof v==='string')e[k]=v;
  if(password!==undefined)e.RCLONE_CONFIG_PASS=password;
  return e;
}
async function localManifestProof({store,key,days}){
  const seen=new Map(), results=[];
  const tracking={
    list:()=>store.list(),
    async get(name){
      if(!safeName.test(name))fail('Unexpected encrypted dependency name');
      const bytes=await store.get(name);
      if(!Buffer.isBuffer(bytes))fail('Invalid encrypted dependency');
      const entry={name,sha256:hash(bytes),bytes:bytes.length};
      const prior=seen.get(name);
      if(prior&&(prior.sha256!==entry.sha256||prior.bytes!==entry.bytes))fail('Encrypted dependency changed during verification');
      seen.set(name,entry);return bytes;
    }
  };
  if(!Array.isArray(days)||days.length<1||days.length>30||new Set(days).size!==days.length)fail('Invalid recovery dates');
  // Hash precisely the bytes authenticated and decrypted by verifyRecoveryPoint.
  // A cached local modification time or a remote size alone is never evidence.
  for(const day of days) results.push(await verifyRecoveryPoint({store:tracking,key,day}));
  return {files:[...seen.values()].sort((a,b)=>a.name.localeCompare(b.name)),results};
}

export async function executeRclone(exe,args,{env,timeout=25*60*1000}={}){
  if(!isAbsolute(exe))fail('Use a trusted absolute rclone executable path');
  // No shell interpolation or unbounded stderr (may contain sensitive paths).
  await new Promise((resolve,reject)=>{
    let child, timer, timedOut=false;
    try{child=spawn(exe,args,{env,shell:false,windowsHide:true,stdio:['ignore','ignore','ignore']});}
    catch{return reject(new Error('Could not start the cloud verification tool'));}
    timer=setTimeout(()=>{timedOut=true;child.kill();},timeout);
    child.once('error',()=>{clearTimeout(timer);reject(new Error('Could not start the cloud verification tool'));});
    child.once('close',code=>{clearTimeout(timer);if(code===0&&!timedOut)resolve();else reject(new Error('OneDrive read-back incomplete or mismatched; no cloud confirmation'));});
  });
}

export async function verifyCloudReadback({store,key,days,verifyRemote}){
  const proof=await localManifestProof({store,key,days});
  if(!proof.files.length)fail('No encrypted files to verify');
  // Callback must perform independent remote byte checks of every entry. The
  // production implementation below uses rclone checksum --download (SHA-256).
  if(await verifyRemote(proof.files)!==true)fail('Cloud read-back did not verify all required files');
  return {cloudBackup:'verified',method:'onedrive_sha256_readback',verifiedAt:new Date().toISOString(),
    days:proof.results,verifiedEncryptedFiles:proof.files.length,
    verifiedEncryptedBytes:proof.files.reduce((sum,x)=>sum+x.bytes,0)};
}

// For production, remote is hard-coded. testTarget is exposed solely to the
// isolated filesystem fixture, never accepted from the Windows command line.
export async function checkRcloneFiles({files,exe,config,password,testTarget,timeout}){
  if(!isAbsolute(exe)||!isAbsolute(config))fail('Invalid verification configuration');
  const cfg=await lstat(config);
  if(!cfg.isFile()||cfg.isSymbolicLink())fail('Rclone configuration must be a regular local file');
  if(!Array.isArray(files)||!files.length||files.some(f=>!safeName.test(f.name)||!(/^[a-f0-9]{64}$/).test(f.sha256))||new Set(files.map(f=>f.name)).size!==files.length)fail('Invalid cloud verification list');
  if(testTarget!==undefined&&(!isAbsolute(testTarget)||process.platform==='win32'))fail('Local test target is only allowed in the isolated fixture');
  if(testTarget===undefined&&!password)fail('Encrypted rclone configuration password required');
  const folder=await mkdtemp(join(tmpdir(),'mylib-cloud-check-'));
  try{
    const sums=join(folder,'sha256.txt'),names=join(folder,'required.txt'),match=join(folder,'matched.txt');
    await writeFile(sums,files.map(f=>f.sha256+'  '+f.name).join('\n')+'\n',{mode:0o600});
    await writeFile(names,files.map(f=>f.name).join('\n')+'\n',{mode:0o600});
    const target=testTarget??'mylibverify:MYLIB-Encrypted-Backups-Verified';
    const args=['checksum','sha256',sums,target,'--download','--one-way','--files-from-raw',names,'--match',match,
      '--config',config,'--ask-password=false','--checkers','4','--retries','1','--low-level-retries','3',
      '--contimeout','20s','--timeout','2m','--log-level','ERROR'];
    if(testTarget===undefined)args.push('--onedrive-access-scopes','Files.Read offline_access','--onedrive-disable-site-permission=false');
    await executeRclone(exe,args,{env:minimalRcloneEnvironment(password),timeout});
    // Refuse success if even one expected file was absent/skipped, even if a
    // future rclone version returned zero exit status for a filtered entry.
    let matched;
    try{matched=(await readFile(match,'utf8')).split(/\r?\n/).filter(Boolean).sort();}catch{fail('Cloud read-back produced no matching-file report');}
    const expected=files.map(f=>f.name).sort();
    if(matched.length!==expected.length||matched.some((v,i)=>v!==expected[i]))fail('Cloud read-back did not match the complete dependency list');
    return true;
  }finally{await rm(folder,{recursive:true,force:true});}
}

export async function retentionPreview({store,key}){
  const history=await recoveryHistory({store,key});
  // Preview only: no delete methods, no automatic retention. If fewer than
  // 31 recovery points exist, no obsolete date is offered.
  return {retentionEnabled:false,successfulPoints:history.length,plannedRetained:Math.min(history.length,30),
    eligibleOlderPoints:Math.max(history.length-30,0),retainDays:history.slice(0,30).map(x=>x.day),
    olderDays:history.slice(30).map(x=>x.day)};
}
