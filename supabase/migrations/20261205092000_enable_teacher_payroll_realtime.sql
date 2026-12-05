-- Publish payroll record changes to Supabase Realtime clients.
do $$ begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'teacher_payroll_records'
  ) then
    alter publication supabase_realtime add table public.teacher_payroll_records;
  end if;
end $$;
