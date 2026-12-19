-- Only disposable fixture DB. Previous monitor tests established today's local point.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',false);
do $$
declare
  d date:=(now() at time zone 'Asia/Kolkata')::date;
  r jsonb:=jsonb_build_object('day',d,'verifiedAt',now()+interval '1 second','mode','acceptance','method','onedrive_sha256_readback','tables',2,'rows',5,'files',2,'storageBytes',20,'verifiedEncryptedFiles',4,'verifiedEncryptedBytes',80);
  a jsonb:=jsonb_build_object('startedAt',now(),'checkedAt',now()+interval '2 seconds','expectedDay',d,'latestLocalDay',d,'verifiedDay',d,'mode','acceptance','state','verified','reason','sha256_match');
  h jsonb:=jsonb_build_object('observedAt',now(),'scheduleEnabled',true,'taskState','ready');
begin
  begin perform public.mylib_backup_cloud_report('receipt',r||'{"secret":"forbidden"}'::jsonb);raise exception 'Extra field accepted';exception when invalid_parameter_value then null;end;
  begin perform public.mylib_backup_cloud_report('receipt',r||'{"files":3}'::jsonb);raise exception 'Mismatched receipt accepted';exception when invalid_parameter_value then null;end;
  begin perform public.mylib_backup_cloud_report('attempt',a);raise exception 'Success without receipt accepted';exception when invalid_parameter_value then null;end;
  if not public.mylib_backup_cloud_report('receipt',r) then raise exception 'Receipt rejected';end if;
  if not public.mylib_backup_cloud_report('receipt',r) then raise exception 'Retry was not idempotent';end if;
  begin perform public.mylib_backup_cloud_report('receipt',r||'{"verifiedEncryptedBytes":81}'::jsonb);raise exception 'Conflicting proof accepted';exception when invalid_parameter_value then null;end;
  if not public.mylib_backup_cloud_report('attempt',a) then raise exception 'Attempt rejected';end if;
  if not public.mylib_backup_cloud_report('attempt',a) then raise exception 'Attempt retry rejected';end if;
  if not public.mylib_backup_cloud_report('heartbeat',h) then raise exception 'Heartbeat rejected';end if;
  if not public.mylib_backup_cloud_report('attempt',a||jsonb_build_object('startedAt',now()+interval '1 second','mode','scheduled','state','failed','reason','local_or_cloud_integrity_unconfirmed','verifiedDay',null,'latestLocalDay',null)) then raise exception 'Failure rejected';end if;
  begin perform public.mylib_backup_monitor_view();raise exception 'Backup identity reads history';exception when insufficient_privilege then null;end;
  begin perform public.mylib_backup_monitor_confirm_cloud(d,2,5,2,20);raise exception 'Backup identity confirms manual receipt';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',false);
do $$begin
  begin perform public.mylib_backup_cloud_report('heartbeat','{}');raise exception 'Teacher writes report';exception when insufficient_privilege then null;end;
  begin perform public.mylib_backup_monitor_view();raise exception 'Teacher reads reports';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
do $$declare m jsonb;begin
  begin perform public.mylib_backup_cloud_report('heartbeat','{}');raise exception 'Admin forges laptop telemetry';exception when insufficient_privilege then null;end;
  m:=public.mylib_backup_monitor_view();
  if jsonb_array_length(m->'cloud_receipts')<>1 or jsonb_array_length(m->'cloud_attempts')<>2 or not (m->>'automatic_cloud_verification')::boolean or (m->>'automatic_retention')::boolean or m->'points'->0->>'cloud_verified_at' is null then raise exception 'Wrong cloud, V5, or manual status';end if;
end $$;
reset role;
select 'Cloud telemetry: receipt match, idempotence, scope, failure, separate manual proof, and retention isolation passed.' as result;


\ir ../../supabase/migrations/20261219160147_backup_maintenance_dashboard.sql
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',false);
do $$
declare
  stamp text:=to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  day text:=to_char(now() at time zone 'Asia/Kolkata','YYYY-MM-DD');
  p jsonb:=jsonb_build_object(
    'observedAt',stamp,'inventoryState','ok','archiveHealth','private_directory_ok','retentionTask','ready','retentionEnabled',true,
    'diskTotalBytes',1000000000000,'diskFreeBytes',900000000000,'activeCount',7,'activeFirst',day,'activeLast',day,
    'archiveCount',0,'archiveFirst',null,'archiveLast',null,'archiveBytes',0,
    'retirementPending',false,'cleanupPending',false,'retentionState','acceptance_passed','retentionCheckedAt',stamp,
    'dataState','passed','dataDay',day,'dataCheckedAt',stamp,'schemaState','not_reported','schemaDay',null,'schemaCheckedAt',null,
    'typedState','not_reported','typedDay',null,'typedCheckedAt',null,'serviceState','not_reported','serviceDay',null,'serviceCheckedAt',null,
    'appState','not_reported','appDay',null,'appCheckedAt',null,'archiveTestState','not_reported','archiveTestCheckedAt',null);
  bad jsonb;
begin
  foreach bad in array array['{"secret":"not permitted"}'::jsonb,'{"activeCount":"7"}','{"archiveHealth":"D:/secret"}','{"diskFreeBytes":1000000000001}','{"inventoryState":"busy"}','{"appState":"passed"}','{"activeFirst":null}','{"retentionTask":"disabled"}','{"observedAt":"2020-01-01T00:00:00Z"}'] loop
    begin perform public.mylib_backup_cloud_report('maintenance',p||bad);raise exception 'Invalid metadata accepted';exception when invalid_parameter_value then null;end;
  end loop;
  begin perform public.mylib_backup_cloud_report('maintenance',p-'archiveCount');raise exception 'Incomplete metadata accepted';exception when invalid_parameter_value then null;end;
  if not public.mylib_backup_cloud_report('maintenance',p) then raise exception 'Valid maintenance rejected';end if;
  begin perform public.mylib_backup_monitor_view();raise exception 'Backup identity reads reports';exception when insufficient_privilege then null;end;
  begin perform payload from backup_private.monitor_maintenance;raise exception 'Private table accessible';exception when insufficient_privilege then null;end;
  -- Retrying older reports must not overwrite newer observations.
  perform public.mylib_backup_cloud_report('maintenance',p||jsonb_build_object('observedAt',to_char((now()-interval '1 minute') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'activeCount',8));
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',false);
do $$begin
  begin perform public.mylib_backup_cloud_report('maintenance','{}');raise exception 'Teacher writes maintenance';exception when insufficient_privilege then null;end;
  begin perform public.mylib_backup_monitor_view();raise exception 'Teacher reads maintenance';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
do $$declare m jsonb;begin
  begin perform public.mylib_backup_cloud_report('maintenance','{}');raise exception 'Superadmin forges maintenance';exception when insufficient_privilege then null;end;
  m:=public.mylib_backup_monitor_view();
  if m->'maintenance'->'payload'->>'activeCount' is distinct from '7' or m->'maintenance'->'payload'->>'archiveCount' is distinct from '0'
    or jsonb_array_length(m->'cloud_receipts')<>1 or jsonb_array_length(m->'cloud_attempts')<>2 then raise exception 'Maintenance observation incorrect or previous evidence damaged';end if;
end $$;
reset role;
select 'Maintenance field restrictions, stale write, role isolation and compatibility passed.' as result;
