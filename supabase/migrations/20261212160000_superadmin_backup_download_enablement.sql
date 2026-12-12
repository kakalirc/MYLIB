-- This deployment intentionally enables DOWNLOAD ONLY. No production restore
-- function or Storage write/delete policy is installed.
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


alter table backup_private.jobs enable row level security;
alter table backup_private.rows enable row level security;

-- Remove credential-like keys inside nested JSON as well as top-level columns.
create or replace function backup_private.redact_json(p_value jsonb)
returns jsonb
language plpgsql immutable strict security invoker
set search_path = pg_catalog, pg_temp
as $$
declare v_kind text := jsonb_typeof(p_value);
begin
  if v_kind not in ('object','array') then return p_value; end if;
  -- Fast path for large ordinary application rows without credential keys.
  if p_value::text !~* '"[^"]*(password|passwd|secret|credential|api_key|token|jwt|private_key|client_secret|service_role_key|signing_key|encryption_key)[^"]*"[[:space:]]*:' then
    return p_value;
  end if;
  if v_kind = 'object' then
    return coalesce((select jsonb_object_agg(key, backup_private.redact_json(value))
      from jsonb_each(p_value)
      where key !~* '(^|_)(password|passwd|secret|credential|api_key|token|jwt|private_key|client_secret|service_role_key|signing_key|encryption_key)(_|$)'), '{}'::jsonb);
  elsif v_kind = 'array' then
    return coalesce((select jsonb_agg(backup_private.redact_json(value) order by ordinality)
      from jsonb_array_elements(p_value) with ordinality), '[]'::jsonb);
  end if;
  return p_value;
end;
$$;
revoke all on function backup_private.redact_json(jsonb) from public, anon, authenticated, service_role;

create or replace function backup_private.make_manifest()
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_tables jsonb := '[]'::jsonb;
  v_table record;
  v_count bigint;
  v_columns jsonb;
  v_excluded_columns jsonb;
  v_primary_key jsonb;
  v_foreign_keys jsonb;
begin
  if coalesce(public.my_role(), '') <> 'Admin' or not coalesce(public.am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can create a full backup.';
  end if;

  for v_table in
    select table_name
    from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
    order by table_name
  loop
    -- Counts are populated from the actual one-statement immutable snapshot.
    v_count := 0;

    -- Exclude credential/secret/token columns consistently from both manifest
    -- and row export. Match complete underscore-delimited terms, not substrings.
    select coalesce(jsonb_agg(c.column_name order by c.ordinal_position), '[]'::jsonb)
      into v_columns
    from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = v_table.table_name
      and c.column_name !~* '(^|_)(password|passwd|secret|credential|api_key|token|jwt|worker_lease_token|private_key|client_secret|service_role_key|signing_key|encryption_key)(_|$)';

    select coalesce(jsonb_agg(c.column_name order by c.ordinal_position), '[]'::jsonb)
      into v_excluded_columns
    from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = v_table.table_name
      and c.column_name ~* '(^|_)(password|passwd|secret|credential|api_key|token|jwt|worker_lease_token|private_key|client_secret|service_role_key|signing_key|encryption_key)(_|$)';

    select coalesce(jsonb_agg(a.attname order by k.ord), '[]'::jsonb)
      into v_primary_key
    from pg_index i
    join lateral unnest(i.indkey) with ordinality as k(attnum, ord) on true
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
    where i.indrelid = format('public.%I', v_table.table_name)::regclass and i.indisprimary;

    select coalesce(jsonb_agg(jsonb_build_object(
      'constraint', tc.constraint_name,
      'columns', (
        select jsonb_agg(kcu.column_name order by kcu.ordinal_position)
        from information_schema.key_column_usage kcu
        where kcu.constraint_schema = tc.constraint_schema
          and kcu.constraint_name = tc.constraint_name
          and kcu.table_name = tc.table_name
      ),
      'references_table', ccu.table_name,
      'references_columns', (
        select jsonb_agg(ccu2.column_name order by ccu2.ordinal_position)
        from information_schema.constraint_column_usage ccu2
        where ccu2.constraint_schema = tc.constraint_schema
          and ccu2.constraint_name = tc.constraint_name
      )
    )), '[]'::jsonb)
      into v_foreign_keys
    from information_schema.table_constraints tc
    join information_schema.constraint_column_usage ccu
      on ccu.constraint_schema = tc.constraint_schema
     and ccu.constraint_name = tc.constraint_name
    where tc.table_schema = 'public' and tc.table_name = v_table.table_name
      and tc.constraint_type = 'FOREIGN KEY';

    v_tables := v_tables || jsonb_build_array(jsonb_build_object(
      'table', v_table.table_name,
      'row_count', v_count,
      'columns', v_columns,
      'excluded_columns', v_excluded_columns,
      'primary_key', v_primary_key,
      'foreign_keys', v_foreign_keys
    ));
  end loop;

  return jsonb_build_object(
    'format', 'MYLIB_FULL_BACKUP',
    'version', 1,
    'schema', 'public',
    'generated_at', now(),
    'sensitive_column_policy', 'underscore-delimited credential, secret and token names excluded',
    'tables', v_tables
  );
end;
$$;


revoke all on function backup_private.make_manifest() from public, anon, authenticated, service_role;

create or replace function public.superadmin_backup_start()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '3s'
as $$
declare
  v_job_id uuid := gen_random_uuid();
  v_lock_list text;
  v_manifest jsonb;
  v_table record;
  v_order text;
  v_sql text;
  v_selects text[] := array[]::text[];
begin
  if auth.uid() is null or coalesce(public.my_role(), '') <> 'Admin'
     or not coalesce(public.am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can start a full database backup.';
  end if;
  -- Avoid concurrent snapshots by the same administrator.
  if not pg_try_advisory_xact_lock(hashtextextended('mylib:backup:' || auth.uid()::text,0)) then
    raise exception 'A backup is already being prepared. Please retry shortly.';
  end if;
  delete from backup_private.jobs where expires_at < now() or created_by = auth.uid();
  select string_agg(format('public.%I', table_name), ', ' order by table_name)
    into v_lock_list
  from information_schema.tables where table_schema='public' and table_type='BASE TABLE';
  if v_lock_list is null then raise exception 'No public application tables were found.'; end if;
  -- ACCESS SHARE prevents concurrent DDL, but DOES NOT block normal writes.
  execute 'lock table ' || v_lock_list || ' in access share mode';
  v_manifest := backup_private.make_manifest();
  insert into backup_private.jobs(id,created_by,expires_at,manifest)
  values(v_job_id,auth.uid(),now()+interval '2 hours',v_manifest);

  for v_table in select value as entry from jsonb_array_elements(v_manifest->'tables') loop
    select string_agg(format('%I',a.attname), ', ' order by k.ord)
      into v_order
    from pg_index i
    join lateral unnest(i.indkey) with ordinality as k(attnum,ord) on true
    join pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.attnum
    where i.indrelid=format('public.%I',v_table.entry->>'table')::regclass and i.indisprimary;
    if v_order is null then v_order := 'ctid'; end if;
    v_selects := array_append(v_selects,format(
      'select $1::uuid,%L::text,row_number() over(order by %s),backup_private.redact_json(to_jsonb(t)) from public.%I t',
      v_table.entry->>'table',v_order,v_table.entry->>'table'));
  end loop;
  -- One SQL statement has one PostgreSQL MVCC snapshot for all public tables.
  -- Its staged rows and row counts therefore agree without blocking writes.
  v_sql := 'insert into backup_private.rows(job_id,table_name,row_number,row_data) ' || array_to_string(v_selects,' union all ');
  execute v_sql using v_job_id;
  select jsonb_set(v_manifest,'{tables}',coalesce(jsonb_agg(
       entry || jsonb_build_object('row_count',coalesce(counts.n,0)) order by ordinality),'[]'::jsonb))
    into v_manifest
    from jsonb_array_elements(v_manifest->'tables') with ordinality as items(entry,ordinality)
    left join (select table_name,count(*) n from backup_private.rows where job_id=v_job_id group by table_name) counts
      on counts.table_name=entry->>'table';
  update backup_private.jobs set manifest=v_manifest where id=v_job_id;
  return jsonb_build_object('job_id',v_job_id,'manifest',v_manifest,'expires_at',now()+interval '2 hours',
    'consistency','All public table data was captured in one PostgreSQL MVCC snapshot; ordinary application writes were not blocked.');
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
set search_path = pg_catalog, pg_temp
as $$
declare
  v_total bigint;
  v_rows jsonb;
begin
  if auth.uid() is null or coalesce(public.my_role(), '') <> 'Admin' or not coalesce(public.am_i_superuser_admin(), false) then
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
set search_path = pg_catalog, pg_temp
as $$
declare
  v_deleted integer;
begin
  if auth.uid() is null or coalesce(public.my_role(), '') <> 'Admin' or not coalesce(public.am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can finish a full database backup.';
  end if;
  delete from backup_private.jobs where id=p_job_id and created_by=auth.uid();
  get diagnostics v_deleted = row_count;
  return v_deleted = 1;
end;
$$;

revoke all on function public.superadmin_backup_start() from public, anon, service_role;
revoke all on function public.superadmin_backup_snapshot_page(uuid, text, integer, integer) from public, anon, service_role;
revoke all on function public.superadmin_backup_finish(uuid) from public, anon, service_role;
grant execute on function public.superadmin_backup_start() to authenticated;
grant execute on function public.superadmin_backup_snapshot_page(uuid, text, integer, integer) to authenticated;
grant execute on function public.superadmin_backup_finish(uuid) to authenticated;

-- SELECT only: do not broaden any pre-existing Storage write or delete access.
drop policy if exists superadmin_backup_buckets_read on storage.buckets;
create policy superadmin_backup_buckets_read on storage.buckets for select to authenticated
using (coalesce(public.my_role(),'')='Admin' and coalesce(public.am_i_superuser_admin(),false));
drop policy if exists superadmin_backup_objects_read on storage.objects;
create policy superadmin_backup_objects_read on storage.objects for select to authenticated
using (coalesce(public.my_role(),'')='Admin' and coalesce(public.am_i_superuser_admin(),false));

create or replace function backup_private.cleanup_expired_backup_jobs()
returns bigint language sql volatile security invoker set search_path=pg_catalog,pg_temp
as $$
  with removed as (delete from backup_private.jobs where expires_at < now() returning id)
  select count(*) from removed;
$$;
revoke all on function backup_private.cleanup_expired_backup_jobs() from public, anon, authenticated, service_role;
select cron.schedule('mylib-superadmin-backup-staging-cleanup','23 * * * *','select backup_private.cleanup_expired_backup_jobs();');
comment on function public.superadmin_backup_start() is 'Superadmin-only consistent export of public application rows; credentials excluded, temporary snapshot expires after two hours. Does not restore, delete or modify application records.';
