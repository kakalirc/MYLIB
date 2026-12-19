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
async function fixture({allowed=true,apiError=false,confirmManual=false}={}){
  const root=new Element('div'),calls=[],clipboard=[];
  const ctx={
    document:{body:new Element('body'),createElement:t=>new Element(t),createTextNode:t=>{let e=new Element('#text');e.textContent=t;return e;},getElementById:id=>id==='mylibBackupMonitor'?root:null},
    Node:Element,MutationObserver:class{observe(){}},isCurrentUserSuperuserAdmin:()=>allowed,
    sb:{rpc:async(name,args)=>{calls.push({name,args});if(name==='mylib_backup_monitor_confirm_cloud')return {data:true};return apiError?{error:{message:'failed'}}:{data:{server_now:'2026-12-13T04:00:00Z',monitor_since:'2026-12-13T00:00:00Z',reported_point_count:0,points:[],attempts:[]}};}},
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


// Retention installation is dated evidence, not a fabricated live heartbeat.
// The optional status command is read-only and invokes no Supabase RPC.
const retentionFixture=await fixture();
const retentionPanel=locate(retentionFixture.root,e=>e.tag==='section'&&e.textContent.includes('Automatic retention · 30 recovery points'));
assert(retentionPanel);
assert.match(retentionPanel.textContent,/Installation acceptance passed on 19 December 2026/);
assert.match(retentionPanel.textContent,/11:15 PM IST/);
assert.match(retentionPanel.textContent,/Permanent archive purge is disabled/);
assert.match(retentionPanel.textContent,/not a live retention heartbeat/);
assert.match(retentionPanel.textContent,/no longer guaranteed cloud protection/);
const statusCopy=locate(retentionPanel,e=>e.tag==='button'&&e.ownText==='Copy retention status commands');
await statusCopy.handlers.click();
assert.match(retentionFixture.clipboard[0],/Get-MYLIBAutomaticRetentionStatus\.ps1/);
assert(!retentionFixture.clipboard[0].includes('Install-MYLIBAutomaticRetention'));
assert.equal(retentionFixture.calls.length,1);
const historyTab=locate(retentionFixture.root,e=>e.tag==='button'&&e.ownText==='Recovery points');historyTab.handlers.click();
assert.match(retentionFixture.root.textContent,/historical evidence, not a live inventory/);
const cloudTab=locate(retentionFixture.root,e=>e.tag==='button'&&e.ownText==='Cloud verification');cloudTab.handlers.click();
assert.match(retentionFixture.root.textContent,/Historical cloud verification receipts/);
assert.match(retentionFixture.root.textContent,/Permanent archive purge is disabled/);
const guideTab=locate(retentionFixture.root,e=>e.tag==='button'&&e.ownText==='Recovery guide');guideTab.handlers.click();
assert.match(retentionFixture.root.textContent,/Recover an older quarantined point/);
assert.match(retentionFixture.root.textContent,/Recover-MYLIBRetiredPoint\.ps1 -List/);
assert.equal(retentionFixture.calls.length,1);
console.log('Retention policy, optional local status, historical cloud receipts and quarantined recovery instructions passed.');
