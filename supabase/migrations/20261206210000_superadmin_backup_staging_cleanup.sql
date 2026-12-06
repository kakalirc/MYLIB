-- Hourly cleanup for abandoned private database snapshots and restore staging.
-- The two-hour expiry is enforced by the RPCs; this job physically removes
-- expired rows even when a browser closes before calling finish/cancel.
create or replace function backup_private.cleanup_expired_jobs()
returns jsonb
language plpgsql
security definer
set search_path = backup_private, pg_temp
as $$
declare
  v_backup_jobs integer;
  v_restore_jobs integer;
begin
  delete from backup_private.jobs where expires_at < now();
  get diagnostics v_backup_jobs = row_count;

  delete from backup_private.restore_jobs where expires_at < now();
  get diagnostics v_restore_jobs = row_count;

  return jsonb_build_object(
    'backup_jobs_removed', v_backup_jobs,
    'restore_jobs_removed', v_restore_jobs,
    'cleaned_at', now()
  );
end;
$$;

revoke all on function backup_private.cleanup_expired_jobs() from public, anon, authenticated;

do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id from cron.job where jobname='mylib-superadmin-backup-staging-cleanup' limit 1;
  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;
  perform cron.schedule(
    'mylib-superadmin-backup-staging-cleanup',
    '15 * * * *',
    'select backup_private.cleanup_expired_jobs();'
  );
end;
$$;
