-- Disposable PostgreSQL only, after backup fixture and monitor migration.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',false);
do $$
declare
  day date:=(now() at time zone 'Asia/Kolkata')::date;
  p jsonb:=jsonb_build_object('day',day,'created_at',now(),'kind','full','tables',2,'rows',5,'files',2,'downloaded',2,'reused',0,'downloadedBytes',20,'storageBytes',20);
  id uuid:='10000000-0000-4000-8000-000000000001';
begin
  if not public.mylib_backup_monitor_event(id,'running') then raise exception 'Start telemetry failed'; end if;
  if not public.mylib_backup_monitor_event(id,'local_verified',p) then raise exception 'Finish telemetry failed'; end if;
  if not public.mylib_backup_monitor_event(null,'existing_point',p) then raise exception 'Existing point registration failed'; end if;
  begin
    perform public.mylib_backup_monitor_event(null,'existing_point',p||'{"secret":"not allowed"}'::jsonb);
    raise exception 'Unexpected telemetry field accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.mylib_backup_monitor_event(null,'existing_point',p||'{"files":3,"downloaded":3}'::jsonb);
    raise exception 'Existing point overwritten';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.mylib_backup_monitor_view();
    raise exception 'Backup identity can read dashboard';
  exception when insufficient_privilege then null; end;
  begin
    perform public.mylib_backup_monitor_confirm_cloud(day,2,5,2,20);
    raise exception 'Backup identity can claim cloud verification';
  exception when insufficient_privilege then null; end;
  if not public.mylib_backup_monitor_event('10000000-0000-4000-8000-000000000002','failed',null,'onedrive_unavailable') then raise exception 'Preflight failure report failed'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',false);
do $$begin
  begin perform public.mylib_backup_monitor_view();raise exception 'Teacher has status access';exception when insufficient_privilege then null;end;
  begin perform public.mylib_backup_monitor_event('10000000-0000-4000-8000-000000000003','running');raise exception 'Teacher can write telemetry';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
do $$
declare d date:=(now() at time zone 'Asia/Kolkata')::date; m jsonb;
begin
  m:=public.mylib_backup_monitor_view();
  if (m->>'reported_point_count')::int<>1 or jsonb_array_length(m->'attempts')<>2 then raise exception 'Incorrect historical totals'; end if;
  if (m->'points'->0->>'cloud_verified_at') is not null then raise exception 'Unverified point mislabeled'; end if;
  begin perform public.mylib_backup_monitor_confirm_cloud(d,2,5,3,20);raise exception 'Mismatched receipt was accepted';exception when invalid_parameter_value then null;end;
  if not public.mylib_backup_monitor_confirm_cloud(d,2,5,2,20) then raise exception 'Matching receipt failed';end if;
  if (public.mylib_backup_monitor_view()->'points'->0->>'cloud_verified_at') is null then raise exception 'Cloud confirmation not stored';end if;
  begin perform public.mylib_backup_monitor_event('10000000-0000-4000-8000-000000000003','running');raise exception 'Admin can forge runner event';exception when insufficient_privilege then null;end;
end $$;
reset role;
select 'Backup monitoring tests: authorized telemetry, immutable recovery point, Superadmin-only history, matched receipt, failure status' as result;
