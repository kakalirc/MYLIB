import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {gunzipSync} from 'node:zlib';
import {runBackup,restorePackage,recoveryHistory,keyFromEnvironment} from './engine.mjs';
import {SupabaseSource} from './supabase-source.mjs';
import {EncryptedTokenStore,OneDriveAuth,OneDriveStore} from './onedrive.mjs';
import {fixtureSource} from './fixtures.mjs';
const e=process.env;
async function main(){
  const command=process.argv[2];
  if(!['connect','integration','backup','status','restore'].includes(command))throw new Error('Commands: connect, integration, backup, status, restore YYYY-MM-DD output.json.gz');
  if(e.GITHUB_ACTIONS==='true'&&command!=='backup')throw new Error('Interactive connection and local recovery cannot run in GitHub Actions');
  if(command==='backup'&&e.MYLIB_ONEDRIVE_BACKUP_ENABLED!=='true')throw new Error('Production backup is not enabled');
  const key=keyFromEnvironment(e.MYLIB_BACKUP_KEY);
  const tokenKey=keyFromEnvironment(e.MYLIB_ONEDRIVE_TOKEN_KEY);
  if(key.equals(tokenKey))throw new Error('Use separate encryption keys for backup data and OAuth state');
  const tokenStore=new EncryptedTokenStore({accountId:e.MYLIB_CF_ACCOUNT_ID,namespaceId:e.MYLIB_CF_TOKEN_NAMESPACE,apiToken:e.MYLIB_CF_KV_TOKEN,key:tokenKey});
  const auth=new OneDriveAuth({clientId:e.MYLIB_ONEDRIVE_CLIENT_ID,tokenStore});
  if(command==='connect'){
    await auth.connectInteractive(({url,code})=>console.log('Authorize only the dedicated MY LIB app at '+url+' with this short-lived device code: '+code));
    const verify=new OneDriveStore({auth,folder:'MYLIB-backup-integration-test-v1'});
    const root=await verify.graph('/me/drive/special/approot');
    if(!root?.id||!root.folder)throw new Error('OneDrive app root could not be verified');
    console.log('OneDrive authorization saved encrypted. Record this app-root ID in MYLIB_ONEDRIVE_APP_ROOT_ID: '+root.id);
    console.log('No source data was accessed.');
    return;
  }
  if(!e.MYLIB_ONEDRIVE_APP_ROOT_ID)throw new Error('Approved OneDrive app-root ID is required');
  const store=new OneDriveStore({auth,expectedRootId:e.MYLIB_ONEDRIVE_APP_ROOT_ID,folder:command==='integration'?'MYLIB-backup-integration-test-v1':'MYLIB-backups-v1'});
  if(command==='integration'){
    const source=fixtureSource();
    const result=await runBackup({source,store,key});
    const dir=await mkdtemp(join(tmpdir(),'mylib-one-drive-integration-'));
    try{
      const output=join(dir,'synthetic.json.gz');
      await restorePackage({store,key,day:result.day,output});
      const pkg=JSON.parse(gunzipSync(await readFile(output)).toString());
      if(pkg.storage.objects.length!==2||pkg.database.manifest.tables[0].table!=='fixture_table')throw new Error('Synthetic restore verification failed');
      console.log('OneDrive encrypted synthetic backup and local package recovery verified. No production data accessed.');
    }finally{await rm(dir,{recursive:true,force:true})}
    return;
  }
  if(command==='status'){console.log(JSON.stringify(await recoveryHistory({store,key}),null,2));return;}
  if(command==='restore'){
    if(!process.argv[3]||!process.argv[4]?.endsWith('.json.gz'))throw new Error('Specify a recovery date and new local .json.gz file');
    const result=await restorePackage({store,key,day:process.argv[3],output:process.argv[4]});
    console.log(JSON.stringify(result));return;
  }
  if(e.MYLIB_SUPABASE_URL!=='https://kqkojscbaycolaioyarh.supabase.co')throw new Error('Source project is not the approved MY LIB project');
  const source=new SupabaseSource({url:e.MYLIB_SUPABASE_URL,anonKey:e.MYLIB_SUPABASE_ANON_KEY,email:e.MYLIB_BACKUP_SOURCE_EMAIL,password:e.MYLIB_BACKUP_SOURCE_PASSWORD});
  await source.assertIdentity(); // fail before OneDrive or source data reads if not dedicated
  const result=await runBackup({source,store,key,allowRetention:e.MYLIB_ONEDRIVE_BACKUP_RETENTION_ENABLED==='true'});
  // Even on a private runner, don't expose application usage counts in the logs.
  console.log('Verified recovery point: '+result.day+' ('+result.kind+')');
}
main().catch(error=>{
  // Avoid printing transport internals, URLs, tokens, filenames, or source rows.
  console.error('MY LIB backup operation failed; no success was reported. '+(error instanceof Error&&/^[A-Za-z0-9 .:;()'_-]{1,180}$/.test(error.message)?error.message:'Check the private runner configuration and service status.'));
  process.exitCode=1;
});
