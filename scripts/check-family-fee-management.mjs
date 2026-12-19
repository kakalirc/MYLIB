import assert from 'node:assert/strict';
import fs from 'node:fs';
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const names = ["phoneKey","familyIndex","familyKeyOf","familyMembers","familyPendingRequests","familyParentName","familyPhoneList","familyPhones","familyNoDiscount","bulkTierFor","bulkDiscountFor","familyDiscountRequests","requestDiscountOf","discountLabel","familyDiscountSaved","familyFeeMessage","familyPaymentSignature","startMarkAllPaid","cancelMarkAllPaid","familyPaymentSelected","familyPaymentTotal","toggleFamilyPaymentRequest","markAllPaidFormHtml","confirmMarkAllPaid","settlePlan","settlePlanText","settleConfirm","applySettlePlan","studentFeeRequestsListHtml","pendingFeeRequests","studentSubscribed","studentUsed","studentRemaining","openReceipt"];
function extract(name) {
  const lines = html.split('\n');
  const i = lines.findIndex(l => l.startsWith('function '+name+'(') || l.startsWith('async function '+name+'('));
  assert(i >= 0, name);
  if (lines[i].trim().endsWith('}')) return lines[i];
  const end = lines.findIndex((l,j) => j > i && l === '}');
  assert(end > i, name); return lines.slice(i,end+1).join('\n');
}
const exercise = async function(assert) {
// Executed against extracted functions from the real application source.

let data, discountTiers, familyCache=null,familyCacheSig='', currentRole='Admin', markAllPaidStudentId=null, markingPaidId=null, familyPaymentSelection=new Set(), familyPaymentSnapshot='', familyPaymentBusy=false;
const FAMILY_MAX_CHILDREN=4, DISCOUNT_BASIS_TEXT={request:'bulk discount',child:'bulk discount (all subjects)',family:'family bulk discount'};
const todayStr='2026-12-19', upiId='', razorpayOn=false, feeContactMobile='', APP_LINK_LINES=[], RECEIPT_LOGO='', RECEIPT_SIGNATURE='';
let feeSettlementErrors=[], feeMessageForRequestId=null, feeMessageDraft='', feeMessageCopyStatus='', editingRequestId=null, rejectPaymentMsg={};
let calls=[], alerts=[], receipts=[], audits=[], elements={}, release, waitRpc=false;
const document={getElementById:id=>elements[id]||null}, window={open:()=>({document:{write:s=>receipts.push(s),close(){}}})};
const esc=x=>String(x??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;'), escAttr=esc;
const render=()=>{}, alert=x=>alerts.push(x), confirm=()=>true, rupees=n=>'₹'+n, studentName=id=>data.students.find(s=>s.id===id)?.name||id, studentNameWithCode=studentName, studentMaintenanceLink=(id,label)=>esc(label), subjectName=id=>id, subject=id=>({name:id});
const phoneNumbersFor=(id,type)=>data.studentPhoneNumbers.filter(p=>p.studentId===id&&p.type===type), requestMonthLong=()=>'', joinAnd=a=>a.join(' and '), parentWhyOf=()=>'', studentPoolRemainingForSubject=()=>0, requestIgnoredLeft=()=>false, remainingText=()=>'', inrText=n=>'₹'+n;
const markPaidFormHtml=()=>'', feeSettlementErrorsHtml=()=>'',billSeparatelyHtml=()=>'',familyWaChips=(id,msg)=>esc(msg),familyReminderHtml=()=>'', requestDiscountHint=()=>'', savedAtHtml=()=>'', calcNoteHtml=()=>'', paymentInitiated=()=>false;
const loadStudentsAndSubscriptions=async()=>{}, repriceFamilyRequests=async()=>'', aiOn=()=>false;
const sb={rpc:async(name,args)=>{
  assert.equal(name,'settle_fee_request'); calls.push(args);
  if(waitRpc) { waitRpc=false; await new Promise(r=>release=r); }
  let row=data.subscriptions.find(r=>r.id===args.p_request_id && r.kind==='Request');
  if(!row)return {data:[]};
  const p=args.p_payment, rem=args.p_remainder;
  Object.assign(row,{kind:p.kind,date:p.date,paymentReference:p.payment_reference,paidAt:'2026-12-19T00:00:00Z',classes:p.classes??row.classes,amountPaid:p.amount_paid??row.amountPaid});
  audits.push(row.id);
  if(rem) data.subscriptions.push({id:'rest-'+row.id,studentId:rem.student_id,subjectId:rem.subject_id,type:rem.type,classes:rem.classes,amountPaid:rem.amount_paid,kind:'Request',baseAmount:rem.base_amount,date:rem.date});
  return {data:[{id:row.id,kind:'Payment',paid_at:row.paidAt}]};
}};
function reset(){
  familyCache=null; familyCacheSig=''; markAllPaidStudentId=null;familyPaymentSelection.clear();familyPaymentBusy=false;currentRole='Admin';calls=[];alerts=[];receipts=[];audits=[];
  data={students:[{id:'a',name:'Alice',parentName:'Parent',mobileNumber:'9876543210'},{id:'b',name:'Bob',mobileNumber:'9876543210'},{id:'c',name:'Separate',mobileNumber:'9876543210',billSeparately:true}],studentPhoneNumbers:[],parentStudents:[],users:[],sessions:[],subscriptions:[]};
  discountTiers=[{minClasses:10,percent:10}];
  for(const id of ['a','b','c'])data.subscriptions.push({id:'req-'+id,studentId:id,subjectId:'Hindi',type:'Group',date:'2026-12-01',classes:5,baseAmount:500,amountPaid:id==='c'?500:450,discountBasis:id==='c'?'none':'family',discountPercent:id==='c'?0:10,kind:'Request'});
  elements={markAllPaidDate:{value:todayStr},markAllPaidAmount:{value:'900'},markAllPaidReference:{value:'TX-123'},markAllPaidRemarks:{value:'Combined'},markAllPaidSelectionSummary:{},markAllPaidConfirm:{}};
}
reset();
assert.deepEqual(familyMembers('a').map(s=>s.id),['a','b']); assert.deepEqual(familyMembers('c').map(s=>s.id),['c']);
assert.deepEqual(familyPhones('a'),['9876543210']);
const message=familyFeeMessage('a'); assert(message.includes('Alice')&&message.includes('Bob')&&!message.includes('Separate')&&message.includes('₹900'));
const view=studentFeeRequestsListHtml(data.students[0],[],true);
assert(view.includes('Family Fee Management')&&view.includes('Bob')&&view.includes('Record Family Payment')&&view.includes('Individual student fee requests'));
assert(!view.includes('Separate')); assert.equal(studentRemaining('a','Hindi','Group'),0);
startMarkAllPaid('a');
assert(markAllPaidFormHtml('a').includes('2 selected'));
await confirmMarkAllPaid();
assert.equal(calls.length,2);assert(calls.every(x=>x.p_payment.payment_reference==='TX-123'&&x.p_remainder===null));
assert.equal(studentRemaining('a','Hindi','Group'),5);assert.equal(studentRemaining('b','Hindi','Group'),5);
assert.equal(data.subscriptions.find(r=>r.id==='req-c').kind,'Request');
openReceipt('req-a');openReceipt('req-b');assert(receipts[0].includes('Alice')&&receipts[1].includes('Bob')&&receipts.every(x=>x.includes('TX-123')&&x.includes('450.00')));
assert.equal(audits.length,2);await confirmMarkAllPaid();assert.equal(calls.length,2);
reset();startMarkAllPaid('a');toggleFamilyPaymentRequest('req-b',false);assert.equal(elements.markAllPaidAmount.value,'450.00');
elements.markAllPaidAmount.value='500';await confirmMarkAllPaid();assert.equal(calls.length,1);assert.equal(calls[0].p_request_id,'req-a');assert.equal(calls[0].p_payment.amount_paid,500);assert.equal(data.subscriptions.find(r=>r.id==='req-b').kind,'Request');
reset();startMarkAllPaid('a');elements.markAllPaidAmount.value='700';await confirmMarkAllPaid();assert.equal(calls.length,2);assert.equal(calls[1].p_remainder.classes,3);assert.equal(studentRemaining('b','Hindi','Group'),2);
reset();startMarkAllPaid('a');data.subscriptions[0].amountPaid=460;await confirmMarkAllPaid();assert.equal(calls.length,0);assert(alerts.length);
reset();startMarkAllPaid('a');waitRpc=true;const first=confirmMarkAllPaid();await confirmMarkAllPaid();assert.equal(calls.length,1);release();await first;assert.equal(calls.length,2);
reset();data.subscriptions[0].baseAmount=null;startMarkAllPaid('a');elements.markAllPaidAmount.value='100';await confirmMarkAllPaid();assert.equal(calls.length,0);assert(alerts.length);
reset();currentRole='Parent';startMarkAllPaid('a');await confirmMarkAllPaid();assert.equal(calls.length,0);
reset();data.subscriptions[0].kind='Payment';assert(studentFeeRequestsListHtml(data.students[0],[],true).includes('Record Family Payment'));
console.log('Family fee management regression checks passed (mock database; no production writes).');

};
const run = Object.getPrototypeOf(async function(){}).constructor('assert', names.map(extract).join('\n') + '\n' + exercise.toString().slice(exercise.toString().indexOf('{')+1,exercise.toString().lastIndexOf('}')));
await run(assert);
