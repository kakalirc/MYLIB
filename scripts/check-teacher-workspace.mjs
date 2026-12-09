import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const app = readFileSync('index.html', 'utf8');
const appraisal = readFileSync('teacher-appraisal/index.html', 'utf8');
const help = readFileSync('help-search.js', 'utf8');
const guide = readFileSync('guides-src/teacher.py', 'utf8');
const attendanceMigration = readFileSync('supabase/migrations/20261205120000_attendance_single_source_schedule_reconciliation.sql', 'utf8');
const teacherAuditMigration = readFileSync('supabase/migrations/20261206101000_audit_teacher_workflow_tables.sql', 'utf8');
const superadminMigration = readFileSync('supabase/migrations/20261206100000_superadmin_guard_destructive_admin_rpcs.sql', 'utf8');
const teacherAppraisalAccessMigration = readFileSync('supabase/migrations/20261206130000_teacher_appraisal_teacher_read_access.sql', 'utf8');
const require = createRequire(import.meta.url);
const workspaceUtils = require('../teacher-workspace-utils.js');


const requiredTabs = [
  'attendance','schedule','myfrequency','frequency','report','availability',
  'students','studentworkspace','studyplans','homework','questionbank','research',
  'knowledgearena','demoanalysis','classdelivery','teacherperformance',
  'appraisalframework','profile'
];
const missingTabs = requiredTabs.filter(key => !app.includes("'" + key + "'"));
const requiredFunctions = [
  'renderTeacherPortal','renderTeacherStudentWorkspace','teacherWorkspaceGo',
  'renderTeacherAttendance','renderTeacherSchedule','renderClassFrequencyTeacher'
];
const missingFunctions = requiredFunctions.filter(name => !app.includes('function ' + name + '('));
const requiredHelp = ["key: 'studentworkspace'","key: 'frequency'","key: 'weekly-setup'"];
const missingHelp = requiredHelp.filter(value => !help.includes(value));
const checks = [
  [appraisal.includes("meaningful.has(String(f))") && appraisal.includes("Screen opens, tab visits, student/subject selection and daily tips are excluded."), 'Formal appraisal digital adoption counts meaningful completed actions, not navigation'],
  [appraisal.includes("metric.id==='lib_methodology_workflow'") && appraisal.includes("context_verified") && appraisal.includes("student360_events"), 'Formal appraisal includes evidence-backed LIB Teaching Methodology workflow review'],
  [appraisal.includes("inPeriod(x.updated_at)") && appraisal.includes("Availability is included only when its record was created during this appraisal period."), 'Learning support and availability evidence are scoped to the appraisal period'],
  [appraisal.includes("String(x.updated_at||'').slice(0,10)>=start") && appraisal.includes("Only teacher notes updated during this appraisal period are included"), 'Professional record evidence is scoped to the appraisal period'],
  [appraisal.includes('reviewed_within_period') && appraisal.includes('plans_changed_after_period') && appraisal.includes('Not historically recoverable'), 'Study Plan and homework scores do not use post-period changes as historical evidence'],
  [appraisal.includes("prepareRecommendedConfigV16") && appraisal.includes("draftEffectiveFrom='2026-10-01'") && appraisal.includes("lib_methodology_workflow"), 'Version 16 draft preparation preserves Version 15 and sets the requested 1 October 2026 effective date'],
  [app.includes("appraisalHistory") && app.includes("from('teacher_appraisal_audit')") && app.includes("row.details.after.status === 'finalised'"), 'Star Teacher displays every finalised formal appraisal version from the protected audit history'],
  [app.includes("get_my_finalised_teacher_appraisals") && app.includes('renderTeacherFormalAppraisal(teacher)') && app.includes('teacherFormalAppraisalRows = []'), 'Teacher Star Teacher exposes the finalised appraisal section without adding a separate menu'],
  [app.includes("['starteacher', 'Star Teacher']") && app.includes("if (teacherPortalTab === 'starteacher')") && app.includes('Show monthly points game to teachers'), 'Formal appraisal remains accessible inside Star Teacher even when the monthly points game is switched off'],
  [teacherAppraisalAccessMigration.includes("details->'after'->>'status' = 'finalised'") && teacherAppraisalAccessMigration.includes("details->'after'->>'teacher_id'") && teacherAppraisalAccessMigration.includes('revoke all on function') && teacherAppraisalAccessMigration.includes('grant execute on function'), 'Teacher appraisal history RPC returns only own finalised AFTER snapshots and is explicitly permissioned'],

  [app.includes("p_student_id: studentId") && app.includes("student_id, student_name, student_code, subject_id, subject_name") && app.includes("value=\"activity\""), 'Teacher Student 360° usage stores student/subject context and exposes a Student Activity view'],
  [app.includes("title: 'Teacher Dashboard'") && app.includes("My Day, Action Centre, Student Care, Demos, Performance, Support and Notes"), 'Daily feature tip reflects the current dashboard tabs'],
  [app.includes("title: 'Student 360°'") && app.includes("Student Lifecycle"), 'Daily feature tip covers the current Student 360° workflow'],
  [teacherAuditMigration.includes('on public.homework') && teacherAuditMigration.includes('on public.study_plans') && teacherAuditMigration.includes('on public.student_subject_frequency') && teacherAuditMigration.match(/execute function public\.log_audit_event\(\)/g)?.length === 3, 'Teacher homework, study plans and frequency mutations use the existing global Audit Log trigger'],
  [superadminMigration.includes('full_database_reset()') && superadminMigration.includes('import_backup_data(jsonb)') && superadminMigration.includes('truncate_audit_log_before(timestamp with time zone)') && superadminMigration.includes('truncate_login_log_before(timestamp with time zone)') && superadminMigration.includes('or not am_i_superuser_admin()'), 'Destructive maintenance RPC migration requires Superadmin'],
  ...['methodology','overview','lifecycle','studyplan','lessonprep','schedule','attendance','homework','progress','notes','subscription'].map(tab => [
    app.includes("trackUse('student360.tab.' + tab, true, { studentId: teacherWorkspaceStudentId, subjectId: teacherWorkspaceTrackSubjectId() })") && app.includes("const allowed = ['methodology','overview','lifecycle','studyplan','lessonprep','schedule','attendance','homework','progress','notes','subscription']"),
    'Student 360° tab usage uses the existing global tracker (' + tab + ')'
  ]),
  [app.includes("title: 'My Availability'") && app.includes("subtab: 'availability'"), 'Daily feature tip opens My Availability inside Class Schedule'],
  [!app.includes('Frequency & Timing for detailed student/subject records'), 'Daily feature tip no longer references the retired Frequency & Timing workflow'],
  [app.includes('teacherQbAccess'), 'Question Bank access guard'],
  [app.includes('teacherResearchAccess'), 'Research access guard'],
  [app.includes('teacherFrameworkAccess'), 'Appraisal access guard'],
  [app.includes('teacher-workspace-utils.js'), 'Teacher Workspace utility is loaded by the app'],
  [app.includes('window.libTeacherWorkspaceUtils'), 'Student attendance history uses shared tested utilities'],
  [app.includes('weeklyPatternSetFrequency'), 'Combined weekday frequency editor'],
  [app.includes("teacherScheduleTab==='extra'") && app.includes(">Extra Class</button>"), 'Extra Class has its own teacher schedule tab'],
  [app.includes("sb.rpc('schedule_new_class'") && app.includes("result.error === 'not_subscribed'") && app.includes("result.error === 'over_limit'"), 'Extra Class uses existing server-side subscription and scheduled-limit validation'],
  [app.includes("studentPoolRemainingForSubject(scheduleDraft.studentId,scheduleDraft.subjectId,ty)"), 'Extra Class displays the existing shared subscription-pool balance'],
  [app.includes("upsert(payload,{onConflict:'student_id,subject_id'})"), 'Combined setup can create a missing frequency row'],
  [app.includes("onclick=\"teacherWorkspaceGo('schedule')\">Open Class Schedule</button>") && app.includes('Weekly frequency and timing setup are managed exclusively in Class Schedule'), 'Student 360 links to the single Class Schedule workflow without duplicating frequency setup'],
  [app.includes("teacherWorkspaceHistoryRange==='month'"), 'Student 360 has a specific-month attendance selector'],
  [guide.includes('Student 360°: the student 360° view'), 'Teacher PDF source section'],
  [guide.includes('Class Frequency and class timings together'), 'Teacher Guide explains the combined scheduling workflow'],
  [app.includes('function teacherTodayGiveAttendance(id)') && app.includes("setTeacherPortalTab('attendance')"), 'Dashboard class shortcut opens the single Give Attendance form'],
  [!app.includes('function confirmMarkDone(') && !app.includes('mark_scheduled_class_done'), 'Class Schedule and Extra Class have no second attendance-writing action'],
  [!app.includes('canMarkDone('), 'No legacy Mark done action remains in schedule/dashboard UI'],
  [guide.includes('Record Present or Absent, count, mode and remarks only in <b>Give Attendance</b>'), 'Teacher Guide identifies Give Attendance as the sole attendance workflow'],
  [attendanceMigration.includes("'already_linked'") && attendanceMigration.includes('pg_advisory_xact_lock'), 'Attendance schedule reconciliation is idempotent for retried session IDs'],
  [attendanceMigration.includes('reused_existing_attendance') && attendanceMigration.includes('multiple_matching_attendance_records'), 'Legacy completion RPC reuses one existing attendance row and rejects ambiguous matches']
];
const fixedNow = new Date(2026, 11, 5);
const dateRows = [
  { date: '2026-09-04', status: 'Present', count: 1 },
  { date: '2026-09-05', status: 'Present', count: 1 },
  { date: '2026-10-01', status: 'Present', count: 2 },
  { date: '2026-12-05', status: 'Absent', count: 1 },
  { date: '2026-12-06', status: 'Present', count: 1 }
];
const lastThree = workspaceUtils.filterAttendanceSessions(dateRows, '3m', '', '', fixedNow);
const lastSix = workspaceUtils.filterAttendanceSessions(dateRows, '6m', '', '', fixedNow);
const fy = workspaceUtils.filterAttendanceSessions(dateRows, 'fy', '', '', fixedNow);
const custom = workspaceUtils.filterAttendanceSessions(dateRows, 'custom', '2026-10-01', '2026-12-05', fixedNow);
const october = workspaceUtils.filterAttendanceSessions(dateRows, 'month', '2026-10', '', fixedNow);
const september = workspaceUtils.filterAttendanceSessions(dateRows, 'month', '2026-09', '', fixedNow);
const summary = workspaceUtils.summarizeAttendanceSessions(custom);
const rangeTests = [
  [lastThree.length === 3 && lastThree[0].date === '2026-09-05', 'Last 3 months uses a rolling inclusive date boundary and excludes future records'],
  [lastSix.length === 4 && lastSix[0].date === '2026-09-04', 'Last 6 months uses a rolling inclusive date boundary'],
  [fy.length === 4, 'Financial year starts on 1 April'],
  [custom.length === 2, 'Custom date boundaries are inclusive'],
  [october.length === 1 && october[0].date === '2026-10-01', 'Specific-month filter includes the selected calendar month'],
  [september.length === 2 && september[0].date === '2026-09-04' && september[1].date === '2026-09-05', 'Specific-month filter includes every record in the selected historical month'],
  [workspaceUtils.filterAttendanceSessions(dateRows, 'month', '2026-12', '', fixedNow).length === 1, 'Current-month filter excludes future-dated records'],
  [workspaceUtils.filterAttendanceSessions(dateRows, 'custom', '2026-10-01', '2026-12-10', fixedNow).length === 2, 'Custom ranges cannot include future-dated sessions'],
  [workspaceUtils.filterAttendanceSessions(dateRows, 'all', '', '', fixedNow).length === 4, 'All available history excludes future-dated records'],
  [summary.recordedClassCount === 3 && summary.presentCount === 2 && summary.absentCount === 1 && summary.attendancePct === 67,
    'Attendance summary weights multi-class attendance rows correctly'],
  [workspaceUtils.filterAttendanceSessions(dateRows, 'custom', '2026-12-06', '2026-10-01', fixedNow).length === 0,
    'Invalid reversed custom date range returns no rows']
];
const failedRangeTests = rangeTests.filter(([ok]) => !ok).map(([,label]) => label);
const failedChecks = checks.filter(([ok]) => !ok).map(([,label]) => label);
if (missingTabs.length || missingFunctions.length || missingHelp.length || failedChecks.length || failedRangeTests.length) {
  console.error(JSON.stringify({ missingTabs, missingFunctions, missingHelp, failedChecks, failedRangeTests }, null, 2));
  process.exit(1);
}
console.log('Teacher Workspace checks passed: ' + requiredTabs.length + ' tab keys, ' +
  requiredFunctions.length + ' core functions, Help topics, guide section and ' + rangeTests.length + ' attendance-history tests.');
