/* Read-only Superadmin monitoring; only explicit offline verification receipts
   may mark a reported point cloud-verified. No backup or restore actions here. */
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
  function dayStatus(m,day) {
    const now=Date.parse(m.server_now),today=istDay(now);
    const point=pointsOf(m).find(p=>p.backup_day===day);
    if(point)return {label:point.cloud_verified_at?'Cloud verified (manual)':'Local verified — cloud unconfirmed',tone:point.cloud_verified_at?'good':'warn',point};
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
  if(typeof module!=='undefined'&&module.exports){module.exports={dayStatus,summary,receipt};return;}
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
    return el('a','Open encrypted backup folder in OneDrive',{href,target:'_blank',rel:'noopener noreferrer',style:'color:var(--forest);font-weight:600;'});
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
    for(const label of ['Overview','Recovery points','Attempts']){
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
        ['Reported recovery points',n(model.reported_point_count)],['Next scheduled attempt',fmt(s.next)]
      ]){
        const item=el('div',null,{style:'border:1px solid var(--line);border-radius:8px;padding:10px;'});
        item.append(el('div',label,{class:'hint',style:'margin:0 0 4px;'}),el('strong',value,{style:'overflow-wrap:anywhere;'}));grid.append(item);
      }
      body.append(grid);
      if(p)body.append(el('div','Latest point: '+dayStatus(model,p.backup_day).label+(p.cloud_verified_at?' · confirmed '+fmt(p.cloud_verified_at):''),{class:'hint'}));
      const lastCloud=pointsOf(model).find(x=>x.cloud_verified_at);
      body.append(el('div',lastCloud?'Latest independently confirmed cloud recovery: '+lastCloud.backup_day+' (manual receipt recorded '+fmt(lastCloud.cloud_verified_at)+')':'No offline cloud recovery receipt recorded yet.',{class:'hint'}));
      body.append(el('div','11 AM IST daily; retries 2 PM, 5 PM, 8 PM and eligible login. Database full daily; Storage incremental except weekly full. Laptop must be logged in. Automatic cloud verification and recycling are not enabled.',{class:'hint'}),cloudLink(model));
      const form=el('div',null,{style:'border-top:1px solid var(--line);margin-top:14px;padding-top:12px;'});
      form.append(el('h3','Record an offline cloud verification',{style:'font-size:1em;margin:0 0 6px;'}),el('div','Paste only the JSON result from Verify-MYLIBCloudBackup.ps1 after a genuine OneDrive web download. Do not paste your recovery key. This records a manual confirmation, not automatic synchronization proof.',{class:'hint'}));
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
      body.append(el('div','Reported history is metadata, not a live inventory of files in OneDrive. An absent report may mean the laptop was off or disconnected.',{class:'hint'}));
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
    function render(){
      updateNav();body.replaceChildren();if(!model||!eligible())return;
      if(selected==='Overview')overview();else if(selected==='Recovery points')history();else attempts();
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
        model=null;body.replaceChildren();status.textContent='Backup monitoring unavailable. Refresh status to retry.';status.style.color='var(--brick)';
      }finally{loading=false;refresh.disabled=false;}
    }
    updateNav();load();
  }
  function scan(){const root=document.getElementById('mylibBackupMonitor');if(root!==mounted){mounted=root;if(root)mount(root);}}
  if(document.body){new MutationObserver(scan).observe(document.body,{childList:true,subtree:true});scan();}
  else document.addEventListener('DOMContentLoaded',()=>{new MutationObserver(scan).observe(document.body,{childList:true,subtree:true});scan();},{once:true});
})();
