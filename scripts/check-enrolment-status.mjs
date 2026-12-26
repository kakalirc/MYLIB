import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const src=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const sql=readFileSync(new URL('../supabase/migrations/20261226191028_enrolment_status_controls.sql',import.meta.url),'utf8');
const cut=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i+1);assert(i>=0&&j>i,a);return src.slice(i,j);};
const student={id:'student',name:'Test',classTypePreference:'Group'}, kakali={id:'h1',name:'Hindi',teacherId:'t1'}, meghna={id:'h2',name:'Hindi',teacherId:'t2'};
const data={students:[student],subjects:[kakali,meghna],studentSubjects:[
 {id:'e1',studentId:student.id,subjectId:kakali.id,status:'One-time',statusSupported:true},
 {id:'e2',studentId:student.id,subjectId:meghna.id,status:'Active',statusSupported:true}
],subscriptions:[{studentId:student.id,subjectId:kakali.id,kind:'Request'}]};
const scheduledClasses=[{studentId:student.id,subjectId:kakali.id,status:'Pending',date:'2027-01-04'}];
let writes=[],prompts=['Temporary revision','2027-01-05'];
const state={data,scheduledClasses,todayStr:'2026-12-26',TYPES:['Group','Individual'],currentRole:'Admin',selectedStudentId:student.id,
  subject:id=>data.subjects.find(s=>s.id===id),subjectName:()=> 'Hindi',teacherName:id=>id,
  studentRemaining:()=>4,studentSubscribed:()=>1,studentUsed:()=>1,
  subjectsForStudent:id=>data.subjects.filter(s=>data.studentSubjects.some(e=>e.studentId===id&&e.subjectId===s.id)),
  studentsForTeacher:()=>[student],studentNameWithCode:()=>student.name,studentLabel:s=>s.name,
  esc:x=>String(x??''),escAttr:x=>String(x??''),dayDate:x=>x,render(){},confirm:()=>true,prompt:()=>prompts.shift(),
  enrollMsg:'',demandPreviewRows:[{}],demandPreviewSnapshot:'old',weeklyPatternPreview:{},rebuildClassesPreview:{},aiRenewal:{},aiBatchRenewal:{},
  FREQUENCY_DAYS:[['monday_count']],frequencyRows:[{student_id:student.id,subject_id:kakali.id,monday_count:1},{student_id:student.id,subject_id:meghna.id,monday_count:1}],
  sb:{from(table){assert.equal(table,'student_subjects');let payload,filters={};return {update(p){payload=p;return this},eq(k,v){filters[k]=v;return this},async select(){writes.push({payload,filters});return {data:[{id:'e1',student_id:student.id,subject_id:kakali.id,...payload,enrolment_status_changed_at:'2026-12-26T00:00:00Z'}],error:null}}}}}
};
const ctx=vm.createContext(state);
vm.runInContext(cut('function enrolmentFromRow(', 'function subjectsForStudent(')+cut('function demandCalcFor(', 'function demandDataSignature(')+cut('function demandTypesForStudent(', 'function demandSortRows(')+cut('function renewalRows(', 'function renewalTypeCellHtml(')+cut('function rebuildEligiblePairs(', 'function buildRebuildPreview('),ctx);
assert.equal(ctx.enrolmentStatus(student.id,kakali.id),'One-time');
assert.equal(ctx.enrolmentStatus(student.id,meghna.id),'Active');
assert.match(ctx.demandCalcFor(student,kakali,'Group','2027-01').skip,/One-time/);
assert.equal(ctx.demandCalcFor(student,meghna,'Group','2027-01').neverPaid,true);
assert.equal(ctx.demandCalcFor(student,kakali,'Group','2027-01',false,true).neverPaid,true,'manual fee calculation remains available');
assert.deepEqual(Array.from(ctx.renewalRows(),r=>r.subjectId),[meghna.id]);
assert.match(ctx.enrolmentStatusWarnings(student.id,kakali.id),/pending fee request/);
assert.equal(ctx.enrolmentScheduleAllowed(student.id,kakali.id),true);
await ctx.changeEnrolmentStatus('e1','Paused');
assert.equal(writes.length,1);assert.equal(writes[0].filters.student_id,student.id);assert.equal(writes[0].filters.subject_id,kakali.id);
assert.equal(writes[0].payload.enrolment_resume_on,'2027-01-05');
assert.equal(ctx.enrolmentStatus(student.id,kakali.id),'Paused');
assert.match(ctx.enrolmentStatusWarnings(student.id,kakali.id),/upcoming class/);
assert(!ctx.enrolmentScheduleAllowed(student.id,kakali.id));
assert.deepEqual(Array.from(ctx.rebuildEligiblePairs([student.id]),r=>r.subjectId),[meghna.id,meghna.id]);
assert.equal(ctx.demandPreviewRows,null);
assert.equal(data.subscriptions.length,1);assert.equal(scheduledClasses.length,1);
for(const status of ['Stopped','Paused','One-time']){data.studentSubjects[0].status=status;assert.match(ctx.demandCalcFor(student,kakali,'Group','2027-01').skip,new RegExp(status));assert(!ctx.renewalRows().some(r=>r.subjectId===kakali.id));}
data.studentSubjects[0].status='Active';assert.equal(ctx.demandCalcFor(student,kakali,'Group','2027-01').neverPaid,true);assert(ctx.renewalRows().some(r=>r.subjectId===kakali.id));
assert.match(sql,/default 'Active'/);assert.match(sql,/before insert on public.subscriptions/i);assert.match(sql,/before insert on public.scheduled_classes/i);assert.match(sql,/es.enrolment_status in \('Paused','Stopped'\)/);assert(!/delete from public\.(subscriptions|scheduled_classes|student_subjects)/i.test(sql));
console.log('Enrolment status isolation, renewal and monthly fee exclusion, manual fee calculation, scheduling, reactivation and preservation checks passed.');
