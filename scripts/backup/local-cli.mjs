import {mkdtemp,rm,readFile,realpath,lstat} from 'node:fs/promises';
import {join,dirname,resolve,relative,isAbsolute,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {gunzipSync} from 'node:zlib';
import {runBackup,restorePackage,recoveryHistory,keyFromEnvironment,latestRecoverySyncStatus,verifyRecoveryPoint} from './engine.mjs';
import {SupabaseSource} from './supabase-source.mjs';
import {LocalOneDriveStore} from './local-onedrive.mjs';
import {fixtureSource} from './fixtures.mjs';
import {verifyCloudTestCopy,verifyCloudProductionCopy} from './verify-cloud-test.mjs';
import {BackupMonitor} from './backup-monitor.mjs';
const e=process.env;
const source=()=>new SupabaseSource({url:'https://kqkojscbaycolaioyarh.supabase.co',anonKey:e.MYLIB_SUPABASE_ANON_KEY,email:e.MYLIB_BACKUP_SOURCE_EMAIL,password:e.MYLIB_BACKUP_SOURCE_PASSWORD});
let activeMonitor=null, failureCategory='local_preflight';
function istDate(d=new Date()){return new Date(d.valueOf()+330*60000).toISOString().slice(0,10)}
const output=v=>console.log(JSON.stringify(v));
async function privateOutput(root,path) {
  if(!path?.endsWith('.json.gz')||!isAbsolute(path))throw new Error('Specify a new absolute local .json.gz recovery file');
  const dest=await realpath(dirname(resolve(path)));
  // Refuse plaintext recovery into any known OneDrive sync root.
  for(const candidate of [root,e.OneDrive,e.OneDriveConsumer,e.OneDriveCommercial].filter(Boolean)){
    let base;try{base=await realpath(candidate)}catch{continue}
    const r=relative(base,dest);
    if(!r||(!(r==='..'||r.startsWith('..'+sep))&&!isAbsolute(r)))throw new Error('Recovery destination must be outside synced OneDrive folders');
  }
}
async function main(){
  const command=process.argv[2];
  if(!['integration','verify-cloud-test','verify-cloud-production','backup','status','restore','validate-source','report-existing','report-preflight-failure'].includes(command))throw new Error('Unknown local backup command');
  if(process.platform!=='win32')throw new Error('Use the Windows OneDrive sync client for this runner');
  // Offline verification/restore never instantiate a Supabase client.
  if(command==='report-preflight-failure') {
    if(e.MYLIB_LOCAL_BACKUP_ENABLED!=='true')throw new Error('Production local backup is not enabled');
    const code=process.argv[3];
    if(!['local_preflight','onedrive_unavailable','runner_failed'].includes(code))throw new Error('Invalid preflight category');
    output({monitoring:await new BackupMonitor(source()).failure(code)?'reported':'pending'});return;
  }
  if(command==='backup'){
    if(e.MYLIB_LOCAL_BACKUP_ENABLED!=='true')throw new Error('Production local backup is not enabled');
    activeMonitor=new BackupMonitor(source());
  }
  const root=e.MYLIB_LOCAL_ONEDRIVE_ROOT;
  const key=keyFromEnvironment(e.MYLIB_BACKUP_KEY);
  if(!root)throw new Error('OneDrive sync root is not configured');
  const store=await LocalOneDriveStore.create(root,['integration','verify-cloud-test'].includes(command)?'MYLIB-Backup-Integration-Test':'MYLIB-Encrypted-Backups-Verified');
  if(command==='integration'){
    const result=await runBackup({source:fixtureSource(),store,key});
    const dir=await mkdtemp(join(tmpdir(),'mylib-local-test-'));
    try {
      const path=join(dir,'test.json.gz');
      await restorePackage({store,key,day:result.day,output:path});
      const pkg=JSON.parse(gunzipSync(await readFile(path)).toString());
      if(pkg.storage.objects.length!==2||pkg.database.manifest.tables[0].table!=='fixture_table')throw new Error('Synthetic restore did not match');
      output({test:'verified',day:result.day,onedrive:await latestRecoverySyncStatus({store,key,confirmSynced:n=>store.confirmSynced(n)})});
    }finally{await rm(dir,{recursive:true,force:true})}
    return;
  }
  if(command==='verify-cloud-test'||command==='verify-cloud-production'){
    const input=process.argv[3];
    if(!input||!isAbsolute(input))throw new Error('Specify the extracted OneDrive web download folder');
    const dest=await realpath(input);
    if(!(await lstat(dest)).isDirectory())throw new Error('Downloaded test folder is not a directory');
    for(const candidate of [root,e.OneDrive,e.OneDriveConsumer,e.OneDriveCommercial].filter(Boolean)){
      let base;try{base=await realpath(candidate)}catch{continue}
      const r=relative(base,dest);
      if(!r||(!(r==='..'||r.startsWith('..'+sep))&&!isAbsolute(r)))throw new Error('Extract the downloaded test files outside all OneDrive folders');
    }
    const check=command==='verify-cloud-test'?verifyCloudTestCopy:verifyCloudProductionCopy;
    output(await check({sourceStore:store,downloadDir:dest,key}));return;
  }
  if(command==='status'){
    output({history:await recoveryHistory({store,key}),onedrive:await latestRecoverySyncStatus({store,key,confirmSynced:n=>store.confirmSynced(n)})});return;
  }
  if(command==='restore'){
    await privateOutput(root,process.argv[4]);
    output(await restorePackage({store,key,day:process.argv[3],output:process.argv[4]}));return;
  }
  if(command==='validate-source'){const s=source();await s.assertIdentity();const inv=await s.inventory();output({identity:'verified',buckets:inv.buckets.length,files:inv.objects.length});return;}
  if(command==='report-existing'){
    const monitor=new BackupMonitor(source());
    const history=await recoveryHistory({store,key});
    if(!history.length){output({monitoring:'no-point',reported:0});return;}
    // Full offline integrity on the newest existing point at upgrade time.
    await verifyRecoveryPoint({store,key,day:history[0].day});
    if(!await monitor.existing(history[0]))throw new Error('Could not register the existing recovery point');
    output({monitoring:'reported',day:history[0].day,reported:1});return;
  }
  if(e.MYLIB_LOCAL_BACKUP_ENABLED!=='true')throw new Error('Production local backup is not enabled');
  const before=await recoveryHistory({store,key}),today=istDate(),yesterday=istDate(new Date(Date.now()-86400000));
  const latest=before[0]?.day;
  if(latest>today)throw new Error('Local clock precedes the most recent backup');
  // Logon retry is allowed immediately when a previous day was missed; otherwise
  // wait until 11 AM IST. Additional daytime triggers are idempotent.
  const hour=new Date(Date.now()+330*60000).getUTCHours();
  if(latest===yesterday&&hour<11){output({day:today,state:'waiting for 11 AM IST'});return;}
  let result={...(latest===today?before[0]:{}),day:today,alreadyComplete:true};
  let reported=false;
  if(latest!==today){
    failureCategory='backup_failed';
    await activeMonitor.start();
    const s=activeMonitor.source; await s.assertIdentity();
    result=await runBackup({source:s,store,key,allowRetention:false});
    // Register only a committed, verified manifest, never uncommitted partial files.
    const point=(await recoveryHistory({store,key}))[0];
    if(!point||point.day!==today)throw new Error('Committed recovery point not found');
    reported=await activeMonitor.success(point);
  } else {
    // Same-day scheduled retries can repair lost status reports with no re-export.
    reported=await activeMonitor.existing(before[0]);
  }
  activeMonitor=null;
  const onedrive=await latestRecoverySyncStatus({store,key,confirmSynced:n=>store.confirmSynced(n)});
  let retention={removed:0,waitingForSync:false};
  // No automatic cloud proof is currently available for the local client.
  // Never prune production history, even if an old config requests retention.
  if(e.MYLIB_LOCAL_RETENTION_ENABLED==='true')retention={removed:0,waitingForSync:true,reason:'Automatic cloud verification is unavailable.'};
  output({state:onedrive.synced?'OneDrive sync confirmed':'Local backup verified; OneDrive sync pending or unknown',...result,onedrive,retention,monitoring:reported?'reported':'pending'});
}
main().catch(async error=>{
  if(activeMonitor)await activeMonitor.failure(failureCategory);
  // Transport errors can contain paths or tokens; don't print raw network details.
  console.error('MY LIB local backup operation failed. '+(error instanceof Error&&/^[A-Za-z0-9 .:;()'_-]{1,180}$/.test(error.message)?error.message:'Check OneDrive, internet, or secure local configuration.'));
  process.exitCode=1;
});
