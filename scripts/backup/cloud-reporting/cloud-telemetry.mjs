// Only typed cloud-verification metadata leaves this machine. No backup key,
// OAuth token, OneDrive paths, encrypted bytes, database data or free text.
import {readFile, readdir,lstat,realpath,rename,writeFile} from 'node:fs/promises';
import {join,dirname,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
const DAYS=/^\d{4}-\d{2}-\d{2}$/;
const modes=new Set(['acceptance','scheduled']);
const stateReasons={verified:['sha256_match'],already_verified:['same_day_receipt'],waiting_for_backup:['v5_running','no_current_recovery_point'],failed:['preflight','backup_task_unavailable','configuration_or_authorization','local_or_cloud_integrity_unconfirmed']};
const date = d=>typeof d==='string'&&DAYS.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
const instant=t=>typeof t==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?Z$/.test(t)&&Number.isFinite(Date.parse(t));
const num=(v,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const required=(condition)=>{if(!condition)throw new Error('Invalid local verification metadata');};
export function receiptPayload(r){
  required(r?.state==='verified'&&r.cloudBackup==='verified'&&r.method==='onedrive_sha256_readback'&&date(r.day)&&instant(r.verifiedAt)&&modes.has(r.mode)&&num(r.tables,1,100000)&&num(r.rows,0)&&num(r.files,0,10000000)&&num(r.storageBytes,0)&&num(r.verifiedEncryptedFiles,2,r.files+2)&&num(r.verifiedEncryptedBytes,1));
  return {day:r.day,verifiedAt:r.verifiedAt,mode:r.mode,method:r.method,tables:r.tables,rows:r.rows,files:r.files,storageBytes:r.storageBytes,verifiedEncryptedFiles:r.verifiedEncryptedFiles,verifiedEncryptedBytes:r.verifiedEncryptedBytes};
}
export function attemptPayload(s){
  required(s&&modes.has(s.Mode)&&date(s.ExpectedDay)&&instant(s.StartedUtc)&&instant(s.CheckedAtUtc)&&Object.hasOwn(stateReasons,s.State)&&stateReasons[s.State].includes(s.Reason));
  const positive=s.State==='verified'||s.State==='already_verified';
  const verifiedDay=positive?receiptPayload(s.LastVerified).day:null;
  const latestLocalDay=s.LatestLocalDay??null;
  required(latestLocalDay===null||date(latestLocalDay));
  required(!positive||latestLocalDay===verifiedDay);
  return {startedAt:s.StartedUtc,checkedAt:s.CheckedAtUtc,expectedDay:s.ExpectedDay,latestLocalDay,verifiedDay,mode:s.Mode,state:s.State,reason:s.Reason};
}
export function heartbeatPayload(observedAt,taskState,scheduleEnabled){
  required(instant(observedAt)&&['ready','running','disabled','other','missing'].includes(taskState)&&typeof scheduleEnabled==='boolean'&&(!scheduleEnabled||['ready','running'].includes(taskState)));
  return {observedAt,taskState,scheduleEnabled};
}
export function api({publicKey,email,password,fetcher=fetch}){
  const base='https://kqkojscbaycolaioyarh.supabase.co';
  required(typeof publicKey==='string'&&(/^(sb_publishable_|eyJ)/.test(publicKey))&&email&&password);
  if(publicKey.startsWith('eyJ'))required(JSON.parse(Buffer.from(publicKey.split('.')[1],'base64url')).role==='anon');
  else required(publicKey.startsWith('sb_publishable_'));
  let token;
  async function rpc(name,body){
    required(name==='mylib_backup_cloud_report'||name==='mylib_is_backup_automation_identity');
    const res=await fetcher(base+'/rest/v1/rpc/'+name,{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),headers:{apikey:publicKey,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!res.ok||await res.json()!==true)throw new Error('Telemetry was not acknowledged');
  }
  return {
    async signIn(){
      const res=await fetcher(base+'/auth/v1/token?grant_type=password',{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),headers:{apikey:publicKey,'Content-Type':'application/json'},body:JSON.stringify({email,password})});
      if(!res.ok)throw new Error('Dedicated identity authentication failed');
      token=(await res.json()).access_token;
      required(typeof token==='string'&&token.length>0);
      await rpc('mylib_is_backup_automation_identity',{});
    },
    async send(kind,payload){await rpc('mylib_backup_cloud_report',{p_kind:kind,p_payload:payload});}
  };
}
async function safeJson(root,name,optional=false){
  const file=join(root,name);
  let stat;
  try{stat=await lstat(file)}catch(e){if(optional&&e.code==='ENOENT')return null;throw e}
  required(stat.isFile()&&!stat.isSymbolicLink()&&stat.size<128*1024);
  const resolved=await realpath(file);
  required(dirname(resolved).toLowerCase()===root.toLowerCase());
  return JSON.parse((await readFile(resolved,'utf8')).replace(/^\uFEFF/,''));
}
export async function report({verificationRoot,reporterRoot,client,heartbeat,maintenance=null}){
  required(isAbsolute(verificationRoot)&&isAbsolute(reporterRoot));
  const root=await realpath(verificationRoot),privateRoot=await realpath(reporterRoot);
  const previous=await safeJson(privateRoot,'Acknowledged.json',true)??{days:{},lastAttempt:null};
  const days=Object.assign(Object.create(null),previous.days);
  let lastAttempt=previous.lastAttempt,submitted=0,pending=0;
  await client.signIn();
  // Send heartbeat independently of incomplete/expired recovery metadata.
  await client.send('heartbeat',heartbeat);
  let maintenanceState='unavailable';
  if(maintenance){try{await client.send('maintenance',maintenance);maintenanceState='reported'}catch{maintenanceState='pending'}} 
  const names=(await readdir(root)).filter(n=>/^CloudReceipt-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort();
  const candidates=[...(names.length?names:[]),'LastCloudVerified.json'];
  for(const name of candidates){
    try{
      const raw=await safeJson(root,name,true);if(!raw)continue;
      const r=receiptPayload(raw);
      if(name!=='LastCloudVerified.json')required(name==='CloudReceipt-'+r.day+'.json');
      if(days[r.day]===r.verifiedAt)continue;
      await client.send('receipt',r);days[r.day]=r.verifiedAt;submitted++;
    }catch{pending++}
  }
  try{
    const record=await safeJson(root,'LastCloudStatus.json',true);
    if(record){
      const a=attemptPayload(record);
      if(a.startedAt!==lastAttempt){
        await client.send('attempt',a);lastAttempt=a.startedAt;submitted++;
      }
    }
  }catch{pending++}
  const tmp=join(privateRoot,'Acknowledged-'+randomUUID()+'.tmp');
  await writeFile(tmp,JSON.stringify({days,lastAttempt}),{flag:'wx',mode:0o600});
  await rename(tmp,join(privateRoot,'Acknowledged.json'));
  return {state:pending?'reporting_pending':'reported',submitted,pending,...(maintenance?{maintenance:maintenanceState}:{})};
}
