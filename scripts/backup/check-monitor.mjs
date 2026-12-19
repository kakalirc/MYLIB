import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {BackupMonitor,pointMetadata} from './backup-monitor.mjs';
const require=createRequire(import.meta.url);
const {summary,dayStatus,receipt}=require('../../superadmin-backup-monitor.js');
const point={day:'2026-12-13',created_at:'2026-12-13T04:00:00Z',kind:'full',tables:1,rows:2,files:2,downloaded:2,reused:0,downloadedBytes:123,storageBytes:123,secret:'MUST_NOT_SEND'};
let fail=false;const calls=[];
const source={async rpc(name,args){assert.equal(name,'mylib_backup_monitor_event');calls.push(args);if(fail)throw Error('network');return 'true';}};
const m=new BackupMonitor(source);
assert.equal(await m.start(),true);assert.equal(await m.success(point),true);
assert.equal(calls[0].p_run_id,calls[1].p_run_id);
assert(!('secret' in calls[1].p_point));assert.equal(calls[1].p_point.storageBytes,123);
assert.equal(await m.existing(point),true);assert.equal(calls[2].p_run_id,null);
fail=true;assert.equal(await m.start(),false);assert.equal(await m.success(point),false);assert.equal(await m.failure(),false);
const model={server_now:'2026-12-13T04:00:00Z',points:[],attempts:[],monitor_since:'2026-12-13T00:00:00Z'};
assert.equal(summary(model).status.label,'Scheduled for 11 AM');
model.server_now='2026-12-13T06:00:00Z';assert.equal(summary(model).status.label,'Due — waiting for laptop report');
model.server_now='2026-12-13T08:00:00Z';assert.equal(summary(model).status.tone,'bad');
model.attempts=[{backup_day:'2026-12-13',state:'running',started_at:'2026-12-13T07:30:00Z'}];assert.equal(summary(model).status.label,'Running');
model.points=[{backup_day:'2026-12-13',cloud_verified_at:null}];assert.equal(summary(model).status.label,'Local verified — cloud unconfirmed');
model.points[0].cloud_verified_at='2026-12-13T08:00:00Z';assert.equal(summary(model).status.label,'Cloud verified (manual)');
assert.equal(dayStatus(model,'2026-12-12').label,'Missed or unreported');
assert.deepEqual(receipt(JSON.stringify({cloudBackup:'verified',day:'2026-12-13',tables:1,rows:2,files:2,storageBytes:123,uniqueBlobs:2})),{p_day:'2026-12-13',p_tables:1,p_rows:2,p_files:2,p_storage_bytes:123});
assert.throws(()=>receipt('not a receipt'));assert.throws(()=>receipt(JSON.stringify({cloudBackup:'verified',day:'bad',tables:1})));
console.log('Backup monitor event sanitization, network-failure isolation, daily status, overdue detection, and offline receipt checks passed.');

// Run the browser entry point in a minimal DOM fixture, independently of the
// real production API. The guide must survive an unavailable status endpoint.
const {readFileSync}=await import('node:fs');
const {runInNewContext}=await import('node:vm');
const script=readFileSync(new URL('../../superadmin-backup-monitor.js',import.meta.url),'utf8');
class Element {
  constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.style={};this.attrs={};this.handlers={};this.ownText='';this.isConnected=true;}
  set textContent(v){this.ownText=String(v);this.children=[];}
  get textContent(){return this.ownText+this.children.map(x=>x.textContent).join('');}
  append(...els){this.children.push(...els);}
  replaceChildren(...els){this.children=els;this.ownText='';}
  setAttribute(k,v){this.attrs[k]=v;}
  addEventListener(k,v){this.handlers[k]=v;}
}
function locate(node,predicate){if(predicate(node))return node;for(const x of node.children){const found=locate(x,predicate);if(found)return found;}}
const settle=()=>new Promise(r=>setImmediate(r));
async function fixture({allowed=true,apiError=false,confirmManual=false,maintenance=null}={}){
  const root=new Element('div'),calls=[],clipboard=[];
  const ctx={
    document:{body:new Element('body'),createElement:t=>new Element(t),createTextNode:t=>{let e=new Element('#text');e.textContent=t;return e;},getElementById:id=>id==='mylibBackupMonitor'?root:null},
    Node:Element,MutationObserver:class{observe(){}},isCurrentUserSuperuserAdmin:()=>allowed,
    sb:{rpc:async(name,args)=>{calls.push({name,args});if(name==='mylib_backup_monitor_confirm_cloud')return {data:true};return apiError?{error:{message:'failed'}}:{data:{server_now:'2026-12-13T04:00:00Z',monitor_since:'2026-12-13T00:00:00Z',reported_point_count:0,points:[],attempts:[],maintenance}};}},
    navigator:{clipboard:{writeText:async x=>{clipboard.push(x);}}},URL,Intl,Date,window:{confirm:()=>{if(confirmManual)return true;throw Error('Guide must not request confirmation or run restore');}}
  };
  runInNewContext(script,ctx);await settle();return {root,calls,clipboard};
}
const blocked=await fixture({allowed:false});assert.equal(blocked.root.children.length,0);assert.equal(blocked.calls.length,0);
for(const apiError of [false,true]){
  const f=await fixture({apiError});
  const tab=locate(f.root,e=>e.tag==='button'&&e.ownText==='Recovery guide');
  assert(tab);tab.handlers.click();
  assert.match(f.root.textContent,/Recovery instructions only/);
  assert.match(f.root.textContent,/Recovery-Key-ID\.txt/);
  assert.match(f.root.textContent,/\.\\Recover-MYLIBBackup\.ps1 -List/);
  assert.match(f.root.textContent,/not encrypted/);
  assert.match(f.root.textContent,/isolated/);
  const copy=locate(f.root,e=>e.tag==='button'&&e.ownText==='Copy command');
  await copy.handlers.click();assert.equal(f.clipboard[0],'cd C:\\MYLIBBACKUP5');
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].name,'mylib_backup_monitor_view');
  const refresh=locate(f.root,e=>e.tag==='button'&&e.ownText==='Refresh status');
  refresh.handlers.click();await settle();
  assert.match(f.root.textContent,/Recovery instructions only/);
  assert.equal(f.calls.length,2);assert(f.calls.every(x=>x.name==='mylib_backup_monitor_view'));
}
console.log('Read-only recovery guide renders for Superadmin, copies commands, and survives API errors; no restore or write calls.');


// Cloud receipt and heartbeat evidence remain separate from manual and V5 status.
const {cloudStatus,laptopReport}=require('../../superadmin-backup-monitor.js');
const cloudModel={server_now:'2026-12-13T08:40:00Z',points:[{backup_day:'2026-12-13',cloud_verified_at:null}],cloud_receipts:[],cloud_attempts:[]};
assert.equal(cloudStatus(cloudModel,'2026-12-13').label,'Local verified — cloud unconfirmed');
cloudModel.cloud_attempts=[{expected_day:'2026-12-13',state:'failed'}];
assert.equal(dayStatus(cloudModel,'2026-12-13').tone,'bad');
cloudModel.cloud_receipts=[{backup_day:'2026-12-13',mode:'acceptance'}];
assert.equal(dayStatus(cloudModel,'2026-12-13').label,'Cloud verified (laptop test)');
cloudModel.cloud_receipts[0].mode='scheduled';
assert.equal(dayStatus(cloudModel,'2026-12-13').label,'Cloud verified (automatic)');
assert.equal(laptopReport(cloudModel).tone,'neutral');
cloudModel.cloud_laptop={observed_at:'2026-12-13T08:35:00Z',schedule_enabled:true,task_state:'ready'};
assert.equal(laptopReport(cloudModel).tone,'good');
cloudModel.server_now='2026-12-13T10:10:00Z';
assert.equal(laptopReport(cloudModel).tone,'warn');
console.log('Cloud dashboard evidence, failure, and heartbeat freshness tests passed.');


// Manual fallback is initially collapsed and offers a valid copyable workflow.
const manual=await fixture({confirmManual:true});
const advanced=locate(manual.root,e=>e.tag==='details'&&e.textContent.includes('Advanced / Manual Recovery Tools'));
assert(advanced);
assert(!('open' in advanced.attrs));
assert.match(advanced.textContent,/no daily action required/);
assert.match(advanced.textContent,/Download the entire MYLIB-Encrypted-Backups-Verified folder/);
assert.match(advanced.textContent,/outside all OneDrive folders/);
assert.match(advanced.textContent,/type CLOUDDOWNLOAD/);
assert.match(advanced.textContent,/original 64-character MY LIB recovery key only at the secure PowerShell prompt/);
assert.match(advanced.textContent,/Never paste your recovery key/);
const verifyCopy=locate(advanced,e=>e.tag==='button'&&e.ownText==='Copy verification commands');
await verifyCopy.handlers.click();
assert.match(manual.clipboard[0],/Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned/);
assert(manual.clipboard[0].includes('.\\Verify-MYLIBCloudBackup.ps1 -CloudFolder "C:\\MYLIBCLOUDVERIFIED" -OneDriveRoot $oneDriveRoot'));
assert.equal(manual.calls.length,1);
const manualInput=locate(advanced,e=>e.tag==='textarea');
const manualSubmit=locate(advanced,e=>e.tag==='button'&&e.ownText==='Record verification');
manualInput.value='not JSON';await manualSubmit.handlers.click();
assert.equal(manual.calls.length,1);
manualInput.value=JSON.stringify({cloudBackup:'verified',day:'2026-12-13',tables:1,rows:2,files:2,storageBytes:123});
await manualSubmit.handlers.click();await settle();
assert.equal(manual.calls[1].name,'mylib_backup_monitor_confirm_cloud');
assert.equal(manual.calls[1].args.p_storage_bytes,123);
assert.equal(manual.calls[2].name,'mylib_backup_monitor_view');
console.log('Collapsed optional manual fallback, copyable verification instructions and unchanged confirmed receipt submission passed.');


// Maintenance telemetry: no fabricated state, display partial historical evidence,
 // and never trigger a retention/restore action from the dashboard.
const {maintenanceHealth,diskHealth}=require('../../superadmin-backup-monitor.js');
const {contract,maintenancePayload}=await import('./cloud-reporting/maintenance-telemetry.mjs');
const empty={};
for(const [k,v] of Object.entries(contract.enums))empty[k]=v[0];
for(const k of [...contract.days,...contract.instants,...contract.numbers,...contract.bools])empty[k]=null;
const now=new Date('2026-12-13T04:00:00Z').valueOf();
const report={...empty,observedAt:new Date(now).toISOString(),inventoryState:'ok',archiveHealth:'private_directory_ok',retentionTask:'ready',retentionEnabled:true,activeCount:7,activeFirst:'2026-12-07',activeLast:'2026-12-13',archiveCount:0,archiveBytes:0,diskTotalBytes:1000*1073741824,diskFreeBytes:900*1073741824,retirementPending:false,cleanupPending:false,retentionState:'acceptance_passed',retentionCheckedAt:new Date(now).toISOString(),dataState:'passed',dataDay:'2026-12-13',dataCheckedAt:new Date(now).toISOString()};
assert.deepEqual(maintenancePayload(report,now),report);
for(const bad of [{secret:'do not send'},{activeCount:'7'},{archiveHealth:'D:/private/path'},{diskFreeBytes:report.diskTotalBytes+1},{activeFirst:null},{archiveCount:2},{appState:'passed'},{observedAt:'bad'},{inventoryState:'busy'},{retentionTask:'disabled'}])assert.throws(()=>maintenancePayload({...report,...bad},now));
assert.equal(maintenanceHealth({server_now:new Date(now).toISOString()}).tone,'neutral');
assert.equal(maintenanceHealth({server_now:new Date(now+91*60000).toISOString(),maintenance:{observed_at:report.observedAt,payload:report}}).tone,'warn');
assert.equal(diskHealth({diskFreeBytes:19*1073741824}).tone,'bad');
assert.equal(diskHealth({diskFreeBytes:49*1073741824}).tone,'warn');
assert.equal(diskHealth({diskFreeBytes:null}).tone,'neutral');
const initial=await fixture();
const click=(f,label)=>locate(f.root,e=>e.tag==='button'&&e.ownText===label).handlers.click();
click(initial,'Archive & retention');assert.match(initial.root.textContent,/No maintenance report received/);
const maintenance={observed_at:report.observedAt,reported_at:report.observedAt,payload:report};
const f=await fixture({maintenance});
click(f,'Archive & retention');
assert.match(f.root.textContent,/900.00 GiB/);assert.match(f.root.textContent,/Private directory exists/);
assert.match(f.root.textContent,/11:15 PM IST/);assert.match(f.root.textContent,/manifest filenames/);
click(f,'Recovery tests');assert.match(f.root.textContent,/Independent recovery key & data/);assert.match(f.root.textContent,/Passed/);assert.match(f.root.textContent,/Not reported/);
click(f,'Recovery points');assert.match(f.root.textContent,/historical evidence, not a live inventory/);
click(f,'Cloud verification');assert.match(f.root.textContent,/Historical cloud verification receipts/);
click(f,'Recovery guide');assert.match(f.root.textContent,/Recover an older quarantined point/);assert.match(f.root.textContent,/Repair-MYLIBArchive/);
assert.equal(f.calls.length,1);assert.equal(f.calls[0].name,'mylib_backup_monitor_view');
const warning=await fixture({maintenance:{...maintenance,observed_at:'2026-12-12T00:00:00Z',payload:{...report,archiveHealth:'missing',archiveCount:null,archiveBytes:null,inventoryState:'unavailable',diskFreeBytes:10*1073741824,retirementPending:true}}});
click(warning,'Archive & retention');assert.match(warning.root.textContent,/stale/);assert.match(warning.root.textContent,/Critical D: space/);assert.match(warning.root.textContent,/Archive directory missing/);assert.match(warning.root.textContent,/Do not recreate/);
assert.equal(warning.calls.length,1);
console.log('Maintenance: validated payload, freshness, disk limits, archive health, historical tests and read-only UI passed.');
