-- ISOLATED TEST CANDIDATE ONLY. Do not apply or invoke in production.
-- Chunked, size-safe restore staging. The final commit RPC assembles the
-- staged payload inside PostgreSQL and invokes the transactional restore
-- function in the same transaction; HTTP requests never carry the full DB dump.
create table if not exists backup_private.restore_jobs (
  id uuid primary key,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  manifest jsonb not null,
  status text not null default 'staging',
  result jsonb
);

create table if not exists backup_private.restore_rows (
  job_id uuid not null references backup_private.restore_jobs(id) on delete cascade,
  table_name text not null,
  row_number bigint not null,
  row_data jsonb not null,
  primary key (job_id, table_name, row_number)
);

revoke all on all tables in schema backup_private from public, anon, authenticated;

create or replace function public.superadmin_restore_start(p_manifest jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_job_id uuid := gen_random_uuid();
  v_count integer;
begin
  if coalesce(public.my_role(), '') <> 'Admin' or not coalesce(public.am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can start a full restore.';
  end if;
  if coalesce(p_manifest->>'format','') <> 'MYLIB_FULL_BACKUP'
     or coalesce((p_manifest->>'version')::integer,0) <> 1
     or coalesce(p_manifest->>'schema','') <> 'public'
     or coalesce(jsonb_typeof(p_manifest->'tables'),'') <> 'array' then
    raise exception 'Unsupported or incomplete database backup manifest.';
  end if;

  select count(*) into v_count
  from information_schema.tables
  where table_schema='public' and table_type='BASE TABLE';
  if jsonb_array_length(p_manifest->'tables') <> v_count
     or (select count(distinct value->>'table') from jsonb_array_elements(p_manifest->'tables')) <> v_count
     or exists (
       select 1 from information_schema.tables live
       where live.table_schema='public' and live.table_type='BASE TABLE'
         and not exists (
           select 1 from jsonb_array_elements(p_manifest->'tables') m(value)
           where m.value->>'table'=live.table_name
         )
     ) then
    raise exception 'Backup table inventory does not match this database schema.';
  end if;

  -- Keep at most one active restore staging job per Superadmin.
  delete from backup_private.restore_jobs
  where expires_at < now() or created_by=auth.uid();

  insert into backup_private.restore_jobs(id,created_by,expires_at,manifest)
  values (v_job_id,auth.uid(),now()+interval '2 hours',p_manifest);

  return jsonb_build_object('job_id',v_job_id,'expires_at',now()+interval '2 hours');
end;
$$;

create or replace function public.superadmin_restore_stage_page(
  p_job_id uuid,
  p_table text,
  p_rows jsonb,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_job backup_private.restore_jobs%rowtype;
  v_expected integer;
  v_existing integer;
  v_page_count integer;
  v_columns text[];
begin
  if coalesce(public.my_role(), '') <> 'Admin' or not coalesce(public.am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can stage a full restore.';
  end if;
  if coalesce(jsonb_typeof(p_rows),'') <> 'array' then
    raise exception 'Restore staging rows must be a JSON array.';
  end if;
  if p_job_id is null or p_table is null or p_offset is null or p_offset < 0
     or jsonb_array_length(p_rows) > 100 then
    raise exception 'Invalid restore staging page.';
  end if;

  select * into v_job from backup_private.restore_jobs
  where id=p_job_id and created_by=auth.uid() and expires_at>now() for update;
  if not found then raise exception 'Restore staging job is missing or expired.'; end if;
  if v_job.status <> 'staging' then raise exception 'Restore job is not accepting staged rows.'; end if;

  select coalesce((entry->>'row_count')::integer,-1),
         array(select jsonb_array_elements_text(entry->'columns'))
    into v_expected, v_columns
  from jsonb_array_elements(v_job.manifest->'tables') as manifest_rows(entry)
  where entry->>'table'=p_table;
  if v_expected is null or v_expected < 0 then
    raise exception 'Table is not declared in the restore manifest.';
  end if;

  select count(*) into v_existing from backup_private.restore_rows
  where job_id=p_job_id and table_name=p_table;
  if v_existing <> p_offset then
    raise exception 'Restore page offset mismatch for %. Expected offset %, received %.',p_table,v_existing,p_offset;
  end if;
  v_page_count := jsonb_array_length(p_rows);
  if p_offset + v_page_count > v_expected then
    raise exception 'Restore page exceeds the manifest row count for %.',p_table;
  end if;

  if exists (select 1 from jsonb_array_elements(p_rows) as r(value) where jsonb_typeof(r.value) <> 'object') then
    raise exception 'Restore page for % must contain only JSON objects.',p_table;
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_rows) as r(value),
         lateral jsonb_object_keys(r.value) as k(key)
    where not (k.key = any(v_columns))
       or k.key ~* '(^|_)(password|passwd|secret|credential|api_key|token|jwt|private_key|client_secret|service_role_key|signing_key|encryption_key)(_|$)'
  ) then
    raise exception 'Restore page for % contains invalid or sensitive columns.',p_table;
  end if;

  insert into backup_private.restore_rows(job_id,table_name,row_number,row_data)
  select p_job_id,p_table,p_offset+item.ordinality,item.value
  from jsonb_array_elements(p_rows) with ordinality as item(value,ordinality);

  return jsonb_build_object('table',p_table,'staged',v_page_count,'next_offset',p_offset+v_page_count,'expected',v_expected);
end;
$$;

create or replace function public.superadmin_restore_commit(p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set statement_timeout = '0'
as $$
declare
  v_job backup_private.restore_jobs%rowtype;
  v_entry record;
  v_rows jsonb;
  v_tables jsonb := '{}'::jsonb;
  v_expected bigint;
  v_actual bigint;
  v_database jsonb;
  v_result jsonb;
begin
  if coalesce(public.my_role(), '') <> 'Admin' or not coalesce(public.am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can commit a full restore.';
  end if;
  select * into v_job from backup_private.restore_jobs
  where id=p_job_id and created_by=auth.uid() and expires_at>now() for update;
  if not found then raise exception 'Restore staging job is missing or expired.'; end if;
  if v_job.status = 'committed' then return v_job.result; end if;
  if v_job.status <> 'staging' then raise exception 'Restore staging job is not in a committable state.'; end if;

  for v_entry in select value as entry from jsonb_array_elements(v_job.manifest->'tables')
  loop
    v_expected := coalesce((v_entry.entry->>'row_count')::bigint,-1);
    select count(*) into v_actual from backup_private.restore_rows
    where job_id=p_job_id and table_name=v_entry.entry->>'table';
    if v_expected < 0 or v_actual <> v_expected then
      raise exception 'Restore staging incomplete for %. Expected %, staged %.',
        v_entry.entry->>'table',v_expected,v_actual;
    end if;
    select coalesce(jsonb_agg(row_data order by row_number),'[]'::jsonb)
      into v_rows
    from backup_private.restore_rows
    where job_id=p_job_id and table_name=v_entry.entry->>'table';
    v_tables := v_tables || jsonb_build_object(v_entry.entry->>'table',coalesce(v_rows,'[]'::jsonb));
  end loop;

  v_database := jsonb_build_object(
    'format','MYLIB_FULL_BACKUP',
    'version',1,
    'manifest',v_job.manifest,
    'tables',v_tables
  );

  -- This call runs inside the current transaction. Any validation, insert,
  -- FK or sequence error aborts the whole restore and leaves staging available
  -- for explicit retry/cancel until expiry.
  v_result := public.superadmin_restore_full_backup(v_database);
  delete from backup_private.restore_rows where job_id=p_job_id;
  update backup_private.restore_jobs
     set status='committed', result=v_result, expires_at=now()+interval '24 hours'
   where id=p_job_id;
  return v_result;
end;
$$;

create or replace function public.superadmin_restore_status(p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_job backup_private.restore_jobs%rowtype;
begin
  if coalesce(public.my_role(), '') <> 'Admin' or not coalesce(public.am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can inspect a full restore job.';
  end if;
  select * into v_job from backup_private.restore_jobs
  where id=p_job_id and created_by=auth.uid();
  if not found then return jsonb_build_object('status','missing'); end if;
  return jsonb_build_object('status',v_job.status,'result',v_job.result,'expires_at',v_job.expires_at);
end;
$$;

create or replace function public.superadmin_restore_cancel(p_job_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_deleted integer;
begin
  if coalesce(public.my_role(), '') <> 'Admin' or not coalesce(public.am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can cancel a full restore.';
  end if;
  delete from backup_private.restore_jobs where id=p_job_id and created_by=auth.uid() and status='staging';
  get diagnostics v_deleted = row_count;
  return v_deleted = 1;
end;
$$;

revoke all on function public.superadmin_restore_start(jsonb) from public, anon, service_role;
revoke all on function public.superadmin_restore_stage_page(uuid,text,jsonb,integer) from public, anon, service_role;
revoke all on function public.superadmin_restore_commit(uuid) from public, anon, service_role;
revoke all on function public.superadmin_restore_cancel(uuid) from public, anon, service_role;
revoke all on function public.superadmin_restore_status(uuid) from public, anon, service_role;
grant execute on function public.superadmin_restore_start(jsonb) to authenticated;
grant execute on function public.superadmin_restore_stage_page(uuid,text,jsonb,integer) to authenticated;
grant execute on function public.superadmin_restore_commit(uuid) to authenticated;
grant execute on function public.superadmin_restore_cancel(uuid) to authenticated;
grant execute on function public.superadmin_restore_status(uuid) to authenticated;

