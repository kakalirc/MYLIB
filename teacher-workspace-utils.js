/* Pure helpers for the Teacher Workspace attendance history. */
(function (root) {
  'use strict';

  function dateString(date) {
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }

  function historyBounds(range, from, to, now) {
    const current = now instanceof Date ? now : new Date(now || Date.now());
    const year = current.getFullYear();
    const month = current.getMonth();
    if (range === 'all') return { start: '0000-01-01', end: dateString(current) };
    if (range === 'month') {
      const requested = /^\\d{4}-\\d{2}$/.test(String(from || '')) ? String(from) : dateString(current).slice(0, 7);
      const [monthYear, monthNumber] = requested.split('-').map(Number);
      const start = requested + '-01';
      const last = new Date(monthYear, monthNumber, 0);
      const end = dateString(last) > dateString(current) ? dateString(current) : dateString(last);
      return { start, end };
    }
    if (range === 'custom') return { start: from || '0000-01-01', end: to && to < dateString(current) ? to : dateString(current) };
    if (range === 'fy') return { start: (month >= 3 ? year : year - 1) + '-04-01', end: dateString(current) };
    const months = range === '6m' ? 6 : 3;
    const targetMonth = new Date(year, month - months, 1);
    const lastDay = new Date(targetMonth.getFullYear(), targetMonth.getMonth() + 1, 0).getDate();
    const start = new Date(targetMonth.getFullYear(), targetMonth.getMonth(), Math.min(current.getDate(), lastDay));
    return { start: dateString(start), end: dateString(current) };
  }

  function filterAttendanceSessions(rows, range, from, to, now) {
    const bounds = historyBounds(range, from, to, now);
    if (bounds.start > bounds.end) return [];
    return (rows || []).filter(row => row && row.date && row.date >= bounds.start && row.date <= bounds.end);
  }

  function summarizeAttendanceSessions(rows) {
    let recordedClassCount = 0, presentCount = 0, absentCount = 0;
    (rows || []).forEach(row => {
      const count = Math.max(1, Number(row && row.count) || 1);
      recordedClassCount += count;
      const status = String(row && row.status || '').toLowerCase();
      if (status === 'present') presentCount += count;
      else if (status === 'absent') absentCount += count;
    });
    const attendancePct = presentCount + absentCount
      ? Math.round(presentCount / (presentCount + absentCount) * 100)
      : null;
    return { recordedClassCount, presentCount, absentCount, attendancePct };
  }

  const api = { historyBounds, filterAttendanceSessions, summarizeAttendanceSessions };
  root.libTeacherWorkspaceUtils = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
