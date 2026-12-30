const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const ctx=vm.createContext({});
vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../reports-module.js'),'utf8'),ctx);
const build=ctx.buildMonthlyCreditLedger;
const subjects=[{id:'hi',teacherId:'k'},{id:'sa',teacherId:'k'},{id:'en',teacherId:'e'},{id:'x'},{id:'y'}];
const sub=(studentId,subjectId,date,classes,kind='Payment',type='Group',transferGroupId='')=>({studentId,subjectId,date,classes,kind,type,transferGroupId});
const sess=(studentId,subjectId,date,count,status='Present',classType='Group')=>({studentId,subjectId,date,count,status,classType,teacherId:'substitute'});
const rows=[
sub('a','hi','2026-09-01',8),sub('a','sa','2026-10-01',4),
sub('a','hi','2026-10-02',-2,'TransferOut','Group','internal'),sub('a','sa','2026-10-02',2,'TransferIn','Group','internal'),
sub('a','hi','2026-10-03',-1,'Refund'),sub('a','sa','2026-10-04',-1,'Expiry'),
sub('a','hi','2026-10-05',99,'Request'),sub('a','hi','2026-10-30',100), // future
sub('a','hi','2026-10-06',-1,'TransferOut','Group','external'),sub('b','en','2026-10-06',1,'TransferIn','Group','external'),
sub('a','hi','2026-10-07',2,'Payment','Individual'),
sub('a','x','2026-10-07',2),sub('a','y','2026-10-07',3),
sub('a','sa','2026-11-01',20),
sub('a','en','2026-10-08',1,'Adjustment')];
const sessions=[sess('a','hi','2026-09-15',3),sess('a','sa','2026-10-05',2),sess('a','hi','2026-10-06',1,'Absent'),sess('a','hi','2026-10-07',0.5,'Present','Individual'),sess('a','en','2026-10-08',2)];
const result=build(rows,sessions,subjects,'2026-09','2026-10','2026-10-20');
const p=result.pools.find(p=>p.studentId==='a'&&p.teacherId==='k'&&p.type==='Group');
const [sep,oct]=p.rows;
assert.equal(sep.opening,0);assert.equal(sep.closing,5);assert.equal(oct.opening,5);
assert.equal(oct.credited,4);assert.equal(oct.transferIn,0);assert.equal(oct.transferOut,1);
assert.equal(oct.present,2);assert.equal(oct.absent,1);assert.equal(oct.consumed,3);assert.equal(oct.refunded,1);assert.equal(oct.expired,1);assert.equal(oct.closing,3);
assert.equal(p.subjects.reduce((x,s)=>x+s.rows[1].closing,0),oct.closing);
assert.equal(p.subjects.find(s=>s.subjectId==='hi').rows[1].transferOut,3);
assert.equal(result.pools.find(p=>p.studentId==='b').rows[1].closing,1);
assert.equal(result.pools.find(p=>p.studentId==='a'&&p.type==='Individual').rows[1].closing,1.5);
assert.equal(result.pools.filter(p=>!p.teacherId).length,2);
assert.equal(result.pools.find(p=>p.studentId==='a'&&p.teacherId==='e').rows[1].closing,-1);
const openingOnly=build(rows,sessions,subjects,'2026-10','2026-10','2026-10-20','a');
assert.equal(openingOnly.pools.find(p=>p.teacherId==='k'&&p.type==='Group').rows[0].opening,5);
assert.equal(openingOnly.pools.some(p=>p.studentId==='b'),false);
const future=build(rows,sessions,subjects,'2026-11','2026-11','2026-10-20');assert.equal(future.issues.length,1);
const invalid=build([sub('a','hi','2026-02-31',4)],[],subjects,'2026-02','2026-02','2026-02-28');assert.equal(invalid.issues.length,1);
const onlyAttendance=build([], [sess('a','hi','2026-10-05',1,'Absent')],subjects,'2026-10','2026-10','2026-10-20');
assert.equal(onlyAttendance.pools[0].rows[0].closing,-1);
const moved=build(rows,sessions,subjects.map(s=>s.id==='sa'?{...s,teacherId:'e'}:s),'2026-10','2026-10','2026-10-20');
assert.equal(moved.pools.find(p=>p.studentId==='a'&&p.teacherId==='k'&&p.type==='Group').rows[0].transferOut,3);
assert.equal(moved.pools.find(p=>p.studentId==='a'&&p.teacherId==='e').rows[0].transferIn,2);
console.log('Monthly credit ledger tests passed');

const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
assert.ok(html.includes("['utilisation', 'Attendance & Utilisation']"));
assert.ok(html.includes("renderStudentMaintFrame(student,smTab,creditMaintenanceHtml(student))"));
assert.ok(fs.readFileSync(require('node:path').join(__dirname,'../reports-module.js'),'utf8').includes("creditMonitorHtml()}"));

const tagged=(studentId,subjectId,date,classes,requestMonth,type='Group',kind='Payment',paymentReference='')=>({...sub(studentId,subjectId,date,classes,kind,type),requestMonth,paymentReference});
const attributionRows=[
 tagged('a','hi','2026-10-02',8,'2026-09-01'), // late September
 tagged('a','sa','2026-09-25',4,'2026-10-01'), // advance October
 tagged('a','hi','2026-10-18',3,'2026-11-01'), // advance next month
 tagged('a','hi','2026-10-19',2,'2026-09-01'), // additional paid credits for Sep
 tagged('a','hi','2026-10-19',99,'2026-09-01','Group','Request'), // unpaid remainder
 tagged('a','hi','2026-10-05',2,'','Group','Payment'), // unspecified manual
 tagged('a','sa','2026-10-09',1,'','Group','Payment','AUTO-2026-09'), // legacy
 tagged('a','sa','2026-10-10',-1,'2026-09-01','Group','Refund'), // refund keeps Oct
 tagged('a','sa','2026-10-11',-1,'2026-09-01','Group','Expiry'),
 tagged('a','hi','2026-10-21',100,'2026-09-01'), // actual future payment: exclude
];
const attrSessions=[sess('a','hi','2026-09-20',5),sess('a','sa','2026-10-11',2,'Absent')];
const subBasis=build(attributionRows,attrSessions,subjects,'2026-09','2026-11','2026-10-20');
const ar=subBasis.pools[0].rows;
assert.equal(subBasis.basis,'subscription');
assert.equal(ar[0].credited,11);assert.equal(ar[0].consumed,5);assert.equal(ar[0].closing,6);
assert.equal(ar[1].opening,6);assert.equal(ar[1].credited,6);assert.equal(ar[1].unassigned,2);assert.equal(ar[1].refunded,1);assert.equal(ar[1].expired,1);assert.equal(ar[1].absent,2);assert.equal(ar[1].closing,8);
assert.equal(ar[2].opening,8);assert.equal(ar[2].credited,3);assert.equal(ar[2].closing,11);
const paymentBasis=build(attributionRows,attrSessions,subjects,'2026-09','2026-10','2026-10-20',undefined,'payment');
const pr=paymentBasis.pools[0].rows;
assert.equal(paymentBasis.basis,'payment');assert.equal(pr[0].credited,4);assert.equal(pr[0].closing,-1);
assert.equal(pr[1].credited,16);assert.equal(pr[1].closing,11);assert.equal(pr[1].unassigned,2);
assert.equal(pr[1].closing,ar[2].closing);
const lateOpening=build(attributionRows,attrSessions,subjects,'2026-10','2026-10','2026-10-20');
assert.equal(lateOpening.pools[0].rows[0].opening,6);
assert.equal(ctx.creditSubscriptionMonth({requestMonth:'invalid',paymentReference:'AUTO-2026-12'}),'2026-12');
assert.equal(ctx.creditSubscriptionMonth({requestMonth:'2026-13-01'}),'');
assert.equal(ctx.creditMovementMonth({date:'2026-10-01',requestMonth:'2026-09-01',kind:'TransferIn'},'subscription'),'2026-10');
assert.equal(ctx.creditLatestMonth(attributionRows,'2026-10-20','payment'),'2026-10');
assert.equal(ctx.creditLatestMonth(attributionRows,'2026-10-20','subscription'),'2026-11');
assert.equal(build(attributionRows,attrSessions,subjects,'2026-11','2026-11','2026-10-20',undefined,'payment').issues.length,1);
assert.equal(ctx.monthlyCreditState.basis,'subscription');
console.log('Subscription month and payment date basis tests passed');
