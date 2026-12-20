import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
function section(start,end) {
  const first=html.indexOf(start),last=html.indexOf(end,first+start.length);
  assert(first>=0&&last>first,'Missing source section: '+start);
  return html.slice(first,last);
}
const days=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map(day=>[day.toLowerCase()+'_count',day]);
const students=[{id:'p1',name:'First'},{id:'p2',name:'Second'},{id:'p3',name:'Archived',archived:true}];
const subjects=[{id:'s1',name:'Hindi',teacherId:'t1'},{id:'s2',name:'Hindi',teacherId:'t2'},{id:'s3',name:'Sanskrit',teacherId:'t3'}];
const frequencies={
  'p1:s1':{student_id:'p1',subject_id:'s1',monday_count:2,sunday_count:1,weekly_times:{Group:[{weekday:'1',occurrence:1,time:'16:00:00'},{weekday:'1',occurrence:2,time:'17:00'},{weekday:'0',occurrence:1,time:'10:00'}],Individual:[{weekday:'1',occurrence:1,time:'18:00'}]}},
  'p2:s3':{student_id:'p2',subject_id:'s3',tuesday_count:1,weekly_times:{Group:[{weekday:'2',occurrence:1,time:'12:00'}]}}
};
const scheduledClasses=[
  {id:'c1',studentId:'p1',subjectId:'s1',teacherId:'t1',classType:'Group',status:'Pending',date:'2026-12-21',time:'16:00'},
  {id:'c2',studentId:'p1',subjectId:'s2',teacherId:'t2',classType:'Individual',status:'Pending',date:'2026-12-23',time:'11:00'},
  {id:'other',studentId:'p2',subjectId:'s3',teacherId:'t3',classType:'Group',status:'Pending',date:'2026-12-21',time:'12:00'},
  {id:'done',studentId:'p1',subjectId:'s1',teacherId:'t1',classType:'Group',status:'Done',date:'2026-12-20',time:'09:00'},
  {id:'past',studentId:'p1',subjectId:'s1',teacherId:'t1',classType:'Group',status:'Pending',date:'2026-12-19',time:'09:00'}
];
let rpcCalls=[],loadCalls=[],editorCalls=[],rpcResult={ok:true},refreshResult={ok:true},confirmResult=true;
const context=vm.createContext({
  currentRole:'Admin',currentTab:'students',studentMaintTab:'schedule',selectedStudentId:'p1',todayStr:'2026-12-20',
  data:{students,subjects},scheduledClasses,studentMaintScheduleState:null,
  frequencyEditorContext:'setup',frequencyEditorOpen:false,frequencyEditStudentId:'',frequencyEditSubjectId:'',frequencyDraft:{},frequencyTimingDirty:false,frequencyTimingType:'',frequencyTimingDraft:{},frequencySuggestionContext:null,frequencySaving:false,frequencyMsg:'',frequencyLoadError:'',
  FREQUENCY_DAYS:days,TYPES:['Group','Individual'],frequencyRowFor:(student,subject)=>frequencies[student+':'+subject]||null,
  frequencyCountTotal:row=>days.reduce((total,[key])=>total+(Number(row?.[key])||0),0),
  byName:rows=>rows.slice().sort((a,b)=>a.name.localeCompare(b.name)),
  subjectsForStudent:id=>id==='p1'?subjects.slice(0,2):[subjects[2]],
  uniqueSubjectsForStudentFrequency:id=>id==='p1'?subjects.slice(0,2):[subjects[2]],
  scheduleTypeOptionsFor:(id,subject)=>subject==='s1'?['Group','Individual']:subject==='s2'?[]:['Group'],
  teacherName:id=>({t1:'Teacher One',t2:'Teacher Two',t3:'Teacher Three'}[id]||'Unknown'),
  subjectName:id=>subjects.find(s=>s.id===id)?.name||'Unknown',
  esc:s=>String(s),escAttr:s=>String(s),helpBtn:()=>'',render:()=>{},
  startFrequencyEditor:(student,subject,source)=>{editorCalls.push([student,subject,source]);context.frequencyEditorContext=source;context.frequencyEditorOpen=true;context.frequencyEditStudentId=student;context.frequencyEditSubjectId=subject;},
  renderFrequencyEditor:(teacher,source)=>{assert.equal(source,'student');return '<div>Shared frequency editor</div>';},
  confirm:()=>confirmResult,setTimeout:()=>{},document:{getElementById:()=>null},
  loadClassFrequencyRows:async()=>({ok:true}),
  loadScheduledClasses:async(ids)=>{loadCalls.push(ids?[...ids]:null);return refreshResult;},
  sb:{rpc:async(name,args)=>{assert.equal(name,'reschedule_scheduled_class');rpcCalls.push(JSON.parse(JSON.stringify(args)));return {data:rpcResult,error:null};}}
});
vm.runInContext(section('function studentMaintScheduleActive(', 'async function studentOpenWeeklySetup(')+section('async function studentOpenFrequency(', '// ---------- render: students ----------'),context);
const run=code=>vm.runInContext(code,context);
assert(html.includes("['schedule', 'Schedule & Frequency']"));
assert(html.includes("if(smTab==='schedule') return block1+block2+renderStudentMaintFrame(student,smTab,renderStudentMaintSchedule(student));"));
assert(html.includes('if (currentTab===\'students\' && t!==\'students\') resetStudentMaintSchedule()'));
const loading=run("renderStudentMaintSchedule(data.students[0])");
assert(loading.includes('Loading frequency'));
await context.studentMaintScheduleState.loadPromise;
const rendered=run("renderStudentMaintSchedule(data.students[0])");
assert(rendered.includes('Teacher One')&&rendered.includes('Teacher Two'),'Teacher-specific enrollments remain separate');
assert(rendered.includes('16:00, 17:00')&&rendered.includes('10:00'),'Multiple weekday occurrences and Sunday render');
assert(rendered.includes('18:00')&&rendered.includes('Not set'),'Group and Individual times display separately including missing timings');
assert(rendered.includes('Set frequency &amp; timings'),'Unpaid enrollment can configure recurring times');
assert(rendered.includes('2026-12-21')&&rendered.includes('2026-12-23'));
assert(!rendered.includes('Teacher Three')&&!rendered.includes('2026-12-19'),'No other student or past classes');
await run("studentOpenFrequency('p1','s2')");
assert.deepEqual(editorCalls.at(-1),['p1','s2','student']);
assert.equal(context.currentTab,'students');
assert.equal(context.studentMaintTab,'schedule');
assert(run("renderStudentMaintSchedule(data.students[0])").includes('Shared frequency editor'));
run("studentMaintFrequencyStart('p2','s3')");
assert.equal(editorCalls.length,1,'Cannot start editor for another student');
run("studentMaintScheduleFilter('s1')");
assert.deepEqual([...run("studentMaintUpcomingRows('p1', studentMaintScheduleState.subjectId)")].map(x=>x.id),['c1']);
run("studentMaintStartPendingEdit('other')");
run("studentMaintStartPendingEdit('done')");
run("studentMaintStartPendingEdit('past')");
assert.equal(context.studentMaintScheduleState.edit,null,'Only this student’s upcoming Pending classes are editable');
run("studentMaintStartPendingEdit('c1')");
run("studentMaintSetPendingEdit('date','2026-12-19')");
await run("studentMaintSavePendingEdit('c1')");
assert.equal(rpcCalls.length,0,'Reject moving to past');
run("studentMaintSetPendingEdit('date','2026-12-22')");
run("studentMaintSetPendingEdit('time','15:30')");
context.currentRole='Teacher';
await run("studentMaintSavePendingEdit('c1')");
assert.equal(rpcCalls.length,0,'Only admins can use the maintenance action');
context.currentRole='Admin';
rpcResult={ok:false,message:'Teacher is on leave'};
await run("studentMaintSavePendingEdit('c1')");
assert.equal(rpcCalls.length,1);
assert(context.studentMaintScheduleState.message.includes('Teacher is on leave'));
assert.equal(context.studentMaintScheduleState.edit.id,'c1','Keep edit on server rejection');
rpcResult={ok:true};
await run("studentMaintSavePendingEdit('c1')");
assert.deepEqual(rpcCalls.at(-1),{p_schedule_id:'c1',p_date:'2026-12-22',p_time:'15:30'});
assert.deepEqual(loadCalls.at(-1),['c1']);
assert.equal(context.studentMaintScheduleState.edit,null);
assert(context.studentMaintScheduleState.message.includes('Recurring frequency and timings were not changed'));
run("studentMaintStartPendingEdit('c1')");
refreshResult={ok:false,error:{message:'network error'}};
await run("studentMaintSavePendingEdit('c1')");
assert(context.studentMaintScheduleState.message.includes('Class change saved'));
assert(context.studentMaintScheduleState.scheduleError.includes('network error'));
run('resetStudentMaintSchedule()');
assert.equal(context.studentMaintScheduleState,null);
assert.equal(context.frequencyEditorOpen,false);
assert.equal(context.frequencyEditorContext,'setup');
context.selectedStudentId='p2';refreshResult={ok:true};
run("renderStudentMaintSchedule(data.students[1])");
await context.studentMaintScheduleState.loadPromise;
const second=run("renderStudentMaintSchedule(data.students[1])");
assert(second.includes('Teacher Three')&&!second.includes('Teacher One'));
context.selectedStudentId='p3';
run("resetStudentMaintSchedule()");
run("renderStudentMaintSchedule(data.students[2])");
await context.studentMaintScheduleState.loadPromise;
const archived=run("renderStudentMaintSchedule(data.students[2])");
assert(archived.includes('read-only')&&!archived.includes('Set frequency &amp; timings'));
assert.equal(run("studentMaintFrequencyAllowed('p3','s3')"),false);
console.log('Student Maintenance Schedule & Frequency checks passed (inline editor, scope, display, pending reschedule, rejected saves, refresh errors, and read-only archive).');
