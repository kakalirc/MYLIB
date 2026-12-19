import {api,report,heartbeatPayload} from './cloud-telemetry.mjs';
import {maintenancePayload} from './maintenance-telemetry.mjs';
try{
  if(process.platform!=='win32')throw new Error('Use the backup laptop');
  const e=process.env;
  let maintenance=null;
  try{maintenance=maintenancePayload(JSON.parse(e.MYLIB_MAINTENANCE_REPORT))}catch{}
  const result=await report({verificationRoot:e.MYLIB_CLOUD_VERIFIER_ROOT,reporterRoot:e.MYLIB_CLOUD_REPORTER_ROOT,
    client:api({publicKey:e.MYLIB_CLOUD_PUBLIC_KEY,email:e.MYLIB_CLOUD_REPORT_EMAIL,password:e.MYLIB_CLOUD_REPORT_PASSWORD}),
    maintenance,heartbeat:heartbeatPayload(new Date().toISOString(),e.MYLIB_CLOUD_TASK_STATE,e.MYLIB_CLOUD_SCHEDULE_ENABLED==='true')});
  console.log(JSON.stringify({...result,maintenance:result.maintenance??'unavailable'}));
  if(result.pending)process.exitCode=2;
}catch{console.error('Cloud telemetry unavailable. Local backup and cloud verification are unaffected.');process.exitCode=1;}
