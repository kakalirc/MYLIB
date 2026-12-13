// Windows pilot: read only, no Supabase connection, no task modification.
import {keyFromEnvironment,recoveryHistory} from './engine.mjs';
import {LocalOneDriveStore} from './local-onedrive.mjs';
import {verifyCloudReadback,checkRcloneFiles,retentionPreview} from './cloud-readback.mjs';
const e=process.env;
try{
  if(process.platform!=='win32')throw new Error('Use the Windows backup laptop');
  if(!e.MYLIB_LOCAL_ONEDRIVE_ROOT||!e.MYLIB_RCLONE_EXE||!e.MYLIB_RCLONE_CONFIG||!e.RCLONE_CONFIG_PASS)throw new Error('Cloud verification configuration incomplete');
  const key=keyFromEnvironment(e.MYLIB_BACKUP_KEY);
  const store=await LocalOneDriveStore.create(e.MYLIB_LOCAL_ONEDRIVE_ROOT,'MYLIB-Encrypted-Backups-Verified');
  const points=await recoveryHistory({store,key});
  if(!points.length)throw new Error('No recovery point found');
  const day=process.argv[2]||points[0].day;
  if(!points.some(x=>x.day===day))throw new Error('Requested recovery point not found');
  const result=await verifyCloudReadback({store,key,days:[day],verifyRemote:files=>checkRcloneFiles({files,exe:e.MYLIB_RCLONE_EXE,config:e.MYLIB_RCLONE_CONFIG,password:e.RCLONE_CONFIG_PASS})});
  console.log(JSON.stringify({...result.days[0],cloudBackup:'verified',method:result.method,verifiedAt:result.verifiedAt,
    verifiedEncryptedFiles:result.verifiedEncryptedFiles,verifiedEncryptedBytes:result.verifiedEncryptedBytes,
    retention:await retentionPreview({store,key})}));
}catch{
  // Never print account IDs, paths, filenames, keys, access tokens, or raw
  // tool errors. Fail closed; the existing backup writer is unaffected.
  console.error('Independent OneDrive read-back failed or is incomplete. Check OneDrive sync, read-only authorization and network. No backup was deleted.');
  process.exitCode=1;
}
