-- Atomic export-log cleanup: both log tables are deleted in one transaction.
-- The browser exports and verifies both CSV files before calling this function.

create or replace function public.truncate_audit_and_login_logs_before(cutoff timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_audit_count bigint;
  v_login_count bigint;
begin
  if coalesce(my_role(), '') <> 'Admin' or not coalesce(am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can truncate audit and login logs.';
  end if;
  if cutoff is null then
    raise exception 'A cutoff timestamp is required.';
  end if;

  delete from public.audit_log where created_at < cutoff;
  get diagnostics v_audit_count = row_count;

  delete from public.login_log where created_at < cutoff;
  get diagnostics v_login_count = row_count;

  return jsonb_build_object(
    'audit_deleted', v_audit_count,
    'login_deleted', v_login_count,
    'cutoff', cutoff
  );
end;
$$;

revoke all on function public.truncate_audit_and_login_logs_before(timestamptz) from public, anon;
grant execute on function public.truncate_audit_and_login_logs_before(timestamptz) to authenticated;
