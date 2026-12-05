-- Enable role-aware app-wide realtime notifications for operational data.
-- Existing RLS policies remain the authority for which rows each signed-in user
-- can receive. The client ignores event row payloads and re-reads through RLS.
DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'profiles',
    'teachers',
    'students',
    'subjects',
    'student_subjects',
    'subscriptions',
    'sessions',
    'scheduled_classes',
    'teacher_availability',
    'teacher_leave',
    'homework',
    'study_plans',
    'parent_students',
    'student_fee_rates',
    'student_subject_frequency',
    'teacher_notes',
    'teacher_resources',
    'teacher_private_notes',
    'qb_student_assignments',
    'qb_student_attempts',
    'notifications',
    'announcements',
    'announcement_dismissals',
    'fee_settings',
    'categories',
    'boards',
    'grades',
    'category_grades',
    'subject_names',
    'expenses',
    'registrations',
    'demo_logs',
    'wix_demo_bookings',
    'razorpay_payments',
    'teacher_appraisal_configs',
    'teacher_appraisal_periods',
    'teacher_appraisals',
    'teacher_appraisal_frequency_history',
    'teacher_appraisal_framework_visibility',
    'teacher_appraisal_framework_teacher_access'
  ] LOOP
    IF to_regclass(format('public.%I', table_name)) IS NOT NULL
       AND NOT EXISTS (
         SELECT 1
         FROM pg_publication_tables
         WHERE pubname = 'supabase_realtime'
           AND schemaname = 'public'
           AND tablename = table_name
       ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', table_name);
    END IF;
  END LOOP;
END
$$;
