
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../superadmin-backup.js', import.meta.url), 'utf8');
const fakeLong = 'a'.repeat(31999) + '😀' + 'b'.repeat(9000);
const longTable1 = 'teacher_appraisal_framework_visibility';
const longTable2 = 'teacher_appraisal_framework_visibility_audit';
const data = {
  students: Array.from({ length: 501 }, (_, i) => ({ id: i + 1, name: i === 0 ? '=1+1' : 'Student ' + i, data: i === 0 ? { note: 'test' } : null, secret_token: 'never export' })),
  [longTable1]: [{ id: 1, note: fakeLong }],
  [longTable2]: [{ id: 2, note: 'another table' }],
  empty_table: [],
  nullable: [{ field: null }],
};
const fields = { students: ['id', 'name', 'data'], [longTable1]: ['id', 'note'], [longTable2]: ['id', 'note'], empty_table: ['id', 'description'], nullable: ['field'] };
const manifest = { format: 'MYLIB_FULL_BACKUP', schema: 'public', generated_at: '2026-12-12T00:00:00Z',
  tables: Object.entries(data).map(([table, rows]) => ({ table, row_count: rows.length, columns: fields[table], excluded_columns: table === 'students' ? ['secret_token'] : [], primary_key: table === 'nullable' ? [] : ['id'] })) };

function setup({ shortPage = false, unauthorized = false, missingColumn = false } = {}) {
  const statuses = { completeExcelExportStatus: { style: {} }, completeExcelExportButton: { disabled: false }, fullBackupStatus: { style: {} } };
  const calls = [], downloads = [];
  const ctx = {
    window: {}, document: { getElementById: id => statuses[id] }, console: { error() {}, warn() {} },
    isCurrentUserSuperuserAdmin: () => !unauthorized, dangerZoneUnlocked: true,
    sb: { rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === 'superadmin_backup_start') return { data: { job_id: 'snapshot-test', manifest } };
      if (name === 'superadmin_backup_finish') return { data: true };
      if (name === 'superadmin_backup_snapshot_page') {
        const { p_table: table, p_offset: offset, p_limit: limit } = args;
        const rows = data[table].slice(offset, offset + limit).map(row => ({ ...row }));
        if (shortPage && table === 'students' && offset === 0) rows.pop();
        if (missingColumn && table === 'students' && offset === 0) delete rows[0].name;
        return { data: { table, offset, total: data[table].length, rows } };
      }
      throw Error('Unexpected RPC: ' + name);
    } },
    XLSX: {
      utils: {
        book_new: () => ({ SheetNames: [], Sheets: {} }),
        book_append_sheet: (wb, sheet, name) => {
          assert(name.length <= 31);
          assert(!wb.SheetNames.some(n => n.toLowerCase() === name.toLowerCase()));
          wb.SheetNames.push(name); wb.Sheets[name] = sheet;
        },
        aoa_to_sheet: rows => ({ rows: rows.map(r => Array.from(r)) }),
        sheet_add_aoa: (sheet, rows, { origin }) => {
          const r = origin === -1 ? sheet.rows.length : origin.r;
          for (let i = 0; i < rows.length; i++) sheet.rows[r + i] = Array.from(rows[i]);
        },
        encode_range: range => JSON.stringify(range),
      },
      writeFile: (wb, filename) => downloads.push({ wb, filename }),
    },
  };
  vm.runInNewContext(source, ctx);
  return { ctx, statuses, calls, downloads };
}

{
  const { ctx, calls, downloads, statuses } = setup();
  await ctx.window.createCompleteExcelExport();
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].filename, /^MYLIB-complete-database-export-.*\.xlsx$/);
  const wb = downloads[0].wb;
  assert.equal(wb.SheetNames[0], '__MYLIB_Readme');
  assert.equal(wb.SheetNames[1], '__MYLIB_Export_Index');
  const mapping = wb.Sheets.__MYLIB_Export_Index.rows.slice(1);
  assert.equal(mapping.length, 5);
  const sheetFor = table => wb.Sheets[mapping.find(r => r[0] === table)[1]];
  assert.equal(sheetFor('students').rows.length, 502);
  assert.equal(sheetFor('students').rows[1][1], '=1+1');
  assert.equal(sheetFor('students').rows[1][2], '{"note":"test"}');
  assert.equal(sheetFor('students').rows[501][0], 501);
  assert(!JSON.stringify(sheetFor('students')).includes('never export'));
  assert.deepEqual(sheetFor('empty_table').rows[0], ['id', 'description']);
  assert.equal(sheetFor('empty_table').rows.length, 1);
  assert.equal(sheetFor('nullable').rows.length, 2);
  assert.match(sheetFor(longTable1).rows[1][1], /Long value: LV-1/);
  assert.equal(sheetFor(longTable2).rows[1][1], 'another table');
  const chunks = wb.Sheets.__MYLIB_Long_Values.rows.slice(1);
  assert.equal(chunks.map(r => r[5]).join(''), fakeLong);
  assert(chunks.every(r => r[5].length <= 32000));
  assert(!/[\uD800-\uDBFF]$/.test(chunks[0][5]));
  assert.equal(calls.filter(c => c.name === 'superadmin_backup_snapshot_page' && c.args.p_table === 'students').length, 2);
  assert.equal(calls.at(-1).name, 'superadmin_backup_finish');
  assert.match(statuses.completeExcelExportStatus.textContent, /5 tables, 504 rows/);
  assert.equal(statuses.completeExcelExportButton.disabled, false);
}
for (const opts of [{ shortPage: true }, { missingColumn: true }]) {
  const { ctx, calls, downloads, statuses } = setup(opts);
  await ctx.window.createCompleteExcelExport();
  assert.equal(downloads.length, 0);
  assert.equal(calls.at(-1).name, 'superadmin_backup_finish');
  assert.equal(statuses.completeExcelExportStatus.style.color, 'var(--brick)');
}
{
  const { ctx, calls, downloads } = setup({ unauthorized: true });
  await ctx.window.createCompleteExcelExport();
  assert.equal(calls.length, 0);
  assert.equal(downloads.length, 0);
}
{
  const { ctx, calls, downloads } = setup();
  await Promise.all([ctx.window.createCompleteExcelExport(), ctx.window.createCompleteExcelExport(), ctx.window.createFullBackup()]);
  assert.equal(calls.filter(c => c.name === 'superadmin_backup_start').length, 1);
  assert.equal(downloads.length, 1);
}
console.log('Complete Excel export tests passed: snapshot paging, table naming, empty tables, credential omission, null rows, long text, error cleanup, authorization and concurrency.');
