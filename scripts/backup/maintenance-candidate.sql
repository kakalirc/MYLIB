-- Metadata-only, single-laptop snapshot; never stores recovery bytes, paths,
-- credentials, application rows, arbitrary error text or deletion authority.
create table backup_private.monitor_maintenance (
 singleton boolean primary key default true check(singleton),
 observed_at timestamptz not null,
 reported_at timestamptz not null default now(),
 payload jsonb not null
);
alter table backup_private.monitor_maintenance enable row level security;
revoke all on backup_private.monitor_maintenance from public,anon,authenticated,service_role;

-- The existing restricted cloud-report route calls this helper. No new
-- exposed RPC or gateway allowance, and no changes to old telemetry kinds.
create function backup_private.record_maintenance(p jsonb)
returns void language plpgsql security invoker
set search_path=pg_catalog,pg_temp
as $$
declare k text;
begin
 if auth.uid() is null or not coalesce(public.mylib_is_backup_automation_identity(),false) then
   raise insufficient_privilege using message='Only the backup identity may report maintenance.';
 end if;
 if p is null or jsonb_typeof(p) is distinct from 'object' or pg_column_size(p)>4096
    or p-array['inventoryState','archiveHealth','retentionTask','retentionState','dataState','schemaState','typedState','serviceState','appState','archiveTestState','activeFirst','activeLast','archiveFirst','archiveLast','dataDay','schemaDay','typedDay','serviceDay','appDay','observedAt','retentionCheckedAt','dataCheckedAt','schemaCheckedAt','typedCheckedAt','serviceCheckedAt','appCheckedAt','archiveTestCheckedAt','diskTotalBytes','diskFreeBytes','activeCount','archiveCount','archiveBytes','retentionEnabled','retirementPending','cleanupPending']<>'{}'::jsonb or not (p ?& array['inventoryState','archiveHealth','retentionTask','retentionState','dataState','schemaState','typedState','serviceState','appState','archiveTestState','activeFirst','activeLast','archiveFirst','archiveLast','dataDay','schemaDay','typedDay','serviceDay','appDay','observedAt','retentionCheckedAt','dataCheckedAt','schemaCheckedAt','typedCheckedAt','serviceCheckedAt','appCheckedAt','archiveTestCheckedAt','diskTotalBytes','diskFreeBytes','activeCount','archiveCount','archiveBytes','retentionEnabled','retirementPending','cleanupPending']) then
    raise invalid_parameter_value using message='Invalid maintenance fields.';
 end if;
 if (jsonb_typeof(p->'inventoryState') is distinct from 'string' or (p->>'inventoryState') not in ('ok','busy','unavailable'))
    or (jsonb_typeof(p->'archiveHealth') is distinct from 'string' or (p->>'archiveHealth') not in ('unknown','missing','private_directory_ok','needs_review','drive_unavailable'))
    or (jsonb_typeof(p->'retentionTask') is distinct from 'string' or (p->>'retentionTask') not in ('ready','running','disabled','missing','unknown'))
    or (jsonb_typeof(p->'retentionState') is distinct from 'string' or (p->>'retentionState') not in ('not_reported','needs_review','acceptance_passed','waiting_for_maintenance_lock','interrupted_retirement_review_required','waiting_for_onedrive_sync','below_retention_threshold','waiting_for_current_backup','waiting_for_current_cloud_verification','archived_local_cloud_sync_pending','retention_stopped_safely'))
    or (jsonb_typeof(p->'dataState') is distinct from 'string' or (p->>'dataState') not in ('not_reported','passed','failed','review','running'))
    or (jsonb_typeof(p->'schemaState') is distinct from 'string' or (p->>'schemaState') not in ('not_reported','passed','failed','review','running'))
    or (jsonb_typeof(p->'typedState') is distinct from 'string' or (p->>'typedState') not in ('not_reported','passed','failed','review','running'))
    or (jsonb_typeof(p->'serviceState') is distinct from 'string' or (p->>'serviceState') not in ('not_reported','passed','failed','review','running'))
    or (jsonb_typeof(p->'appState') is distinct from 'string' or (p->>'appState') not in ('not_reported','passed','failed','review','running'))
    or (jsonb_typeof(p->'archiveTestState') is distinct from 'string' or (p->>'archiveTestState') not in ('not_reported','passed','failed','review','running'))
    or (jsonb_typeof(p->'activeFirst') is distinct from 'null' and (jsonb_typeof(p->'activeFirst') is distinct from 'string' or (p->>'activeFirst') !~ '^\d{4}-\d{2}-\d{2}$' or (p->>'activeFirst')::date > (now() at time zone 'Asia/Kolkata')::date))
    or (jsonb_typeof(p->'activeLast') is distinct from 'null' and (jsonb_typeof(p->'activeLast') is distinct from 'string' or (p->>'activeLast') !~ '^\d{4}-\d{2}-\d{2}$' or (p->>'activeLast')::date > (now() at time zone 'Asia/Kolkata')::date))
    or (jsonb_typeof(p->'archiveFirst') is distinct from 'null' and (jsonb_typeof(p->'archiveFirst') is distinct from 'string' or (p->>'archiveFirst') !~ '^\d{4}-\d{2}-\d{2}$' or (p->>'archiveFirst')::date > (now() at time zone 'Asia/Kolkata')::date))
    or (jsonb_typeof(p->'archiveLast') is distinct from 'null' and (jsonb_typeof(p->'archiveLast') is distinct from 'string' or (p->>'archiveLast') !~ '^\d{4}-\d{2}-\d{2}$' or (p->>'archiveLast')::date > (now() at time zone 'Asia/Kolkata')::date))
    or (jsonb_typeof(p->'dataDay') is distinct from 'null' and (jsonb_typeof(p->'dataDay') is distinct from 'string' or (p->>'dataDay') !~ '^\d{4}-\d{2}-\d{2}$' or (p->>'dataDay')::date > (now() at time zone 'Asia/Kolkata')::date))
    or (jsonb_typeof(p->'schemaDay') is distinct from 'null' and (jsonb_typeof(p->'schemaDay') is distinct from 'string' or (p->>'schemaDay') !~ '^\d{4}-\d{2}-\d{2}$' or (p->>'schemaDay')::date > (now() at time zone 'Asia/Kolkata')::date))
    or (jsonb_typeof(p->'typedDay') is distinct from 'null' and (jsonb_typeof(p->'typedDay') is distinct from 'string' or (p->>'typedDay') !~ '^\d{4}-\d{2}-\d{2}$' or (p->>'typedDay')::date > (now() at time zone 'Asia/Kolkata')::date))
    or (jsonb_typeof(p->'serviceDay') is distinct from 'null' and (jsonb_typeof(p->'serviceDay') is distinct from 'string' or (p->>'serviceDay') !~ '^\d{4}-\d{2}-\d{2}$' or (p->>'serviceDay')::date > (now() at time zone 'Asia/Kolkata')::date))
    or (jsonb_typeof(p->'appDay') is distinct from 'null' and (jsonb_typeof(p->'appDay') is distinct from 'string' or (p->>'appDay') !~ '^\d{4}-\d{2}-\d{2}$' or (p->>'appDay')::date > (now() at time zone 'Asia/Kolkata')::date))
    or (jsonb_typeof(p->'observedAt') is distinct from 'null' and (jsonb_typeof(p->'observedAt') is distinct from 'string' or (p->>'observedAt') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?Z$' or (p->>'observedAt')::timestamptz > now()+interval '5 min'))
    or (jsonb_typeof(p->'retentionCheckedAt') is distinct from 'null' and (jsonb_typeof(p->'retentionCheckedAt') is distinct from 'string' or (p->>'retentionCheckedAt') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?Z$' or (p->>'retentionCheckedAt')::timestamptz > now()+interval '5 min'))
    or (jsonb_typeof(p->'dataCheckedAt') is distinct from 'null' and (jsonb_typeof(p->'dataCheckedAt') is distinct from 'string' or (p->>'dataCheckedAt') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?Z$' or (p->>'dataCheckedAt')::timestamptz > now()+interval '5 min'))
    or (jsonb_typeof(p->'schemaCheckedAt') is distinct from 'null' and (jsonb_typeof(p->'schemaCheckedAt') is distinct from 'string' or (p->>'schemaCheckedAt') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?Z$' or (p->>'schemaCheckedAt')::timestamptz > now()+interval '5 min'))
    or (jsonb_typeof(p->'typedCheckedAt') is distinct from 'null' and (jsonb_typeof(p->'typedCheckedAt') is distinct from 'string' or (p->>'typedCheckedAt') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?Z$' or (p->>'typedCheckedAt')::timestamptz > now()+interval '5 min'))
    or (jsonb_typeof(p->'serviceCheckedAt') is distinct from 'null' and (jsonb_typeof(p->'serviceCheckedAt') is distinct from 'string' or (p->>'serviceCheckedAt') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?Z$' or (p->>'serviceCheckedAt')::timestamptz > now()+interval '5 min'))
    or (jsonb_typeof(p->'appCheckedAt') is distinct from 'null' and (jsonb_typeof(p->'appCheckedAt') is distinct from 'string' or (p->>'appCheckedAt') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?Z$' or (p->>'appCheckedAt')::timestamptz > now()+interval '5 min'))
    or (jsonb_typeof(p->'archiveTestCheckedAt') is distinct from 'null' and (jsonb_typeof(p->'archiveTestCheckedAt') is distinct from 'string' or (p->>'archiveTestCheckedAt') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?Z$' or (p->>'archiveTestCheckedAt')::timestamptz > now()+interval '5 min'))
    or (jsonb_typeof(p->'diskTotalBytes') is distinct from 'null' and (jsonb_typeof(p->'diskTotalBytes') is distinct from 'number' or (p->>'diskTotalBytes') !~ '^(0|[1-9][0-9]{0,15})$' or (p->>'diskTotalBytes')::numeric > 9007199254740991))
    or (jsonb_typeof(p->'diskFreeBytes') is distinct from 'null' and (jsonb_typeof(p->'diskFreeBytes') is distinct from 'number' or (p->>'diskFreeBytes') !~ '^(0|[1-9][0-9]{0,15})$' or (p->>'diskFreeBytes')::numeric > 9007199254740991))
    or (jsonb_typeof(p->'activeCount') is distinct from 'null' and (jsonb_typeof(p->'activeCount') is distinct from 'number' or (p->>'activeCount') !~ '^(0|[1-9][0-9]{0,15})$' or (p->>'activeCount')::numeric > 100000))
    or (jsonb_typeof(p->'archiveCount') is distinct from 'null' and (jsonb_typeof(p->'archiveCount') is distinct from 'number' or (p->>'archiveCount') !~ '^(0|[1-9][0-9]{0,15})$' or (p->>'archiveCount')::numeric > 100000))
    or (jsonb_typeof(p->'archiveBytes') is distinct from 'null' and (jsonb_typeof(p->'archiveBytes') is distinct from 'number' or (p->>'archiveBytes') !~ '^(0|[1-9][0-9]{0,15})$' or (p->>'archiveBytes')::numeric > 9007199254740991))
    or (jsonb_typeof(p->'retentionEnabled') not in ('null','boolean'))
    or (jsonb_typeof(p->'retirementPending') not in ('null','boolean'))
    or (jsonb_typeof(p->'cleanupPending') not in ('null','boolean')) then
    raise invalid_parameter_value using message='Invalid maintenance values.';
 end if;
 if p->>'observedAt' is null or (p->>'observedAt')::timestamptz < now()-interval '30 min'
   or ((p->>'diskTotalBytes') is null) is distinct from ((p->>'diskFreeBytes') is null)
   or ((p->>'diskTotalBytes')::numeric<=0 or (p->>'diskFreeBytes')::numeric>(p->>'diskTotalBytes')::numeric)
   or ((p->>'archiveCount') is null) is distinct from ((p->>'archiveBytes') is null)
   or (p->>'archiveCount' is not null and p->>'archiveHealth'<>'private_directory_ok')
   or (p->>'inventoryState'='ok' and (p->>'activeCount' is null or p->>'archiveCount' is null or p->>'retirementPending' is null or p->>'cleanupPending' is null))
   or (p->>'inventoryState'='busy' and (p->>'activeCount' is not null or p->>'archiveCount' is not null))
   or (p->>'retentionEnabled'='true' and p->>'retentionTask' not in ('ready','running')) then
   raise invalid_parameter_value using message='Inconsistent maintenance metadata.';
 end if;
 foreach k in array array['active','archive'] loop
   if coalesce((p->>(k||'Count'))::integer,0)>0 then
     if p->>(k||'First') is null or p->>(k||'Last') is null or p->>(k||'First')>p->>(k||'Last') then
       raise invalid_parameter_value using message='Invalid inventory range.';
     end if;
   elsif p->>(k||'First') is not null or p->>(k||'Last') is not null then
     raise invalid_parameter_value using message='Unexpected inventory dates.';
   end if;
 end loop;
 foreach k in array array['data','schema','typed','service','app','archiveTest'] loop
   if p->>(k||'State')='passed' and (p->>(k||'CheckedAt') is null or (k<>'archiveTest' and p->>(k||'Day') is null)) then
     raise invalid_parameter_value using message='Missing recovery test date.';
   end if;
 end loop;
 insert into backup_private.monitor_maintenance(singleton,observed_at,payload)
 values(true,(p->>'observedAt')::timestamptz,p)
 on conflict(singleton) do update set observed_at=excluded.observed_at,reported_at=now(),payload=excluded.payload
 where backup_private.monitor_maintenance.observed_at<excluded.observed_at;
end $$;
revoke all on function backup_private.record_maintenance(jsonb) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.mylib_backup_cloud_report(p_kind text, p_payload jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  uid uuid:=auth.uid();
  today date:=(now() at time zone 'Asia/Kolkata')::date;
  p record;
  prior backup_private.monitor_cloud_attempts%rowtype;
begin
  if uid is null or not coalesce(public.mylib_is_backup_automation_identity(),false) then
    raise insufficient_privilege using message='Only the enabled backup identity may report cloud telemetry.';
  end if;
  if p_payload is null or jsonb_typeof(p_payload)<>'object' or pg_column_size(p_payload)>4096 then
    raise invalid_parameter_value using message='Invalid cloud telemetry.';
  end if;
  if p_kind='maintenance' then
    perform backup_private.record_maintenance(p_payload);
  elsif p_kind='receipt' then
    if p_payload-array['day','verifiedAt','mode','method','tables','rows','files','storageBytes','verifiedEncryptedFiles','verifiedEncryptedBytes']<>'{}'::jsonb then
      raise invalid_parameter_value using message='Unexpected receipt fields.';
    end if;
    select * into p from jsonb_to_record(p_payload) as x(day date,"verifiedAt" timestamptz,mode text,method text,tables integer,rows bigint,files integer,"storageBytes" bigint,"verifiedEncryptedFiles" integer,"verifiedEncryptedBytes" bigint);
    if p.day is null or p.day not between today-3650 and today or p."verifiedAt" is null or p."verifiedAt">now()+interval '5 min'
      or p.mode is null or p.mode not in ('acceptance','scheduled') or p.method is distinct from 'onedrive_sha256_readback'
      or p.tables is null or p.rows is null or p.files is null or p."storageBytes" is null
      or p."verifiedEncryptedFiles" is null or p."verifiedEncryptedFiles" not between 2 and 10000002
      or p."verifiedEncryptedFiles"::bigint>p.files::bigint+2
      or p."verifiedEncryptedBytes" is null or p."verifiedEncryptedBytes" not between 1 and 9007199254740991
      or (p.mode='scheduled' and (p."verifiedAt" at time zone 'Asia/Kolkata')::date not between p.day and p.day+1)
      or not exists(select 1 from backup_private.monitor_points m where m.backup_day=p.day and m.created_at<=p."verifiedAt"
        and m.table_count=p.tables and m.row_count=p.rows and m.file_count=p.files and m.storage_bytes=p."storageBytes") then
      raise invalid_parameter_value using message='Cloud receipt does not match a reported local recovery point.';
    end if;
    insert into backup_private.monitor_cloud_receipts(backup_day,verified_at,mode,method,encrypted_file_count,encrypted_bytes)
      values(p.day,p."verifiedAt",p.mode,p.method,p."verifiedEncryptedFiles",p."verifiedEncryptedBytes")
      on conflict(backup_day) do nothing;
    -- A duplicate for the same point is harmless; conflicting ciphertext
    -- dependency totals are rejected rather than overwriting original evidence.
    if not exists(select 1 from backup_private.monitor_cloud_receipts r where r.backup_day=p.day and
        r.encrypted_file_count=p."verifiedEncryptedFiles" and r.encrypted_bytes=p."verifiedEncryptedBytes") then
      raise invalid_parameter_value using message='Cloud receipt conflicts with prior evidence.';
    end if;
  elsif p_kind='attempt' then
    if p_payload-array['startedAt','checkedAt','expectedDay','latestLocalDay','verifiedDay','mode','state','reason']<>'{}'::jsonb then
      raise invalid_parameter_value using message='Unexpected attempt fields.';
    end if;
    select * into p from jsonb_to_record(p_payload) as x("startedAt" timestamptz,"checkedAt" timestamptz,"expectedDay" date,"latestLocalDay" date,"verifiedDay" date,mode text,state text,reason text);
    if p."startedAt" is null or p."checkedAt" is null or p."checkedAt"<p."startedAt" or p."checkedAt">now()+interval '5 min'
      or p."expectedDay" is null or p."expectedDay" not between today-3650 and today
      or (p."startedAt" at time zone 'Asia/Kolkata')::date<>p."expectedDay"
      or (p."latestLocalDay" is not null and p."latestLocalDay">p."expectedDay")
      or p.mode is null or p.mode not in ('acceptance','scheduled')
      or p.state is null or p.state not in ('verified','already_verified','waiting_for_backup','failed')
      or p.reason is null
      or (p.state='verified' and p.reason<>'sha256_match')
      or (p.state='already_verified' and (p.reason<>'same_day_receipt' or p.mode<>'scheduled'))
      or (p.state='waiting_for_backup' and p.reason not in ('v5_running','no_current_recovery_point'))
      or (p.state='failed' and p.reason not in ('preflight','backup_task_unavailable','configuration_or_authorization','local_or_cloud_integrity_unconfirmed'))
      or ((p.state in ('verified','already_verified')) is distinct from (p."verifiedDay" is not null))
      or (p."verifiedDay" is not null and (p."verifiedDay">p."expectedDay" or p."verifiedDay" is distinct from p."latestLocalDay"
          or (p.mode='scheduled' and p."verifiedDay"<>p."expectedDay")
          or not exists(select 1 from backup_private.monitor_cloud_receipts r where r.backup_day=p."verifiedDay"))) then
      raise invalid_parameter_value using message='Invalid or unconfirmed cloud attempt.';
    end if;
    insert into backup_private.monitor_cloud_attempts(reporter_id,started_at,checked_at,expected_day,latest_local_day,verified_day,mode,state,reason)
      values(uid,p."startedAt",p."checkedAt",p."expectedDay",p."latestLocalDay",p."verifiedDay",p.mode,p.state,p.reason)
      on conflict(reporter_id,started_at) do nothing;
    select * into strict prior from backup_private.monitor_cloud_attempts where reporter_id=uid and started_at=p."startedAt";
    if (prior.checked_at,prior.expected_day,prior.latest_local_day,prior.verified_day,prior.mode,prior.state,prior.reason)
      is distinct from (p."checkedAt",p."expectedDay",p."latestLocalDay",p."verifiedDay",p.mode,p.state,p.reason) then
      raise invalid_parameter_value using message='Cloud attempt conflicts with prior report.';
    end if;
  elsif p_kind='heartbeat' then
    if p_payload-array['observedAt','scheduleEnabled','taskState']<>'{}'::jsonb then
      raise invalid_parameter_value using message='Unexpected heartbeat fields.';
    end if;
    select * into p from jsonb_to_record(p_payload) as x("observedAt" timestamptz,"scheduleEnabled" boolean,"taskState" text);
    if p."observedAt" is null or p."observedAt" not between now()-interval '1 hour' and now()+interval '5 min'
      or p."scheduleEnabled" is null or p."taskState" is null or p."taskState" not in ('ready','running','disabled','other','missing')
      or (p."scheduleEnabled" and p."taskState" not in ('ready','running')) then
      raise invalid_parameter_value using message='Invalid verifier heartbeat.';
    end if;
    insert into backup_private.monitor_cloud_laptop(singleton,observed_at,schedule_enabled,task_state)
      values(true,p."observedAt",p."scheduleEnabled",p."taskState")
    on conflict(singleton) do update set observed_at=excluded.observed_at,schedule_enabled=excluded.schedule_enabled,
      task_state=excluded.task_state,reported_at=now()
      where monitor_cloud_laptop.observed_at<=excluded.observed_at;
  else
    raise invalid_parameter_value using message='Invalid cloud telemetry category.';
  end if;
  return true;
end $function$;

CREATE OR REPLACE FUNCTION public.mylib_backup_monitor_view()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
begin
  if not backup_private.can_monitor() then raise insufficient_privilege using message='Superadmin only.'; end if;
  return jsonb_build_object(
    'server_now',now(),
    'monitor_since',(select monitor_since from backup_private.monitor_config),
    'cloud_folder_url',(select cloud_folder_url from backup_private.monitor_config),
    'reported_point_count',(select count(*) from backup_private.monitor_points),
    'points',coalesce((select jsonb_agg(to_jsonb(x) order by x.backup_day desc) from
        (select * from backup_private.monitor_points order by backup_day desc limit 90) x),'[]'::jsonb),
    'attempts',coalesce((select jsonb_agg(to_jsonb(x) order by x.reported_at desc) from
        (select backup_day,state,started_at,finished_at,error_code,reported_at from backup_private.monitor_attempts order by reported_at desc limit 90) x),'[]'::jsonb),
    'cloud_receipts',coalesce((select jsonb_agg(to_jsonb(x) order by x.backup_day desc) from
        (select * from backup_private.monitor_cloud_receipts order by backup_day desc limit 90) x),'[]'::jsonb),
    'cloud_attempts',coalesce((select jsonb_agg(to_jsonb(x) order by x.checked_at desc) from
        (select started_at,checked_at,expected_day,latest_local_day,verified_day,mode,state,reason,reported_at
          from backup_private.monitor_cloud_attempts order by checked_at desc limit 90) x),'[]'::jsonb),
    'cloud_laptop',(select to_jsonb(x) from (select observed_at,reported_at,schedule_enabled,task_state from backup_private.monitor_cloud_laptop) x),
    'automatic_cloud_verification',coalesce((select schedule_enabled and observed_at>=now()-interval '90 min' from backup_private.monitor_cloud_laptop),false),
    'automatic_retention',false,
    'maintenance',(select jsonb_build_object('reported_at',reported_at,'observed_at',observed_at,'payload',payload) from backup_private.monitor_maintenance));
end $function$;

notify pgrst,'reload schema';
