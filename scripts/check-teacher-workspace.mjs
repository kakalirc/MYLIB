import { readFileSync } from 'node:fs';

const app = readFileSync('index.html', 'utf8');
const help = readFileSync('help-search.js', 'utf8');
const guide = readFileSync('guides-src/teacher.py', 'utf8');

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
const requiredHelp = ["key: 'studentworkspace'","key: 'frequency'"];
const missingHelp = requiredHelp.filter(value => !help.includes(value));
const checks = [
  [app.includes('teacherQbAccess'), 'Question Bank access guard'],
  [app.includes('teacherResearchAccess'), 'Research access guard'],
  [app.includes('teacherFrameworkAccess'), 'Appraisal access guard'],
  [guide.includes('Student Workspace: the student 360° view'), 'Teacher PDF source section']
];
const failedChecks = checks.filter(([ok]) => !ok).map(([,label]) => label);
if (missingTabs.length || missingFunctions.length || missingHelp.length || failedChecks.length) {
  console.error(JSON.stringify({ missingTabs, missingFunctions, missingHelp, failedChecks }, null, 2));
  process.exit(1);
}
console.log('Teacher feature-preservation checks passed: ' + requiredTabs.length + ' tab keys, ' +
  requiredFunctions.length + ' core functions, Help topics and guide section.');
