/* Superadmin monitoring of separate V5, manual and laptop SHA-256 evidence.
   No backup or restore actions here. */
(function () {
  'use strict';
  const TZ='Asia/Kolkata', HOUR=3600000, DAY=24*HOUR;
  const istDay=(d)=>new Date(new Date(d).valueOf()+330*60000).toISOString().slice(0,10);
  const at=(day,h)=>Date.parse(day+'T00:00:00+05:30')+h*HOUR;
  const n=(v)=>Number.isSafeInteger(Number(v))?Number(v).toLocaleString('en-IN'):'—';
  const bytes=(v)=>Number.isFinite(Number(v))?(Number(v)/1e6).toFixed(2)+' MB':'—';
  const fmt=(d)=>d?new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:TZ}).format(new Date(d)):'—';
  const pointsOf=m=>Array.isArray(m.points)?m.points:[];
  const attemptsOf=m=>Array.isArray(m.attempts)?m.attempts:[];
  const cloudReceipts=m=>Array.isArray(m.cloud_receipts)?m.cloud_receipts:[];
  const cloudAttempts=m=>Array.isArray(m.cloud_attempts)?m.cloud_attempts:[];
  const laptopReport=m=>{
    const h=m.cloud_laptop;
    if(!h)return {label:'Laptop cloud reporting not yet received',tone:'neutral'};
    const age=Date.parse(m.server_now)-Date.parse(h.observed_at);
    if(!Number.isFinite(age)||age>90*60000||age< -300000)return {label:'Laptop report stale — schedule unknown',tone:'warn'};
    return h.schedule_enabled?{label:h.task_state==='running'?'Cloud verification running':'Automatic verification enabled (laptop reported)',tone:'good'}:{label:'Automatic verification not reported enabled',tone:'warn'};
  };
  function cloudStatus(m,day){
    const receipt=cloudReceipts(m).find(r=>r.backup_day===day);
    const point=pointsOf(m).find(p=>p.backup_day===day);
    const attempt=cloudAttempts(m).find(a=>a.expected_day===day);
    if(receipt&&attempt?.state==='failed'&&Date.parse(attempt.checked_at)>Date.parse(receipt.verified_at))
      return {label:'Previously verified — latest check failed',tone:'bad',receipt};
    if(receipt)return {label:receipt.mode==='acceptance'?'Cloud verified (laptop test)':'Cloud verified (automatic)',tone:'good',receipt};
    if(point?.cloud_verified_at)return {label:'Cloud verified (manual)',tone:'good'};
    if(attempt?.state==='failed')return {label:'Cloud check failed — retry pending',tone:'bad'};
    if(attempt?.state==='waiting_for_backup')return {label:'Cloud check waiting for backup',tone:'warn'};
    if(point)return {label:'Local verified — cloud unconfirmed',tone:'warn'};
    return {label:'No cloud verification reported',tone:'neutral'};
  }
  function dayStatus(m,day) {
    const now=Date.parse(m.server_now),today=istDay(now);
    const point=pointsOf(m).find(p=>p.backup_day===day);
    if(point)return {...cloudStatus(m,day),point};
    const attempts=attemptsOf(m).filter(a=>a.backup_day===day);
    if(attempts.some(a=>a.state==='running'&&a.started_at&&now-Date.parse(a.started_at)<2*HOUR))
      return {label:'Running',tone:'warn'};
    if(day<today)return {label:'Missed or unreported',tone:'bad'};
    if(attempts.some(a=>a.state==='running'))return {label:'Interrupted or unreported',tone:'bad'};
    if(attempts.some(a=>a.state==='failed'))return {label:'Failed — retry pending',tone:'bad'};
    if(now<at(day,11))return {label:'Scheduled for 11 AM',tone:'neutral'};
    if(now<at(day,13))return {label:'Due — waiting for laptop report',tone:'warn'};
    return {label:'Overdue — no successful report',tone:'bad'};
  }
  function summary(m){
    const now=Date.parse(m.server_now),today=istDay(now);
    const nextDay=istDay(now+DAY);
    const latest=pointsOf(m)[0]||null;
    const status=dayStatus(m,today);
    const next=[11,14,17,20].map(h=>at(today,h)).find(t=>t>now);
    return {today,latest,status,next:latest?.backup_day===today?at(nextDay,11):(next||at(nextDay,11))};
  }
  function receipt(raw){
    let x;try{x=JSON.parse(raw)}catch{throw new Error('Paste the JSON verification result only.')}
    if(x?.cloudBackup!=='verified'||typeof x.day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x.day)||
       !['tables','rows','files','storageBytes'].every(k=>Number.isSafeInteger(x[k])&&x[k]>=0))
      throw new Error('The offline cloud verification result is invalid.');
    return {p_day:x.day,p_tables:x.tables,p_rows:x.rows,p_files:x.files,p_storage_bytes:x.storageBytes};
  }
  function maintenanceHealth(m){
    const h=m.maintenance;
    if(!h||!h.payload)return {label:'Maintenance report not received',tone:'neutral'};
    const age=Date.parse(m.server_now)-Date.parse(h.observed_at);
    if(!Number.isFinite(age)||age>90*60000||age< -300000)return {label:'Laptop maintenance report stale — not a backup failure',tone:'warn'};
    return {label:'Laptop maintenance report current',tone:'good'};
  }
  function diskHealth(p){
    if(!p||!Number.isFinite(p.diskFreeBytes))return {label:'D: free space unknown',tone:'neutral'};
    if(p.diskFreeBytes<20*1073741824)return {label:'Critical D: space — investigate',tone:'bad'};
    if(p.diskFreeBytes<50*1073741824)return {label:'Low D: space',tone:'warn'};
    return {label:'D: space healthy (last observation)',tone:'good'};
  }
  if(typeof module!=='undefined'&&module.exports){module.exports={dayStatus,summary,receipt,cloudStatus,laptopReport,maintenanceHealth,diskHealth};return;}
  const el=(tag,text,attrs={})=>{
    const x=document.createElement(tag);
    if(text!==undefined&&text!==null)x.textContent=String(text);
    for(const [k,v] of Object.entries(attrs))x.setAttribute(k,v);
    return x;
  };
  const tones={good:'var(--forest)',bad:'var(--brick)',warn:'#916018',neutral:'var(--muted)'};
  const badge=(s)=>el('strong',s.label,{style:'color:'+tones[s.tone]+';font-size:0.92em;'});
  let mounted=null;
  const eligible=()=>typeof isCurrentUserSuperuserAdmin==='function'&&isCurrentUserSuperuserAdmin()&&typeof sb!=='undefined'&&sb;
  function button(label,onClick,cls='btn-small'){
    const b=el('button',label,{type:'button',class:cls});b.addEventListener('click',onClick);return b;
  }
  async function rpc(name,args={}){
    if(!eligible())throw new Error('Superadmin access required.');
    const {data,error}=await sb.rpc(name,args);
    if(error)throw new Error('The backup monitoring request was not accepted.');
    return data;
  }
  function table(headers,rows){
    const wrap=el('div',null,{style:'overflow-x:auto;margin-top:10px;'});
    const t=el('table',null,{style:'width:100%;min-width:620px;border-collapse:collapse;font-size:0.92em;'});
    const h=el('thead'),hr=el('tr');for(const val of headers)hr.append(el('th',val,{scope:'col',style:'text-align:left;padding:9px 8px;border-bottom:1px solid var(--line);white-space:nowrap;'}));
    h.append(hr);t.append(h);const body=el('tbody');
    for(const row of rows){
      const tr=el('tr');
      for(const val of row){const td=el('td',null,{style:'padding:9px 8px;border-bottom:1px solid var(--line);'});td.append(val instanceof Node?val:document.createTextNode(String(val)));tr.append(td);}
      body.append(tr);
    }
    t.append(body);wrap.append(t);return wrap;
  }
  function cloudLink(m){
    let href='https://onedrive.live.com/';
    try{const url=new URL(m.cloud_folder_url);if(url.protocol==='https:'&&url.hostname==='onedrive.live.com'&&!url.username&&!url.password)href=url.href;}catch{}
    return el('a',href==='https://onedrive.live.com/'?'Open OneDrive':'Open encrypted backup folder in OneDrive',{href,target:'_blank',rel:'noopener noreferrer',style:'color:var(--forest);font-weight:600;'});
  }
  function mount(root){
    if(!eligible()||root.dataset.backupMonitorMounted)return;
    root.dataset.backupMonitorMounted='1';
    let selected='Overview',model=null,loading=false;
    const nav=el('div',null,{class:'row-form',role:'tablist','aria-label':'Backup monitoring views',style:'margin:10px 0;gap:6px;flex-wrap:wrap;'});
    const body=el('div',null,{role:'tabpanel','aria-label':'Backup monitoring details'});
    const status=el('div','Loading backup history…',{class:'hint',role:'status','aria-live':'polite'});
    const refresh=button('Refresh status',()=>load());
    const tb={};
    for(const label of ['Overview','Recovery points','Attempts','Cloud verification','Archive & retention','Recovery tests','Recovery guide']){
      const b=button(label,()=>{selected=label;render();});b.setAttribute('role','tab');tb[label]=b;nav.append(b);
    }
    nav.append(refresh);root.replaceChildren(nav,status,body);
    function updateNav(){
      for(const [label,b] of Object.entries(tb)){b.setAttribute('aria-selected',String(label===selected));b.className=label===selected?'btn-primary':'btn-small';}
    }
    function overview(){
      const s=summary(model),p=s.latest;
      const top=el('div',null,{style:'display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:12px;'});
      top.append(el('h3','Today · '+s.today,{style:'margin:0;'}),badge(s.status));body.append(top);
      const grid=el('div',null,{style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;margin:10px 0;'});
      for(const [label,value] of [
        ['Latest recovery date',p?.backup_day||'Not reported yet'],['Database tables',p?n(p.table_count):'—'],
        ['Database records',p?n(p.row_count):'—'],['Storage files',p?n(p.file_count):'—'],
        ['Downloaded / reused',p?n(p.downloaded_count)+' / '+n(p.reused_count):'—'],
        ['Storage downloaded',p?bytes(p.downloaded_bytes):'—'],
        ['Historical recovery reports',n(model.reported_point_count)],['Next scheduled attempt',fmt(s.next)]
      ]){
        const item=el('div',null,{style:'border:1px solid var(--line);border-radius:8px;padding:10px;'});
        item.append(el('div',label,{class:'hint',style:'margin:0 0 4px;'}),el('strong',value,{style:'overflow-wrap:anywhere;'}));grid.append(item);
      }
      body.append(grid);
      if(p)body.append(el('div','Latest point: '+dayStatus(model,p.backup_day).label+(p.cloud_verified_at?' · confirmed '+fmt(p.cloud_verified_at):''),{class:'hint'}));
      const lastCloud=cloudReceipts(model)[0],lastManual=pointsOf(model).find(x=>x.cloud_verified_at);
      body.append(el('div',lastCloud?'Latest laptop SHA-256 receipt: '+lastCloud.backup_day+' · '+fmt(lastCloud.verified_at):lastManual?'Latest manual cloud receipt: '+lastManual.backup_day+' · '+fmt(lastManual.cloud_verified_at):'No independently verified cloud receipt reported yet.',{class:'hint'}));
      const line=el('div',null,{style:'margin:10px 0;'});line.append(badge(laptopReport(model)));body.append(line);
      body.append(el('div','V5: 11 AM IST daily; retries 2 PM, 5 PM, 8 PM and eligible login. Cloud verification: 11:45 AM, 2:45 PM, 5:45 PM, 8:45 PM, 10:15 PM and login when enabled on the laptop.',{class:'hint'}),cloudLink(model));
      body.append(maintenanceNotice());
      const maintenance=model.maintenance?.payload;
      if(maintenance){
        const count=maintenance.archiveCount==null?'Archive count unknown':n(maintenance.archiveCount)+' archived points';
        const space=maintenance.diskFreeBytes==null?'D: space unknown':(maintenance.diskFreeBytes/1073741824).toFixed(2)+' GiB free on D:';
        body.append(el('div',count+' · '+space,{class:'hint'}),badge(diskHealth(maintenance)));
      }
      body.append(button('View archive & retention',()=>{selected='Archive & retention';render();}),button('View recovery tests',()=>{selected='Recovery tests';render();}));
      const form=el('details',null,{style:'border:1px solid var(--line);border-radius:8px;margin-top:14px;padding:12px;'});
      form.append(el('summary','Advanced / Manual Recovery Tools (no daily action required)',{style:'cursor:pointer;font-weight:600;color:var(--forest);'}));
      form.append(el('p','No daily action is required here. The scheduled laptop backup, independent OneDrive verification and dashboard reporting run automatically when enabled and the laptop is available. Use this fallback only for an independent manual check or to record verification when automatic verification is unavailable.',{class:'hint',style:'margin:10px 0;line-height:1.5;'}));
      form.append(el('h3','How to record a manual cloud verification',{style:'font-size:1em;margin:14px 0 6px;'}));
      const steps=el('ol',null,{style:'padding-left:22px;line-height:1.6;margin:8px 0;'});
      const step=(text)=>{const li=el('li',text,{style:'margin-bottom:8px;'});steps.append(li);return li;};
      const download=step('After the latest backup has completed and synced, open OneDrive in your web browser. Download the entire MYLIB-Encrypted-Backups-Verified folder, not a copy from the locally synced folder.');
      const linkWrap=el('div',null,{style:'margin-top:4px;'});linkWrap.append(cloudLink(model));download.append(linkWrap);
      step('Extract the downloaded ZIP outside all OneDrive folders, for example to C:\\MYLIBCLOUDVERIFIED. Check that this folder directly contains the encrypted .enc files. Use the actual extracted folder path if it differs.');
      const commands=step('Open a fresh Windows PowerShell window on the backup laptop. Use the reviewed scripts from OneDrive / MYLIB-Recovery-Kit (check against your trusted recovery kit). Node.js 22 or newer is required. Run the commands below, adjusting the OneDrive or extracted folder path if needed.');
      const command=[
        '$oneDriveRoot = if ($env:OneDriveConsumer) { $env:OneDriveConsumer } else { $env:OneDrive }',
        'Set-Location -LiteralPath (Join-Path $oneDriveRoot "MYLIB-Recovery-Kit") -ErrorAction Stop',
        'Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned',
        'Get-ChildItem -Filter *.ps1 | Unblock-File',
        '.\\Verify-MYLIBCloudBackup.ps1 -CloudFolder "C:\\MYLIBCLOUDVERIFIED" -OneDriveRoot $oneDriveRoot'
      ].join('\n');
      const pre=el('pre',command,{style:'white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;margin:8px 0;padding:10px;border:1px solid var(--line);border-radius:6px;font-size:0.88em;line-height:1.5;'});
      const feedback=el('span','',{class:'hint',role:'status','aria-live':'polite',style:'margin-left:8px;'});
      const copy=button('Copy verification commands',async()=>{
        try{await navigator.clipboard.writeText(command);feedback.textContent='Copied to clipboard.';}
        catch{feedback.textContent='Select and copy the commands manually.';}
      });
      commands.append(pre,copy,feedback);
      step('When prompted, type CLOUDDOWNLOAD to confirm the independent web download. Enter your original 64-character MY LIB recovery key only at the secure PowerShell prompt, not on this page.');
      step('Wait for a successful JSON result with "cloudBackup":"verified". The script checks the latest local recovery point against the downloaded encrypted files. If verification fails, do not record a receipt; check the download and retry.');
      step('Copy only the successful JSON result (including the opening and closing braces) from PowerShell, paste it below, then select Record verification and confirm.');
      form.append(steps,el('p','This records manual confirmation for the verified recovery date only. It is not an automatic SHA-256 receipt, a database restore, or permission to delete backups. Never paste your recovery key, passwords or file contents here.',{class:'hint',style:'margin:10px 0;line-height:1.5;'}));
      const input=el('textarea',null,{'aria-label':'Offline verification JSON',placeholder:'{"cloudBackup":"verified","day":"YYYY-MM-DD",…}',rows:'3',style:'display:block;width:100%;box-sizing:border-box;margin:8px 0;'});
      const msg=el('div',null,{class:'hint',role:'status','aria-live':'polite'});
      const submit=button('Record verification',async()=>{
        try{
          const payload=receipt(input.value);
          if(!window.confirm('Confirm that this receipt came from an independent OneDrive web download and offline recovery verification. No database restore will run.'))return;
          submit.disabled=true;const result=await rpc('mylib_backup_monitor_confirm_cloud',payload);
          if(result!==true)throw new Error('Verification could not be recorded.');
          input.value='';await load();
        }catch(e){msg.textContent=e.message;msg.style.color='var(--brick)';}finally{submit.disabled=false;}
      });
      form.append(input,submit,msg);body.append(form);
    }
    function history(){
      const s=summary(model),start=istDay(model.monitor_since);
      const rows=[];if(model.reported_point_count>90)body.append(el('div','Showing latest 90 reported recovery points.',{class:'hint'}));
      const seen=new Set();
      // Reported dates plus missing days since monitoring began (last 30 days).
      for(let i=0;i<30;i++){
        const day=istDay(Date.parse(model.server_now)-i*DAY);
        if(day<start)break;
        seen.add(day);const x=dayStatus(model,day),p=x.point;
        rows.push([day,p?.kind||'—',p?n(p.table_count)+' / '+n(p.row_count):'—',p?n(p.file_count):'—',p?n(p.downloaded_count)+' / '+n(p.reused_count):'—',p?bytes(p.downloaded_bytes):'—',badge(x)]);
      }
      for(const p of pointsOf(model))if(!seen.has(p.backup_day))rows.push([p.backup_day,p.kind,n(p.table_count)+' / '+n(p.row_count),n(p.file_count),n(p.downloaded_count)+' / '+n(p.reused_count),bytes(p.downloaded_bytes),badge(dayStatus(model,p.backup_day))]);
      body.append(table(['Date (IST)','Type','Tables / rows','Files','Downloaded / reused','Storage transfer','Status'],rows));
      body.append(el('div','Reported history is historical evidence, not a live inventory. Older points may have moved to the local quarantine. An absent report may mean the laptop was off or disconnected.',{class:'hint'}));
    }
    function attempts(){
      const errors={backup_failed:'Backup operation failed',local_preflight:'Local backup preflight failed',onedrive_unavailable:'OneDrive unavailable',runner_failed:'Windows runner failed'};
      const rows=attemptsOf(model).map(a=>{
        const stale=a.state==='running'&&Date.parse(model.server_now)-Date.parse(a.started_at)>=2*HOUR;
        const s=a.state==='local_verified'?{label:'Local verified',tone:'good'}:a.state==='failed'?{label:'Failed',tone:'bad'}:{label:stale?'Interrupted or unreported':'Running',tone:stale?'bad':'warn'};
        return [a.backup_day,fmt(a.started_at),fmt(a.finished_at),badge(s),errors[a.error_code]||'—'];
      });
      if(!rows.length)body.append(el('div','No automated attempts have been reported yet. Existing recovery points can be imported by the laptop update.',{class:'hint'}));
      else body.append(table(['Backup date','Started (IST)','Finished (IST)','Result','Diagnostic category'],rows));
    }
    function cloudVerification(){
      const observed=model.cloud_laptop,status=laptopReport(model),receipts=cloudReceipts(model),attempts=cloudAttempts(model),today=summary(model).today;
      const top=el('div',null,{style:'display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;'});
      top.append(el('h3','Today · '+today,{style:'margin:0;'}),badge(cloudStatus(model,today)));body.append(top);
      const line=el('div',null,{style:'margin:10px 0;'});line.append(badge(status));body.append(line);
      body.append(el('div',observed?'Last laptop observation: '+fmt(observed.observed_at):'Awaiting the first report from the laptop reporting task.',{class:'hint'}));
      body.append(el('div','Reports are submitted by the authorized backup laptop. SHA-256 means the laptop read and matched all required encrypted files in OneDrive; it is not continuous provider-side monitoring or a restore test. Older points may subsequently be retired to the verified local quarantine; these receipts are historical evidence, not a current cloud inventory. Permanent archive purge is disabled.',{class:'hint'}));
      body.append(el('h3','Historical cloud verification receipts',{style:'font-size:1em;margin:14px 0 4px;'}));
      if(receipts.length)body.append(table(['Recovery date (IST)','Verified (IST)','Source','Encrypted files','Encrypted bytes'],receipts.map(r=>[r.backup_day,fmt(r.verified_at),r.mode==='acceptance'?'Unattended test':'Scheduled verification',n(r.encrypted_file_count),bytes(r.encrypted_bytes)])));
      else body.append(el('div','No laptop SHA-256 receipts received yet. Optional manual verification is under Advanced / Manual Recovery Tools on Overview.',{class:'hint'}));
      body.append(el('h3','Observed verification attempts',{style:'font-size:1em;margin:14px 0 4px;'}));
      const reason={sha256_match:'Complete SHA-256 match',same_day_receipt:'Reused today’s verified receipt',v5_running:'V5 backup still running',no_current_recovery_point:'No current recovery point',preflight:'Verifier preflight failed',backup_task_unavailable:'V5 task unavailable',configuration_or_authorization:'Configuration / authorization unconfirmed',local_or_cloud_integrity_unconfirmed:'Local or cloud integrity unconfirmed'};
      const labels={verified:{label:'Verified',tone:'good'},already_verified:{label:'Already verified',tone:'good'},waiting_for_backup:{label:'Waiting for backup',tone:'warn'},failed:{label:'Failed',tone:'bad'}};
      if(attempts.length)body.append(table(['Expected date','Checked (IST)','Mode','Result','Diagnostic'],attempts.map(a=>[a.expected_day,fmt(a.checked_at),a.mode==='acceptance'?'Acceptance':'Scheduled',badge(labels[a.state]||{label:'Unknown',tone:'neutral'}),reason[a.reason]||'—'])));
      else body.append(el('div','No verification attempts reported yet.',{class:'hint'}));
      body.append(el('div','This history contains observed laptop reports, not every unobserved attempt. If the laptop is offline, reporting may be delayed.',{class:'hint'}),cloudLink(model));
    }
    function maintenanceNotice(){
      const health=maintenanceHealth(model);
      const line=el('div',null,{style:'margin:8px 0;'});line.append(badge(health));
      if(model.maintenance?.reported_at)line.append(el('div','Last laptop maintenance report: '+fmt(model.maintenance.reported_at)+' IST',{class:'hint'}));
      return line;
    }
    function archiveRetention(){
      const m=model.maintenance?.payload;
      body.append(el('h3','Archive & retention'),maintenanceNotice());
      body.append(el('p','30 successful recovery points are the active-history target, not a hard limit. Retention is normally scheduled daily at 11:15 PM IST. Older points are quarantined locally only after retention safety checks. Permanent automatic archive purge is disabled by the installed policy; this tab cannot delete, retire or restore files.',{class:'hint'}));
      if(!m){body.append(el('p','No maintenance report received. Install the dashboard reporting update on the backup laptop; no backup reinstall or new recovery drill is required.'));return;}
      const fresh=maintenanceHealth(model).tone==='good';
      if(!fresh)body.append(el('p','The values below are last reported, not live. Do not make cleanup decisions from a stale report.',{style:'color:#916018'}));
      const gb=v=>v==null?'Unknown':(v/1073741824).toFixed(2)+' GiB';
      const range=(c,f,l)=>c==null?'Unknown':c===0?'None':f===l?f:f+' – '+l;
      const yn=v=>v===null||v===undefined?'Unknown':v?'Yes':'No';
      const states={ok:'Inventory observed',busy:'Maintenance busy — inventory not checked',unavailable:'Inventory incomplete or unavailable'};
      const paths={private_directory_ok:'Private directory exists (permissions checked)',missing:'Archive directory missing',needs_review:'Directory or permissions need review',drive_unavailable:'D: unavailable or not fixed NTFS',unknown:'Unknown'};
      const rs={not_reported:'No run reported',needs_review:'Unrecognized status — investigate',acceptance_passed:'Installation acceptance passed',waiting_for_maintenance_lock:'Waiting for maintenance lock',interrupted_retirement_review_required:'Interrupted retirement — review required',waiting_for_onedrive_sync:'Waiting for OneDrive sync confirmation',below_retention_threshold:'Below retention threshold — no retirement needed',waiting_for_current_backup:'Waiting for current backup',waiting_for_current_cloud_verification:'Waiting for cloud verification',archived_local_cloud_sync_pending:'Archived locally; cloud sync confirmation pending',retention_stopped_safely:'Retention stopped safely — investigate'};
      const disk=diskHealth(m);
      const cards=el('div',null,{style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:8px;margin:12px 0;'});
      for(const [label,value] of [
        ['Active recovery manifests',m.activeCount==null?'Unknown':n(m.activeCount)],
        ['Archived recovery manifests',m.archiveCount==null?'Unknown':n(m.archiveCount)],
        ['Encrypted archive size',gb(m.archiveBytes)],['D: available space',gb(m.diskFreeBytes)],['D: total capacity',gb(m.diskTotalBytes)],
        ['D: space not available to user',m.diskTotalBytes==null||m.diskFreeBytes==null?'Unknown':gb(m.diskTotalBytes-m.diskFreeBytes)]
      ]){
        const item=el('div',null,{style:'border:1px solid var(--line);border-radius:8px;padding:10px;'});
        item.append(el('div',label,{class:'hint'}),el('strong',value));cards.append(item);
      }
      body.append(cards,badge(disk));
      if(m.archiveHealth!=='private_directory_ok')body.append(el('p','Archive directory health needs attention: '+(paths[m.archiveHealth]||'Unknown'),{style:'color:var(--brick)'}));
      if(m.retentionEnabled!==true)body.append(el('p','Automatic retention is disabled or could not be confirmed from the report.',{style:'color:#916018'}));
      if(m.diskFreeBytes!=null&&m.diskTotalBytes>0){
        const meter=el('progress',null,{value:String(m.diskTotalBytes-m.diskFreeBytes),max:String(m.diskTotalBytes),'aria-label':'D drive space not available to current user',style:'width:100%;height:16px;margin:6px 0;'});body.append(meter);
      }
      body.append(el('p','Low space warning: below 50 GiB; critical: below 20 GiB. Inventory counts are encrypted manifest filenames observed on the laptop, not proof that each manifest is restorable. D: archive contents are not guaranteed to be in OneDrive.',{class:'hint'}));
      body.append(table(['Check','Last reported value'],[
        ['Inventory',states[m.inventoryState]||'Unknown'],['Active date range',range(m.activeCount,m.activeFirst,m.activeLast)],['Archived date range',range(m.archiveCount,m.archiveFirst,m.archiveLast)],
        ['Archive health',paths[m.archiveHealth]||'Unknown'],['Automatic retention configured and scheduled',yn(m.retentionEnabled)],['Retention task',m.retentionTask||'Unknown'],
        ['Last retention result',rs[m.retentionState]||'Unknown'],['Last retirement check (IST)',fmt(m.retentionCheckedAt)],['Retirement journal pending',yn(m.retirementPending)],['Archive cleanup journal pending',yn(m.cleanupPending)],
        ['Permanent automatic purge','Disabled by policy; no app deletion control']
      ]));
      if(m.archiveHealth==='missing'||m.archiveHealth==='needs_review'||m.retirementPending===true||m.cleanupPending===true)body.append(el('p','Do not recreate, move or delete archive files manually. Use the recovery toolkit’s Repair-MYLIBArchive.ps1 / Get-MYLIBArchiveStatus.ps1 on the backup laptop and investigate any pending journal before making changes.',{style:'color:var(--brick);font-weight:600'}));
      const tip=el('details',null,{style:'margin-top:14px;'});
      tip.append(el('summary','How to manage older archives safely',{style:'cursor:pointer;font-weight:600;'}),el('p','On the backup laptop run Get-MYLIBArchiveStatus.ps1 from the archive-management toolkit. If space is low, use Manage-MYLIBArchive.ps1 only after reviewing its dependency-aware preview and explicit confirmation. Never delete D:\\MYLIB-Encrypted-Retired-Recovery-Points-v2 directly. If the directory disappears, run Repair-MYLIBArchive.ps1, which will refuse to recreate a potentially lost archive. The app does not perform these operations.'));
      body.append(tip);
    }
    function recoveryTests(){
      const m=model.maintenance?.payload;
      body.append(el('h3','Recovery tests'),maintenanceNotice());
      body.append(el('p','Historical test evidence from the backup laptop. You do not need to run these tests every day. A successful historical drill does not mean every subsequent backup has been restored.',{class:'hint'}));
      if(!m){body.append(el('p','No recovery-test receipts have been reported by the updated laptop reporter.'));return;}
      const labels={passed:{label:'Passed',tone:'good'},failed:{label:'Failed',tone:'bad'},review:{label:'Review required',tone:'warn'},running:{label:'Running',tone:'warn'},not_reported:{label:'Not reported',tone:'neutral'}};
      const definitions=[
        ['data','Independent recovery key & data','Decryption, exported rows, file bytes and metadata; not original typed schema or Auth.'],
        ['schema','Encrypted schema copy','Cloud copy verification; not SQL execution by itself.'],
        ['typed','Typed relational recovery','Original typed tables, schema, constraints and representative role-policy checks; no real Auth/Storage service.'],
        ['service','Combined local Supabase services','Actual backup data, local Auth, Data API and Storage bytes. Temporary test passwords; original Auth credentials and Storage ownership/timestamps not restored.'],
        ['app','Representative application browser','Selected application role workflows in isolated Docker; not full application coverage.'],
        ['archiveTest','Archive management safety test','Synthetic Windows archive inventory/cleanup check; not real retirement or deletion.']
      ];
      body.append(table(['Recovery test','Backup / capture date','Last checked (IST)','Result','Scope and limitations'],definitions.map(([k,title,scope])=>[title,m[k+'Day']||'—',fmt(m[k+'CheckedAt']),badge(labels[m[k+'State']]||labels.not_reported),scope])));
      body.append(el('p','A current archive path check is shown in Archive & retention. The repair utility does not persist a repair receipt, so no historical repair success is inferred. Keep the original recovery key and recovery toolkit available independently of the app.',{class:'hint'}));
    }
    function recoveryGuide(){
      const section=(title,content)=>{
        const card=el('section',null,{style:'border:1px solid var(--line);border-radius:8px;padding:14px;margin:12px 0;'});
        card.append(el('h3',title,{style:'margin:0 0 8px;font-size:1.05em;'}),...content);body.append(card);
      };
      const para=(value)=>el('p',value,{style:'margin:8px 0;line-height:1.5;'});
      const cmd=(value)=>{
        const wrap=el('div',null,{style:'margin:10px 0;'});
        const pre=el('pre',value,{style:'white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;margin:0 0 6px;padding:10px;border:1px solid var(--line);border-radius:6px;font-size:0.88em;line-height:1.5;'});
        const feedback=el('span','',{class:'hint',role:'status','aria-live':'polite',style:'margin-left:8px;'});
        const copy=button('Copy command',async()=>{
          try{await navigator.clipboard.writeText(value);feedback.textContent='Copied to clipboard.';}
          catch{feedback.textContent='Select and copy the command manually.';}
        });
        wrap.append(pre,copy,feedback);return wrap;
      };
      const warning=el('div',null,{style:'border-left:4px solid var(--brick);padding:10px 12px;margin:10px 0;'});
      warning.append(el('strong','Recovery instructions only — no restore is triggered here.'),para('Restoring will replace application data with a selected snapshot. Test in an isolated environment first; restore production only for an approved actual incident. Keep a copy of this guide outside MY LIB in case the app is unavailable.'));
      body.append(warning);
      const places=el('dl',null,{style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin:8px 0;'});
      for(const [label,value] of [
        ['Encrypted backups','OneDrive / MYLIB-Encrypted-Backups-Verified'],
        ['Recovery scripts','OneDrive / MYLIB-Recovery-Kit (use the reviewed current version)'],
        ['Retired local archives','D:\\MYLIB-Encrypted-Retired-Recovery-Points-v2 (not cloud-protected)'],
        ['Original recovery key','Your separately secured recovery copies (e.g. Personal Vault and an independent offline copy)'],
        ['Recovery key ID','Recovery-Key-ID.txt in the recovery kit; a fingerprint, not a decryption key']
      ]){const block=el('div');block.append(el('dt',label,{style:'font-weight:600;'}),el('dd',value,{style:'margin:4px 0;overflow-wrap:anywhere;'}));places.append(block);}
      section('1. Locate the backup and recovery kit',[
        places,para('Keep the entire encrypted backup folder. Recovery points can share encrypted files. Never put the key or passwords in the ordinary backup folder, this guide, GitHub or chat.'),
        cloudLink(model||{}),
        para('If you cannot access the app, open OneDrive directly. The recovery kit contains README-Windows.md and the scripts; compare them against your trusted copy or private GitHub recovery repository before executing.')
      ]);
      section('2. Prepare a safe recovery file',[
        para('On Windows, install Node.js 22 or newer if needed. Fully sync the original OneDrive backup folder and obtain the reviewed recovery kit. Open PowerShell in the extracted kit directory; the following examples assume C:\\MYLIBBACKUP5 and D:\\OneDrive. Change these paths if your laptop uses different locations.'),
        cmd('cd C:\\MYLIBBACKUP5'),
        para('List the recovery dates. Enter the original recovery key only at the secure PowerShell prompt. Choose a date before the data-loss incident.'),
        cmd('.\\Recover-MYLIBBackup.ps1 -List -OneDriveRoot "D:\\OneDrive"'),
        para('Create a private output directory outside OneDrive on a secured device.'),
        cmd('New-Item -ItemType Directory -Path C:\\SecureRecovery -Force'),
        para('Enter the selected date when prompted (YYYY-MM-DD). This generates a complete, uniquely named recovery package; no production connection or restore occurs.'),
        cmd('$date = Read-Host "Recovery date (YYYY-MM-DD)"\n$out = "C:\\SecureRecovery\\MYLIB-recovered-$date-$(Get-Date -Format yyyyMMdd-HHmmss).json.gz"\n.\\Recover-MYLIBBackup.ps1 -Date $date -Output $out -OneDriveRoot "D:\\OneDrive"'),
        para('The resulting .json.gz is compressed, not encrypted. It contains confidential data. Do not email it or save it in a synced or shared folder. If verification fails, stop and check the original key, sync completeness and available disk space. Never delete encrypted dependencies or disable antivirus.')
      ]);
      section('Recover an older quarantined point (if needed)',[
        para('Older points that have been retired from the active OneDrive history are preserved in the encrypted local quarantine on D:. Use the original backup laptop and recovery key to list or verify those points. No production connection or restore occurs.'),
        cmd('cd C:\\MYLIBCLOUD13\n.\\Recover-MYLIBRetiredPoint.ps1 -List'),
        cmd('.\\Recover-MYLIBRetiredPoint.ps1 -Date YYYY-MM-DD'),
        para('To export a selected retired date for offline recovery, first create a private output directory outside OneDrive. Replace the example date with the selected date. The output is sensitive plaintext compressed as .json.gz; keep it private and do not import to production during a drill.'),
        cmd('$date = Read-Host "Retired recovery date (YYYY-MM-DD)"\n$out = "C:\\SecureRecovery\\MYLIB-retired-$date-$(Get-Date -Format yyyyMMdd-HHmmss).json.gz"\n.\\Recover-MYLIBRetiredPoint.ps1 -Date $date -Output $out')
      ]);
      section('3. Validate and restore only when necessary',[
        para('Have an authorized administrator prepare an isolated MY LIB environment with matching schema, Auth identities and Storage configuration. Verify the target before starting.'),
        para('In the isolated app, go to Superadmin → Full Database & Storage Backup / Recovery. Unlock the section, select the recovered .json.gz file, type RESTORE FULL BACKUP, and run the restore. Check both database and Storage results, logins, representative records and files.'),
        para('For a real production incident, preserve the current state if possible, pause affected application writes, obtain explicit authorization and repeat the validated procedure against the correct production target. A successful offline integrity check is not an end-to-end recovery test.')
      ]);
      section('4. If you replace the laptop',[
        para('Disable the scheduled MYLIB Daily Backup and MYLIB Automatic Retention tasks on the old laptop if possible; allow OneDrive to finish syncing. Only one laptop should write or retire backups. Copy the separate encrypted D: quarantine to a trusted disk if older points are needed; OneDrive does not protect that local archive. If the old laptop is stolen, revoke its dedicated backup credentials.'),
        para('Sign in to the same OneDrive account, fully sync the folders and install Node.js 22 or newer. Use the original recovery key to verify existing history. Follow README-Windows.md to run setup again, verify the independent OneDrive test and reconfigure the dedicated backup identity. Do not generate a new key. Windows-protected credentials are not portable. Check that a new backup is reported in the Overview tab.')
      ]);
      section('5. If the entire Supabase project is unavailable',[
        para('The recovery package includes public-table data and Storage objects, not a complete database schema, Supabase Auth passwords, excluded secrets or all project configuration. Recover the application source, matching migration files, corresponding Auth identities and secure configuration separately. Coordinate a full rebuild with a developer before importing data.'),
        para('Automatic cloud verification is a laptop add-on; check its current reporting status in the Cloud verification tab. The locally installed retention policy keeps 30 successful recovery points when all checks pass. Older archives require the separate local quarantine and original recovery key. Permanent archive purge remains disabled. Check Archive & retention for D: warnings, pending journals and the last reported inventory. If the archive directory is missing, use Repair-MYLIBArchive.ps1 from the recovery toolkit; do not recreate or delete it manually. Recovery tests shows historical evidence and scope. Keep recovery instructions available independently of the live app.')
      ]);
    }
    function render(){
      updateNav();body.replaceChildren();if(!eligible())return;
      // Static emergency instructions remain available when the monitoring API is down.
      if(selected==='Recovery guide'){recoveryGuide();return;}
      if(!model)return;
      if(selected==='Overview')overview();else if(selected==='Recovery points')history();else if(selected==='Cloud verification')cloudVerification();else if(selected==='Archive & retention')archiveRetention();else if(selected==='Recovery tests')recoveryTests();else attempts();
    }
    async function load(){
      if(loading||!root.isConnected||!eligible())return;
      loading=true;refresh.disabled=true;status.textContent='Refreshing backup status…';status.style.color='';
      try{
        const data=await rpc('mylib_backup_monitor_view');
        if(!root.isConnected||!eligible())return;
        if(!data||!data.server_now||!Array.isArray(data.points)||!Array.isArray(data.attempts))throw new Error('Invalid monitoring response.');
        model=data;status.textContent='Last checked '+fmt(data.server_now)+' IST';render();
      }catch(e){
        model=null;render();status.textContent='Backup monitoring unavailable. Refresh status to retry; the recovery guide is still available.';status.style.color='var(--brick)';
      }finally{loading=false;refresh.disabled=false;}
    }
    updateNav();load();
  }
  function scan(){const root=document.getElementById('mylibBackupMonitor');if(root!==mounted){mounted=root;if(root)mount(root);}}
  if(document.body){new MutationObserver(scan).observe(document.body,{childList:true,subtree:true});scan();}
  else document.addEventListener('DOMContentLoaded',()=>{new MutationObserver(scan).observe(document.body,{childList:true,subtree:true});scan();},{once:true});
})();


