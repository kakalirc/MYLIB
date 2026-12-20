import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function section(start,end) {
  const first=html.indexOf(start), last=html.indexOf(end,first+start.length);
  assert(first>=0 && last>first, 'Missing source section: '+start);
  return html.slice(first,last);
}
const days=['monday','tuesday','wednesday','thursday','friday','saturday','sunday'].map(d=>[d+'_count',d]);
const subjects=[
  {id:'s1',name:'Hindi',teacherId:'t1'},
  {id:'s2',name:'  HINDI  ',teacherId:'t2'},
  {id:'s3',name:'Sanskrit',teacherId:'t1'}
];
const students=[{id:'p1',name:'Student One',code:'One'},{id:'p2',name:'Student Two',code:'Two'},{id:'p3',name:'Student Three',code:'Three'}];
const teachers=[{id:'t1',name:'Teacher One'},{id:'t2',name:'Teacher Two'}];
const original={Group:[{weekday:'1',occurrence:1,time:'16:00:00'}],Individual:[{weekday:'1',occurrence:1,time:'18:00'}]};
let upserts=[], reads=0, confirmResult=true;
const context=vm.createContext({
  FREQUENCY_DAYS:days,TYPES:['Group','Individual'],
  frequencyEditorContext:'setup',currentRole:'Admin',currentLinkedId:'',frequencyEditStudentId:'p1',frequencyEditSubjectId:'s1',
  frequencyTimingType:'',frequencyTimingDraft:{},frequencyTimingDirty:false,frequencyDraft:{monday_count:2,...Object.fromEntries(days.slice(1).map(([key])=>[key,0]))},
  frequencySaving:false,frequencyEditorOpen:true,frequencyConfirmPending:false,frequencyMsg:'',frequencyLoadError:'',
  frequencyFilterSubjectId:'hindi',frequencyFilterTeacherId:'',frequencyFilterStatus:'all',frequencyFilterDay:'',
  frequencyMinWeekly:'',frequencyMaxWeekly:'',frequencySearch:'',frequencyFiltersApplied:true,frequencyNewPickerOpen:false,
  frequencyAttendanceLoading:false,frequencyAttendanceLoadError:'',frequencyLoading:false,
  data:{students,subjects,teachers},frequencyCountTotal:r=>days.reduce((sum,[key])=>sum+(Number(r?.[key])||0),0),
  frequencyRowFor:()=>({monday_count:2,weekly_times:original}),scheduleTypeOptionsFor:()=>['Group'],
  byName:a=>a.slice().sort((a,b)=>a.name.localeCompare(b.name)),
  buildFrequencyAttendanceIndex:()=>({}), uniqueSubjectsForStudentFrequency:id=>[subjects[students.findIndex(s=>s.id===id)]],
  subjectsForStudent:id=>[subjects[students.findIndex(s=>s.id===id)]],subjectsForStudentAndTeacher:()=>[],
  frequencyFilterMinWeeklyValue:()=>null,frequencyFilterMaxWeeklyValue:()=>null,
  frequencySuggestionDateWindow:()=>({start:'2026-09-01',end:'2026-11-30'}),frequencySuggestionDateLabel:d=>d,
  studentLabel:s=>s.name,teacherLabel:t=>t.name,studentMaintenanceLink:id=>id,helpBtn:()=>'',renderFrequencyEditor:()=>'',renderFrequencyAttendanceSuggestionCell:()=>'',
  esc:value=>String(value),escAttr:value=>String(value),render:()=>{},confirm:()=>confirmResult,
  loadClassFrequencyRows:async()=>{},
  sb:{from:table=>{
    assert.equal(table,'student_subject_frequency','No writes to existing scheduled classes, attendance or fees');
    return {
      select:columns=>{assert.equal(columns,'weekly_times');reads++;return {eq:()=>({eq:()=>({maybeSingle:async()=>({data:{weekly_times:original},error:null})})})};},
      upsert:async(payload,options)=>{assert.equal(options.onConflict,'student_id,subject_id');upserts.push(JSON.parse(JSON.stringify(payload)));return {error:null};}
    };
  }}
});
vm.runInContext(section('function frequencySubjectFilterKey(', 'function setFrequencyFilter(')+section('async function saveClassFrequency(', 'async function clearClassFrequency(')+section('function renderClassFrequencyAdmin(', 'function frequencyFilterMinWeeklyValue('),context);
const run=code=>vm.runInContext(code,context);
assert.equal(run('frequencySubjectFilterOptions(data.subjects).length'),2);
assert.equal(run('frequencySubjectFilterKey(data.subjects[0])'),run('frequencySubjectFilterKey(data.subjects[1])'));
const all=run('renderClassFrequencyAdmin()');
assert.equal((all.match(/<option value="hindi"/g)||[]).length,1);
assert(all.includes('>Teacher One</td>') && all.includes('>Teacher Two</td>'),'Subject filter includes both teacher-specific IDs');
assert(!all.includes('>Sanskrit</td>'),'Subject name filter excludes unrelated subjects');
context.frequencyFilterTeacherId='t2';
const narrowed=run('renderClassFrequencyAdmin()');
assert(!narrowed.includes('>Teacher One</td>') && narrowed.includes('>Teacher Two</td>'),'Teacher filter still narrows correctly');
run("frequencyTimingReset('p1','s1')");
assert.equal(context.frequencyTimingType,'Group');
assert.equal(context.frequencyTimingDraft['1:1'],'16:00');
assert(run('renderAdminFrequencyTimings()').includes('value="16:00"'));
assert.equal(run('frequencyTimingRows(frequencyDraft,frequencyTimingDraft).length'),2);
await run('saveClassFrequency(true)');
assert.equal(upserts.length,0,'Reject missing timing before writing');
run("frequencyTimingSet('1',2,'16:30')");
await run('saveClassFrequency(true)');
assert.equal(upserts.length,0,'Reject overlapping one-hour classes');
run("frequencyTimingSet('1',2,'17:00')");
await run('saveClassFrequency(true)');
assert.equal(upserts.length,1);
assert.equal(reads,1);
assert.deepEqual(upserts[0].weekly_times.Group,[{weekday:'1',occurrence:1,time:'16:00'},{weekday:'1',occurrence:2,time:'17:00'}]);
assert.deepEqual(upserts[0].weekly_times.Individual,original.Individual,'Other class type is preserved');
assert.equal(upserts[0].subject_id,'s1');
assert.equal(upserts[0].monday_count,2);
context.frequencyTimingDirty=false;
await run('saveClassFrequency()');
assert.equal(upserts.length,2);
assert(!('weekly_times' in upserts[1]),'Frequency-only save leaves timings untouched');
context.frequencyTimingDirty=true;confirmResult=false;
run("frequencyTimingSelectType('Individual')");
assert.equal(context.frequencyTimingType,'Group','Cancelled switch preserves draft');
confirmResult=true;
run("frequencyTimingSelectType('Individual')");
assert.equal(context.frequencyTimingDraft['1:1'],'18:00');
context.currentRole='Teacher';
await run('saveClassFrequency(true)');
assert.equal(upserts.length,2,'Teacher cannot invoke admin timing save');
assert.equal(run('renderAdminFrequencyTimings()'),'');
console.log('Admin frequency and timing checks passed (subject grouping, teacher filtering, recurrence, validation, type isolation and non-destructive writes).');
