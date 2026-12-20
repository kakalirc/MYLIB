import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
function section(start,end) {
  const a=html.indexOf(start),b=html.indexOf(end,a+start.length);
  assert(a>=0&&b>a,'Missing source section: '+start);
  return html.slice(a,b);
}
const days=['monday','tuesday','wednesday','thursday','friday','saturday','sunday'].map(day=>[day+'_count',day]);
const frequencyServer=[{id:'f1',student_id:'s1',subject_id:'h1',monday_count:2},{id:'f2',student_id:'s2',subject_id:'h1',monday_count:7}];
const scheduleServer=[{id:'a',student_id:'s1',subject_id:'h1',teacher_id:'t1',status:'Done',date:'2026-12-19',time:'17:00:00',class_type:'Group'},{id:'b',student_id:'s1',subject_id:'h1',teacher_id:'t1',status:'Pending',date:'2026-12-23',time:'18:00:00',class_type:'Group'},{id:'c',student_id:'s2',subject_id:'h1',teacher_id:'t1',status:'Pending',date:'2026-12-21',time:'19:00:00',class_type:'Group'}];
let queries=[],failTable='',renders=[];
const ctx=vm.createContext({
  currentRole:'Admin',currentUserId:'admin1',FREQUENCY_DAYS:days,frequencyLoading:false,frequencyLoadError:'',
  frequencyRows:[{id:'stale',student_id:'s1'},{id:'f2-cached',student_id:'s2',monday_count:3}],
  scheduledClasses:[{id:'obsolete',studentId:'s1',status:'Pending'},{id:'c-cached',studentId:'s2',status:'Pending'}],
  sb:{from:table=>{
    assert(['student_subject_frequency','scheduled_classes'].includes(table),'Only required schedule tables may be queried');
    const filters=[];
    const query={select:()=>query,eq:(key,value)=>{filters.push([key,value]);return query;},order:()=>query,range:async(from,to)=>{
      queries.push({table,filters:filters.slice(),from,to});
      if(failTable===table)return {data:null,error:{message:'network error'}};
      const rows=table==='student_subject_frequency'?frequencyServer:scheduleServer;
      return {data:rows.filter(row=>filters.every(([key,value])=>row[key]===value)).slice(from,to+1),error:null};
    }};
    return query;
  }},
  studentMaintScheduleState:null,studentMaintScheduleActive:id=>id==='s1',
  render:()=>renders.push({frequencyLoading:ctx.studentMaintScheduleState.frequencyLoading,scheduleLoading:ctx.studentMaintScheduleState.scheduleLoading})
});
vm.runInContext(section('async function selectAllPaged(', '// Same idea for database functions')+section('async function loadClassFrequencyRows(', '// Fetch only the fields needed for attendance-based recommendations.')+section('async function loadScheduledClasses(', 'async function loadTeacherNotes(')+section('async function loadStudentMaintScheduleData(', 'function studentMaintScheduleRefresh('),ctx);
const run=code=>vm.runInContext(code,ctx);
assert.equal((await run("loadClassFrequencyRows('s1')")).ok,true);
assert.equal((await run("loadScheduledClasses(undefined,'s1')")).ok,true);
assert.deepEqual(queries.map(q=>[q.table,q.filters]),[['student_subject_frequency',[['student_id','s1']]],['scheduled_classes',[['student_id','s1']]]]);
assert.equal(ctx.frequencyRows.find(row=>row.student_id==='s1').monday_count,2);
assert.equal(ctx.frequencyRows.find(row=>row.student_id==='s2').monday_count,3,'Preserve other student frequency cache');
assert(!ctx.frequencyRows.some(row=>row.id==='stale'),'Remove stale local rows only for selected student');
assert(ctx.scheduledClasses.some(row=>row.id==='c-cached'),'Preserve other student timetable cache');
assert.equal(ctx.scheduledClasses.find(row=>row.id==='a').status,'Done','Scoped read reconciles completed as well as Pending classes');
assert.equal(ctx.scheduledClasses.find(row=>row.id==='b').time,'18:00');
assert(!ctx.scheduledClasses.some(row=>row.id==='obsolete'));
failTable='student_subject_frequency';
assert.equal((await run("loadClassFrequencyRows('s1')")).ok,false);
assert.equal(ctx.frequencyLoadError,'','Scoped failure must not poison unrelated full-roster editor');
assert.equal(ctx.frequencyRows.find(row=>row.student_id==='s1').monday_count,2);
failTable='';
await run('loadClassFrequencyRows()');await run('loadScheduledClasses()');
assert.deepEqual(queries.slice(-2).map(q=>q.filters),[[],[]],'Existing full roster workflows retain full reads');
assert.equal(ctx.frequencyRows.find(row=>row.student_id==='s2').monday_count,7);
assert(ctx.scheduledClasses.some(row=>row.id==='c'));
const n=queries.length;
ctx.currentRole='Teacher';assert.equal((await run("loadClassFrequencyRows('s2')")).ok,false);assert.equal((await run("loadScheduledClasses(undefined,'s2')")).ok,false);
assert.equal(queries.length,n,'Non-admin scoped query must not run');
ctx.currentRole='Admin';
let finishFreq,finishSched;const calls=[];
ctx.loadClassFrequencyRows=id=>{calls.push(['frequency',id]);return new Promise(resolve=>{finishFreq=resolve;});};
ctx.loadScheduledClasses=(ids,id)=>{calls.push(['schedule',id]);return new Promise(resolve=>{finishSched=resolve;});};
ctx.studentMaintScheduleState={studentId:'s1'};
const loading=run('loadStudentMaintScheduleData(studentMaintScheduleState)');
await Promise.resolve();
assert.deepEqual(calls,[['frequency','s1'],['schedule','s1']]);
assert.equal(ctx.studentMaintScheduleState.frequencyLoading,true);
finishFreq({ok:true});await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(ctx.studentMaintScheduleState.frequencyLoading,false);
assert.equal(ctx.studentMaintScheduleState.scheduleLoading,true,'Weekly pattern is ready independently of timetable');
assert.equal(ctx.studentMaintScheduleState.loading,true);
assert.equal(ctx.studentMaintScheduleState.loadedAt,0);
assert.deepEqual(renders.at(-1),{frequencyLoading:false,scheduleLoading:true});
finishSched({ok:true});await loading;
assert.equal(ctx.studentMaintScheduleState.loading,false);
assert(ctx.studentMaintScheduleState.loadedAt>0);
// Execute the real early rendering branch with no fee, balance or enrollment
// computation APIs available. It must not touch these hidden sections.
const view=vm.createContext({
  studentMaintTab:'schedule',selectedStudentId:'s1',data:{students:[{id:'s1',name:'Selected Student'},{id:'s2',name:'Other Student'}]},
  byName:rows=>rows,studentLabel:s=>s.name,esc:s=>String(s),escAttr:s=>String(s),
  studentAddDraft:{name:'',parentMobile:'',studentMobile:'',matches:null},journeyReady:false,addConfirmMsg:{student:''},
  STUDENT_MAINT_TABS:[['profile','Profile'],['schedule','Schedule & Frequency']],
  subjectsForStudent:()=>{throw new Error('Hidden student balance computation');},
  studentRemaining:()=>{throw new Error('Hidden student balance computation');},
  renderStudentMaintSchedule:s=>'<div>Schedule '+s.id+'</div>',
  renderStudentMaintFrame:(s,tab,content)=>'<main>'+tab+content+'</main>'
});
vm.runInContext(section('function renderStudents()', '// ---------- render: class log ----------'),view);
const page=vm.runInContext('renderStudents()',view);
assert(page.includes('Schedule s1')&&page.includes('Other Student'),'Retain selected schedule and student picker without hidden financial work');
console.log('Student Schedule load checks passed: scoped reads, cache isolation, independent panels, session/role protection, and lightweight schedule rendering.');
