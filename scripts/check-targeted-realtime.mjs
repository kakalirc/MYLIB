import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const cut = (a,b) => {
  const start=source.indexOf(a), end=source.indexOf(b,start);
  assert(start>=0 && end>start, a);
  return source.slice(start,end);
};
const calls=[];
const context=vm.createContext({
  console, Date, Map, Set, Promise, Error, Object, Array,
  isLoggedIn:true, currentRole:'Admin', currentTab:'dashboard', currentUserId:'own', currentLinkedId:'own', teacherPortalTab:'dashboard',
  studentSection:'home', starOn:false, appRealtimeStatus:'live', document:{visibilityState:'visible',querySelector:()=>null},navigator:{onLine:true},
  window:{scrollY:0,scrollTo(){}}, render(){}, hasUnsavedEditInProgress:()=>false, 
  setTimeout:()=>1, clearTimeout(){},
});
const stubNames=[...new Set([...cut('async function refreshAllData(silent, plan)', '// Only auto-refresh').matchAll(/\b(load[A-Z]\w+)\b/g)].map(m=>m[1]))];
for(const name of stubNames) context[name]=async(...args)=>{calls.push([name,...args]);return {ok:true}};
vm.runInContext(cut('const APP_REALTIME_TABLES = [','let appDataRealtimeChannel')+
  cut('let appDataRealtimeRefreshTimer = null;','function setupAppDataRealtime()')+
  cut('let isRefreshing = false;','// Only auto-refresh')+
  cut('function mergeAppRowsById(', 'async function loadSessions('),context);
const run=async(js)=>{calls.length=0;await vm.runInContext(js,context);return calls.map(x=>x[0]).sort()};
const uuid='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
assert.deepEqual(await run("refreshAllData(true,{full:false,dirty:new Map([['notifications',null]])})"),['loadNotifications']);
assert.deepEqual(await run("refreshAllData(true,{full:false,dirty:new Map([['sessions',new Set(['"+uuid+"'])]])})"),['loadSessions']);
assert.equal(calls[0][1].has(uuid),true);
assert.deepEqual(await run("refreshAllData(true,{full:false,dirty:new Map([['scheduled_classes',null]])})"),['loadScheduledClasses']);
assert.deepEqual(await run("refreshAllData(true,{full:false,dirty:new Map([['subscriptions',null]])})"),['loadFeeRequestRunState','loadStudentsAndSubscriptions']);
assert.equal(calls.find(x=>x[0]==='loadStudentsAndSubscriptions')[1].has('subscriptions'),true);
for(const role of ['Admin','Teacher','Student','Parent']){
  context.currentRole=role;
  const full=await run("refreshAllData(false)");
  for(const name of ['loadSessions','loadScheduledClasses','loadStudentsAndSubscriptions','loadNotifications','loadMyPhoto','loadMyAnnouncements','loadTeachersAndSubjects']) assert(full.includes(name),role+' '+name);
  assert.equal(full.includes('loadMyParentLinks'),role==='Parent');
}
context.currentRole='Admin';
assert.equal(vm.runInContext("appDataDirtyTables=new Map();appDataNeedsFullRefresh=false;markAppDataDirty('sessions',{new:{id:'"+uuid+"'}});markAppDataDirty('sessions',{old:{id:'"+other+"'}});appDataDirtyTables.get('sessions').size",context),2);
assert.equal(vm.runInContext("markAppDataDirty('sessions',{});appDataDirtyTables.get('sessions')",context),null);
assert.equal(vm.runInContext("markAppDataDirty('student_subjects',{});appDataNeedsFullRefresh",context),true);
assert.equal(vm.runInContext("mergeAppRowsById([{id:'a',date:'2026-01-01'},{id:'b',date:'2026-01-02'}],[{id:'b',date:'2026-01-03'}],new Set(['a','b'])).map(r=>r.id).join(',')",context),'b');
assert.equal(vm.runInContext("appDataFullRefreshedAt=Date.now();appDataNeedsFullRefresh=false;appDataRealtimeRefreshPending=false;requestAppDataResumeSync();appDataRealtimeRefreshPending",context),false);
context.appRealtimeStatus='offline';
assert.equal(vm.runInContext("requestAppDataResumeSync();appDataNeedsFullRefresh",context),true);
context.currentTab='appusage';
assert.equal(vm.runInContext("canRunAppDataRefresh()",context),false);
console.log('Targeted realtime regression tests passed (4 roles, mutations, fallback, and data merging).');
