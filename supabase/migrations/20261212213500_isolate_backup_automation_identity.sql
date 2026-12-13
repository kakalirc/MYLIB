-- Production infrastructure only; no automation account or scheduled backup is enabled.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '45s';
-- Candidate only: apply to an isolated database before production rollout.
-- No automation principal is provisioned by this SQL; existing Superadmin
-- access is retained. App accounts must not be used as backup credentials.
create table if not exists backup_private.automation_principals (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
alter table backup_private.automation_principals enable row level security;
revoke all on backup_private.automation_principals from public, anon, authenticated, service_role;

create or replace function public.mylib_is_reserved_backup_identity()
returns boolean language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select auth.uid() is not null
    and exists(select 1 from backup_private.automation_principals p where p.user_id=auth.uid());
$$;
revoke all on function public.mylib_is_reserved_backup_identity() from public, anon, service_role;
grant execute on function public.mylib_is_reserved_backup_identity() to authenticated;

create or replace function public.mylib_is_backup_automation_identity()
returns boolean language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select auth.uid() is not null
    and exists(select 1 from backup_private.automation_principals p where p.user_id=auth.uid() and p.enabled)
    and not exists(select 1 from public.profiles p where p.id=auth.uid());
$$;
revoke all on function public.mylib_is_backup_automation_identity() from public, anon, service_role;
grant execute on function public.mylib_is_backup_automation_identity() to authenticated;

create or replace function backup_private.can_backup()
returns boolean language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select auth.uid() is not null and
    ((not public.mylib_is_reserved_backup_identity() and coalesce(public.my_role(),'')='Admin' and coalesce(public.am_i_superuser_admin(),false))
      or public.mylib_is_backup_automation_identity());
$$;
revoke all on function backup_private.can_backup() from public, anon, authenticated, service_role;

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
  if not backup_private.can_backup() then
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

    -- pg_constraint preserves composite-column ordering and cross-schema FKs.
    select coalesce(jsonb_agg(jsonb_build_object(
      'constraint', con.conname,
      'columns', (select jsonb_agg(a.attname order by k.ord)
        from unnest(con.conkey) with ordinality k(attnum,ord)
        join pg_attribute a on a.attrelid=con.conrelid and a.attnum=k.attnum),
      'references_table', parent.relname,
      'references_schema', parent_ns.nspname,
      'references_columns', (select jsonb_agg(a.attname order by k.ord)
        from unnest(con.confkey) with ordinality k(attnum,ord)
        join pg_attribute a on a.attrelid=con.confrelid and a.attnum=k.attnum)
    ) order by con.conname),'[]'::jsonb)
      into v_foreign_keys
    from pg_constraint con
    join pg_class parent on parent.oid=con.confrelid
    join pg_namespace parent_ns on parent_ns.oid=parent.relnamespace
    where con.contype='f'
      and con.conrelid=format('public.%I',v_table.table_name)::regclass;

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
  if not backup_private.can_backup() then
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
  if not backup_private.can_backup() then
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
  if not backup_private.can_backup() then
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

-- Separate additional SELECT-only policies; never change existing Superadmin policies.
drop policy if exists backup_automation_buckets_read on storage.buckets;
create policy backup_automation_buckets_read on storage.buckets for select to authenticated
using (public.mylib_is_backup_automation_identity());
drop policy if exists backup_automation_objects_read on storage.objects;
create policy backup_automation_objects_read on storage.objects for select to authenticated
using (public.mylib_is_backup_automation_identity());

-- Block this non-profile identity from Storage mutations even if another broad
-- authenticated policy would otherwise permit them (e.g. homework photo upload).
drop policy if exists backup_automation_no_insert on storage.buckets;
create policy backup_automation_no_insert on storage.buckets as restrictive for insert to authenticated
with check (not public.mylib_is_reserved_backup_identity());
drop policy if exists backup_automation_no_update on storage.buckets;
create policy backup_automation_no_update on storage.buckets as restrictive for update to authenticated
using (not public.mylib_is_reserved_backup_identity())
with check (not public.mylib_is_reserved_backup_identity());
drop policy if exists backup_automation_no_delete on storage.buckets;
create policy backup_automation_no_delete on storage.buckets as restrictive for delete to authenticated
using (not public.mylib_is_reserved_backup_identity());
drop policy if exists backup_automation_no_insert on storage.objects;
create policy backup_automation_no_insert on storage.objects as restrictive for insert to authenticated
with check (not public.mylib_is_reserved_backup_identity());
drop policy if exists backup_automation_no_update on storage.objects;
create policy backup_automation_no_update on storage.objects as restrictive for update to authenticated
using (not public.mylib_is_reserved_backup_identity())
with check (not public.mylib_is_reserved_backup_identity());
drop policy if exists backup_automation_no_delete on storage.objects;
create policy backup_automation_no_delete on storage.objects as restrictive for delete to authenticated
using (not public.mylib_is_reserved_backup_identity());

comment on function public.mylib_is_backup_automation_identity() is 'True only for a separately allowlisted Auth identity with no application profile. Grants backup download access, not Admin status. No user is provisioned by this script.';

-- An Auth user is not intrinsically a backup-only user: ordinary authenticated
-- policies and SECURITY DEFINER RPCs may grant capabilities without a profile.
-- The REST gateway must allow only these four exact POST RPC endpoints.
-- This candidate must be tested with a real isolated PostgREST before rollout.
create or replace function public.mylib_backup_api_gateway_guard()
returns void language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if not public.mylib_is_reserved_backup_identity() then
    return;
  end if;
  if not public.mylib_is_backup_automation_identity()
     or current_setting('request.method',true) is distinct from 'POST'
     or coalesce(current_setting('request.path',true),'') not in (
       '/rpc/mylib_is_backup_automation_identity',
       '/rpc/superadmin_backup_start',
       '/rpc/superadmin_backup_snapshot_page',
       '/rpc/superadmin_backup_finish') then
    raise insufficient_privilege using message='This identity is restricted to backup download APIs.';
  end if;
end;
$$;
revoke all on function public.mylib_backup_api_gateway_guard() from public;
grant execute on function public.mylib_backup_api_gateway_guard() to anon, authenticated, service_role;

-- Fail rather than silently override any pre-existing project gateway hook.
do $$
begin
  if exists (
    select 1 from pg_db_role_setting s cross join lateral unnest(s.setconfig) c
    where s.setrole = 'authenticator'::regrole
      and c like 'pgrst.db_pre_request=%'
      and c <> 'pgrst.db_pre_request=public.mylib_backup_api_gateway_guard'
  ) then
    raise exception 'An existing PostgREST hook needs explicit composition; no override made.';
  end if;
end;
$$;
alter role authenticator set pgrst.db_pre_request = 'public.mylib_backup_api_gateway_guard';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';

-- REST pre-request hooks do not cover Realtime/GraphQL/Storage. Public base
-- tables must reject reserved identities directly through restrictive RLS.
-- Non-backup identities keep their original permissive policy behavior.
-- A new table must receive the same policy before it is exposed to API users.
do $$
declare t record;
begin
  for t in
    select c.relname, c.relrowsecurity
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p')
  loop
    if not t.relrowsecurity then
      raise exception 'Public table % lacks RLS; review before provisioning a backup identity.', t.relname;
    end if;
    execute format('drop policy if exists mylib_backup_identity_denied on public.%I',t.relname);
    execute format('create policy mylib_backup_identity_denied on public.%I as restrictive for all to authenticated using ((select not public.mylib_is_reserved_backup_identity())) with check ((select not public.mylib_is_reserved_backup_identity()))',t.relname);
  end loop;
end;
$$;

-- Revocation must also block broad existing authenticated SELECT policies,
-- not merely remove the permissive backup SELECT policy.
drop policy if exists mylib_backup_revoked_read_denied on storage.buckets;
create policy mylib_backup_revoked_read_denied on storage.buckets as restrictive for select to authenticated
using ((select not public.mylib_is_reserved_backup_identity() or public.mylib_is_backup_automation_identity()));
drop policy if exists mylib_backup_revoked_read_denied on storage.objects;
create policy mylib_backup_revoked_read_denied on storage.objects as restrictive for select to authenticated
using ((select not public.mylib_is_reserved_backup_identity() or public.mylib_is_backup_automation_identity()));

commit;
