-- Add private, numeric/enum-only telemetry. No modifications to application
-- records, backup contents, previous monitoring data, or retention settings.
create table backup_private.monitor_cloud_receipts (
  backup_day date primary key references backup_private.monitor_points(backup_day),
  verified_at timestamptz not null,
  reported_at timestamptz not null default now(),
  mode text not null check(mode in ('acceptance','scheduled')),
  method text not null check(method='onedrive_sha256_readback'),
  encrypted_file_count integer not null check(encrypted_file_count>=2),
  encrypted_bytes bigint not null check(encrypted_bytes>0)
);
create table backup_private.monitor_cloud_attempts (
  reporter_id uuid not null,
  started_at timestamptz not null,
  checked_at timestamptz not null,
  expected_day date not null,
  latest_local_day date,
  verified_day date references backup_private.monitor_cloud_receipts(backup_day),
  mode text not null check(mode in ('acceptance','scheduled')),
  state text not null check(state in ('verified','already_verified','waiting_for_backup','failed')),
  reason text not null check(reason in ('sha256_match','same_day_receipt','v5_running','no_current_recovery_point','preflight','backup_task_unavailable','configuration_or_authorization','local_or_cloud_integrity_unconfirmed')),
  reported_at timestamptz not null default now(),
  primary key(reporter_id,started_at)
);
create index monitor_cloud_attempts_checked on backup_private.monitor_cloud_attempts(checked_at desc);
create table backup_private.monitor_cloud_laptop (
  singleton boolean primary key default true check(singleton),
  reported_at timestamptz not null default now(),
  observed_at timestamptz not null,
  schedule_enabled boolean not null,
  task_state text not null check(task_state in ('ready','running','disabled','other','missing'))
);
alter table backup_private.monitor_cloud_receipts enable row level security;
alter table backup_private.monitor_cloud_attempts enable row level security;
alter table backup_private.monitor_cloud_laptop enable row level security;
revoke all on backup_private.monitor_cloud_receipts,backup_private.monitor_cloud_attempts,backup_private.monitor_cloud_laptop from public,anon,authenticated,service_role;

-- The enabled dedicated laptop identity can report typed evidence, not read
-- any history, modify prior V5 metadata, invoke manual confirmation, or prune.
-- This is a trusted laptop report, not independent proof issued by Microsoft.
create function public.mylib_backup_cloud_report(p_kind text,p_payload jsonb)
returns boolean language plpgsql security definer
set search_path=pg_catalog,pg_temp
as $$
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
  if p_kind='receipt' then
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
end $$;
revoke all on function public.mylib_backup_cloud_report(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.mylib_backup_cloud_report(text,jsonb) to authenticated;

-- Preserve the existing manual attestation and V5 response. New evidence is
-- separate so manual confirmation cannot masquerade as a laptop receipt.
create or replace function public.mylib_backup_monitor_view()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp
as $$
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
    'automatic_retention',false);
end $$;
revoke all on function public.mylib_backup_monitor_view() from public,anon,authenticated,service_role;
grant execute on function public.mylib_backup_monitor_view() to authenticated;

create or replace function public.mylib_backup_api_gateway_guard()
returns void language plpgsql stable security definer
set search_path=pg_catalog,pg_temp
as $$
begin
  if not public.mylib_is_reserved_backup_identity() then return; end if;
  if not public.mylib_is_backup_automation_identity()
     or current_setting('request.method',true) is distinct from 'POST'
     or coalesce(current_setting('request.path',true),'') not in (
       '/rpc/mylib_is_backup_automation_identity',
       '/rpc/superadmin_backup_start',
       '/rpc/superadmin_backup_snapshot_page',
       '/rpc/superadmin_backup_finish',
       '/rpc/mylib_backup_storage_totals',
       '/rpc/mylib_backup_monitor_event',
       '/rpc/mylib_backup_cloud_report') then
    raise insufficient_privilege using message='This identity is restricted to backup download APIs and status reporting.';
  end if;
end $$;
revoke all on function public.mylib_backup_api_gateway_guard() from public;
grant execute on function public.mylib_backup_api_gateway_guard() to anon,authenticated,service_role;
notify pgrst,'reload schema';
