// Closed metadata contract; never forward full status files or exception text.
const states=['not_reported','passed','failed','review','running'];
const enums={
  inventoryState:['ok','busy','unavailable'],
  archiveHealth:['unknown','missing','private_directory_ok','needs_review','drive_unavailable'],
  retentionTask:['ready','running','disabled','missing','unknown'],
  retentionState:['not_reported','needs_review','acceptance_passed','waiting_for_maintenance_lock','interrupted_retirement_review_required','waiting_for_onedrive_sync','below_retention_threshold','waiting_for_current_backup','waiting_for_current_cloud_verification','archived_local_cloud_sync_pending','retention_stopped_safely'],
  ...Object.fromEntries(['data','schema','typed','service','app','archiveTest'].map(k=>[k+'State',states]))
};
const days=['activeFirst','activeLast','archiveFirst','archiveLast',...['data','schema','typed','service','app'].map(k=>k+'Day')];
const instants=['observedAt','retentionCheckedAt',...['data','schema','typed','service','app','archiveTest'].map(k=>k+'CheckedAt')];
const numbers=['diskTotalBytes','diskFreeBytes','activeCount','archiveCount','archiveBytes'];
const bools=['retentionEnabled','retirementPending','cleanupPending'];
const date=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const instant=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,7})?Z$/.test(v)&&date(v.slice(0,10))&&Number.isFinite(Date.parse(v));
const need=v=>{if(!v)throw new Error('Invalid maintenance metadata')};
export const contract={enums,days,instants,numbers,bools};
export function maintenancePayload(r,now=Date.now()){
  const fields=[...Object.keys(enums),...days,...instants,...numbers,...bools];
  need(r&&typeof r==='object'&&!Array.isArray(r)&&Object.keys(r).length===fields.length&&fields.every(k=>Object.hasOwn(r,k)));
  for(const [k,values] of Object.entries(enums))need(values.includes(r[k]));
  for(const k of days)need(r[k]===null||date(r[k]));
  for(const k of instants)need((k!=='observedAt'&&r[k]===null)||(instant(r[k])&&Date.parse(r[k])<=now+300000));
  need(Date.parse(r.observedAt)>=now-1800000);
  for(const k of numbers)need(r[k]===null||(Number.isSafeInteger(r[k])&&r[k]>=0&&(!k.endsWith('Count')||r[k]<=100000)));
  for(const k of bools)need(r[k]===null||typeof r[k]==='boolean');
  need((r.diskTotalBytes===null)===(r.diskFreeBytes===null));
  if(r.diskTotalBytes!==null)need(r.diskTotalBytes>0&&r.diskFreeBytes<=r.diskTotalBytes);
  for(const k of ['active','archive']){
    const c=r[k+'Count'],f=r[k+'First'],l=r[k+'Last'];
    need(c>0?f!==null&&l!==null&&f<=l:f===null&&l===null);
  }
  need((r.archiveCount===null)===(r.archiveBytes===null));
  need(r.archiveCount===null||r.archiveHealth==='private_directory_ok');
  if(r.inventoryState==='ok')need(r.activeCount!==null&&r.archiveCount!==null&&r.retirementPending!==null&&r.cleanupPending!==null);
  if(r.inventoryState==='busy')need(r.activeCount===null&&r.archiveCount===null);
  if(r.retentionEnabled===true)need(['ready','running'].includes(r.retentionTask));
  for(const k of ['data','schema','typed','service','app','archiveTest'])if(r[k+'State']==='passed')need(r[k+'CheckedAt']&&(k==='archiveTest'||r[k+'Day']));
  return Object.fromEntries(fields.map(k=>[k,r[k]]));
}
