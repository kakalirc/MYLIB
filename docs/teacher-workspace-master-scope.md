# MY LIB Teacher Workspace — Master Scope & Preservation Checklist

Status: Working scope for PR #449. This is the source-of-truth checklist for the Teacher Login redesign. Items marked **Audit required** must be verified against the live branch before implementation is declared complete.

## Non-negotiable release rules
- No existing teacher feature, action, report, permission boundary, validation, data field, history or business rule is to be removed or silently changed.
- Existing database tables, RPCs, RLS policies and authoritative calculations remain authoritative unless a separately reviewed migration is justified.
- Every existing teacher destination must be mapped to the redesigned workspace and covered by a preservation/regression test.
- No production merge or deployment until the owner explicitly approves after preview review.
- Any new combined workflow must validate the entire draft before writing; failures must be visible and must not silently imply that all steps succeeded.

## Master checklist

| Existing functionality | Proposed new location / workflow | Preservation and test requirement |
|---|---|---|
| Dashboard / Teacher Home | **Home**: daily priorities, classes, attendance to complete, homework to review, students needing setup and quick search | Preserve current dashboard content, counts, quick actions, Star Teacher visibility and pending-action counts; compare counts against source records |
| Pending Action Items | **Home → Needs attention**, with a dedicated full list still available | Preserve all action types, counts, deep links, dismissal/completion semantics and role access |
| Star Teacher | **My Performance → Star Teacher** (also retain current quick entry when enabled) | Preserve points, eligibility, progress, history and feature flag |
| Give Attendance | **My Work → Attendance** and direct action from Student 360 / Today’s Classes (prefills the same form) | The only workflow that creates attendance rows; preserve student/subject/type/mode/status/count/remarks, shared-pool balance, confirmation, month locks, edits/deletes, permissions and audit behaviour. Saving attendance automatically reconciles the matching timetable entry. No second attendance-writing action is permitted in Class Schedule. |
| Teacher attendance day/month view | **My Work → Attendance history** | Preserve selected-day and month views, current-month editability, historical read-only behaviour, export and status semantics |
| Student-wise attendance history | **Student 360 → Attendance**, with month selector and custom date range | Filter by selected student, teacher and subject; preserve multi-class count weighting, statuses, historical immutability and export; test month boundaries, empty and custom ranges |
| Class Schedule | **My Schedule → Timetable tab** | Timetable contains day/month views, existing future pending classes, class grouping, status, class editing, cancellation/clear behaviour and exports. It does not create attendance. Done status is derived by linking the attendance record saved through Give Attendance; preserve undo permissions and all schedule-edit rules. |
| Extra Class | **My Schedule → Extra Class tab** | Keep the one-off class form separate from the timetable and weekly pattern. Preserve student/subject/type/date/time fields, contextual Help, shared subscription-pool balance display, server-side subscription/scheduled-limit validation, leave checks, success/error messages and schedule refresh. Admin layout remains unchanged. |
| My Students Class Frequency | **My Schedule → Weekly Pattern tab** | Keep recurring frequency configuration separate from the live timetable; preserve existing frequency rows, filters, suggestions, attendance-based recommendation and frequency summary |
| Class Frequency Setup | **My Schedule → Weekly Pattern tab** and **Student 360 → Schedule → Weekly frequency & timings**, plus a searchable full management view | Preserve all seven weekday integer counts, per-student/subject uniqueness, existing frequency suggestions, teacher assignment checks and zero-frequency semantics |
| Weekly class timings | **Same combined editor inside My Schedule → Weekly Pattern** | Configure counts and every occurrence time in one draft; validate count/time alignment; preserve per-class-type weekly_times and existing patterns |
| Schedule generation / preview | **Same combined workflow → Preview → Confirm** | Preserve start-date rules, pending-only replacement, past/overdue/completed protection, duplicate prevention, Group slot behaviour, Individual conflicts, leave handling, subscription limits and RPC authority |
| Individual pending-class edits | **My Schedule → Timetable → Edit class** | Preserve server-side reschedule RPC, teacher ownership and pending-only restrictions |
| Clear pending schedule | **My Schedule → Weekly patterns → Clear pending** | Preserve confirmation and pending-only scope; never clear completed/history |
| My Students roster and search | **My Students** | Preserve assigned-student scope, archived filtering, search by student/parent/contact, student details and balances |
| Student Workspace / Student 360 | **My Students → Student 360** | Consolidate overview, subjects, class balance, frequency, schedule, attendance, study plan, homework, lesson prep and history without losing any existing actions |
| Student details / parent contact | **Student 360 → Overview** | Preserve currently exposed fields and privacy/role access |
| Class balance / shared subscription pool | **Student 360 → Overview & Schedule** | Preserve shared pool calculations, ownership, transfer rules, warning states and server-side guards |
| Study Plans | **My Work → Study Plans** and **Student 360 → Study Plan** | Preserve create/edit/report modes, topic statuses, filters, progress, teacher scope and existing save logic |
| Homework assignment | **My Work → Homework** and **Student 360 → Homework** | Preserve assignment fields, attachments, due dates, study-plan topic linking, edits and teacher scope |
| Homework review/submission | **Home → Needs attention**, **My Work → Homework**, **Student 360 → Homework** | Preserve submission states, review actions, late logic, filters, counts and notifications |
| Question Bank | **Teaching Resources → Question Bank** | Preserve teacher access guard, review queue, approval/archive, filters and question editing |
| Past Papers | **Teaching Resources → Past Papers** (retain current first tab) | Preserve teacher contribution, catalogue, review/approval access, PDF preview/open and upload rules |
| Research / Lesson Prep | **Teaching Resources → Lesson Prep**, contextual action from Student 360 | Preserve access and AI feature flags, student/subject context, saved briefs and usage controls |
| Knowledge Arena | **Teaching Resources → Knowledge Arena** | Preserve teacher/admin play access, student context, limits and all existing flows |
| Demo Analysis | **My Performance → Demo Analysis** | Preserve source data, filters, follow-up and access |
| Class Delivery Intelligence | **My Performance → Class Delivery Intelligence** | Preserve metrics, definitions, filters and calculations |
| Teacher Performance Intelligence | **My Performance → Teacher Performance** | Preserve metrics, definitions, filters and calculations |
| My Appraisal Framework | **My Performance → Appraisal Framework** when authorised | Preserve framework visibility, published configuration, teacher scope and access guard |
| Availability / leave | **My Schedule → Availability & Leave** | Preserve availability, leave dates, scheduling conflict integration and permissions |
| My Profile / photo | **My Account → Profile** | Preserve editable contact fields, one-time bank/payment fields, photo upload and admin-only restrictions |
| Help & Search | **Global teacher search + contextual Help on every relevant workflow** | Preserve role-aware destinations and search; update help content and Teacher Guide; add task-level How-to guidance without duplicate popups |
| Support tickets | **Global Help / Support entry** | Preserve ticket creation, status, counts and support access |
| Refresh / logout / mobile menu | **Global workspace controls** | Preserve refresh behaviour, mobile menu, bottom navigation and logout |
| Teacher payroll/earnings surfaces (where exposed to teachers) | **My Account / My Performance as appropriate** | Audit exact teacher-visible routes; preserve payment status, calculations and restrictions; do not expose admin payroll functions |

## Audit evidence required before declaring scope complete
- [ ] Enumerate every teacher tab key and conditional menu entry from the current application code.
- [ ] Trace every teacher-rendered screen to its data loader, write handlers, RPCs and access checks.
- [ ] Inventory every teacher Help topic and the Teacher Guide sections.
- [ ] Inspect database constraints, RLS policies and RPC definitions for frequency, scheduling, attendance and shared subscription pools.
- [ ] Identify teacher-visible payroll/earnings, support and account functions not obvious from the main tab groups.
- [ ] Map each existing feature to a destination and add at least one preservation test or documented manual regression case.
- [ ] Verify desktop, tablet and mobile navigation, forms, tables, empty states and error states.

## Release acceptance
- [ ] Every audited teacher feature has a destination and a test.
- [ ] Student 360 shows student-specific information and provides contextual actions.
- [ ] Teacher can view a student's attendance for any month or custom period.
- [ ] Teacher can switch between separate Timetable, Weekly Pattern and Extra Class tabs; the one-off class form appears only in Extra Class, while existing scheduled classes remain in Timetable.
- [ ] Teacher can set missing weekly frequency and class timings in one guided workflow.
- [ ] Give Attendance is the only attendance-writing workflow; timetable/dashboard shortcuts only open and prefill that form.
- [ ] Saving attendance marks exactly one matching scheduled class Done; retrying reconciliation for the same session is idempotent and cannot create another schedule row.
- [ ] The legacy schedule-completion RPC reuses a unique existing unlinked attendance row rather than inserting a duplicate; ambiguous matches fail safely.
- [ ] Schedule preview accurately reflects the saved draft and existing scheduling constraints.
- [ ] No past/completed attendance or class record is unintentionally modified.
- [ ] Existing access boundaries and subscription calculations pass regression.
- [ ] All critical teacher workflows pass desktop and mobile acceptance.
- [ ] Teacher Guide and in-app Help match the delivered workflows.
- [ ] Owner has reviewed the preview and explicitly approved production release.


## Academic planning scope — confirmed

- **Study Plans** remain the existing topic roadmap and progress-tracking feature for each student and subject. Preserve topic creation/editing, statuses, textbook integration, PDF export, student/parent visibility and the existing save workflow.
- **Research → Lesson Prep** remains the existing AI-generated teaching brief and saved-brief workflow. Preserve its access controls, AI settings, student/subject context and usage controls.
- Do **not** add a separate formal **Lesson Plans** tab, class-level Lesson Plan records, Ready-state prerequisite, Study Plan approval gate, exception requests or Student Lifecycle Compliance / Exceptions screens.
- Student 360° may surface Study Plan progress and link to Research → Lesson Prep, but must not imply a separate Lesson Plan record is required.
- Attendance remains the single source of truth. No second class-completion or attendance write path is permitted.
- Remove the superseded formal Lesson Plans database tables, lifecycle-only tables, triggers, RPCs and Study Plan approval columns through a forward cleanup migration. Do not remove or rewrite existing Study Plan topic/progress data or Research → Lesson Prep records.

