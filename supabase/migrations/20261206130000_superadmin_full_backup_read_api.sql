-- Full-system backup read API. This is read-only and Superadmin-only.
-- Credentials and live worker/session tokens are deliberately omitted from row payloads.
create or replace function public.superadmin_backup_manifest()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tables jsonb;
  v_excluded text[] := array['api_key','password_hash','session_token_hash','worker_lease_token'];
begin
  if coalesce(my_role(), '') <> 'Admin' or not am_i_superuser_admin() then
    raise exception 'Only a Superadmin can create a full backup.';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'table', t.table_name,
      'row_count', (select count(*) from information_schema.tables t2
                    where t2.table_schema = 'public' and t2.table_name = t.table_name
                      and t2.table_type = 'BASE TABLE'),
      'columns', (
        select coalesce(jsonb_agg(c.column_name order by c.ordinal_position), '[]'::jsonb)
        from information_schema.columns c
        where c.table_schema = 'public' and c.table_name = t.table_name
          and not (c.column_name = any(v_excluded))
      ),
      'excluded_columns', (
        select coalesce(jsonb_agg(c.column_name order by c.ordinal_position), '[]'::jsonb)
        from information_schema.columns c
        where c.table_schema = 'public' and c.table_name = t.table_name
          and c.column_name = any(v_excluded)
      ),
      'primary_key', (
        select coalesce(jsonb_agg(a.attname order by k.ord), '[]'::jsonb)
        from pg_index i
        join lateral unnest(i.indkey) with ordinality as k(attnum, ord) on true
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
        where i.indrelid = format('public.%I', t.table_name)::regclass and i.indisprimary
      ),
      'foreign_keys', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'columns', (select jsonb_agg(kcu.column_name order by kcu.ordinal_position)
                      from information_schema.key_column_usage kcu
                      where kcu.constraint_schema = tc.constraint_schema
                        and kcu.constraint_name = tc.constraint_name
                        and kcu.table_name = tc.table_name),
          'references_table', ccu.table_name,
          'references_columns', (select jsonb_agg(ccu2.column_name order by ccu2.ordinal_position)
                                 from information_schema.constraint_column_usage ccu2
                                 where ccu2.constraint_schema = tc.constraint_schema
                                   and ccu2.constraint_name = tc.constraint_name)
        )), '[]'::jsonb)
        from information_schema.table_constraints tc
        join information_schema.constraint_column_usage ccu
          on ccu.constraint_schema = tc.constraint_schema
         and ccu.constraint_name = tc.constraint_name
        where tc.table_schema = 'public' and tc.table_name = t.table_name
          and tc.constraint_type = 'FOREIGN KEY'
      )
    ) order by t.table_name
  ), '[]'::jsonb)
  into v_tables
  from information_schema.tables t
  where t.table_schema = 'public' and t.table_type = 'BASE TABLE';

  return jsonb_build_object(
    'format', 'MYLIB_FULL_BACKUP',
    'version', 1,
    'schema', 'public',
    'generated_at', now(),
    'excluded_sensitive_columns', to_jsonb(v_excluded),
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
  v_excluded text[] := array['api_key','password_hash','session_token_hash','worker_lease_token'];
begin
  if coalesce(my_role(), '') <> 'Admin' or not am_i_superuser_admin() then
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
    'rows', coalesce(v_rows, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.superadmin_backup_manifest() from public, anon;
revoke all on function public.superadmin_backup_table_page(text, integer, integer) from public, anon;
grant execute on function public.superadmin_backup_manifest() to authenticated;
grant execute on function public.superadmin_backup_table_page(text, integer, integer) to authenticated;
