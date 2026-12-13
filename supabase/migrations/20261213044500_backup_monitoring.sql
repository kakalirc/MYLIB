-- Private backup telemetry only. No application table or Storage data changes.
create table backup_private.monitor_points (
  backup_day date primary key,
  created_at timestamptz not null,
  reported_at timestamptz not null default now(),
  kind text not null check(kind in ('full','incremental')),
  table_count integer not null check(table_count>0),
  row_count bigint not null check(row_count>=0),
  file_count integer not null check(file_count>=0),
  downloaded_count integer not null check(downloaded_count>=0),
  reused_count integer not null check(reused_count>=0),
  downloaded_bytes bigint not null check(downloaded_bytes>=0),
  storage_bytes bigint not null check(storage_bytes>=0),
  cloud_verified_at timestamptz,
  check(downloaded_count::bigint+reused_count::bigint=file_count),
  check(downloaded_bytes<=storage_bytes)
);
create table backup_private.monitor_attempts (
  run_id uuid primary key,
  reporter_id uuid not null,
  backup_day date not null,
  state text not null check(state in ('running','local_verified','failed')),
  started_at timestamptz,
  finished_at timestamptz,
  error_code text check(error_code in ('backup_failed','local_preflight','onedrive_unavailable','runner_failed')),
  reported_at timestamptz not null default now()
);
create index monitor_attempts_recent on backup_private.monitor_attempts(reported_at desc);
create table backup_private.monitor_config (
  singleton boolean primary key default true check(singleton),
  monitor_since timestamptz not null default now(),
  cloud_folder_url text check(cloud_folder_url is null or (length(cloud_folder_url)<1000 and cloud_folder_url like 'https://onedrive.live.com/my?id=%'))
);
insert into backup_private.monitor_config(singleton) values(true);
alter table backup_private.monitor_points enable row level security;
alter table backup_private.monitor_attempts enable row level security;
alter table backup_private.monitor_config enable row level security;
revoke all on backup_private.monitor_points, backup_private.monitor_attempts, backup_private.monitor_config from public, anon, authenticated, service_role;

-- This is the only telemetry write permitted to the dedicated backup identity.
-- No free-text messages, paths, secrets, data rows, or caller-supplied cloud flags.
create function public.mylib_backup_monitor_event(
  p_run_id uuid,
  p_state text,
  p_point jsonb default null,
  p_error_code text default null
) returns boolean language plpgsql security definer
set search_path=pg_catalog,pg_temp
as $$
declare
  uid uuid := auth.uid();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  point record;
  prior backup_private.monitor_points%rowtype;
  attempt backup_private.monitor_attempts%rowtype;
begin
  if not public.mylib_is_backup_automation_identity() then
    raise insufficient_privilege using message='Only the enabled backup identity may report status.';
  end if;
  if p_state is null or p_state not in ('running','failed','local_verified','existing_point') then
    raise invalid_parameter_value using message='Invalid backup event.';
  end if;
  if (p_state='existing_point') is distinct from (p_run_id is null) then
    raise invalid_parameter_value using message='Invalid backup run identifier.';
  end if;
  if p_state in ('local_verified','existing_point') then
    if p_error_code is not null or p_point is null or jsonb_typeof(p_point)<>'object'
       or pg_column_size(p_point)>4096
       or p_point-array['day','created_at','kind','tables','rows','files','downloaded','reused','downloadedBytes','storageBytes']<>'{}'::jsonb then
      raise invalid_parameter_value using message='Invalid recovery point metadata.';
    end if;
    select * into point from jsonb_to_record(p_point) as x(
       day date, created_at timestamptz, kind text, tables integer, rows bigint, files integer,
       downloaded integer, reused integer, "downloadedBytes" bigint, "storageBytes" bigint);
    if point.day is null or point.created_at is null or point.kind is null or point.tables is null or point.rows is null
       or point.files is null or point.downloaded is null or point.reused is null or point."downloadedBytes" is null or point."storageBytes" is null
       or point.day<> (point.created_at at time zone 'Asia/Kolkata')::date
       or point.day>today or point.day<today-3650 or point.created_at>now()+interval '5 min'
       or point.kind not in ('full','incremental')
       or point.tables not between 1 and 100000 or point.rows not between 0 and 9007199254740991
       or point.files not between 0 and 10000000 or point.downloaded<0 or point.reused<0
       or point.downloaded::bigint+point.reused::bigint<>point.files
       or point."storageBytes" not between 0 and 9007199254740991
       or point."downloadedBytes" not between 0 and point."storageBytes" then
      raise invalid_parameter_value using message='Invalid recovery point totals.';
    end if;
    -- Manifest metadata is immutable. Retries cannot overwrite an earlier confirmed recovery point.
    insert into backup_private.monitor_points(backup_day,created_at,kind,table_count,row_count,file_count,downloaded_count,reused_count,downloaded_bytes,storage_bytes)
    values(point.day,point.created_at,point.kind,point.tables,point.rows,point.files,point.downloaded,point.reused,point."downloadedBytes",point."storageBytes")
    on conflict(backup_day) do nothing;
    select * into strict prior from backup_private.monitor_points where backup_day=point.day;
    if (prior.created_at,prior.kind,prior.table_count,prior.row_count,prior.file_count,prior.downloaded_count,prior.reused_count,prior.downloaded_bytes,prior.storage_bytes)
       is distinct from (point.created_at,point.kind,point.tables,point.rows,point.files,point.downloaded,point.reused,point."downloadedBytes",point."storageBytes") then
      raise invalid_parameter_value using message='Recovery point conflicts with an existing report.';
    end if;
    if p_state='existing_point' then return true; end if;
  else
    if p_point is not null then raise invalid_parameter_value using message='Unexpected recovery point metadata.'; end if;
    if p_state='failed' and (p_error_code is null or p_error_code not in ('backup_failed','local_preflight','onedrive_unavailable','runner_failed'))
      or p_state='running' and p_error_code is not null then
      raise invalid_parameter_value using message='Invalid backup error category.';
    end if;
  end if;

  -- Terminal states remain immutable. If the initial telemetry request was lost,
  -- a terminal report can still be recorded with no invented start time.
  if p_state='running' then
    insert into backup_private.monitor_attempts(run_id,reporter_id,backup_day,state,started_at)
      values(p_run_id,uid,today,'running',now()) on conflict(run_id) do nothing;
  elsif p_state='failed' then
    insert into backup_private.monitor_attempts(run_id,reporter_id,backup_day,state,finished_at,error_code)
      values(p_run_id,uid,today,'failed',now(),p_error_code)
    on conflict(run_id) do update set state='failed',finished_at=now(),error_code=excluded.error_code,reported_at=now()
      where monitor_attempts.state='running' and monitor_attempts.reporter_id=uid;
  else
    insert into backup_private.monitor_attempts(run_id,reporter_id,backup_day,state,finished_at)
      values(p_run_id,uid,point.day,'local_verified',now())
    on conflict(run_id) do update set state='local_verified',backup_day=excluded.backup_day,finished_at=now(),reported_at=now()
      where monitor_attempts.state='running' and monitor_attempts.reporter_id=uid;
  end if;
  select * into strict attempt from backup_private.monitor_attempts where run_id=p_run_id;
  if attempt.reporter_id<>uid or attempt.state<>p_state then
    raise invalid_parameter_value using message='Attempt is owned by another identity or is already finalized.';
  end if;
  return true;
end $$;
revoke all on function public.mylib_backup_monitor_event(uuid,text,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.mylib_backup_monitor_event(uuid,text,jsonb,text) to authenticated;

-- Only actual Superadmins may read or confirm. The backup account is explicitly excluded.
create function backup_private.can_monitor()
returns boolean language sql stable security definer set search_path=pg_catalog,pg_temp
as $$ select auth.uid() is not null and not public.mylib_is_reserved_backup_identity()
  and coalesce(public.my_role(),'')='Admin' and coalesce(public.am_i_superuser_admin(),false) $$;
revoke all on function backup_private.can_monitor() from public,anon,authenticated,service_role;

create function public.mylib_backup_monitor_view()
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
    'automatic_cloud_verification',false,
    'automatic_retention',false);
end $$;
revoke all on function public.mylib_backup_monitor_view() from public,anon,authenticated,service_role;
grant execute on function public.mylib_backup_monitor_view() to authenticated;

create function public.mylib_backup_monitor_confirm_cloud(
  p_day date,p_tables integer,p_rows bigint,p_files integer,p_storage_bytes bigint
) returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp
as $$
begin
  if not backup_private.can_monitor() then raise insufficient_privilege using message='Superadmin only.'; end if;
  -- The operator attests to an independently downloaded offline verification
  -- receipt. This is manual evidence, not automatic OneDrive-provider proof.
  update backup_private.monitor_points set cloud_verified_at=coalesce(cloud_verified_at,now())
  where backup_day=p_day and table_count=p_tables and row_count=p_rows and file_count=p_files and storage_bytes=p_storage_bytes;
  if not found then raise invalid_parameter_value using message='Cloud receipt does not match a reported recovery point.'; end if;
  return true;
end $$;
revoke all on function public.mylib_backup_monitor_confirm_cloud(date,integer,bigint,integer,bigint) from public,anon,authenticated,service_role;
grant execute on function public.mylib_backup_monitor_confirm_cloud(date,integer,bigint,integer,bigint) to authenticated;

-- The dedicated REST account can call this one extra event endpoint, never
-- the monitoring viewer/confirmation or any application write APIs.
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
       '/rpc/mylib_backup_monitor_event') then
    raise insufficient_privilege using message='This identity is restricted to backup download APIs and status reporting.';
  end if;
end $$;
revoke all on function public.mylib_backup_api_gateway_guard() from public;
grant execute on function public.mylib_backup_api_gateway_guard() to anon,authenticated,service_role;
notify pgrst,'reload schema';
