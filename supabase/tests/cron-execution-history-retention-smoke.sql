-- Disposable PostgreSQL CI only: mock scheduler and use synthetic run records.
\set ON_ERROR_STOP on
create schema cron;
create table cron.job_run_details (
  runid bigint primary key,
  status text,
  end_time timestamptz
);
create table cron.job (
  jobid bigint generated always as identity primary key,
  jobname text unique not null,
  schedule text not null,
  command text not null
);
create function cron.schedule(job_name text, schedule text, command text)
returns bigint language sql as $$
  insert into cron.job(jobname,schedule,command) values ($1,$2,$3)
  on conflict (jobname) do update set schedule=excluded.schedule, command=excluded.command
  returning jobid;
$$;

begin;
insert into cron.job_run_details values
  (1,'succeeded',now()-interval '31 days'),
  (2,'succeeded',now()-interval '30 days'),
  (3,'succeeded',now()-interval '29 days'),
  (4,'failed',now()-interval '91 days'),
  (5,'failed',now()-interval '90 days'),
  (6,'failed',now()-interval '89 days'),
  (7,'running',null),
  (8,'running',now()-interval '100 days'),
  (9,'succeeded',null),
  (10,'failed',null),
  (11,'other',now()-interval '100 days');

-- Installation must not truncate any history; named schedule stays unique.
\ir ../migrations/20261212150000_cron_execution_history_retention.sql
\ir ../migrations/20261212150000_cron_execution_history_retention.sql

do $$
declare
  result record;
begin
  assert (select count(*) from cron.job_run_details)=11, 'Migration itself must not delete history';
  assert (select count(*) from cron.job)=1, 'Reapplying migration must not duplicate cleanup schedule';
  assert exists(select 1 from cron.job where jobname='purge-cron-execution-history-nightly'
    and schedule='47 21 * * *' and command='select public.purge_old_cron_execution_history();'), 'Wrong job definition';
  select * into result from public.purge_old_cron_execution_history();
  assert result.success_rows_deleted=1 and result.failed_rows_deleted=1, 'Wrong deletion counts';
  assert (select array_agg(runid order by runid) from cron.job_run_details)
    = array[2,3,5,6,7,8,9,10,11]::bigint[], 'Cleanup must preserve recent, boundary and nonterminal rows';
  select * into result from public.purge_old_cron_execution_history();
  assert result.success_rows_deleted=0 and result.failed_rows_deleted=0, 'Cleanup must be safe to repeat';
  assert not has_function_privilege('anon','public.purge_old_cron_execution_history()','EXECUTE');
  assert not has_function_privilege('authenticated','public.purge_old_cron_execution_history()','EXECUTE');
  assert not has_function_privilege('service_role','public.purge_old_cron_execution_history()','EXECUTE');
end;
$$;
rollback;
