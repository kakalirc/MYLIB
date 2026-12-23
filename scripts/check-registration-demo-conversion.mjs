import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const cut = (start, end) => {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert(a >= 0 && b > a, start);
  return source.slice(a, b);
};
const registration = { id: 'reg-1', status: 'New', student_name: 'Test Student', parent_mobile: '9000000000' };
const doneDemo = { id: 'demo-done', studentName: 'Test Student', parentMobile: '9000000000', status: 'Done', date: '2026-12-18' };
const otherDemo = { ...doneDemo, id: 'demo-other', linkedStudentId: 'other-student' };
const cancelled = { ...doneDemo, id: 'demo-cancelled', status: 'Cancelled' };
const secondDemo = { ...doneDemo, id: 'demo-second', date: '2026-12-17' };
let rendered = '';
const context = vm.createContext({
  data: { students: [], studentPhoneNumbers: [], demoLogs: [doneDemo, otherDemo, cancelled, secondDemo], wixBookings: [] },
  regAcceptId: registration.id, regAcceptDraft: { name: registration.student_name, demoId: '', academicYear: '2026-27', parentLogin: true, studentLogin: false, acceptanceMode: 'create', distinctConfirmed: true },
  regDone: {}, regBusy: false, regProspectOriginalOpenFor: '', regTicked: new Set(),
  grades: [], boards: [], regFlags: () => [], regFamily: () => [], regCallLogHtml: () => '', byName: xs=>xs.slice().sort((a,b)=>a.name.localeCompare(b.name)),
  esc: x => String(x ?? ''), escAttr: x => String(x ?? ''), dayDate: x => x, copyBtnHtml: () => '',
  regGradeName: () => '', regBoardName: () => '', phoneKey: x => String(x ?? '').replace(/\D/g, ''),
  registration, render() { rendered = vm.runInContext('regCardHtml(registration)', context); }
});
vm.runInContext(cut('function regDraftSet(', 'async function regLinkDemo(') +
  cut('function regCardHtml(', 'function regListMatches('), context);
function button(mode) {
  return rendered.match(new RegExp('<button[^>]*onclick="regAccept\\(\'reg-1\',\'' + mode + '\'\\)"[^>]*>'))?.[0];
}
function disabled(mode) {
  const tag = button(mode);
  assert(tag, 'Missing acceptance button: ' + mode);
  return /\bdisabled\b/.test(tag);
}
function selectDemo(id) {
  const handler = rendered.match(/<select onchange="([^"]*regDraftSet\('demoId',this\.value\)[^"]*)"/)?.[1];
  assert(handler, 'Missing demo selection event');
  vm.runInContext('(function() {' + handler + '}).call({value:' + JSON.stringify(id) + '})', context);
}
context.render();
assert.equal(disabled('convert'), true);
assert.equal(disabled('without'), false);
assert(!rendered.includes('value="demo-other"'));
assert(!rendered.includes('value="demo-cancelled"'));
selectDemo('demo-done');
assert.equal(disabled('convert'), false, 'Selecting a matching Done demo must immediately enable conversion');
assert.match(rendered, /value="demo-done" selected/);
assert.equal(context.regAcceptDraft.academicYear, '2026-27');
assert.equal(context.regAcceptDraft.studentLogin, false);
selectDemo('demo-second');
assert.equal(disabled('convert'), false);
assert.match(rendered, /value="demo-second" selected/);
selectDemo('');
assert.equal(disabled('convert'), true, 'Clearing the selection must disable conversion again');
assert.match(rendered, /Select a matching demo to enable/);
selectDemo('demo-done');
context.data.demoLogs = [otherDemo, cancelled, secondDemo];
context.render();
assert.equal(disabled('convert'), true, 'A stale or ineligible selection must not be convertible');
assert.match(rendered, /selected demo is no longer eligible/);
context.data.demoLogs = [doneDemo];
context.render();
assert.equal(disabled('convert'), false);
context.regBusy = true;
context.render();
assert.equal(disabled('convert'), true);
assert.equal(disabled('without'), true);
context.regBusy = false;
context.data.demoLogs = [];
context.render();
assert.equal(disabled('convert'), true);
assert.match(rendered, /No matching demo found/);
console.log('Registration demo conversion regression tests passed.');
