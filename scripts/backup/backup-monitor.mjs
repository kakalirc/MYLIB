// Telemetry is best effort. Never block or invalidate a verified backup because
// a metadata network request failed. No customer data or secrets are sent.
import {randomUUID} from 'node:crypto';
const fields=['day','created_at','kind','tables','rows','files','downloaded','reused','downloadedBytes','storageBytes'];
export function pointMetadata(p) {
  return Object.fromEntries(fields.map(k=>[k,p[k]]));
}
export class BackupMonitor {
  constructor(source){this.source=source;this.runId=null;}
  async event(state,point=null,errorCode=null,runId=this.runId) {
    try{
      return JSON.parse(await this.source.rpc('mylib_backup_monitor_event',{
        p_run_id:runId,p_state:state,p_point:point?pointMetadata(point):null,p_error_code:errorCode
      }))===true;
    }catch{return false;}
  }
  async start(){this.runId=randomUUID();return this.event('running');}
  async success(point){return this.event('local_verified',point);}
  async existing(point){return this.event('existing_point',point,null,null);}
  async failure(code='backup_failed'){
    if(!this.runId)this.runId=randomUUID();
    return this.event('failed',null,code);
  }
}
