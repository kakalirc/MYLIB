-- Extend app-wide Realtime to shared operational records that were not in the
-- initial publication set. Existing RLS policies remain the authority for access.
DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'fee_request_runs',
    'student_onboarding_events',
    'student_onboarding_messages',
    'student_phone_numbers',
    'subscription_expiry_rules',
    'subscription_expiry_settings',
    'support_tickets',
    'teacher_research_notes'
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
