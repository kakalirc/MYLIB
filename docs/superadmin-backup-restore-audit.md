# Superadmin backup, restore and reset audit

Audit date: 2026-12-06
Repository: `kakalirc/MYLIB`
Target branch: `main`
Production schema reviewed: `public`

## Current-state finding

The current `exportExcel()` implementation writes ten operational worksheets: Students, Teachers, Subjects, StudentSubjects, Subscriptions, ClassLog, Parents, Fee Rates, Discount Tiers and Expenses. The corresponding parser and `import_backup_data(jsonb)` restore only the core teacher/student/subject/enrolment/subscription/session records; fee settings and expenses are restored separately. Parent-child links and the application modules listed below are not round-tripped.

The production schema currently contains 100 public base tables. The current ten-sheet workbook is therefore not a full application backup.

## Production table inventory

### Core, identity and administration
- `profiles`, `teachers`, `students`, `parent_students`, `student_phone_numbers`, `admin_phone_numbers`
- `boards`, `grades`, `categories`, `category_grades`, `subject_names`, `subjects`
- `fee_settings`, `unlock_settings`, `announcements`, `announcement_dismissals`, `notifications`

### Fees, attendance and scheduling
- `student_subjects`, `subscriptions`, `subscription_expiry_rules`, `subscription_expiry_settings`, `subscription_expiry_checked`
- `student_fee_rates`, `student_subject_frequency`, `fee_request_runs`, `expenses`
- `sessions`, `scheduled_classes`, `teacher_availability`, `teacher_leave`, `auto_schedule_log`

### Communications, support and onboarding
- `conversations`, `conversation_members`, `messages`, `support_tickets`
- `student_onboarding_events`, `student_onboarding_messages`, `teacher_onboarding_progress`
- `registrations`, `prospect_quotes`

### Teacher workspace, appraisal and payroll
- `homework`, `study_plans`, `study_plan_textbooks`, `teacher_notes`, `teacher_private_notes`
- `teacher_resources`, `teacher_research_notes`, `textbook_library`
- `teacher_appraisal_configs`, `teacher_appraisal_periods`, `teacher_appraisals`, `teacher_appraisal_audit`
- `teacher_appraisal_frequency_history`, `teacher_appraisal_framework_visibility`
- `teacher_appraisal_framework_teacher_access`, `teacher_appraisal_framework_visibility_audit`
- `teacher_payroll_records`

### Question Bank and paper discovery/extraction
- `qb_textbooks`, `qb_chapters`, `qb_source_papers`, `qb_passages`, `qb_questions`
- `qb_paper_blueprints`, `qb_practice_papers`, `qb_paper_questions`, `qb_student_assignments`, `qb_student_attempts`
- `qb_source_paper_reviews`, `qb_schools`, `qb_paper_discovery_sources`, `qb_paper_discovery_runs`
- `qb_paper_discovery_candidates`, `qb_paper_discovery_run_sources`, `qb_paper_discovery_run_candidates`
- `qb_paper_extraction_runs`, `qb_paper_extraction_pages`, `qb_paper_extraction_requests`
- `qb_paper_extraction_staging`, `qb_paper_extraction_settings`
- Historical/manual backup tables currently present: `qb_paper_blueprints_backup_20261020`, `qb_paper_blueprints_backup_20261020b`, `qb_questions_backup_20261020_mcq`, `qb_questions_backup_20261020_mcq27`, `qb_questions_added_20261020_mcq27`, `qb_questions_backup_20261021_answers`

### Knowledge Arena
- `ka_questions`, `ka_question_keys`, `ka_generation_jobs`, `ka_attempts`
- `ka_daily_challenges`, `ka_daily_challenge_items`, `ka_player_stats`, `ka_achievements`, `ka_player_achievements`
- `ka_settings`, `ka_ai_usage`, `ka_student_preferences`, `ka_guest_leads`, `ka_guest_sessions`
- `ka_guest_activity`, `ka_guest_consents`, `ka_guest_lead_notes`, `ka_guest_promotions`
- `ka_guest_promotion_events`, `ka_guest_lead_whatsapp_history`, `ka_grade_subject_rules`
- `ka_game_subject_rules`, `ka_game_grade_rules`, `ka_rejected_questions`, `ka_usage_events`, `ka_client_error_logs`

### AI, usage, audit, integrations and demo operations
- `ai_settings`, `ai_usage_log`, `ai_user_access`, `app_events`, `audit_log`, `login_log`
- `demo_logs`, `demo_control_followups`, `demo_control_activity`
- `razorpay_payments`, `wix_demo_bookings`, `wix_booking_calls`

## Sensitive and external data rules

These fields must not be exported as ordinary backup data:
- `ai_settings.api_key`
- `unlock_settings.password_hash`
- `ka_guest_sessions.session_token_hash`
- `ka_settings.worker_lease_token`

The backup must report these exclusions explicitly. It must not substitute empty values into required credential fields and then claim the resulting data can be restored.

Supabase Auth credentials are not in the public schema and must not be exported as passwords or password hashes. The public `profiles` table contains role and account-link metadata, but profile IDs reference Supabase Auth users. Restore must preflight that required Auth users already exist and must never delete or recreate Auth accounts implicitly.

Storage objects are outside the public table inventory. A complete backup must inventory the Storage buckets and include actual object bytes (or explicitly identify an external, verified copy); copying only `storage.objects` metadata is insufficient to restore attachments and uploaded learning resources.

External integration credentials/secrets must remain configured through their secure secret stores. Integration business records and external IDs should be backed up, while credentials are reported as excluded.

## Restore safety requirements

1. Validate backup format/version, schema/table manifest, row counts, primary keys, required fields and foreign-key references before any destructive action.
2. Reject schema-incompatible or incomplete backups before modifying live data.
3. Require an Admin profile with the Superadmin flag in the database function, not merely a visible UI control.
4. Restore transactionally. A failure must roll back the whole database restore.
5. Respect foreign-key dependency order. Handle self-referencing rows explicitly.
6. Preserve the existing Supabase Auth users; fail preflight if backup records require missing Auth users.
7. Restore configuration and operational tables, including newer modules, rather than only the original core entities.
8. Report per-table source count, restored count, skipped count and errors. Success is only reported after count and relationship verification.
9. Keep the existing Excel operational export/import clearly labelled as legacy/limited until the full-system JSON backup/restore has passed its acceptance tests.
10. Never test reset or restore against production data. Use an isolated database branch or disposable test project.

## Reset safety requirements

The reset implementation must be driven by the same live schema inventory, with an explicit per-table policy: clear, preserve, or special handling. It must not infer completeness from a hard-coded list of core tables. Auth users and Superadmin access must be preserved unless a separately approved account-decommissioning operation is run. Storage object deletion must be a separate, explicit and verified step.

## Current implementation status

This file records the production schema and requirements. It does not apply migrations, change production data, or claim that backup/restore is already fixed.


## Implementation added in PR #471 (2026-12-06)

### Full database backup
- Superadmin UI now has a dedicated Full Database & Storage Backup / Recovery section; the existing Excel workflow is explicitly labelled legacy/limited.
- The backup manifest inventories all current public base tables, row counts, columns, primary keys and foreign keys.
- The browser starts a private, expiring database snapshot job. The database takes SHARE locks on all public tables while copying rows into a private snapshot schema, so the snapshot is point-in-time consistent; browser pagination reads the immutable snapshot after those locks are released. Snapshot rows are removed when export finishes (or expire after two hours).
- Credential/token columns and Supabase Auth credentials are excluded and listed in the package exclusions.
- A compressed `.json.gz` package is downloaded using native browser compression where supported.

### Storage backup
- The backup enumerates every Storage bucket and downloads each object's actual bytes.
- Storage file contents are serialized one file at a time through a backpressure-aware stream rather than assembling all base64 file payloads in memory. The package includes bucket configuration, object paths, content types, cache settings, custom metadata, available owner IDs, sizes and SHA-256 checksums. Restore reapplies ownership for existing Auth users where possible.
- New Storage RLS policies grant bucket/object read and management rights only to authenticated Superadmins. Existing role policies remain in force for non-Superadmins.

### Restore
- The database restore RPC validates package format/version, exact public table inventory, schema column lists, per-table row counts, safe column names and existing Auth-user references before deleting any rows.
- Database row deletion and insertion run in one PostgreSQL transaction. Foreign keys are temporarily disabled only within that transaction and are explicitly checked before commit; any failure raises an exception and rolls the transaction back.
- Existing Auth users are never created or deleted. Admin/Superadmin profiles are preserved; non-Admin profile rows are upserted only for Auth identities that already exist.
- Tables containing required secrets (`unlock_settings`, `ka_guest_sessions`) are preserved in place. Non-secret settings in `ai_settings` and `ka_settings` are restored while their live API key/worker token fields are retained.
- Storage files are first uploaded to a staging prefix and checksum-verified. After the database transaction commits, staged files are uploaded to their original paths, verified again, and ownership is reapplied for existing Auth users. Bucket configuration is restored after the database commit. If Storage finalization or ownership restoration fails, the UI reports a partial restore explicitly and allows retry; PostgreSQL and Storage cannot share one atomic transaction.

### Verification status and remaining gate
- JavaScript syntax checks for `superadmin-backup.js` and all inline scripts in `index.html` passed.
- The Netlify deploy-preview check passed for the latest PR commit. This verifies the frontend build only; the new Supabase migrations are intentionally not applied to production.
- Production schema inspection confirmed 100 public base tables, 7 Storage buckets, the four sensitive columns listed above, and the absence of existing Storage bucket RLS policies. The PR adds the required Superadmin-only policies.
- No migration has been applied to production and no production data or Storage objects have been modified.
- A disposable Supabase database branch was not created because it can incur additional compute charges. Therefore the SQL restore migration and full backup/restore round-trip have not yet been executed in an isolated database. PR #471 must remain draft and must not be merged/deployed until that test is completed without using production data.
