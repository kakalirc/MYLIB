-- Consistent, paginated database backup snapshot.
-- SHARE locks briefly block writes while the snapshot is materialized; subsequent
-- browser page requests read the immutable snapshot without holding table locks.
create schema if not exists backup_private;

create table if not exists backup_private.jobs (
  id uuid primary key,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  manifest jsonb not null
);

create table if not exists backup_private.rows (
  job_id uuid not null references backup_private.jobs(id) on delete cascade,
  table_name text not null,
  row_number bigint not null,
  row_data jsonb not null,
  primary key (job_id, table_name, row_number)
);

revoke all on schema backup_private from public, anon, authenticated;
revoke all on all tables in schema backup_private from public, anon, authenticated;

create or replace function public.superadmin_backup_start()
returns jsonb
language plpgsql
security definer
set search_path = public, backup_private, pg_temp
set statement_timeout = '0'
as $$
declare
  v_job_id uuid := gen_random_uuid();
  v_lock_list text;
  v_manifest jsonb;
  v_table record;
  v_order text;
  v_excluded text[];
  v_expected bigint;
  v_inserted bigint;
begin
  if coalesce(my_role(), '') <> 'Admin' or not coalesce(am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can start a full database backup.';
  end if;

  -- Expired snapshots are removed on the next backup start. Jobs also expire
  -- automatically after two hours if the browser closes before cleanup.
  delete from backup_private.jobs where expires_at < now() or created_by = auth.uid();

  select string_agg(format('public.%I', table_name), ', ' order by table_name)
    into v_lock_list
  from information_schema.tables
  where table_schema='public' and table_type='BASE TABLE';
  if v_lock_list is null then
    raise exception 'No public application tables were found.';
  end if;

  execute 'lock table ' || v_lock_list || ' in share mode';
  v_manifest := public.superadmin_backup_manifest();

  insert into backup_private.jobs(id, created_by, expires_at, manifest)
  values (v_job_id, auth.uid(), now() + interval '2 hours', v_manifest);

  for v_table in
    select table_name
    from information_schema.tables
    where table_schema='public' and table_type='BASE TABLE'
    order by table_name
  loop
    select string_agg(format('%I', a.attname), ', ' order by k.ord)
      into v_order
    from pg_index i
    join lateral unnest(i.indkey) with ordinality as k(attnum, ord) on true
    join pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.attnum
    where i.indrelid=format('public.%I',v_table.table_name)::regclass and i.indisprimary;
    if v_order is null then v_order := 'ctid'; end if;

    select coalesce(array_agg(c.column_name), array[]::text[])
      into v_excluded
    from information_schema.columns c
    where c.table_schema='public' and c.table_name=v_table.table_name
      and c.column_name ~* '(^|_)(password|passwd|secret|credential|api_key|token|jwt|private_key|client_secret|service_role_key|signing_key|encryption_key)(_|$)';

    select coalesce((entry->>'row_count')::bigint, 0)
      into v_expected
    from jsonb_array_elements(v_manifest->'tables') as entries(entry)
    where entry->>'table'=v_table.table_name;

    execute format(
      'insert into backup_private.rows(job_id, table_name, row_number, row_data)
       select $1, $2, row_number() over (order by %s), to_jsonb(t) - $3
       from public.%I t',
      v_order, v_table.table_name
    ) using v_job_id, v_table.table_name, v_excluded;
    get diagnostics v_inserted = row_count;
    if v_inserted <> v_expected then
      raise exception 'Snapshot count mismatch for %. Expected %, copied %.', v_table.table_name, v_expected, v_inserted;
    end if;
  end loop;

  return jsonb_build_object(
    'job_id', v_job_id,
    'manifest', v_manifest,
    'expires_at', now() + interval '2 hours',
    'consistency', 'All public tables were write-locked while the immutable snapshot was created.'
  );
end;
$$;

create or replace function public.superadmin_backup_snapshot_page(
  p_job_id uuid,
  p_table text,
  p_limit integer default 500,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public, backup_private, pg_temp
as $$
declare
  v_total bigint;
  v_rows jsonb;
begin
  if coalesce(my_role(), '') <> 'Admin' or not coalesce(am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can read a full backup snapshot.';
  end if;
  if p_job_id is null or p_table is null or p_limit is null or p_limit < 1 or p_limit > 500
     or p_offset is null or p_offset < 0 then
    raise exception 'Invalid backup snapshot page request.';
  end if;
  if not exists (
    select 1 from backup_private.jobs
    where id=p_job_id and created_by=auth.uid() and expires_at > now()
  ) then
    raise exception 'Backup snapshot is missing, expired or belongs to another user.';
  end if;
  if not exists (
    select 1 from jsonb_array_elements((select manifest->'tables' from backup_private.jobs where id=p_job_id)) m(value)
    where m.value->>'table'=p_table
  ) then
    raise exception 'Table is not part of this backup snapshot.';
  end if;

  select count(*) into v_total
  from backup_private.rows where job_id=p_job_id and table_name=p_table;
  select coalesce(jsonb_agg(page.row_data order by page.row_number), '[]'::jsonb)
    into v_rows
  from (
    select row_number, row_data
    from backup_private.rows
    where job_id=p_job_id and table_name=p_table
    order by row_number
    limit p_limit offset p_offset
  ) page;

  return jsonb_build_object('table',p_table,'offset',p_offset,'limit',p_limit,'total',v_total,'rows',coalesce(v_rows,'[]'::jsonb));
end;
$$;

create or replace function public.superadmin_backup_finish(p_job_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, backup_private, pg_temp
as $$
declare
  v_deleted integer;
begin
  if coalesce(my_role(), '') <> 'Admin' or not coalesce(am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can finish a full database backup.';
  end if;
  delete from backup_private.jobs where id=p_job_id and created_by=auth.uid();
  get diagnostics v_deleted = row_count;
  return v_deleted = 1;
end;
$$;

revoke all on function public.superadmin_backup_start() from public, anon;
revoke all on function public.superadmin_backup_snapshot_page(uuid, text, integer, integer) from public, anon;
revoke all on function public.superadmin_backup_finish(uuid) from public, anon;
grant execute on function public.superadmin_backup_start() to authenticated;
grant execute on function public.superadmin_backup_snapshot_page(uuid, text, integer, integer) to authenticated;
grant execute on function public.superadmin_backup_finish(uuid) to authenticated;
