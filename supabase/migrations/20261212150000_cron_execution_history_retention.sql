-- Retain completed Cron execution metadata without affecting schedules, running jobs
-- or any application tables. Installing this migration does not execute cleanup.
create or replace function public.purge_old_cron_execution_history()
returns table(success_rows_deleted bigint, failed_rows_deleted bigint)
language sql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
  with removed as (
    delete from cron.job_run_details
    where end_time is not null
      and (
        (status = 'succeeded' and end_time < now() - interval '30 days')
        or (status = 'failed' and end_time < now() - interval '90 days')
      )
    returning status
  )
  select count(*) filter (where status='succeeded'),
         count(*) filter (where status='failed')
  from removed;
$$;

revoke all on function public.purge_old_cron_execution_history()
  from public, anon, authenticated, service_role;
comment on function public.purge_old_cron_execution_history() is
  'Nightly Cron execution-history retention: keep successful runs for 30 days and failed runs for 90 days from completion. Never delete running, unfinished or unrecognised-status runs. Only cron.job_run_details is affected.';

-- pg_cron uses GMT in MY LIB production. 21:47 UTC = 03:17 IST next day.
-- Named scheduling is idempotent for the same owner and creates no duplicate job.
select cron.schedule(
  'purge-cron-execution-history-nightly',
  '47 21 * * *',
  'select public.purge_old_cron_execution_history();'
);
