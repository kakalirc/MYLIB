-- Preserve Superadmin profile identity/details during a full operational reset.
-- Keep the existing reset scope and sequence; only non-Superadmin Admin profile
-- metadata is cleared. Auth accounts are managed by the application after this
-- transaction succeeds, never before it.

create or replace function public.full_database_reset()
returns void
language plpgsql
security definer
set search_path = public
set statement_timeout = '120s'
as $function$
begin
  if coalesce(my_role(), '') <> 'Admin' or not coalesce(am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can perform a full reset.';
  end if;

  delete from scheduled_classes where true;
  delete from teacher_availability where true;
  delete from teacher_leave where true;
  delete from sessions where true;
  delete from notifications where true;
  delete from subscriptions where true;
  delete from student_subjects where true;
  delete from student_phone_numbers where true;
  delete from parent_students where true;
  delete from subjects where true;
  delete from students where true;
  delete from teachers where true;
  delete from fee_settings where true;
  delete from expenses where true;
  delete from category_grades where true;
  delete from categories where true;
  delete from grades where true;
  delete from boards where true;
  delete from subject_names where true;
  delete from announcements where true;
  delete from admin_phone_numbers where true;
  delete from login_log where true;
  delete from audit_log where true;

  -- Retain every Superadmin profile intact, including its contact details and
  -- flag. Other Admin profiles retain their login but have personal metadata reset.
  update profiles
     set admin_name = null,
         admin_email = null,
         admin_address = null,
         photo = null
   where role = 'Admin'
     and coalesce(is_superuser_admin, false) = false;

  perform setval('student_code_seq', 1, false);
  perform setval('teacher_code_seq', 1, false);
end;
$function$;

revoke all on function public.full_database_reset() from public, anon;
grant execute on function public.full_database_reset() to authenticated;
