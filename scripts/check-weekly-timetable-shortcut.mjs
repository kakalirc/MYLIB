import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
function section(start,end) {
  const first=html.indexOf(start),last=html.indexOf(end,first+start.length);
  assert(first>=0&&last>first,'Missing source section: '+start);
  return html.slice(first,last);
}
const days=['monday','tuesday','wednesday','thursday','friday','saturday','sunday'].map(d=>[d+'_count',d]);
const student={id:'s1'}, other={id:'s2'};
const subject={id:'h1',teacherId:'t1'};
const baseRow={student_id:'s1',subject_id:'h1',monday_count:1,wednesday_count:1,weekly_times:{Group:[{weekday:'1',occurrence:1,time:'17:00:00'},{weekday:'3',occurrence:1,time:'18:00'}],Individual:[{weekday:'1',occurrence:1,time:'19:00'}]}};
let row=baseRow,frequencyCalls=0,scheduleCalls=0,selectionCalls=[],screens=[],pendingFrequency,pendingSchedule;
let mode='immediate';
const ctx=vm.createContext({
  Date,currentRole:'Admin',currentTab:'students',setupSubTab:'frequency',studentMaintTab:'schedule',selectedStudentId:'s1',selectedTeacherId:'t-other',
  data:{students:[student,other],subjects:[subject]},FREQUENCY_DAYS:days,TYPES:['Group','Individual'],todayStr:'2026-12-20',
  studentMaintScheduleState:{studentId:'s1',loadedAt:Date.now()-1000,loading:false,saving:false,frequencyError:'',scheduleError:''},
  frequencyLoading:false,frequencyLoadError:'',frequencySaving:false,submittingWeeklyPattern:false,
  weeklyPatternTeacherId:'t-other',weeklyPatternAdminFreqLoaded:false,weeklyPatternShortcutLoad:null,weeklyPatternShortcutScopeStudentId:'',weeklyPatternDraft:{studentId:'all',days:[]},weeklyPatternPreview:null,weeklyGeneratedView:null,weeklyPatternMsg:'',
  frequencyRowFor:(sid,subid)=>sid==='s1'&&subid==='h1'?row:null,
  studentMaintScheduleActive:sid=>ctx.currentRole==='Admin'&&ctx.currentTab==='students'&&ctx.studentMaintTab==='schedule'&&ctx.selectedStudentId===sid,
  subjectsForStudent:id=>id==='s1'?[subject]:[],uniqueSubjectsForStudentAndTeacher:id=>id==='s1'?[subject]:[],teacherSetFocusStudent:()=>{},scheduleTypeOptionsFor:()=>['Group','Individual'],
  selectTeacher:(id,deferRender)=>{selectionCalls.push([id,deferRender]);ctx.selectedTeacherId=id;},
  setTab:tab=>{assert.equal(ctx.setupSubTab,'teachers','Destination subtab must be set before navigation');if(ctx.currentTab==='students')ctx.studentMaintScheduleState=null;ctx.currentTab=tab;ctx.render();},
  render:()=>screens.push({teacher:ctx.selectedTeacherId,student:ctx.weeklyPatternDraft.studentId,days:JSON.parse(JSON.stringify(ctx.weeklyPatternDraft.days)),msg:ctx.weeklyPatternMsg,ready:!ctx.weeklyPatternShortcutLoad}),
  studentScrollToWeeklySetup:()=>{},
  loadClassFrequencyRows:()=>{frequencyCalls++;return mode==='deferred'?new Promise(resolve=>{pendingFrequency=resolve;}):Promise.resolve();},
  loadScheduledClasses:()=>{scheduleCalls++;return mode==='deferred'?new Promise(resolve=>{pendingSchedule=resolve;}):Promise.resolve({ok:true});}
});
vm.runInContext(section('const WEEKLY_SHORTCUT_CACHE_MS =','function studentScrollToWeeklySetup(')+section('function weeklyPatternLoadDaysFromFrequency(', 'async function saveWeeklyPatternPreferences(')+section('function weeklyPatternSetQuiet(', 'function weeklyPatternSetFrequency('),ctx);
const run=code=>vm.runInContext(code,ctx);
await run("studentOpenWeeklySetup('s1','h1','Group')");
assert.equal(frequencyCalls,0,'Recently loaded Student Maintenance must not re-fetch frequency');
assert.equal(scheduleCalls,0,'Recently loaded Student Maintenance must not re-fetch timetable');
assert.equal(screens.length,1,'One initial destination render');
assert.deepEqual(selectionCalls[0],['t1',true],'Teacher selection must defer its own render');
assert.deepEqual(screens[0].days.map(d=>d.time),['17:00','18:00'],'Counts and Group times ready at first paint');
assert.equal(screens[0].student,'s1');assert.equal(screens[0].teacher,'t1');
assert.equal(run("weeklyPatternShortcutBlocked('t1')"),false);
assert.equal(ctx.weeklyPatternShortcutScopeStudentId,'s1');
mode='deferred';
run("weeklyPatternSetQuiet('studentId','all')");
assert.equal(run("weeklyPatternShortcutBlocked('t1')"),true,'Broadening student scope requires full refresh');
assert.equal(frequencyCalls,1);assert.equal(scheduleCalls,1);
pendingFrequency();pendingSchedule({ok:true});
await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(run("weeklyPatternShortcutBlocked('t1')"),false);
assert.equal(ctx.weeklyPatternShortcutScopeStudentId,'');
assert.equal(ctx.weeklyPatternDraft.studentId,'all');
frequencyCalls=0;scheduleCalls=0;mode='immediate';
function returnToStudent(age,extra={}) {
  ctx.currentTab='students';ctx.studentMaintTab='schedule';ctx.setupSubTab='frequency';ctx.selectedStudentId='s1';
  ctx.frequencyLoadError='';ctx.studentMaintScheduleState={studentId:'s1',loadedAt:Date.now()-age,loading:false,saving:false,frequencyError:'',scheduleError:'',...extra};
}
returnToStudent(5);
await run("studentOpenWeeklySetup('s1','h1','Individual')");
assert.deepEqual(screens.at(-1).days.map(d=>d.time),['19:00',''],'Individual saved times do not borrow Group times');
assert.equal(frequencyCalls,0);
returnToStudent(61000);
mode='deferred';
const refreshing=run("studentOpenWeeklySetup('s1','h1','Group')");
assert.deepEqual(screens.at(-1).days.map(d=>d.time),['17:00','18:00'],'Stale cache still paints immediately');
assert.equal(frequencyCalls,1);assert.equal(scheduleCalls,1);
assert.equal(run("weeklyPatternShortcutBlocked('t1')"),true,'Do not generate with stale timetable while refresh is pending');
row={...baseRow,monday_count:2,wednesday_count:0,weekly_times:{Group:[{weekday:'1',occurrence:1,time:'15:00'},{weekday:'1',occurrence:2,time:'16:00'}]}};
pendingFrequency();pendingSchedule({ok:true});
await refreshing;
assert.deepEqual(screens.at(-1).days.map(d=>d.time),['15:00','16:00'],'Refresh replaces provisional counts and times with current database values');
assert.equal(run("weeklyPatternShortcutBlocked('t1')"),false);
returnToStudent(10,{scheduleError:'previous read error'});
const failed=run("studentOpenWeeklySetup('s1','h1','Group')");
pendingFrequency();pendingSchedule({ok:false,error:{message:'network unavailable'}});
await failed;
assert.equal(run("weeklyPatternShortcutBlocked('t1')"),true,'Refresh failure blocks preview and destructive clear actions');
assert(ctx.weeklyPatternMsg.includes('network unavailable'));
run('retryWeeklyShortcutRefresh()');
pendingFrequency();pendingSchedule({ok:true});
await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(run("weeklyPatternShortcutBlocked('t1')"),false);
returnToStudent(61000);
const abandoned=run("studentOpenWeeklySetup('s1','h1','Group')");
run('discardWeeklyPatternShortcut()');
assert.equal(ctx.weeklyPatternDraft.studentId,'all','Leaving a blocked shortcut clears the provisional draft');
assert.equal(ctx.weeklyPatternMsg,'');
ctx.currentTab='students';ctx.weeklyPatternDraft={studentId:'s2',days:[{time:'09:00'}]};
const before=screens.length;
pendingFrequency();pendingSchedule({ok:true});await abandoned;
assert.equal(screens.length,before,'Late refresh must not redraw a different student/teacher');
assert.equal(ctx.weeklyPatternDraft.studentId,'s2');
assert.equal(ctx.weeklyPatternDraft.days[0].time,'09:00');
ctx.currentRole='Teacher';
await run("studentOpenWeeklySetup('s1','h1','Group')");
assert.equal(screens.length,before,'Non-admin shortcut denied');
assert(html.includes("submittingWeeklyPattern || weeklyPatternShortcutBlocked(teacherId)"));
assert(html.includes("if(weeklyPatternShortcutBlocked(weeklyPatternTeacherId)) return;"));
assert(html.includes("submittingWeeklyPattern||shortcutBlocked?'disabled':''"));
console.log('Weekly timetable shortcut checks passed: immediate cache prefill, zero duplicate fetches, stale-data guard, retry, class-type isolation, and late-response safety.');
