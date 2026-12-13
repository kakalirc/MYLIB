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
