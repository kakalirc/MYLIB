/* Revenue Intelligence — Admin-only, read-only reporting over attendance and maintained rates. */
(function () {
  'use strict';
  const SUPABASE_URL = 'https://kqkojscbaycolaioyarh.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_q0TO3XyUaWHqrKSwpcm4Pw_q_sj-Hmq';
  const root = document.getElementById('ri');
  const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
  function savedAttendanceWeeks(){
    try{const value=Number(window.localStorage.getItem('ri-prepaid-attendance-weeks'));return [4,8,12].includes(value)?value:8;}catch(_){return 8;}
  }
  const state = { from: new Date().toLocaleDateString('en-CA', {timeZone:'Asia/Kolkata'}).slice(0,7), to: new Date().toLocaleDateString('en-CA', {timeZone:'Asia/Kolkata'}).slice(0,7), tab:'overview', teacher:'all', student:'all', subject:'all', type:'all', mode:'all', attendanceWeeks:savedAttendanceWeeks() };
  let db, data = {};
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const studentLink = (id,label) => id ? ({__html:'<button type="button" class="ri-student-link" data-student-id="'+esc(id)+'" style="border:0;background:none;padding:0;color:inherit;text-decoration:underline;text-underline-offset:3px;cursor:pointer;font:inherit" title="Open Student Maintenance for '+esc(label)+'" onclick="window.parent.postMessage({type:&quot;mylib:open-student-from-report&quot;,studentId:this.dataset.studentId,label:&quot;Revenue Intelligence&quot;},window.location.origin)">'+esc(label)+'</button>'}) : (label||'—');
  const monthOf = v => String(v || '').slice(0,7);
  // MY LIB operational go-live: earlier months are migration history, not live payroll liabilities.
  const PAYROLL_GO_LIVE_MONTH = '2026-10';
  const dateOf = v => String(v || '').slice(0,10);
  const monthInRange = v => monthOf(v) >= state.from && monthOf(v) <= state.to;
  const money = v => v == null ? '—' : new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(v);
  const pct = v => v == null || !Number.isFinite(v) ? '—' : v.toFixed(1)+'%';

  function fail(message) {
    root.innerHTML = '<main class="ri-shell"><div class="ri-alert ri-error">'+esc(message)+'</div></main>';
  }
  async function readAll(table, columns, orderField) {
    const rows = [];
    for (let offset=0; offset<50000; offset+=1000) {
      const result = await db.from(table).select(columns).order(orderField,{ascending:true}).order('id',{ascending:true}).range(offset,offset+999);
      if (result.error) throw new Error('Could not load '+table+': '+result.error.message);
      rows.push.apply(rows,result.data||[]);
      if (!result.data || result.data.length<1000) return rows;
    }
    throw new Error('The '+table+' report exceeded the 50,000-row safety limit.');
  }
  async function readAudit(tableName) {
    const rows=[];
    for(let offset=0;offset<10000;offset+=1000){
      const result=await db.from('audit_log').select('table_name,record_id,old_data,new_data,created_at').eq('table_name',tableName).order('created_at',{ascending:true}).order('id',{ascending:true}).range(offset,offset+999);
      if(result.error){data.auditWarning=true;return rows;}
      rows.push.apply(rows,result.data||[]);
      if(!result.data||result.data.length<1000)return rows;
    }
    return rows;
  }
  function ratesSnapshotInfo(events,currentRates,date) {
    const day=dateOf(date),usable=(events||[]).filter(e=>(e.new_data&&e.new_data.rates)||(e.old_data&&e.old_data.rates));
    const past=usable.filter(e=>dateOf(e.created_at)<=day);
    if(past.length){const rates=past[past.length-1].new_data&&past[past.length-1].new_data.rates;if(rates)return{rates,source:'Historical audit snapshot'};}
    const future=usable.find(e=>dateOf(e.created_at)>day);
    if(future&&future.old_data&&future.old_data.rates)return{rates:future.old_data.rates,source:'Historical prior snapshot'};
    return{rates:currentRates||{},source:'Current rate fallback; historical snapshot unavailable'};
  }
  function ratesSnapshot(events,currentRates,date){return ratesSnapshotInfo(events,currentRates,date).rates;}
  function rateValue(v){if(v===undefined||v===null||v==='')return null;const n=Number(v);return Number.isFinite(n)?n:null;}
  function feeFor(s,subject){
    const overrides=data.studentRates.filter(r=>String(r.student_id)===String(s.student_id)&&String(r.subject_id)===String(s.subject_id)&&r.class_type===s.class_type&&dateOf(r.from_date)<=dateOf(s.date)&&(!r.to_date||dateOf(r.to_date)>=dateOf(s.date))).sort((a,b)=>dateOf(b.from_date).localeCompare(dateOf(a.from_date)));
    if(overrides.length){const r=overrides[0],v=rateValue(s.mode==='Offline'?r.offline_rate:r.rate);if(v!==null)return{value:v,source:'Individual fee'};}
    if(!subject||!subject.category)return{value:null,source:'Missing subject category'};
    const snapshot=ratesSnapshotInfo(data.feeRateHistory,data.feeSettings&&data.feeSettings.rates,s.date);
    const v=rateValue(snapshot.rates[subject.category+'_'+s.class_type+'_'+s.mode]);
    return{value:v,source:v===null?'Missing app fee':snapshot.source};
  }
  function teacherRateFor(s,subject){
    const teacher=data.teacherById.get(String(s.teacher_id));
    if(!teacher)return{value:null,source:'Missing teacher'};
    if(!subject||!subject.category)return{value:null,source:'Missing subject category'};
    const events=data.teacherRateEvents.get(String(s.teacher_id))||[];
    const snapshot=ratesSnapshotInfo(events,teacher.rates,s.date);
    const v=rateValue(snapshot.rates[subject.category+'_'+s.class_type+'_'+s.mode]);
    return{value:v,source:v===null?'Missing teacher rate':snapshot.source};
  }
  function buildRows(){
    const rows=[],issues=[];
    data.sessions.forEach(s=>{
      if(s.status!=='Present'&&s.status!=='Absent')return;
      const subject=data.subjectById.get(String(s.subject_id)),student=data.studentById.get(String(s.student_id)),teacher=data.teacherById.get(String(s.teacher_id)),category=subject&&data.categoryById.get(String(subject.category));
      const count=Number(s.count),validCount=Number.isFinite(count)&&count>0,fee=feeFor(s,subject),pay=teacherRateFor(s,subject);
      const revenue=validCount&&fee.value!==null?fee.value*count:null,cost=validCount&&pay.value!==null?pay.value*count:null,contribution=revenue!==null&&cost!==null?revenue-cost:null;
      const row={id:s.id,date:dateOf(s.date),month:monthOf(s.date),studentId:s.student_id,student:student?student.name:'Unknown student',teacherId:s.teacher_id,teacher:teacher?teacher.name:'Unknown teacher',subjectId:s.subject_id,subject:subject?subject.name:'Deleted subject',category:category?category.name:'Uncategorised',classType:s.class_type||'Unknown',mode:s.mode||'Unknown',status:s.status,count:validCount?count:0,feeRate:fee.value,feeSource:fee.source,teacherRate:pay.value,teacherRateSource:pay.source,revenue,cost,contribution};
      rows.push(row);
      if(!validCount)issues.push({issue:'Invalid class count',row});
      if(fee.value===null)issues.push({issue:fee.source,row});
      if(pay.value===null)issues.push({issue:pay.source,row});
      if(pay.value===0)issues.push({issue:'Zero teacher rate configured',row});
      if(!subject||!subject.category)issues.push({issue:'Missing subject/category mapping',row});
    });
    return{rows,issues};
  }
  function filteredRows(){
    const selectedSubject=state.subject==='all'?null:data.subjectById.get(String(state.subject));
    const selectedSubjectName=selectedSubject?String(selectedSubject.name||'').trim().toLocaleLowerCase():null;
    return data.attendanceRows.filter(r=>monthInRange(r.date)&&(state.teacher==='all'||String(r.teacherId)===state.teacher)&&(state.student==='all'||String(r.studentId)===state.student)&&(state.subject==='all'||(selectedSubjectName?String(r.subject||'').trim().toLocaleLowerCase()===selectedSubjectName:String(r.subjectId)===state.subject))&&(state.type==='all'||r.classType===state.type)&&(state.mode==='all'||r.mode===state.mode));
  }
  function aggregate(rows,key){
    const map=new Map();
    rows.forEach(r=>{
      const id=String(r[key]||'unknown');let x=map.get(id);
      if(!x){x={id,name:r[key==='studentId'?'student':key==='teacherId'?'teacher':'subject'],sessions:0,units:0,present:0,absent:0,revenue:0,cost:0,contribution:0,contributionRevenue:0};map.set(id,x);}
      x.sessions++;x.units+=r.count;if(r.status==='Present')x.present++;if(r.status==='Absent')x.absent++;
      if(r.revenue!==null)x.revenue+=r.revenue;if(r.cost!==null)x.cost+=r.cost;
      if(r.contribution!==null){x.contribution+=r.contribution;x.contributionRevenue+=r.revenue;}
    });
    return Array.from(map.values()).map(x=>Object.assign(x,{margin:x.contributionRevenue?x.contribution/x.contributionRevenue*100:null})).sort((a,b)=>b.contribution-a.contribution);
  }
  function aggregateSubjects(rows){
    const map=new Map();
    rows.forEach(r=>{
      const name=String(r.subject||'Deleted subject').trim()||'Deleted subject';
      const key=name.toLocaleLowerCase();
      let x=map.get(key);
      if(!x){x={id:key,name,categorySet:new Set(),sessions:0,units:0,present:0,absent:0,revenue:0,cost:0,contribution:0,contributionRevenue:0};map.set(key,x);}
      x.categorySet.add(r.category||'Uncategorised');
      x.sessions++;x.units+=r.count;
      if(r.status==='Present')x.present++;if(r.status==='Absent')x.absent++;
      if(r.revenue!==null)x.revenue+=r.revenue;
      if(r.cost!==null)x.cost+=r.cost;
      if(r.contribution!==null){x.contribution+=r.contribution;x.contributionRevenue+=r.revenue;}
    });
    return Array.from(map.values()).map(x=>({
      ...x,
      category:x.categorySet.size===1?Array.from(x.categorySet)[0]:'Multiple',
      margin:x.contributionRevenue?x.contribution/x.contributionRevenue*100:null
    })).sort((a,b)=>b.contribution-a.contribution);
  }
  function teacherFilteredPayroll(rows){return rows.filter(r=>state.teacher==='all'||String(r.teacher_id)===state.teacher);}
  function payrollPaidRows(){return teacherFilteredPayroll(data.payroll.filter(r=>r.paid&&r.paid_date&&monthInRange(r.paid_date)));}
  function cashAmount(r){const amount=Math.abs(Number(r.amount_paid)||0);return r.kind==='Refund'?-amount:amount;}
  function previousPayrollMonth(){const parts=String(state.to||'').split('-').map(Number);if(parts.length!==2||!Number.isInteger(parts[0])||!Number.isInteger(parts[1])||parts[1]<1||parts[1]>12)return '';const year=parts[1]===1?parts[0]-1:parts[0],month=parts[1]===1?12:parts[1]-1;return String(year).padStart(4,'0')+'-'+String(month).padStart(2,'0');}
  function payrollByTeacher(){
    const map=new Map();
    data.payroll.filter(r=>monthOf(r.month)===previousPayrollMonth()).forEach(r=>{const id=String(r.teacher_id);let x=map.get(id)||{paid:0,adjustment:0,paidRows:0,missingPaidAmount:0};if(r.paid){x.paidRows++;if(r.paid_amount==null)x.missingPaidAmount++;else x.paid+=Number(r.paid_amount)||0;}x.adjustment+=Number(r.adjustment)||0;map.set(id,x);});
    return map;
  }
  function cashRows(){return data.subscriptions.filter(r=>monthInRange(r.date)&&(r.kind==='Payment'||r.kind==='Refund')&&(state.teacher==='all'||String(r.teacher_id)===state.teacher));}
  function expenseRows(){return data.expenses.filter(r=>monthInRange(r.expense_date));}
  function metrics(rows){
    const x={sessions:rows.length,units:0,present:0,absent:0,revenue:0,cost:0,contribution:0,contributionRevenue:0,missingFee:0,missingCost:0,zeroCost:0,fullyRatedUnits:0};
    rows.forEach(r=>{x.units+=r.count;if(r.status==='Present')x.present++;if(r.status==='Absent')x.absent++;if(r.revenue===null)x.missingFee+=r.count;else x.revenue+=r.revenue;if(r.cost===null)x.missingCost+=r.count;else x.cost+=r.cost;if(r.teacherRate===0)x.zeroCost+=r.count;if(r.contribution!==null){x.contribution+=r.contribution;x.contributionRevenue+=r.revenue;x.fullyRatedUnits+=r.count;}});
    x.margin=x.contributionRevenue?x.contribution/x.contributionRevenue*100:0;return x;
  }
  function cell(v){return '<td>'+(v&&typeof v==='object'&&typeof v.__html==='string'?v.__html:esc(v))+'</td>'; }
  function table(headers,rows,empty){
    return '<div class="ri-table-wrap"><table class="ri-table"><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+(rows.length?rows.map(r=>'<tr>'+r.map(cell).join('')+'</tr>').join(''):'<tr><td colspan="'+headers.length+'" class="ri-empty">'+esc(empty||'No records for this period.')+'</td></tr>')+'</tbody></table></div>';
  }
  function metric(label,value,note){return '<article class="ri-metric"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong><small>'+esc(note)+'</small></article>';}
  function options(items,selected,label){return '<option value="all">All '+esc(label)+'</option>'+items.map(x=>'<option value="'+esc(x.id)+'"'+(String(x.id)===String(selected)?' selected':'')+'>'+esc(x.name)+'</option>').join('');}
  function trend(rows){
    const map=new Map();rows.forEach(r=>{let x=map.get(r.month)||{month:r.month,revenue:0,cost:0,contribution:0};if(r.revenue!==null)x.revenue+=r.revenue;if(r.cost!==null)x.cost+=r.cost;if(r.contribution!==null)x.contribution+=r.contribution;map.set(r.month,x);});
    const items=Array.from(map.values()).sort((a,b)=>a.month.localeCompare(b.month)).slice(-6);if(!items.length)return '<div class="ri-empty">No attendance in the selected period.</div>';
    const max=Math.max(1,...items.map(x=>Math.max(x.revenue,x.cost,x.contribution)));
    return '<div class="ri-trend">'+items.map(x=>'<div class="ri-trend-row"><span>'+esc(new Date(x.month+'-01T00:00:00').toLocaleDateString('en-IN',{month:'short',year:'2-digit'}))+'</span><div class="ri-trend-bars"><i class="revenue" style="width:'+(x.revenue/max*100)+'%"></i><i class="cost" style="width:'+(x.cost/max*100)+'%"></i><i class="contribution" style="width:'+(x.contribution/max*100)+'%"></i></div><b>'+money(x.contribution)+'</b></div>').join('')+'</div><div class="ri-legend"><span><i class="revenue"></i>Fee value</span><span><i class="cost"></i>Teacher cost</span><span><i class="contribution"></i>Gross contribution</span></div>';
  }
  function renderOverview(rows,t){
    const cash=cashRows().reduce((a,r)=>a+cashAmount(r),0),payroll=payrollPaidRows().reduce((a,r)=>a+(Number(r.paid_amount)||0),0),teacherSelected=state.teacher!=='all';
    const mix=new Map();rows.forEach(r=>{const k=r.classType+' · '+r.mode;let x=mix.get(k)||{label:k,units:0,revenue:0,cost:0,contribution:0};x.units+=r.count;if(r.revenue!==null)x.revenue+=r.revenue;if(r.cost!==null)x.cost+=r.cost;if(r.contribution!==null)x.contribution+=r.contribution;mix.set(k,x);});
    const mixRows=Array.from(mix.values()).sort((a,b)=>a.label.localeCompare(b.label)).map(x=>[x.label,number.format(x.units),money(x.revenue),money(x.cost),money(x.contribution)]);
    return '<section class="ri-metrics">'+metric('Fee value of consumed classes',money(t.revenue),'Effective student fee × class count')+metric('Teacher delivery cost',money(t.cost),'Teacher Maintenance rate × class count')+metric('Gross contribution',money(t.contribution),'Fee value less teacher delivery cost')+metric('Contribution margin',pct(t.margin),'Contribution ÷ fully rated fee value')+metric('Net student collections',money(cash),teacherSelected?'Selected teacher only; payment records attributed by teacher':'All teachers; payments less refunds by transaction date')+metric('Actual teacher payroll paid',money(payroll),teacherSelected?'Selected teacher only; actual payment-date basis':'All teachers; actual payment-date basis')+'</section>'+
      '<section class="ri-panel"><h2>Contribution by class type and mode</h2><p>Attendance determines the class type and delivery mode.</p>'+table(['Class type · mode','Class units','Fee value','Teacher cost','Gross contribution'],mixRows,'No class mix in this period.')+'</section>'+
      '<section class="ri-panel"><h2>Monthly contribution trend</h2><p>Last six months within the selected period.</p>'+trend(rows)+'</section>'+
      '<section class="ri-note"><b>Calculation rules</b><p>Student revenue uses an effective-dated individual fee override where available; otherwise the app-level fee by subject category, class type and mode. Teacher cost uses the teacher-maintained rate for the same category, class type and mode. Each attendance row represents a student; Group teacher cost is therefore calculated per student per class. Both Present and Absent sessions count because both consume class credits. The attendance count (including fractional or multiple class units) multiplies both rates.</p><p>Actual collections and actual payroll paid are shown separately on a cash basis. Other operating expenses are included in the unfiltered monthly operating contribution; filtered reports show them as Not allocated. Missing rates are excluded from the relevant amount and listed under Data Quality.</p></section>';
  }
  function renderDailyIncome(rows){
    const presentRows=rows.filter(r=>r.status==='Present');
    const totals=metrics(presentRows),days=new Map();
    presentRows.forEach(r=>{
      let x=days.get(r.date);
      if(!x){x={date:r.date,sessions:0,units:0,revenue:0,cost:0,contribution:0,missingFee:0,missingCost:0};days.set(r.date,x);}
      x.sessions++;x.units+=r.count;
      if(r.revenue===null)x.missingFee+=r.count;else x.revenue+=r.revenue;
      if(r.cost===null)x.missingCost+=r.count;else x.cost+=r.cost;
      if(r.contribution!==null)x.contribution+=r.contribution;
    });
    const absent=new Map();
    rows.filter(r=>r.status==='Absent').forEach(r=>absent.set(r.date,(absent.get(r.date)||0)+1));
    const daily=Array.from(days.values()).sort((a,b)=>b.date.localeCompare(a.date));
    const weekday=(date)=>{const d=new Date(date+'T00:00:00');return Number.isNaN(d.getTime())?'':new Intl.DateTimeFormat('en-IN',{weekday:'long'}).format(d);};
    const dailyRows=daily.map(x=>[weekday(x.date),x.date,x.sessions,number.format(x.units),absent.get(x.date)||0,money(x.revenue),money(x.cost),money(x.contribution),x.missingFee||x.missingCost?'Check Data Quality':'Complete']);
    return '<section class="ri-metrics">'+metric('Present student records',String(totals.present),'Present attendance records only')+metric('Fee value of completed classes',money(totals.revenue),'Present student records × applicable student fee')+metric('Teacher delivery cost',money(totals.cost),'Present student records × applicable teacher rate')+metric('Gross contribution',money(totals.contribution),'Completed-class fee value less teacher cost')+'</section>'+
      '<section class="ri-panel"><h2>Day-wise income from completed classes</h2><p>Only Present student attendance records are included in fee value, teacher cost and gross contribution. Absent records are shown separately and excluded from this completed-class view.</p>'+table(['Day','Class date','Present student records','Student class units','Absent records (excluded)','Fee value','Teacher cost','Gross contribution','Rate status'],dailyRows,'No Present classes in the selected period and filters.')+'</section>'+
      '<div class="ri-note">This is class-delivery value, not cash collected on that date. Student fee and teacher cost use the effective rates applicable to each class date. Group rates are applied per student attendance record; therefore these figures represent student-level class units, not a count of unique group teaching sessions. Rows with missing rates are flagged and should be reviewed under Data Quality.</div>';
  }
  const profitTableState={students:{sort:'contribution',dir:'asc',search:'',status:'all',min:'',max:''},teachers:{sort:'contribution',dir:'asc',search:'',status:'all',min:'',max:''},subjects:{sort:'contribution',dir:'asc',search:'',status:'all',min:'',max:''}};
  function profitabilityTable(kind,headers,records,empty){
    const st=profitTableState[kind],q=st.search.trim().toLocaleLowerCase(),min=st.min===''?-Infinity:Number(st.min),max=st.max===''?Infinity:Number(st.max);
    let filtered=records.filter(x=>(!q||x.search.toLocaleLowerCase().includes(q))&&(st.status==='all'||(st.status==='profit'&&x.contribution>0)||(st.status==='loss'&&x.contribution<0)||(st.status==='zero'&&x.contribution===0))&&x.contribution>=min&&x.contribution<=max);
    filtered.sort((a,b)=>{const av=a[st.sort],bv=b[st.sort];let n=typeof av==='string'?String(av).localeCompare(String(bv),undefined,{sensitivity:'base'}):(Number(av)||0)-(Number(bv)||0);return n* (st.dir==='asc'?1:-1);});
    const fields=records[0]?.sortKeys||[];
    return '<style>'+
      '.ri-profit-tools{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;align-items:end;margin:16px 0 18px;padding:14px;background:#f7f8f8;border:1px solid #e3e7e7;border-radius:12px}'+
      '.ri-profit-tools label{display:flex;flex-direction:column;gap:6px;min-width:0;font-size:14px;font-weight:600;color:#344044}'+
      '.ri-profit-tools input,.ri-profit-tools select{box-sizing:border-box;width:100%;min-width:0;min-height:40px;padding:8px 10px;border:1px solid #cbd2d3;border-radius:7px;background:#fff;font:inherit;font-weight:400;color:#263238}'+
      '.ri-profit-tools button{min-height:40px;padding:8px 14px;border:1px solid #aeb9ba;border-radius:7px;background:#fff;font:inherit;font-weight:600;cursor:pointer}'+
      '.ri-profit-count{align-self:center;margin:0;padding:8px 10px;color:#526064;font-size:13px}'+
      '.ri-profit-table-wrap{width:100%;overflow-x:auto}'+
      '.ri-profit-table{width:100%;border-collapse:collapse;table-layout:auto}'+
      '.ri-profit-table th{white-space:normal;word-break:normal;overflow-wrap:normal;vertical-align:bottom;padding:10px 8px}'+
      '.ri-profit-table td{white-space:nowrap;padding:12px 10px}'+
      '.ri-profit-table .ri-sort{display:block;width:100%;min-width:max-content;white-space:normal;word-break:normal;overflow-wrap:normal;hyphens:none;line-height:1.3;padding:8px 10px;border:1px solid #d3d9da;border-radius:7px;background:#f5f6f6;font:inherit;font-weight:600;cursor:pointer}'+
      '.ri-profit-table-teachers{min-width:1320px}.ri-profit-table-students{min-width:980px}.ri-profit-table-subjects{min-width:1120px}'+
      '@media(max-width:640px){.ri-profit-tools{grid-template-columns:1fr 1fr;gap:10px;padding:10px}.ri-profit-tools label:first-child{grid-column:1/-1}.ri-profit-tools button,.ri-profit-count{grid-column:1/-1}.ri-profit-table-teachers{min-width:1250px}}'+
      '</style>'+
      '<div class="ri-profit-tools"><label>Search<input data-profit-search="'+kind+'" value="'+esc(st.search)+'" placeholder="Search name…"></label><label>Profit status<select data-profit-status="'+kind+'"><option value="all"'+(st.status==='all'?' selected':'')+'>All</option><option value="profit"'+(st.status==='profit'?' selected':'')+'>Profitable</option><option value="loss"'+(st.status==='loss'?' selected':'')+'>Loss-making</option><option value="zero"'+(st.status==='zero'?' selected':'')+'>Break-even</option></select></label><label>Minimum gross contribution (₹)<input type="number" data-profit-min="'+kind+'" value="'+esc(st.min)+'" placeholder="No minimum"></label><label>Maximum gross contribution (₹)<input type="number" data-profit-max="'+kind+'" value="'+esc(st.max)+'" placeholder="No maximum"></label><button type="button" data-profit-clear="'+kind+'">Clear filters</button><span class="ri-profit-count">'+filtered.length+' of '+records.length+' records</span></div>'+
    '<div class="ri-table-wrap ri-profit-table-wrap"><table class="ri-table ri-profit-table ri-profit-table-'+kind+'"><thead><tr>'+headers.map((h,i)=>'<th><button type="button" class="ri-sort" data-profit-sort="'+kind+'" data-sort-key="'+fields[i]+'">'+esc(h)+(st.sort===fields[i]?(st.dir==='asc'?' ↑':' ↓'):' ↕')+'</button></th>').join('')+'</tr></thead><tbody>'+(filtered.length?filtered.map(x=>'<tr>'+x.cells.map(cell).join('')+'</tr>').join(''):'<tr><td colspan="'+headers.length+'" class="ri-empty">'+esc(empty)+'</td></tr>')+'</tbody></table></div>';
  }
  function renderStudents(rows){
    const records=aggregate(rows,'studentId').map(x=>({name:x.name,search:x.name,sessions:x.sessions,units:x.units,revenue:x.revenue,cost:x.cost,contribution:x.contribution,margin:x.margin,sortKeys:['name','sessions','units','revenue','cost','contribution','margin'],cells:[studentLink(x.id,x.name),x.sessions,number.format(x.units),money(x.revenue),money(x.cost),money(x.contribution),pct(x.margin)]}));
    return '<section class="ri-panel"><h2>Student profitability</h2><p>Contribution by student. Group teacher cost is calculated directly for each student attendance record.</p>'+profitabilityTable('students',['Student','Sessions','Class units','Fee value','Teacher cost','Gross contribution','Margin'],records,'No matching student records.')+'</section>';
  }
  function renderTeachers(rows){
    const payroll=payrollByTeacher(),records=aggregate(rows,'teacherId').map(x=>{const p=payroll.get(x.id)||{paid:0,adjustment:0};return{name:x.name,search:x.name,sessions:x.sessions,units:x.units,revenue:x.revenue,cost:x.cost,contribution:x.contribution,paid:p.paid,adjustment:p.adjustment,sortKeys:['name','sessions','units','revenue','cost','contribution','paid','adjustment'],cells:[x.name,x.sessions,number.format(x.units),money(x.revenue),money(x.cost),money(x.contribution),money(p.paid),money(p.adjustment)]};});
    return '<section class="ri-panel"><h2>Teacher profitability</h2><p>Projected cost is based on attendance recorded in the selected month so far and applicable teacher rates; it is not a forecast of the remaining month. Payroll paid is shown separately from current-month class profitability.</p>'+profitabilityTable('teachers',['Teacher','Sessions','Class units','Fee value','Projected cost – current month','Gross contribution','Payroll Paid – Previous Month','Payroll adjustment'],records,'No matching teacher records.')+'<div class="ri-note">Projected cost – current month = recorded attendance class units × applicable teacher rate. Gross contribution and margin use selected-month attendance and rates. Payroll figures are records marked Paid for the month immediately before the selected To month; they are shown separately from current-period class profitability.</div></section>';
  }
  function renderSubjects(rows){
    const records=aggregateSubjects(rows).map(x=>({name:x.name,search:x.name+' '+x.category,sessions:x.sessions,units:x.units,revenue:x.revenue,cost:x.cost,contribution:x.contribution,margin:x.margin,category:x.category,sortKeys:['name','category','sessions','units','revenue','cost','contribution','margin'],cells:[x.name,x.category,x.sessions,number.format(x.units),money(x.revenue),money(x.cost),money(x.contribution),pct(x.margin)]}));
    return '<section class="ri-panel"><h2>Subject profitability</h2><p>Subject-level contribution using each student’s applicable fee and the teacher’s maintained rate for the subject category.</p>'+profitabilityTable('subjects',['Subject','Category','Sessions','Class units','Fee value','Teacher cost','Gross contribution','Margin'],records,'No matching subject records.')+'</section>';
  }
  function payrollBaseForTeacherMonth(teacherId,month){
    const delivery=data.attendanceRows.filter(r=>String(r.teacherId)===String(teacherId)&&r.month===month);
    let base=0,missingRateRows=0,invalidCountRows=0,activeDeliveryRows=0;
    delivery.forEach(r=>{
      const student=data.studentById.get(String(r.studentId));
      const archived=!!(student&&student.archived);
      if(!(Number(r.count)>0)){if(!archived)invalidCountRows++;return;}
      if(r.cost===null||!(Number(r.teacherRate)>0)){if(!archived)missingRateRows++;return;}
      base+=Number(r.cost);
      if(!archived)activeDeliveryRows++;
    });
    const bonus=data.demoLogs.filter(d=>String(d.teacher_id)===String(teacherId)&&d.status==='Converted'&&monthOf(d.converted_at||d.date)===month)
      .reduce((sum,d)=>sum+(Number(d.bonus_amount)||0),0);
    const record=data.payroll.find(r=>String(r.teacher_id)===String(teacherId)&&monthOf(r.month)===month);
    const adjustment=record?Number(record.adjustment)||0:0;
    return {base,bonus,adjustment,total:base+bonus+adjustment,complete:missingRateRows===0&&invalidCountRows===0,missingRateRows,invalidCountRows,activeDeliveryRows};
  }
  // Signed FIFO reconciliation: positive balances are additional salary owed; negative
  // balances are overpayments to recover from the next payroll. Opposite balances offset.
  function payrollCarryForwardForTeacher(teacherId,targetMonth){
    const records=data.payroll.filter(r=>String(r.teacher_id)===String(teacherId)&&r.paid&&monthOf(r.month)<targetMonth)
      .slice().sort((a,b)=>monthOf(a.month).localeCompare(monthOf(b.month)));
    const pending=[];
    records.forEach(record=>{
      if(record.paid_amount==null)return;
      const base=payrollBaseForTeacherMonth(teacherId,monthOf(record.month));if(!base||!base.complete||!base.activeDeliveryRows)return;
      let delta=Math.round((base.total-Number(record.paid_amount))*100)/100;
      if(Math.abs(delta)<=0.005)return;
      for(const item of pending){
        if(Math.abs(delta)<=0.005)break;
        if(delta>0.005&&item.remaining< -0.005){
          const used=Math.min(delta,-item.remaining);item.remaining=Math.round((item.remaining+used)*100)/100;delta=Math.round((delta-used)*100)/100;
        }else if(delta< -0.005&&item.remaining>0.005){
          const used=Math.min(-delta,item.remaining);item.remaining=Math.round((item.remaining-used)*100)/100;delta=Math.round((delta+used)*100)/100;
        }
      }
      if(Math.abs(delta)>0.005)pending.push({month:monthOf(record.month),remaining:delta});
    });
    return pending.filter(x=>Math.abs(x.remaining)>0.005).map(x=>({
      month:x.month,amount:Math.abs(x.remaining),type:x.remaining>0?'additional_payable':'overpayment_recovery'
    }));
  }
  function renderPayrollReconciliation(){
    const paidInPeriod=teacherFilteredPayroll(data.payroll.filter(r=>monthOf(r.month)>=PAYROLL_GO_LIVE_MONTH&&r.paid&&r.paid_date&&monthInRange(r.paid_date)));
    const earlierMonths=new Map();
    data.attendanceRows.filter(r=>r.month>=PAYROLL_GO_LIVE_MONTH&&r.month<state.from&&!(data.studentById.get(String(r.studentId))||{}).archived).forEach(r=>{
      const key=String(r.month)+'|'+String(r.teacherId);
      if(!earlierMonths.has(key))earlierMonths.set(key,{month:r.month,teacherId:r.teacherId});
    });
    const earlierDeliveries=Array.from(earlierMonths.values()).filter(x=>state.teacher==='all'||String(x.teacherId)===state.teacher);
    const unpaidCarry=earlierDeliveries.map(x=>{
      const record=data.payroll.find(p=>String(p.teacher_id)===String(x.teacherId)&&monthOf(p.month)===x.month);
      if(record&&record.paid)return null;
      const calc=payrollBaseForTeacherMonth(x.teacherId,x.month);
      return {month:x.month,teacher_id:x.teacherId,record,calc,calculated:calc&&calc.complete?calc.total:null,status:record?'Not marked paid':'Payroll not created',adjustment:record?Number(record.adjustment)||0:0};
    }).filter(Boolean).sort((a,b)=>a.month.localeCompare(b.month)||String((data.teacherById.get(String(a.teacher_id))||{}).name||'').localeCompare(String((data.teacherById.get(String(b.teacher_id))||{}).name||'')));
    const carryByTeacher=new Map();
    const teacherIds=new Set(data.payroll.filter(r=>r.paid&&monthOf(r.month)>=PAYROLL_GO_LIVE_MONTH&&monthOf(r.month)<state.from).map(r=>String(r.teacher_id)));
    earlierDeliveries.forEach(x=>teacherIds.add(String(x.teacherId)));
    teacherIds.forEach(id=>{const items=payrollCarryForwardForTeacher(id,state.from);if(items.length)carryByTeacher.set(id,items);});
    const pendingAdjustments=[];
    carryByTeacher.forEach((items,id)=>items.forEach(x=>pendingAdjustments.push([x.month,(data.teacherById.get(id)||{}).name||'Unknown teacher',(x.type==='overpayment_recovery'?'−':'＋')+money(x.amount),x.type==='overpayment_recovery'?'Automatic overpayment recovery in next payroll':'Additional attendance payment in next payroll'])));
    const paidTotal=paidInPeriod.reduce((a,r)=>a+(Number(r.paid_amount)||0),0);
    const outstandingCount=unpaidCarry.length;
    const incompleteHistorical=data.payroll.filter(r=>r.paid&&monthOf(r.month)>=PAYROLL_GO_LIVE_MONTH&&monthOf(r.month)<state.from&&(state.teacher==='all'||String(r.teacher_id)===state.teacher)).map(r=>({record:r,calc:payrollBaseForTeacherMonth(r.teacher_id,monthOf(r.month))})).filter(x=>x.calc&&x.calc.activeDeliveryRows>0&&!x.calc.complete);
    const incompleteUnpaid=unpaidCarry.filter(r=>r.calculated===null).length;
    const months=new Map();
    const add=(r,kind)=>{const key=String(r.month||'Unknown');let x=months.get(key)||{month:key,paid:0,paidCount:0,outstanding:0,outstandingCount:0,incompleteCount:0,adjustment:0};if(kind==='paid'){x.paid+=Number(r.paid_amount)||0;x.paidCount++;}else{x.outstandingCount++;if(r.calculated==null)x.incompleteCount++;else x.outstanding+=r.calculated;}x.adjustment+=Number(r.adjustment)||0;months.set(key,x);};
    paidInPeriod.forEach(r=>add(r,'paid'));unpaidCarry.forEach(r=>add(r,'outstanding'));
    const summary=Array.from(months.values()).sort((a,b)=>b.month.localeCompare(a.month)).map(x=>[x.month,x.paidCount,money(x.paid),x.outstandingCount,money(x.outstanding),x.incompleteCount,money(x.adjustment)]);
    const details=paidInPeriod.map(r=>[r.month,(data.teacherById.get(String(r.teacher_id))||{}).name||'Unknown teacher',dateOf(r.paid_date),money(r.paid_amount),money(r.adjustment),r.paid_reference||'—']);
    const pending=unpaidCarry.map(r=>[r.month,(data.teacherById.get(String(r.teacher_id))||{}).name||'Unknown teacher',r.status,r.calc&&r.calc.complete?money(r.calc.base):r.calc?money(r.calc.base)+' (partial)':'—',money(r.adjustment),r.calculated==null?'INCOMPLETE – excluded':money(r.calculated)]);
    return '<section class="ri-metrics">'+metric('Payroll paid in selected period',money(paidTotal),'Actual payment date falls within selected month range')+metric('Earlier live delivery-month payroll unpaid',String(outstandingCount)+' teachers','Includes teachers with deliveries but no payroll record')+metric('Net prior attendance adjustments',money(Array.from(carryByTeacher.values()).flat().reduce((s,x)=>s+(x.type==='overpayment_recovery'?-x.amount:x.amount),0)),'Additional amounts owed less overpayment recoveries')+metric('Incomplete payroll calculations',String(incompleteUnpaid+incompleteHistorical.length)+' teacher-months','Missing/zero teacher rates or invalid class counts; excluded from payable and carry-forward totals')+'</section>'+
      '<section class="ri-panel"><h2>Payroll & delivery-month reconciliation</h2><p>Delivery months are derived from attendance from 1 October 2026 (MY LIB go-live). Earlier attendance and payroll records are migration history and are excluded from live payroll liabilities. The same effective-dated attendance teacher costs used by Revenue Intelligence are used here. Any missing/zero teacher rate or invalid class count makes the teacher-month incomplete; it is excluded from payable and historical variance calculations rather than treated as ₹0.</p>'+table(['Classes delivered in','Teachers paid in selected period','Amount paid in selected period','Unpaid teachers','Complete unpaid payroll','Incomplete unpaid calculations','Payroll adjustments'],summary,'No payroll payments or earlier-month deliveries for this period.')+'</section>'+
      '<section class="ri-panel"><h2>Payments made in selected period</h2><p>Actual paid amounts, grouped by the payroll month they relate to.</p>'+table(['Delivery month','Teacher','Paid date','Paid amount','Adjustment','Payment reference'],details,'No teacher payroll payments were recorded in the selected payment period.')+'</section>'+
      '<section class="ri-panel"><h2>Earlier delivery months still unpaid</h2><p>Only delivery months from the 1 October 2026 go-live are included; earlier records are migration history, not unpaid payroll. Post-go-live teachers with deliveries before the selected period are included even when no payroll record exists. Partial delivery salary is shown for diagnosis only when the calculation is incomplete; the payable is withheld from totals.</p>'+table(['Delivery month','Teacher','Payroll status','Known delivery salary','Saved adjustment','Calculated payable'],pending,'No earlier-month unpaid payroll deliveries.')+'</section>'+
      '<section class="ri-panel"><h2>Historical paid payroll – incomplete comparisons</h2><p>These paid teacher-months cannot be reliably compared with the historical payment because at least one attendance row has a missing/zero teacher rate or invalid class count. They are excluded from FIFO carry-forward until the underlying data is corrected.</p>'+table(['Delivery month','Teacher','Rows missing/zero rate','Rows with invalid count','Known delivery salary','Paid amount','Review status'],incompleteHistorical.map(x=>[monthOf(x.record.month),(data.teacherById.get(String(x.record.teacher_id))||{}).name||'Unknown teacher',x.calc.missingRateRows,x.calc.invalidCountRows,money(x.calc.base),money(x.record.paid_amount),'Comparison withheld – resolve rates/counts']),'No incomplete historical paid payroll comparisons.')+'</section>'+
      '<section class="ri-panel"><h2>Attendance adjustments pending settlement</h2><p>When attendance changes after a month was paid, the difference between recalculated payroll and the actual payment is carried forward FIFO. Additional amounts are added to the next payroll; overpayments are automatically recovered from the next payroll and clearly identified in the payroll remarks. Recoveries are capped at current-period positive earnings, with any remaining balance carried forward. Incomplete historical calculations are not treated as zero.</p>'+table(['Original delivery month','Teacher','Pending adjustment','Settlement status'],pendingAdjustments,'No historical attendance adjustments are pending.')+'</section>'+
      '<div class="ri-note">No payroll record or payment status is created by this report. Actual paid amounts and dates remain sourced from teacher_payroll_records. Incomplete calculations are explicitly withheld; they do not create a zero-pay assumption or a false variance.</div>';
  }

  function renderCash(){
    const collections=cashRows().sort((a,b)=>dateOf(b.date).localeCompare(dateOf(a.date))),payroll=payrollPaidRows().sort((a,b)=>dateOf(b.paid_date).localeCompare(dateOf(a.paid_date))),expenses=expenseRows().sort((a,b)=>dateOf(b.expense_date).localeCompare(dateOf(a.expense_date)));
    const cash=collections.reduce((a,r)=>a+cashAmount(r),0),paid=payroll.reduce((a,r)=>a+(Number(r.paid_amount)||0),0),spent=expenses.reduce((a,r)=>a+(Number(r.amount)||0),0);
    return '<section class="ri-metrics">'+metric('Net student collections',money(cash),'Payments plus refunds')+metric('Teacher payroll paid',money(paid),'Only records marked Paid')+metric('Recorded expenses',money(spent),'Expenses register; not deducted from gross contribution')+'</section><div class="ri-note">Student collections are filtered by the teacher_id recorded on each subscription/payment entry. Recorded expenses remain organisation-wide and are not allocated to a selected teacher. Payroll payments are filtered by the selected teacher. Collections use transaction date; payroll payments use actual paid date.</div>'+
      '<section class="ri-panel"><h2>Student collections</h2><p>Cash receipts use the teacher_id recorded on each subscription/payment entry and are filtered by the selected teacher. They are based on Payment and Refund entries by transaction date, not class delivery date.</p>'+table(['Date','Student','Subject','Type','Amount','Reference'],collections.map(r=>[dateOf(r.date),(data.studentById.get(String(r.student_id))||{}).name||'Unknown student',(data.subjectById.get(String(r.subject_id))||{}).name||'—',r.kind,money(cashAmount(r)),r.payment_reference||r.payment_remarks||'—']),'No payment or refund transactions.')+'</section>'+
      '<section class="ri-panel"><h2>Teacher payroll payments</h2><p>Only payments whose actual paid date falls within the selected period. Not assigned to individual students or subjects.</p>'+table(['Delivery month','Teacher','Status','Paid amount','Adjustment','Paid date'],payroll.map(r=>[r.month,(data.teacherById.get(String(r.teacher_id))||{}).name||'Unknown teacher','Paid',money(r.paid_amount),money(r.adjustment),dateOf(r.paid_date)]),'No teacher payroll payments in this period.')+'</section>'+
      '<section class="ri-panel"><h2>Recorded expenses · organisation-wide</h2><p>Shown for context only. This dashboard reports gross contribution, not full net profit.</p>'+table(['Date','Category','Amount','Notes'],expenses.map(r=>[dateOf(r.expense_date),r.category,money(r.amount),r.notes||'—']),'No recorded expenses.')+'</section>';
  }

  function buildAccrualLedger(cutoffDate){
    const round=v=>Math.round((Number(v||0)+Number.EPSILON)*100)/100;
    const pool=(student,teacher,type)=>String(student)+'|'+String(teacher||'unassigned')+'|'+String(type||'Unknown');
    const pools=new Map(),events=[],exceptions=[],shortfalls=[],poolUnitValue=new Map(),transfers=new Map(),sessionValue=new Map(),sessionUnpriced=new Map(),monthly=new Map(),snapshots=new Map(),ledgerTransactions=[],expiredByPool=new Map();
    const batchesFor=k=>{if(!pools.has(k))pools.set(k,[]);return pools.get(k);};
    const feeMode=(s,mode)=>feeFor({student_id:s.student_id,subject_id:s.subject_id,class_type:s.type||'Unknown',mode,date:s.date},data.subjectById.get(String(s.subject_id)));
    const migratedFee=s=>{
      const pref=(data.studentById.get(String(s.student_id))||{}).mode_preference;
      const on=feeMode(s,'Online'),off=feeMode(s,'Offline');
      if(on.value!==null&&off.value!==null&&Math.abs(on.value-off.value)<0.005)return{value:on.value,source:'Online/Offline rates identical · '+on.source};
      if(pref==='Online'||pref==='Offline')return feeMode(s,pref);
      const next=data.subscriptions.filter(x=>x.kind==='Payment'&&x.id!==s.id&&String(x.student_id)===String(s.student_id)&&String(x.teacher_id)===String(s.teacher_id)&&String(x.type)===String(s.type)&&dateOf(x.date)>dateOf(s.date)).map(x=>dateOf(x.date)).sort()[0]||'9999-12-31';
      const uses=data.sessions.filter(x=>String(x.student_id)===String(s.student_id)&&String(x.teacher_id)===String(s.teacher_id)&&String(x.class_type)===String(s.type)&&dateOf(x.date)>=dateOf(s.date)&&dateOf(x.date)<next&&(x.status==='Present'||x.status==='Absent')&&Number(x.count)>0);
      let units=0,value=0;
      uses.forEach(x=>{const n=Number(x.count)||0,r=feeMode(s,x.mode);if(r.value!==null){units+=n;value+=n*r.value;}});
      if(units)return{value:value/units,source:'Observed Online/Offline delivery mix'};
      return{value:null,source:'Mode history unavailable and Online/Offline rates differ; review required'};
    };
    const add=e=>events.push(e);
    const settleShortfalls=(k,units)=>{let left=units;const settled=[];for(const sf of shortfalls){if(left<=0)break;if(sf.remaining<=0||sf.pool!==k)continue;const n=Math.min(left,sf.remaining);sf.remaining=round(sf.remaining-n);sf.settled=round(sf.settled+n);left=round(left-n);settled.push({date:sf.date,units:n});}return{remaining:left,settled};};
    data.subscriptions.forEach(s=>{
      const q=Number(s.classes)||0,k=s.kind||'',p=pool(s.student_id,s.teacher_id,s.type);
      if(k==='Payment'&&q>0){
        let amount=Math.max(0,Number(s.amount_paid)||0),reconstructed=false,source='Actual net package consideration';
        if(amount===0){const r=migratedFee(s);if(r.value!==null){amount=round(r.value*q);reconstructed=true;source=r.source;if(String(r.source).includes('Current rate fallback'))exceptions.push({date:dateOf(s.date),kind:'Migrated credit uses current-rate fallback',id:s.id,units:q});}else if(String(r.source).includes('review required'))exceptions.push({date:dateOf(s.date),kind:'Migrated fee mode unresolved; review required',id:s.id,units:q});}
        add({date:dateOf(s.date),ord:0,kind:k,pool:p,id:s.id,studentId:s.student_id,teacherId:s.teacher_id,subjectId:s.subject_id,type:s.type||'Unknown',qty:q,amount,cash:Math.max(0,Number(s.amount_paid)||0),reconstructed,source});
      }else if(k==='TransferOut'&&q<0)add({date:dateOf(s.date),ord:1,kind:k,pool:p,id:s.id,studentId:s.student_id,teacherId:s.teacher_id,subjectId:s.subject_id,type:s.type||'Unknown',group:s.transfer_group_id,qty:-q});
      else if(k==='TransferIn'&&q>0)add({date:dateOf(s.date),ord:2,kind:k,pool:p,id:s.id,studentId:s.student_id,teacherId:s.teacher_id,type:s.type||'Unknown',group:s.transfer_group_id,qty:q});
      else if(k==='Refund'&&q<0)add({date:dateOf(s.date),ord:4,kind:k,pool:p,id:s.id,studentId:s.student_id,teacherId:s.teacher_id,subjectId:s.subject_id,type:s.type||'Unknown',qty:-q,cash:Math.abs(Number(s.amount_paid)||0)});
      else if(k==='Expiry'&&q<0&&s.expired_batch_id)add({date:dateOf(s.date),ord:5,kind:k,pool:p,id:s.id,studentId:s.student_id,teacherId:s.teacher_id,subjectId:s.subject_id,type:s.type||'Unknown',batchId:s.expired_batch_id,qty:-q});
    });
    data.sessions.forEach(s=>{
      if(s.status!=='Present'&&s.status!=='Absent')return;
      const q=Number(s.count)||0;if(q>0)add({date:dateOf(s.date),ord:3,kind:'Consume',pool:pool(s.student_id,s.teacher_id,s.class_type),id:s.id,studentId:s.student_id,teacherId:s.teacher_id,type:s.class_type||'Unknown',subjectId:s.subject_id,status:s.status,qty:q});
    });
    if(cutoffDate){const eligible=events.filter(e=>e.date<=cutoffDate);events.length=0;events.push.apply(events,eligible);}
    events.sort((a,b)=>a.date.localeCompare(b.date)||a.ord-b.ord||String(a.id).localeCompare(String(b.id)));
    const totals=()=>{let units=0,value=0;for(const bs of pools.values())for(const b of bs){units+=b.remaining;value+=b.remainingValue;}return{units:round(units),value:round(value)};};
    const take=(bs,q)=>{let need=q,value=0,taken=0,unpriced=0;const allocations=[];for(const b of bs){if(need<=0)break;if(b.remaining<=0)continue;const before=b.remaining,n=Math.min(need,before),v=before?b.remainingValue*n/before:0,rv=before?(Number(b.reconstructedValue)||0)*n/before:0;allocations.push({batchId:b.id,units:round(n),value:round(v),reconstructedValue:round(rv),unpriced:!!b.unpriced});b.remaining=round(b.remaining-n);b.remainingValue=round(b.remainingValue-v);b.reconstructedValue=round((Number(b.reconstructedValue)||0)-rv);need=round(need-n);taken=round(taken+n);value=round(value+v);if(b.unpriced)unpriced=round(unpriced+n);}return{taken,value,unpriced,short:round(need),allocations,reconstructedValue:round(allocations.reduce((a,x)=>a+x.reconstructedValue,0))};};
    const addMonth=(m,o)=>{const x=monthly.get(m)||{revenue:0,unpriced:0,consumed:0,refundCash:0,refundUnits:0,refundAdjustment:0,expiredUnits:0,expiredValue:0,reconstructedValue:0,reconstructedUnits:0,transferShort:0};Object.keys(o).forEach(k=>x[k]=round((x[k]||0)+o[k]));monthly.set(m,x);};
    events.forEach(e=>{
      const bs=batchesFor(e.pool),m=monthOf(e.date);
      if(e.kind==='Payment'){if(e.qty>0&&e.amount>0)poolUnitValue.set(e.pool,round(e.amount/e.qty));const settlement=settleShortfalls(e.pool,e.qty),paymentUnits=settlement.remaining,paymentValue=e.qty?round(e.amount*paymentUnits/e.qty):0,settled=settlement.settled;if(paymentUnits>0){const remainingValue=e.qty?round(e.amount*paymentUnits/e.qty):0;bs.push({id:e.id,remaining:paymentUnits,remainingValue,unpriced:remainingValue<=0,studentId:e.studentId,teacherId:e.teacherId,type:e.type,subjectId:e.subjectId,createdDate:e.date,origin:'Payment',reconstructed:e.reconstructed,reconstructedValue:e.reconstructed?remainingValue:0,source:e.source});}ledgerTransactions.push({date:e.date,kind:e.kind,id:e.id,studentId:e.studentId,teacherId:e.teacherId,type:e.type,subjectId:e.subjectId,units:e.qty,cash:e.cash,value:e.amount,source:settled.length?e.source+' · settled prior credit shortage':e.source,allocations:[],settledShortfalls:settled});if(e.reconstructed&&paymentUnits>0)addMonth(m,{reconstructedValue:paymentValue,reconstructedUnits:paymentUnits});if(paymentUnits>0&&paymentValue<=0)exceptions.push({date:e.date,kind:'Unpriced payment batch',id:e.id,units:paymentUnits});}
      else if(e.kind==='TransferOut'){const x=take(bs,e.qty);transfers.set(String(e.group||e.id),x);ledgerTransactions.push({date:e.date,kind:e.kind,id:e.id,studentId:e.studentId,teacherId:e.teacherId,type:e.type,subjectId:e.subjectId,units:e.qty,cash:0,value:x.value,source:'FIFO transfer out',allocations:x.allocations});if(x.short){addMonth(m,{transferShort:x.short});exceptions.push({date:e.date,kind:'Transfer-out exceeds available credits',id:e.id,units:x.short});}}
      else if(e.kind==='TransferIn'){const x=transfers.get(String(e.group||e.id));if(!x){bs.push({id:e.id,remaining:e.qty,remainingValue:0,unpriced:true,studentId:e.studentId,teacherId:e.teacherId,type:e.type,subjectId:e.subjectId,createdDate:e.date,origin:'Unmatched transfer-in',reconstructed:false,source:'Unmatched transfer'});ledgerTransactions.push({date:e.date,kind:e.kind,id:e.id,studentId:e.studentId,teacherId:e.teacherId,type:e.type,subjectId:e.subjectId,units:e.qty,cash:0,value:0,source:'Unmatched transfer-in',allocations:[]});exceptions.push({date:e.date,kind:'Unmatched transfer-in',id:e.id,units:e.qty});}else{const n=Math.min(e.qty,x.taken),v=x.taken?x.value*n/x.taken:0,settlement=settleShortfalls(e.pool,n),remainingUnits=settlement.remaining,remainingValue=n?round(v*remainingUnits/n):0;if(n>0&&v>0)poolUnitValue.set(e.pool,round(v/n));if(remainingUnits>0)bs.push({id:e.id,remaining:remainingUnits,remainingValue,unpriced:x.unpriced>0||x.short>0||n<e.qty,studentId:e.studentId,teacherId:e.teacherId,type:e.type,subjectId:e.subjectId,createdDate:e.date,origin:'Transfer-in',reconstructedValue:x.taken?round((x.reconstructedValue||0)*remainingUnits/x.taken):0,source:'Carried from transfer-out'});ledgerTransactions.push({date:e.date,kind:e.kind,id:e.id,studentId:e.studentId,teacherId:e.teacherId,type:e.type,subjectId:e.subjectId,units:e.qty,cash:0,value:round(v),source:settlement.settled.length?'Transfer credits settled prior shortage':'Carrying value from paired transfer-out',allocations:x.allocations||[],settledShortfalls:settlement.settled});if(n<e.qty)exceptions.push({date:e.date,kind:'Transfer-in exceeds paired transfer-out',id:e.id,units:round(e.qty-n)});}}
      else if(e.kind==='Consume'){const beforeUnits=bs.reduce((a,b)=>a+Math.max(0,b.remaining),0),beforeValue=bs.reduce((a,b)=>a+Math.max(0,b.remainingValue),0),unitValue=beforeUnits>0?round(beforeValue/beforeUnits):(poolUnitValue.get(e.pool)||null);const x=take(bs,e.qty);sessionValue.set(String(e.id),x.value);sessionUnpriced.set(String(e.id),round(x.unpriced+x.short));addMonth(m,{revenue:x.value,unpriced:x.unpriced+x.short,consumed:e.qty});ledgerTransactions.push({date:e.date,kind:e.kind,id:e.id,studentId:e.studentId,teacherId:e.teacherId,type:e.type,subjectId:e.subjectId,units:e.qty,cash:0,value:x.value,source:e.status+' class consumption',allocations:x.allocations});if(x.short)shortfalls.push({date:e.date,pool:e.pool,id:e.id,studentId:e.studentId,teacherId:e.teacherId,subjectId:e.subjectId,units:x.short,remaining:x.short,unitValue,settled:0});}
      else if(e.kind==='Refund'){const x=take(bs,e.qty),adjust=round(x.value-e.cash);addMonth(m,{refundCash:e.cash,refundUnits:e.qty,refundAdjustment:adjust,revenue:adjust});ledgerTransactions.push({date:e.date,kind:e.kind,id:e.id,studentId:e.studentId,teacherId:e.teacherId,type:e.type,subjectId:e.subjectId,units:e.qty,cash:e.cash,value:x.value,source:'FIFO carrying value released',allocations:x.allocations});if(x.short)exceptions.push({date:e.date,kind:'Refund exceeds remaining prepaid credits',id:e.id,units:x.short});}
      else if(e.kind==='Expiry'){const b=bs.find(x=>String(x.id)===String(e.batchId));if(!b){ledgerTransactions.push({date:e.date,kind:e.kind,id:e.id,studentId:e.studentId,teacherId:e.teacherId,type:e.type,subjectId:e.subjectId,units:e.qty,cash:0,value:0,source:'Source batch not found',allocations:[]});exceptions.push({date:e.date,kind:'Expired source batch not found',id:e.id,units:e.qty});}else{const n=Math.min(b.remaining,e.qty),v=b.remaining?b.remainingValue*n/b.remaining:0;b.remaining=round(b.remaining-n);b.remainingValue=round(b.remainingValue-v);addMonth(m,{expiredUnits:n,expiredValue:v});const k=String(e.studentId)+'|'+String(e.teacherId||'unassigned')+'|'+String(e.type||'Unknown'),z=expiredByPool.get(k)||{units:0,value:0};z.units=round(z.units+n);z.value=round(z.value+v);expiredByPool.set(k,z);ledgerTransactions.push({date:e.date,kind:e.kind,id:e.id,studentId:e.studentId,teacherId:e.teacherId,type:e.type,subjectId:e.subjectId,units:n,cash:0,value:round(v),source:'Expired source batch '+e.batchId,allocations:[{batchId:e.batchId,units:n,value:round(v)}]});if(n<e.qty)exceptions.push({date:e.date,kind:'Expiry exceeds source batch balance',id:e.id,units:round(e.qty-n)});}}
      snapshots.set(m,totals());
    });
    shortfalls.filter(x=>x.remaining>0).forEach(x=>exceptions.push({date:x.date,kind:'Consumption exceeds available credits',id:x.id,studentId:x.studentId,teacherId:x.teacherId,subjectId:x.subjectId,units:x.remaining,value:x.unitValue===null?null:round(x.remaining*x.unitValue),settled:x.settled}));
    const sessionRows=data.attendanceRows.map(r=>Object.assign({},r,{accrualRevenue:sessionValue.get(String(r.id))||0,unpricedUnits:sessionUnpriced.get(String(r.id))||0}));
    const delivery=new Map();sessionRows.filter(r=>state.teacher==='all'||String(r.teacherId)===state.teacher).forEach(r=>{const m=monthOf(r.date),x=delivery.get(m)||{cost:0,missing:0};if(r.cost==null)x.missing+=r.count;else x.cost=round(x.cost+r.cost);delivery.set(m,x);});
    const bonuses=new Map();(data.demoLogs||[]).filter(d=>d.status==='Converted'&&(state.teacher==='all'||String(d.teacher_id)===state.teacher)).forEach(d=>{const m=monthOf(d.converted_at||d.date);if(m){const x=bonuses.get(m)||{amount:0,count:0};x.amount=round(x.amount+(d.bonus_amount==null?100:(Number(d.bonus_amount)||0)));x.count++;bonuses.set(m,x);}});
    const payroll=new Map(),payments=new Map();data.payroll.filter(p=>state.teacher==='all'||String(p.teacher_id)===state.teacher).forEach(p=>{
      const m=monthOf(p.month),x=payroll.get(m)||{adjustment:0};x.adjustment=round(x.adjustment+(Number(p.adjustment)||0));payroll.set(m,x);
      if(p.paid){const pm=monthOf(p.paid_date||p.month),z=payments.get(pm)||{paid:0,paidRows:0,missingPaid:0};if(p.paid_date&&p.paid_amount!=null){z.paid=round(z.paid+Number(p.paid_amount));z.paidRows++;}else z.missingPaid++;payments.set(pm,z);}
    });
    const cashByMonth=new Map();data.subscriptions.filter(s=>(s.kind==='Payment'||s.kind==='Refund')&&(state.teacher==='all'||String(s.teacher_id)===state.teacher)&&(state.student==='all'||String(s.student_id)===state.student)&&(state.subject==='all'||String(s.subject_id)===state.subject)&&(state.type==='all'||String(s.type)===state.type)).forEach(s=>{const m=monthOf(s.date),x=cashByMonth.get(m)||{amount:0};const a=Math.abs(Number(s.amount_paid)||0);x.amount=round(x.amount+(s.kind==='Refund'?-a:a));cashByMonth.set(m,x);});
    const expensesByMonth=new Map();(data.expenses||[]).forEach(e=>{const m=monthOf(e.expense_date);if(!m)return;const x=expensesByMonth.get(m)||{amount:0,count:0};x.amount=round(x.amount+(Number(e.amount)||0));x.count++;expensesByMonth.set(m,x);});
    const all=new Set([...snapshots.keys(),...monthly.keys(),...delivery.keys(),...bonuses.keys(),...payroll.keys(),...payments.keys(),...cashByMonth.keys(),...expensesByMonth.keys()]);
    const months=[];let deferred=0,expiredPending=0,payable=0;
    Array.from(all).sort().forEach(m=>{
      const opening=deferred,payableOpening=payable,x=monthly.get(m)||{},d=delivery.get(m)||{cost:0,missing:0},b=bonuses.get(m)||{amount:0,count:0},p=payroll.get(m)||{adjustment:0},paid=payments.get(m)||{paid:0,paidRows:0,missingPaid:0},cash=cashByMonth.get(m)||{amount:0},other=expensesByMonth.get(m)||{amount:0,count:0};
      const snap=snapshots.get(m);if(snap)deferred=snap.value;
      expiredPending=round(expiredPending+(x.expiredValue||0));
      const expense=round(d.cost+b.amount+p.adjustment);
      payable=round(payable+expense-paid.paid);
      months.push({month:m,opening,cashCollections:cash.amount,earned:x.revenue||0,delivery:d.cost,missingTeacherRate:d.missing,demoBonus:b.amount,demoCount:b.count,adjustment:p.adjustment,teacherExpense:expense,contribution:round((x.revenue||0)-expense),otherExpenses:other.amount,otherExpenseCount:other.count,operatingContribution:round((x.revenue||0)-expense-other.amount),closing:deferred,expiredPending,expiredAdded:x.expiredValue||0,expiredUnits:x.expiredUnits||0,payableOpening,payrollPaid:paid.paid,paidRows:paid.paidRows,missingPaid:paid.missingPaid,closingPayable:payable,refundCash:x.refundCash||0,refundUnits:x.refundUnits||0,refundAdjustment:x.refundAdjustment||0,unpriced:x.unpriced||0,consumed:x.consumed||0,transferShort:x.transferShort||0,reconstructedValue:x.reconstructedValue||0,reconstructedUnits:x.reconstructedUnits||0});
    });
    for(let y=Number(state.from.slice(0,4)),mo=Number(state.from.slice(5,7));y<Number(state.to.slice(0,4))||(y===Number(state.to.slice(0,4))&&mo<=Number(state.to.slice(5,7)));){const m=String(y).padStart(4,'0')+'-'+String(mo).padStart(2,'0');if(!months.some(x=>x.month===m)){const p=months.filter(x=>x.month<m).slice(-1)[0];months.push({month:m,opening:p?p.closing:0,earned:0,delivery:0,missingTeacherRate:0,demoBonus:0,demoCount:0,adjustment:0,teacherExpense:0,contribution:0,otherExpenses:0,otherExpenseCount:0,operatingContribution:0,closing:p?p.closing:0,expiredPending:p?p.expiredPending:0,payableOpening:p?p.closingPayable:0,payrollPaid:0,cashCollections:0,paidRows:0,missingPaid:0,closingPayable:p?p.closingPayable:0,refundCash:0,refundUnits:0,refundAdjustment:0,expiredAdded:0,expiredUnits:0,unpriced:0,consumed:0,transferShort:0,reconstructedValue:0,reconstructedUnits:0});}mo++;if(mo>12){mo=1;y++;}}
    months.sort((a,b)=>a.month.localeCompare(b.month));
    const remainingBatches=[];for(const bs of pools.values())for(const b of bs)if(b.remaining>0||b.remainingValue>0)remainingBatches.push({batchId:b.id,studentId:b.studentId,teacherId:b.teacherId,type:b.type,subjectId:b.subjectId,origin:b.origin,createdDate:b.createdDate,remainingUnits:round(b.remaining),remainingValue:round(b.remainingValue),unpriced:!!b.unpriced,reconstructedValue:round(b.reconstructedValue||0),source:b.source||'—'});
    return{months,sessionRows,exceptions,remainingBatches,ledgerTransactions,expiredByPool};
  }
  function renderAccrual(){
    const ledger=buildAccrualLedger();
    const selected=ledger.sessionRows.filter(r=>monthInRange(r.date)&&(state.teacher==='all'||String(r.teacherId)===state.teacher)&&(state.student==='all'||String(r.studentId)===state.student)&&(state.subject==='all'||String(r.subjectId)===state.subject)&&(state.type==='all'||r.classType===state.type)&&(state.mode==='all'||r.mode===state.mode));
    const allocatable=state.student==='all'&&state.subject==='all'&&state.type==='all'&&state.mode==='all';
    const filtered=new Map();selected.forEach(r=>{const x=filtered.get(monthOf(r.date))||{earned:0,cost:0,unpriced:0,missing:0};x.earned+=r.accrualRevenue||0;x.cost+=r.cost||0;x.unpriced+=r.unpricedUnits||0;if(r.cost==null)x.missing+=r.count;filtered.set(monthOf(r.date),x);});
    const months=ledger.months.filter(m=>monthInRange(m.month));
    const allFiltersClear=state.teacher==='all'&&state.student==='all'&&state.subject==='all'&&state.type==='all'&&state.mode==='all';
    const rows=months.map(m=>{const x=filtered.get(m.month)||{earned:0,cost:0,unpriced:0,missing:0},bonus=allocatable?m.demoBonus:0,adj=allocatable?m.adjustment:0,teacherExpense=x.cost+bonus+adj,other=allFiltersClear?m.otherExpenses||0:null;return[m.month,money(m.opening),state.mode==='all'?money(m.cashCollections||0):'Not allocated',money(x.earned),money(x.cost),money(bonus),money(adj),money(teacherExpense),money(x.earned-teacherExpense),other===null?'Not allocated':money(other),other===null?'Not allocated':money(x.earned-teacherExpense-other),money(m.closing),money(m.expiredPending),money(m.closingPayable),number.format(x.unpriced),number.format(x.missing)];});
    const earned=selected.reduce((a,r)=>a+(r.accrualRevenue||0),0),cost=selected.reduce((a,r)=>a+(r.cost||0),0),bonus=allocatable?months.reduce((a,m)=>a+m.demoBonus,0):0,adjust=allocatable?months.reduce((a,m)=>a+m.adjustment,0):0;
    const current=months.slice(-1)[0]||{},reconstructed=ledger.months.reduce((a,m)=>a+m.reconstructedUnits,0),reconstructedValue=ledger.months.reduce((a,m)=>a+m.reconstructedValue,0),refunds=months.reduce((a,m)=>a+m.refundCash,0),expired=months.reduce((a,m)=>a+m.expiredAdded,0),otherExpenses=months.reduce((a,m)=>a+(m.otherExpenses||0),0);
    const companyFilter=state.student!=='all'||state.subject!=='all'||state.type!=='all'||state.mode!=='all';
    const exceptions=ledger.exceptions.filter(e=>monthInRange(e.date)).map(e=>{const s=data.sessions.find(r=>String(r.id)===String(e.id))||{};return[studentLink(e.studentId||s.student_id,(data.studentById.get(String(e.studentId||s.student_id))||{}).name||'—'),(data.teacherById.get(String(e.teacherId||s.teacher_id))||{}).name||'—',(data.subjectById.get(String(e.subjectId||s.subject_id))||{}).name||'—',e.date,e.kind,number.format(e.units),e.value==null?'Unpriced':money(e.value)];});
    const detail=selected.map(r=>[r.date,studentLink(r.studentId,r.student),r.teacher,r.subject,number.format(r.count),money(r.accrualRevenue),money(r.cost),number.format(r.unpricedUnits)]);
    const cashTotal=months.reduce((a,m)=>a+(m.cashCollections||0),0);
    return '<section class="ri-metrics">'+metric('Net cash collections',state.mode==='all'?money(cashTotal):'Not allocated','Payment receipts less recorded refunds')+metric('Tuition revenue recognised',money(earned),'FIFO net package value, including refund adjustments')+metric('Teacher delivery expense',money(cost),'Per student-class units × effective teacher rate')+metric('Demo bonuses',allocatable?money(bonus):'Not allocated','Converted demos by conversion month')+metric('Other operating expenses',allFiltersClear?money(otherExpenses):'Not allocated','Month-wise expenses by expense date; organisation-wide')+metric('Operating contribution',allFiltersClear?money(earned-cost-bonus-adjust-otherExpenses):'Not allocated','Gross contribution less other operating expenses')+metric('Closing prepaid fees',money(current.closing||0),'Active unused credits, excluding expired pending value')+'</section>'+
      '<section class="ri-panel"><h2>Monthly accrual contribution and liabilities</h2><p>Net cash collections are shown separately from tuition earned. Tuition is recognised when credits are consumed. Teacher delivery cost and converted-demo bonuses accrue in their service/conversion month. Payroll payments settle teacher payable; they do not create a second expense. With all teachers and all other filters selected, this is the company-wide result: the all-teachers aggregate and company-wide result are the same calculation, not separate totals. Prepaid balances are company-wide; class revenue and delivery cost follow the current filters. Other operating expenses are included in the month of expense_date. The register has no separate paid date, so this is the recorded expense month rather than a separately reconciled cash-payment date. Expenses are organisation-wide and are not allocated to an individual teacher, student, subject, class type or mode.'+(!allFiltersClear?' Other operating expenses and operating contribution are shown as Not allocated while any report filter is active.':'')+(companyFilter?' Demo bonuses and payroll adjustments are excluded because student/subject/type/mode filters prevent reliable allocation.':'')+(state.mode!=='all'?' Cash collections are not allocated by delivery mode and are therefore hidden for this mode filter.':'')+'</p>'+table(['Month','Opening prepaid','Net cash collections','Tuition earned','Class delivery cost','Demo bonuses','Payroll adjustments','Total teacher expense','Gross contribution','Other operating expenses','Operating contribution','Closing prepaid','Expired pending','Closing teacher payable','Unpriced units','Missing rate units'],rows,'No activity for this period.')+'</section>'+
      '<section class="ri-panel"><h2>Teacher payable roll-forward</h2><p>Closing payable = opening payable + class delivery cost + converted-demo bonuses + payroll adjustments − actual payroll payments by paid date. Opening payable begins with the earliest available attendance/payroll history; any earlier balance must be reconciled separately.</p>'+table(['Month','Opening payable','Teacher expense','Payroll paid','Closing payable','Paid records','Paid records missing amount'],months.map(m=>[m.month,money(m.payableOpening),money(m.teacherExpense),money(m.payrollPaid),money(m.closingPayable),number.format(m.paidRows),number.format(m.missingPaid)]),'No payroll activity.')+'</section>'+
      '<section class="ri-panel"><h2>Refund and expiry treatment</h2><p>Recorded refund amounts: <b>'+money(refunds)+'</b>. Refunds remove FIFO prepaid value; the difference between carrying value released and recorded refund is a current-period revenue adjustment. Expired credits moved out of active prepaid fees: <b>'+money(expired)+'</b> carrying value across <b>'+number.format(months.reduce((a,m)=>a+m.expiredUnits,0))+'</b> classes. Expired value remains a separate pending-breakage balance and is not automatically recognised as revenue. Confirm breakage policy before release.</p><p>Expired pending balance at period end: <b>'+money(current.expiredPending||0)+'</b>.</p></section>'+
      '<section class="ri-panel"><h2>Migrated credit reconstruction</h2><p>'+number.format(reconstructed)+' zero-cash Payment credits have a reconstructed total value of '+money(reconstructedValue)+'. They are valued using historical student fee rates. Where Online and Offline rates are identical, the common applicable student fee is used irrespective of mode. If rates differ, a specific student mode preference or observed delivery history is used; if neither resolves the rate, the batch is left unpriced and flagged for review rather than estimated. Reconstructed value is non-cash and excluded from collections. Transfer-in credits inherit carrying value and are not valued twice.</p></section>'+
      '<section class="ri-panel"><h2>Reconciliation exceptions</h2>'+table(['Student','Teacher','Subject','Class date','Exception','Outstanding units','Estimated value'],exceptions,'No FIFO or transfer exceptions detected in this period.')+'</section>'+
      '<section class="ri-panel"><h2>Selected class consumption detail</h2>'+table(['Date','Student','Teacher','Subject','Class units','Tuition earned','Teacher cost','Unpriced units'],detail,'No class consumption for the selected filters.')+'</section>';
  }

  function attendanceWindowStart(weeks){
    const end=new Date(istToday()+'T00:00:00Z');
    end.setUTCDate(end.getUTCDate()-(weeks*7-1));
    return end.toISOString().slice(0,10);
  }
  function istToday(){return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date());}
  function attendanceDateLabel(value){
    if(!value)return '—';
    const p=String(value).slice(0,10).split('-').map(Number);
    return new Date(Date.UTC(p[0],p[1]-1,p[2])).toLocaleDateString('en-IN',{day:'numeric',month:'short',timeZone:'UTC'});
  }
  function prepaidAttendanceByStudent(weeks){
    if(data.scheduleLoadError)return null;
    const start=attendanceWindowStart(weeks),end=istToday(),byId=new Map(),byKey=new Map(),byStudent=new Map(),usedSessions=new Set();
    const key=(r)=>[r.student_id,r.teacher_id,r.subject_id,r.class_type,dateOf(r.date)].map(v=>String(v||'')).join('|');
    data.sessions.forEach(s=>{
      const id=String(s.id);byId.set(id,s);
      const k=key(s);if(!byKey.has(k))byKey.set(k,[]);byKey.get(k).push(s);
    });
    const lastAttended=new Map();
    data.sessions.forEach(s=>{
      if(s.status!=='Present'||!s.student_id||dateOf(s.date)>end)return;
      const id=String(s.student_id),d=dateOf(s.date);
      if(d>=String(lastAttended.get(id)||''))lastAttended.set(id,d);
    });
    const rows=(data.schedules||[]).filter(sc=>{
      const d=dateOf(sc.date),status=String(sc.status||'').toLowerCase();
      return sc.student_id&&d>=start&&d<=end&&status!=='cancelled';
    }).sort((a,b)=>dateOf(a.date).localeCompare(dateOf(b.date))||String(a.id).localeCompare(String(b.id)));
    rows.forEach(sc=>{
      const id=String(sc.student_id),stats=byId.get(String(sc.linked_session_id||''))||null;
      let session=stats&&String(stats.student_id)===id&&!usedSessions.has(String(stats.id))?stats:null;
      if(!session){
        const candidates=byKey.get(key(sc))||[];
        session=candidates.find(x=>!usedSessions.has(String(x.id)))||null;
      }
      const x=byStudent.get(id)||{scheduled:0,present:0,absent:0,unrecorded:0,lastAttended:lastAttended.get(id)||''};
      x.scheduled++;
      if(session){
        usedSessions.add(String(session.id));
        if(session.status==='Present')x.present++;
        else if(session.status==='Absent')x.absent++;
        else x.unrecorded++;
      }else x.unrecorded++;
      byStudent.set(id,x);
    });
    byStudent.forEach(x=>{x.recorded=x.present+x.absent;x.rate=x.recorded?x.present/x.recorded*100:null;});
    return byStudent;
  }
  function attendanceCell(studentId,attendance){
    if(!attendance)return '<div class="ri-attendance-cell"><span class="ri-attendance-pill neutral">Unavailable</span><small>Scheduled-class data could not be loaded</small></div>';
    const x=attendance.get(String(studentId));
    if(!x||!x.scheduled)return '<div class="ri-attendance-cell"><span class="ri-attendance-pill neutral">No scheduled classes</span><small>No past classes in this window</small></div>';
    let label='Insufficient data',tone='neutral';
    if(x.recorded===0&&x.scheduled>=4){label='Attendance not recorded';tone='warning';}
    else if(x.recorded>=4){
      if(x.rate>=85){label='Regular';tone='good';}
      else if(x.rate>=60){label='Irregular';tone='warning';}
      else{label='Poor regularity';tone='bad';}
    }
    const rate=x.rate===null?'':(' · '+Math.round(x.rate)+'%');
    const detail=x.recorded+' recorded of '+x.scheduled+' scheduled'+(x.unrecorded?' · '+x.unrecorded+' unrecorded':'');
    const last='Last attended: '+(x.lastAttended?attendanceDateLabel(x.lastAttended):'—');
    return '<div class="ri-attendance-cell"><span class="ri-attendance-pill '+tone+'">'+label+rate+'</span><small>'+detail+'</small><small>'+last+'</small></div>';
  }
  function studentBalanceTable(rows,attendance){
    const headers=['Student','Active batches','Remaining class units','Attendance regularity','Remaining value','Unpriced units','Reconstructed value'];
    return '<div class="ri-table-wrap"><table class="ri-table ri-prepaid-student-table"><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+(rows.length?rows.map(x=>'<tr><td><button type="button" class="ri-student-link" style="border:0;background:none;padding:0;color:inherit;text-decoration:underline;text-underline-offset:3px;cursor:pointer;font:inherit" title="Open Student Maintenance for '+esc(x.name)+'" aria-label="Open Student Maintenance for '+esc(x.name)+'" data-student-id="'+esc(x.id)+'" onclick="window.parent.postMessage({type:&quot;mylib:open-student-from-report&quot;,studentId:this.dataset.studentId,label:&quot;Prepaid Reconciliation&quot;},window.location.origin)">'+esc(x.name)+'</button></td><td>'+esc(x.batches)+'</td><td>'+esc(x.units)+'</td><td>'+attendanceCell(x.id,attendance)+'</td><td>'+esc(x.value)+'</td><td>'+esc(x.unpriced)+'</td><td>'+esc(x.reconstructed)+'</td></tr>').join(''):'<tr><td colspan="'+headers.length+'" class="ri-empty">No active prepaid balances.</td></tr>')+'</tbody></table></div>';
  }
  function renderPrepaidReconciliation(){
    const round=v=>Math.round((Number(v||0)+Number.EPSILON)*100)/100;
    const ledger=buildAccrualLedger(state.to+'-31'),batches=ledger.remainingBatches,tx=ledger.ledgerTransactions.filter(x=>monthInRange(x.date)).sort((a,b)=>a.date.localeCompare(b.date)||a.kind.localeCompare(b.kind));
    const byStudent=new Map();batches.forEach(b=>{const id=String(b.studentId||'unknown'),x=byStudent.get(id)||{student:(data.studentById.get(id)||{}).name||'Unknown student',units:0,value:0,unpriced:0,reconstructed:0,batches:0};x.units=round(x.units+b.remainingUnits);x.value=round(x.value+b.remainingValue);if(b.unpriced)x.unpriced=round(x.unpriced+b.remainingUnits);x.reconstructed=round(x.reconstructed+(b.reconstructedValue||0));x.batches++;byStudent.set(id,x);});
    const studentRows=Array.from(byStudent.entries()).sort((a,b)=>b[1].value-a[1].value).map(([id,x])=>({id,name:x.student,batches:number.format(x.batches),units:number.format(x.units),value:money(x.value),unpriced:number.format(x.unpriced),reconstructed:money(x.reconstructed)}));
    const batchRows=batches.map(b=>[b.createdDate,studentLink(b.studentId,(data.studentById.get(String(b.studentId))||{}).name||'Unknown student'),(data.teacherById.get(String(b.teacherId))||{}).name||'Unassigned',b.type,(data.subjectById.get(String(b.subjectId))||{}).name||'—',b.origin,number.format(b.remainingUnits),money(b.remainingValue),b.unpriced?'Unpriced':b.reconstructedValue>0&&b.reconstructedValue<b.remainingValue?'Mixed':b.reconstructedValue>0?'Reconstructed':'Cash-backed',b.source]);
    const txRows=tx.map(x=>[x.date,studentLink(x.studentId,(data.studentById.get(String(x.studentId))||{}).name||'Unknown student'),(data.teacherById.get(String(x.teacherId))||{}).name||'Unassigned',x.type,(data.subjectById.get(String(x.subjectId))||{}).name||'—',x.kind,number.format(x.units),money(x.cash),money(x.value),x.source,(x.allocations||[]).map((a,i)=>'Source '+(i+1)+' · '+a.units+' units · '+money(a.value)).join('; ')]);
    const totals=batches.reduce((a,b)=>({units:a.units+b.remainingUnits,value:a.value+b.remainingValue,unpriced:a.unpriced+(b.unpriced?b.remainingUnits:0),reconstructed:a.reconstructed+(b.reconstructedValue||0)}),{units:0,value:0,unpriced:0,reconstructed:0});
    return '<section class="ri-metrics">'+metric('Active unused prepaid fees',money(totals.value),'FIFO batch balances; all students and teachers')+metric('Remaining class credits',number.format(totals.units),'Active credits, not expired')+metric('Unpriced credits',number.format(totals.unpriced),'Units with no reliable carrying value')+metric('Reconstructed non-cash value',money(totals.reconstructed),'Migrated credits valued from fee history')+'</section>'+
      '<section class="ri-note"><b>Cut-off and interpretation</b><p>Balances are reconstructed from the full transaction history loaded by Revenue Intelligence. The selected To month is '+esc(state.to)+'. This is a ledger balance at the latest recorded transaction through that month, not a forecast through month-end. Filters do not change this company-wide liability.</p><p>Cash-backed, reconstructed and unpriced credits are shown separately. Transfers carry the source batch carrying value; they are not treated as new cash. Expired value is excluded from active prepaid fees and shown separately.</p></section>'+
      '<section class="ri-panel"><div class="ri-prepaid-heading"><div><h2>Student-level prepaid balance</h2><p>One row per student, aggregated across teacher and class-type pools. Values reconcile to the active unused prepaid fee total above.</p></div><label class="ri-period-control">Attendance window<select id="ri-attendance-weeks"><option value="4"'+(state.attendanceWeeks===4?' selected':'')+'>Last 4 weeks</option><option value="8"'+(state.attendanceWeeks===8?' selected':'')+'>Last 8 weeks</option><option value="12"'+(state.attendanceWeeks===12?' selected':'')+'>Last 12 weeks</option></select></label></div>'+studentBalanceTable(studentRows,prepaidAttendanceByStudent(state.attendanceWeeks))+'<div class="ri-attendance-explainer">Regularity uses past, non-cancelled scheduled classes in the selected window. Only linked Present and Absent attendance records enter the percentage; past classes without a record are shown as unrecorded, never assumed absent. At least 4 recorded classes are required for a Regular / Irregular / Poor classification. Regular: 85% or more · Irregular: 60–84% · Poor regularity: below 60%.</div></section>'+
      '<section class="ri-panel"><h2>Batch-level balance detail</h2><p>Each remaining prepaid batch, including original payment or transfer origin and its valuation classification.</p>'+table(['Batch date','Student','Teacher pool','Class type','Subject' ,'Origin','Remaining units','Remaining value','Valuation','Valuation source'],batchRows,'No remaining prepaid batches.')+'</section>'+
      '<section class="ri-panel"><h2>Transaction-level FIFO audit trail</h2><p>Transactions in the selected date range. Value is the carrying value added, consumed, transferred, refunded or expired. FIFO source-batch allocations are shown where applicable.</p><div class="ri-actions"><button type="button" id="ri-export-prepaid">Export prepaid reconciliation CSV</button></div>'+table(['Date','Student','Teacher','Class type','Subject' ,'Event','Class units','Cash amount','Carrying value','Basis','FIFO source batches'],txRows,'No prepaid ledger transactions in the selected period.')+'</section>'+
      '<section class="ri-panel"><h2>Expired value excluded from active prepaid</h2>'+table(['Student','Teacher','Class type','Expired units','Expired carrying value'],Array.from(ledger.expiredByPool.entries()).map(([k,v])=>{const p=k.split('|');return[studentLink(p[0],(data.studentById.get(p[0])||{}).name||'Unknown student'),(data.teacherById.get(p[1])||{}).name||'Unassigned',p[2],number.format(v.units),money(v.value)];}),'No expiry records.')+'</section>'+
      '<section class="ri-panel"><h2>Reconciliation exceptions</h2><p>Only unresolved shortages at the selected reporting cut-off are shown. Later qualifying payments and transfers settle earlier shortages first. Settled shortages remain in the transaction audit trail.</p>'+table(['Date','Student','Teacher','Subject','Class type','Exception','Outstanding units','Estimated credit value'],ledger.exceptions.filter(e=>e.date<=state.to+'-31').map(e=>{const s=data.sessions.find(r=>String(r.id)===String(e.id)),p=data.subscriptions.find(r=>String(r.id)===String(e.id)),r=s||p||{};return[e.date,studentLink(e.studentId||r.student_id,(data.studentById.get(String(e.studentId||r.student_id))||{}).name||'—'),(data.teacherById.get(String(e.teacherId||r.teacher_id))||{}).name||'—',(data.subjectById.get(String(e.subjectId||r.subject_id))||{}).name||'—',r.class_type||r.type||'—',e.kind,number.format(e.units),e.value==null?'Not reliably priced':money(e.value)];}),'No unresolved FIFO or transfer exceptions detected.')+'</section>';
  }
  function exportPrepaidCsv(){const ledger=buildAccrualLedger(state.to+'-31'),rows=[['Date','Student','Teacher','Class type','Subject','Event','Class units','Cash amount','Carrying value','Basis','FIFO source batches']].concat(ledger.ledgerTransactions.filter(x=>monthInRange(x.date)).map(x=>[x.date,(data.studentById.get(String(x.studentId))||{}).name||'Unknown student',(data.teacherById.get(String(x.teacherId))||{}).name||'Unassigned',x.type,(data.subjectById.get(String(x.subjectId))||{}).name||'—',x.kind,x.id,x.units,x.cash,x.value,x.source,(x.allocations||[]).map(a=>a.batchId+':'+a.units+':'+a.value).join('; ')]));const csv=rows.map(row=>row.map(v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"').join(',')).join('\r\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download='lib-prepaid-reconciliation-'+state.from+'-to-'+state.to+'.csv';link.click();URL.revokeObjectURL(url);}
  function renderQuality(rows){
    const issues=data.issues.filter(i=>monthInRange(i.row.date)&&(state.teacher==='all'||String(i.row.teacherId)===state.teacher)&&(state.student==='all'||String(i.row.studentId)===state.student)&&(state.subject==='all'||String(i.row.subjectId)===state.subject)&&(state.type==='all'||i.row.classType===state.type)&&(state.mode==='all'||i.row.mode===state.mode));
    const missingFee=issues.filter(i=>i.issue==='Missing app fee'||i.issue==='Missing subject category').length,missingTeacher=issues.filter(i=>i.issue==='Missing teacher rate'||i.issue==='Missing teacher').length,zero=issues.filter(i=>i.issue==='Zero teacher rate configured').length,invalid=issues.filter(i=>i.issue==='Invalid class count').length;
    return '<section class="ri-metrics">'+metric('Missing student fee',String(missingFee),'Attendance rows without fee rate')+metric('Missing teacher rate',String(missingTeacher),'Attendance rows without teacher rate')+metric('Zero teacher rate',String(zero),'Configured zero rates; verify intent')+metric('Invalid class count',String(invalid),'Rows excluded from rate multiplication')+'</section>'+
      '<section class="ri-panel"><h2>Financial data quality</h2><p>Resolve missing mappings or rates before relying on profitability totals.</p>'+table(['Issue','Date','Student','Teacher','Subject','Class type · mode','Class units'],issues.map(i=>[i.issue,i.row.date,studentLink(i.row.studentId,i.row.student),i.row.teacher,i.row.subject,i.row.classType+' · '+i.row.mode,number.format(i.row.count)]),'No rate or class-count issues for this period.')+'</section>'+
      '<section class="ri-note"><b>Rate mapping</b><p>Student fee overrides are effective-dated and subject-specific. App fees and teacher payment rates are keyed by subject category, class type and delivery mode. Historical snapshots are taken from Audit Log where available.'+(data.auditWarning?' Audit Log history could not be read; current maintenance rates are used.':'')+'</p></section>';
  }
  function render(){
    const rows=filteredRows(),totals=metrics(rows),tabs=[['overview','Overview'],['daily','Daily Income'],['students','Student Profitability'],['teachers','Teacher Profitability'],['subjects','Subject Profitability'],['cash','Collections & Costs'],['accrual','Accrual Preview'],['payroll-recon','Payroll Reconciliation'],['quality','Data Quality'],['prepaid-recon','Prepaid Reconciliation']];
    const body=state.tab==='daily'?renderDailyIncome(rows):state.tab==='students'?renderStudents(rows):state.tab==='teachers'?renderTeachers(rows):state.tab==='subjects'?renderSubjects(rows):state.tab==='cash'?renderCash():state.tab==='accrual'?renderAccrual():state.tab==='payroll-recon'?renderPayrollReconciliation():state.tab==='prepaid-recon'?renderPrepaidReconciliation():state.tab==='quality'?renderQuality(rows):renderOverview(rows,totals);
    const teachers=data.teachers.filter(x=>!x.archived).sort((a,b)=>a.name.localeCompare(b.name)),students=data.students.filter(x=>!x.archived).sort((a,b)=>a.name.localeCompare(b.name)),subjects=Array.from(new Map(data.subjects.slice().sort((a,b)=>a.name.localeCompare(b.name)).map(x=>[String(x.name||'').trim().toLocaleLowerCase(),x])).values());
    root.innerHTML='<main class="ri-shell"><header class="ri-header"><div><div class="ri-eyebrow">LIB EDUCATION · ADMIN ANALYTICS</div><h1>Revenue Intelligence</h1><p>Class-level fee value, teacher delivery cost and gross contribution.</p></div><button type="button" id="ri-refresh">Refresh</button></header>'+
      '<section class="ri-filters"><label>From month<input id="ri-from" type="month" value="'+esc(state.from)+'"></label><label>To month<input id="ri-to" type="month" value="'+esc(state.to)+'"></label>'+
      '<label>Teacher<select id="ri-teacher">'+options(teachers,state.teacher,'teachers')+'</select></label><label>Student<select id="ri-student">'+options(students,state.student,'students')+'</select></label><label>Subject<select id="ri-subject">'+options(subjects,state.subject,'subjects')+'</select></label>'+
      '<label>Class type<select id="ri-type"><option value="all">All types</option><option value="Group"'+(state.type==='Group'?' selected':'')+'>Group</option><option value="Individual"'+(state.type==='Individual'?' selected':'')+'>Individual</option></select></label>'+
      '<label>Mode<select id="ri-mode"><option value="all">Online + Offline</option><option value="Online"'+(state.mode==='Online'?' selected':'')+'>Online</option><option value="Offline"'+(state.mode==='Offline'?' selected':'')+'>Offline</option></select></label><button type="button" id="ri-export">Export class-level CSV</button></section>'+
      '<nav class="ri-tabs">'+tabs.map(x=>'<button type="button" data-tab="'+x[0]+'" class="'+(state.tab===x[0]?'active':'')+'">'+x[1]+'</button>').join('')+'</nav>'+
      ((totals.missingFee||totals.missingCost)?'<div class="ri-alert ri-warning">Some attendance class units have missing rates. Gross contribution includes only rows with both fee and teacher rates; see Data Quality.</div>':'')+
      body+'<footer class="ri-foot">Read-only report. Attendance is the source of truth for class type, delivery mode and class count. Present and Absent sessions are included; pending schedule rows are excluded. Cash collections, payroll payments and recorded expenses are separate from class-level gross contribution.</footer></main>';
    root.querySelectorAll('[data-profit-sort]').forEach(b=>b.addEventListener('click',()=>{const st=profitTableState[b.dataset.profitSort],key=b.dataset.sortKey;if(st.sort===key)st.dir=st.dir==='asc'?'desc':'asc';else{st.sort=key;st.dir='asc';}render();}));
    root.querySelectorAll('[data-profit-search]').forEach(el=>el.addEventListener('input',()=>{profitTableState[el.dataset.profitSearch].search=el.value;render();}));
    root.querySelectorAll('[data-profit-status]').forEach(el=>el.addEventListener('change',()=>{profitTableState[el.dataset.profitStatus].status=el.value;render();}));
    root.querySelectorAll('[data-profit-min]').forEach(el=>el.addEventListener('change',()=>{profitTableState[el.dataset.profitMin].min=el.value;render();}));
    root.querySelectorAll('[data-profit-max]').forEach(el=>el.addEventListener('change',()=>{profitTableState[el.dataset.profitMax].max=el.value;render();}));
    root.querySelectorAll('[data-profit-clear]').forEach(el=>el.addEventListener('click',()=>{const st=profitTableState[el.dataset.profitClear];st.search='';st.status='all';st.min='';st.max='';st.sort='contribution';st.dir='asc';render();}));
    root.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',()=>{state.tab=b.dataset.tab;render();}));
    ['from','to','teacher','student','subject','type','mode'].forEach(key=>{const el=document.getElementById('ri-'+key);if(el)el.addEventListener('change',ev=>{state[key]=ev.target.value;if(key==='from'&&state.from>state.to)state.to=state.from;if(key==='to'&&state.to<state.from)state.from=state.to;render();});});
    document.getElementById('ri-refresh').addEventListener('click',load);
    document.getElementById('ri-export').addEventListener('click',()=>exportCsv(rows));
    const prepaidExport=document.getElementById('ri-export-prepaid');if(prepaidExport)prepaidExport.addEventListener('click',exportPrepaidCsv);
    const attendanceWindow=document.getElementById('ri-attendance-weeks');if(attendanceWindow)attendanceWindow.addEventListener('change',ev=>{const weeks=Number(ev.target.value);if(![4,8,12].includes(weeks))return;state.attendanceWeeks=weeks;try{window.localStorage.setItem('ri-prepaid-attendance-weeks',String(weeks));}catch(_){}render();});
  }
  function exportCsv(rows){
    const header=['Date','Student','Teacher','Subject','Category','Class type','Mode','Attendance status','Class units','Student fee rate','Fee source','Fee value','Teacher rate','Teacher rate source','Teacher cost','Gross contribution'];
    const records=rows.map(r=>[r.date,r.student,r.teacher,r.subject,r.category,r.classType,r.mode,r.status,r.count,r.feeRate==null?'':r.feeRate,r.feeSource,r.revenue==null?'':r.revenue,r.teacherRate==null?'':r.teacherRate,r.teacherRateSource,r.cost==null?'':r.cost,r.contribution==null?'':r.contribution]);
    const csv=[header].concat(records).map(row=>row.map(v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"').join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');
    link.href=url;link.download='lib-revenue-intelligence-'+state.from+'-to-'+state.to+'.csv';link.click();URL.revokeObjectURL(url);
  }
  async function load(){
    root.innerHTML='<main class="ri-shell"><div class="ri-loading">Loading attendance, fee rates and payroll records…</div></main>';
    const r=await Promise.all([
      readAll('sessions','id,date,student_id,teacher_id,subject_id,class_type,mode,status,count,created_at','date'),
      readAll('students','id,name,archived,mode_preference','name'),
      readAll('teachers','id,name,archived,rates','name'),
      readAll('subjects','id,name,category,teacher_id','name'),
      readAll('categories','id,name,archived','name'),
      readAll('student_fee_rates','id,student_id,subject_id,class_type,rate,offline_rate,from_date,to_date','from_date'),
      readAll('fee_settings','id,rates,updated_at','updated_at'),
      readAll('subscriptions','id,student_id,teacher_id,subject_id,type,classes,amount_paid,date,kind,payment_reference,payment_remarks,transfer_group_id,expires_on,expired_batch_id,base_amount,discount_percent,discount_basis,discount_classes,discount_group','date'),
      readAll('teacher_payroll_records','id,teacher_id,month,adjustment,paid,paid_date,paid_reference,paid_amount,adjustment_note','month'),
      readAll('demo_logs','id,teacher_id,date,converted_at,status,bonus_amount','date'),
      readAll('expenses','id,expense_date,category,amount,notes','expense_date'),
      readAudit('teachers'),readAudit('fee_settings'),
      readAll('scheduled_classes','id,date,student_id,teacher_id,subject_id,class_type,status,linked_session_id','date').catch(error=>({__scheduleError:error}))
    ]);
    data.sessions=r[0];data.students=r[1];data.teachers=r[2];data.subjects=r[3];data.categories=r[4];data.studentRates=r[5];
    data.schedules=Array.isArray(r[13])?r[13]:[];data.scheduleLoadError=r[13]&&r[13].__scheduleError?(r[13].__scheduleError.message||'Scheduled classes could not be loaded.'):'';
    data.feeSettings=r[6].slice().sort((a,b)=>String(a.updated_at).localeCompare(String(b.updated_at))).slice(-1)[0]||{};
    data.subscriptions=r[7];data.payroll=r[8];data.demoLogs=r[9];data.expenses=r[10];data.teacherRateHistory=r[11];data.feeRateHistory=r[12];
    data.teacherById=new Map(data.teachers.map(x=>[String(x.id),x]));data.studentById=new Map(data.students.map(x=>[String(x.id),x]));
    data.subjectById=new Map(data.subjects.map(x=>[String(x.id),x]));data.categoryById=new Map(data.categories.map(x=>[String(x.id),x]));
    data.teacherRateEvents=new Map();
    data.teacherRateHistory.forEach(e=>{const id=String(e.record_id);if(!data.teacherRateEvents.has(id))data.teacherRateEvents.set(id,[]);data.teacherRateEvents.get(id).push(e);});
    const built=buildRows();data.attendanceRows=built.rows;data.issues=built.issues;render();
  }
  async function init(){
    if(!window.supabase||!window.supabase.createClient){fail('Supabase client did not load. Refresh and try again.');return;}
    db=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY);
    try{
      const auth=await db.auth.getSession();
      if(auth.error||!auth.data||!auth.data.session){fail('Sign in to My LIB first, then open Revenue Intelligence.');return;}
      const profile=await db.from('profiles').select('role,archived').eq('id',auth.data.session.user.id).single();
      if(profile.error||!profile.data||profile.data.role!=='Admin'||profile.data.archived){fail('Access restricted. Revenue Intelligence is available to active Admin accounts only.');return;}
      await load();
    }catch(error){fail(error&&error.message?error.message:'Could not load Revenue Intelligence.');}
  }
  init();
})();