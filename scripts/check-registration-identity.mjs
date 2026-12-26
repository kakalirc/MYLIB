import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function cut(start,end) {
  const a=source.indexOf(start), b=source.indexOf(end,a+1);
  assert(a>=0 && b>a,start);
  return source.slice(a,b);
}
const form={id:'reg1',status:'New',archived:false,student_id:null,student_name:'Test Student',parent_mobile:'9000000000',parent_name:'Test Parent'};
const student={id:'s1',name:'Test Student',code:'STU0001',archived:false,mobileNumber:'',parentName:''};
const sibling={id:'s2',name:'Other Child',code:'STU0002',archived:false,mobileNumber:form.parent_mobile,parentName:form.parent_name};
const demo={id:'d1',studentName:'Test Student',parentMobile:'9000000000',linkedStudentId:'s1',status:'Converted',date:'2026-12-19'};
const base=()=>({students:[],studentPhoneNumbers:[],demoLogs:[],wixBookings:[],registrations:[{...form}],users:[],parentStudents:[]});
let fresh, live, writes=[], confirms=[], confirmAnswer=true, refreshError=null, conflict=false;
const mockQuery=(table)=>{
  let op='select', payload, filters=[];
  const query={
    select(){return query;},eq(k,v){filters.push([k,v]);return query;},is(k,v){filters.push([k,v]);return query;},
    update(v){op='update';payload=v;return query;},insert(v){op='insert';payload=v;return query;},
    async maybeSingle(){
      if(op==='select'&&table==='registrations')return {data:{...live},error:null};
      if(op==='update'){writes.push({table,op,payload,filters});if(conflict)return {data:null,error:null}; Object.assign(live,payload);return {data:{id:live.id,student_id:live.student_id},error:null};}
      throw Error('Unexpected maybeSingle '+table+' '+op);
    },
    async single(){writes.push({table,op,payload,filters});return {data:{id:'created',student_code:'STU9999',...payload},error:null};},
    then(resolve,reject){writes.push({table,op,payload,filters});return Promise.resolve({data:[],error:null}).then(resolve,reject);}
  };return query;
};
const context=vm.createContext({
  currentRole:'Admin',currentUserId:'admin',currentTab:'registrations',regRecentEpoch:0,data:base(),regAcceptId:'',regRejectId:'',regAcceptDraft:{},regBusy:false,regMsg:'',regLastAcceptedId:'',regDone:{},
  regFilter:'New',regSearch:'',regDateFrom:'',regDateTo:'',regDuplicatesOnly:false,regCallsReady:false,regCallsDueOnly:false,regCallDueOn:()=>'',regCallLogHtml:()=>'',regTicked:new Set(),regReady:true,regSendTo:'',
  prospectQuotes:[],regProspectOriginalOpenFor:'',grades:[],boards:[],FAMILY_MAX_CHILDREN:6,
  phoneKey:n=>{const x=String(n??'').replace(/\D/g,'');return x.length>=10?x.slice(-10):'';},
  byName:xs=>xs.slice().sort((a,b)=>a.name.localeCompare(b.name)),
  isValidPersonName:n=>!!n&&!/\d/.test(n),regGuessAcademicYear:()=>'',regGradeName:()=>'',regBoardName:()=>'',dayDate:x=>x,
  esc:x=>String(x??''),escAttr:x=>String(x??''),render(){},trackUse(){},
  helpBtn:()=>'',regFlags:()=>[],copyBtnHtml:()=>'',waButtonHtml:()=>'',subjectsForStudent:()=>[],prospectQuoteLogHtml:()=>'<div>Quote history</div>',REGISTER_URL:'https://example.test/register',
  regWelcomeMessage:()=>'',regRefreshStudentCache:async()=>({ok:true}),
  loadRegistrations:async()=>{},loadDemoLogs:async()=>{},convertDemoForStudent:async()=>{writes.push({table:'DEMO_CONVERSION'});return {ok:true,message:''};},
  regOpenStudent(){},addConfirmMsg:{},callAdminFunction:async()=>{writes.push({table:'LOGIN'});return {data:{userId:'login'},error:null};},
  sb:{from:mockQuery},confirm:s=>{confirms.push(s);return confirmAnswer;},
  demoLinkMsg:''
});
vm.runInContext(cut('function regClearRecent(', 'async function loadRegistrations(')+cut('function regSetFilter(', 'function regSetListFilter(')+cut('function regPhones(', 'function regFamilyLogin(')+cut('function regOpenAccept(', 'async function regLinkDemo(')+cut('async function regAccept(', 'async function regRefreshStudentCache(')+cut('function regCardHtml(', 'function helpPanelHtml(')+cut('const demoCreateInFlight', '// Search box only refills'),context);
// Replace the real read helper with a controlled server snapshot only in the test sandbox.
context.regReadIdentityContext=async()=>refreshError?{error:{message:refreshError}}:{context:fresh};
function reset(cached,server=cached) {
  context.data=cached;fresh=server;live={...cached.registrations[0]};writes=[];confirms=[];confirmAnswer=true;refreshError=null;conflict=false;
  context.regAcceptId='';context.regBusy=false;context.regMsg='';context.regAcceptDraft={};context.regDone={};context.regTicked=new Set();context.regFilter='New';context.currentTab='registrations';
}
function open(mode=''){context.regOpenAccept('reg1',mode);return context.regAcceptDraft;}
let d=base();d.students=[student];d.demoLogs=[demo];reset(d);
let review=context.regIdentityReview(form);
assert.equal(review.students[0].student.id,'s1');
assert(review.students[0].reasons.includes('Already converted from demo'));
assert.equal(context.regDemoCandidates(form,'new-registration-student').length,0);
assert.equal(open().acceptanceMode,'link');
assert.equal(context.regAcceptDraft.existingStudentId,'s1');
await context.regAccept('reg1','link');
assert.equal(writes.length,1,'link only writes the registration');
assert.equal(writes[0].table,'registrations');
assert.equal(writes[0].payload.student_id,'s1');
assert.equal(writes[0].payload.status,'Accepted');
assert(writes[0].filters.some(x=>x[0]==='student_id'&&x[1]===null));
assert.equal(confirms.length,1);
// Accepted confirmation is retained but cannot be bulk rejected, and the accepted tab resolves its saved ID.
let acceptedHtml=context.renderRegistrations();
assert.match(acceptedHtml,/Accepted just now/);assert.match(acceptedHtml,/Student ID:.*STU0001/);
assert(!acceptedHtml.includes("regOpenAccept('reg1'"));assert(!acceptedHtml.includes('Reject ticked'));
assert.equal(context.data.registrations.filter(r=>r.status==='New').length,0);
await context.regAccept('reg1','link');assert.equal(writes.length,1,'accepted form cannot be accepted twice');
context.regSetFilter('Accepted');acceptedHtml=context.renderRegistrations();assert.match(acceptedHtml,/Student ID:.*STU0001/);assert.match(acceptedHtml,/regOpenStudent\('s1','subjects'\)/);assert(!acceptedHtml.includes('Accepted just now'));
context.regSetFilter('New');assert(!context.renderRegistrations().includes('Accepted just now'));
// An existing student with an unconverted demo can be accepted with explicit conversion.
d=base();d.students=[{...student,mobileNumber:form.parent_mobile}];d.demoLogs=[{...demo,status:'Done',linkedStudentId:''}];reset(d);open('link');context.regAcceptDraft.existingStudentId='s1';context.regAcceptDraft.demoId='d1';await context.regAccept('reg1','link-convert');assert.equal(writes[0].table,'registrations');assert.equal(writes[1].table,'DEMO_CONVERSION');assert.equal(writes.length,2);assert.equal(live.student_id,'s1');
// The already converted demo cannot be explicitly converted a second time.
d=base();d.students=[student];d.demoLogs=[demo];reset(d);open('link');context.regAcceptDraft.demoId='d1';await context.regAccept('reg1','link-convert');assert.equal(writes.length,0);assert.match(context.regMsg,/no longer eligible/);
// The demo belongs to another student: no overwrite and no conversion.
d=base();d.students=[student,sibling];d.demoLogs=[{...demo,status:'Done',linkedStudentId:'s2'}];reset(d);open('link');context.regAcceptDraft.existingStudentId='s1';context.regAcceptDraft.demoId='d1';await context.regAccept('reg1','link-convert');assert.equal(writes.length,0);
// Wix converted FK also works if the log is absent; a different-name shared contact is a warning, not an automatic choice.
d=base();d.students=[student];d.wixBookings=[{id:'w1',studentName:student.name,phone:form.parent_mobile,status:'Converted',convertedStudentId:'s1'}];reset(d);
assert(context.regIdentityReview(form).students[0].reasons.includes('Already converted from website demo'));
d=base();d.students=[{...student,name:'Short Name'}];d.demoLogs=[{...demo,studentName:'Short Name'}];reset(d);assert(context.regIdentityReview(form).hasWarning);assert.equal(open().existingStudentId,'');
d=base();d.students=[sibling];reset(d);review=context.regIdentityReview(form);assert.equal(review.hasWarning,false);assert.equal(review.family[0].id,'s2');assert.equal(open().family,'existing');assert.equal(context.regAcceptDraft.acceptanceMode,'');
// Archived/missing students cannot be selected, yet still warn before creation.
d=base();d.students=[{...student,archived:true}];d.demoLogs=[demo];reset(d);assert.equal(open().existingStudentId,'');assert(context.regIdentityReview(form).hasWarning);context.regChooseExisting('reg1','s1');await context.regAccept('reg1','link');assert.equal(writes.length,0);
d=base();d.demoLogs=[demo];reset(d);assert(context.regIdentityReview(form).missing.length);
// Manual search by alternate parent phone/name/code works even with no suggestion.
d=base();d.students=[{...sibling,mobileNumber:'',parentName:'Another Parent'}];d.studentPhoneNumbers=[{studentId:'s2',type:'parent',number:'9888888888'}];reset(d);open('link');context.regAcceptDraft.studentSearch='9888888888';assert.match(context.regStudentSearchOptions(form),/STU0002/);context.regAcceptDraft.studentSearch='another parent';assert.match(context.regStudentSearchOptions(form),/STU0002/);context.regAcceptDraft.studentSearch='stu0002';assert.match(context.regStudentSearchOptions(form),/STU0002/);
// A stale tab is blocked before INSERT even if the admin previously chose Create.
d=base();let server=base();server.students=[student];server.demoLogs=[demo];reset(d,server);open('create');await context.regAccept('reg1','without');assert.equal(writes.length,0);assert.match(context.regMsg,/Possible existing student/);assert.equal(context.regAcceptDraft.distinctConfirmed,false);
// A duplicate warning cannot be bypassed simply by invoking the handler.
reset(server);open('create');await context.regAccept('reg1','without');assert.equal(writes.length,0);
// A rejected/archived or concurrently linked form cannot be used to write/overwrite links.
reset(server);open('link');live.status='Accepted';await context.regAccept('reg1','link');assert.equal(writes.length,0);
reset(server);open('link');conflict=true;await context.regAccept('reg1','link');assert.equal(writes.length,1);assert.match(context.regMsg,/Could not link/);
reset(server);open('link');confirmAnswer=false;await context.regAccept('reg1','link');assert.equal(writes.length,0);
reset(server);open('link');refreshError='network';await context.regAccept('reg1','link');assert.equal(writes.length,0);
// A previously-linked incomplete form is link-only, regardless of the chosen new-student action.
d=base();d.students=[student];d.registrations[0].student_id='s1';reset(d);assert.equal(open('create').acceptanceMode,'link');await context.regAccept('reg1','without');assert.equal(writes.length,0);
// New-student workflow still inserts a student and accepts the form, with optional logins disabled here.
d=base();reset(d);open('create');Object.assign(context.regAcceptDraft,{parentLogin:false,studentLogin:false});await context.regAccept('reg1','without');assert.equal(writes[0].table,'students');assert.equal(writes.filter(w=>w.table==='registrations').length,2);assert.equal(live.status,'Accepted');
assert.match(context.renderRegistrations(),/Student ID:.*STU9999/);
context.regClearRecent();assert(!context.renderRegistrations().includes('Accepted just now'));
context.regSetFilter('Accepted');assert.match(context.renderRegistrations(),/Student ID:.*STU9999/);
// Persistent ID works after a fresh page load with no in-memory acceptance result.
context.regDone={};assert.match(context.renderRegistrations(),/Student ID:.*STU9999/);
// Missing linkage is explicit, never a guessed student ID.
context.data.registrations[0].student_id=null;assert.match(context.renderRegistrations(),/No linked student/);
// A successful new-student demo conversion must also stay in Registrations.
d=base();d.demoLogs=[{...demo,status:'Done',linkedStudentId:''}];reset(d);open('create');
Object.assign(context.regAcceptDraft,{parentLogin:false,studentLogin:false,demoId:'d1'});
let navigated=false;context.regOpenStudent=()=>{navigated=true;};
await context.regAccept('reg1','convert');
assert.equal(live.status,'Accepted');assert(writes.some(w=>w.table==='DEMO_CONVERSION'));
assert(!navigated);assert.match(context.renderRegistrations(),/Student ID:.*STU9999/);
// Reverse direction: a stale demo cannot create another student, and a name match requires explicit confirmation.
d=base();d.demoLogs=[{...demo,status:'Done',linkedStudentId:''}];server=base();server.demoLogs=[demo];server.students=[student];reset(d,server);await context.createAndLinkDemo('d1','Test Student');assert.equal(writes.length,0);assert.match(context.demoLinkMsg,/already been converted/);
server=base();server.demoLogs=d.demoLogs;server.students=[student];reset(d,server);confirmAnswer=false;await context.createAndLinkDemo('d1','Test Student');assert.equal(writes.length,0);assert.match(confirms[0],/Possible existing student/);
// Tabs split archived records from active counts and filters; form sharing/quotes stay independent.
d=base();d.registrations=[];reset(d);const html=context.renderRegistrations();for(const label of ['New Registrations','Accepted','Rejected','Archived','Send Registration Form','Prospect Fee Calculator','Saved Fee Quotes'])assert(html.includes(label));assert(!html.includes('Quote history'));
context.regFilter='Quotes';assert(context.renderRegistrations().includes('Quote history'));context.regFilter='Send';assert(context.renderRegistrations().includes('Send link on WhatsApp'));
context.regFilter='New';context.regSearch='9000000000';assert(context.regListMatches(form));context.regSearch='not found';assert(!context.regListMatches(form));
console.log('Registration identity, safe linking, duplicate review, reverse demo guard and tabs tests passed.');
