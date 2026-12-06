-- Full-system backup read API. Read-only and Superadmin-only.
-- Secrets, credentials and live tokens are excluded by column-name policy.
-- This is a read API only; it does not implement restore or Storage object export.

create or replace function public.superadmin_backup_manifest()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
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
  if coalesce(my_role(), '') <> 'Admin' or not coalesce(am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can create a full backup.';
  end if;

  for v_table in
    select table_name
    from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
    order by table_name
  loop
    execute format('select count(*) from public.%I', v_table.table_name) into v_count;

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

create or replace function public.superadmin_backup_table_page(
  p_table text,
  p_limit integer default 500,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count bigint;
  v_rows jsonb;
  v_order text;
  v_excluded text[];
begin
  if coalesce(my_role(), '') <> 'Admin' or not coalesce(am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can read full-backup data.';
  end if;

  if p_table is null or p_table !~ '^[a-zA-Z_][a-zA-Z0-9_]*$'
     or not exists (
       select 1 from information_schema.tables
       where table_schema = 'public' and table_name = p_table and table_type = 'BASE TABLE'
     ) then
    raise exception 'Unknown public table in backup request.';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 500
     or p_offset is null or p_offset < 0 then
    raise exception 'Invalid backup page range.';
  end if;

  select coalesce(array_agg(c.column_name), array[]::text[])
    into v_excluded
  from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = p_table
    and c.column_name ~* '(^|_)(password|passwd|secret|credential|api_key|token|jwt|worker_lease_token|private_key|client_secret|service_role_key|signing_key|encryption_key)(_|$)';

  select string_agg(format('%I', a.attname), ', ' order by k.ord)
    into v_order
  from pg_index i
  join lateral unnest(i.indkey) with ordinality as k(attnum, ord) on true
  join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
  where i.indrelid = format('public.%I', p_table)::regclass and i.indisprimary;

  if v_order is null then
    v_order := 'ctid';
  end if;

  execute format('select count(*) from public.%I', p_table) into v_count;
  execute format(
    'select coalesce(jsonb_agg(row_json), ''[]''::jsonb)
       from (
         select to_jsonb(t) - $3 as row_json
         from public.%I t
         order by %s
         limit $1 offset $2
       ) page_rows',
    p_table, v_order
  ) into v_rows using p_limit, p_offset, v_excluded;

  return jsonb_build_object(
    'table', p_table,
    'offset', p_offset,
    'limit', p_limit,
    'total', v_count,
    'rows', coalesce(v_rows, '[]'::jsonb),
    'excluded_columns', to_jsonb(v_excluded)
  );
end;
$$;

revoke all on function public.superadmin_backup_manifest() from public, anon;
revoke all on function public.superadmin_backup_table_page(text, integer, integer) from public, anon;
grant execute on function public.superadmin_backup_manifest() to authenticated;
grant execute on function public.superadmin_backup_table_page(text, integer, integer) to authenticated;
