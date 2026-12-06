-- Transactional database restore for MY LIB full backups.
-- Supabase Storage bytes are staged/finalized by the browser workflow; PostgreSQL
-- data is restored in one transaction. Auth users and sensitive configuration
-- tables are preserved, never recreated from backup.

create or replace function public.superadmin_restore_full_backup(p_database jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
set statement_timeout = '0'
as $$
declare
  v_manifest jsonb;
  v_manifest_tables jsonb;
  v_table_data jsonb;
  v_table record;
  v_name text;
  v_rows jsonb;
  v_columns text;
  v_select_columns text;
  v_update_columns text;
  v_sql text;
  v_expected integer;
  v_actual integer;
  v_live_count integer;
  v_preserved text[] := array[]::text[];
  v_secret_merge text[] := array['ai_settings','ka_settings'];
  v_restored jsonb := '{}'::jsonb;
  v_fk record;
  v_join text;
  v_nonnull text;
  v_bad bigint;
  v_seq record;
  v_sequence text;
  v_max numeric;
  v_profile_id uuid;
  v_live_columns text[];
  v_manifest_columns text[];
  v_profile_rows integer;
begin
  if coalesce(my_role(), '') <> 'Admin' or not coalesce(am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can restore a full backup.';
  end if;

  if coalesce(jsonb_typeof(p_database), '') <> 'object'
     or coalesce(p_database->>'format', '') <> 'MYLIB_FULL_BACKUP'
     or coalesce((p_database->>'version')::integer, 0) <> 1 then
    raise exception 'Unsupported or invalid MY LIB backup format.';
  end if;

  v_manifest := p_database->'manifest';
  v_manifest_tables := v_manifest->'tables';
  v_table_data := p_database->'tables';
  if coalesce(jsonb_typeof(v_manifest), '') <> 'object'
     or coalesce(v_manifest->>'format', '') <> 'MYLIB_FULL_BACKUP'
     or coalesce((v_manifest->>'version')::integer, 0) <> 1
     or coalesce(v_manifest->>'schema', '') <> 'public'
     or coalesce(jsonb_typeof(v_manifest_tables), '') <> 'array'
     or coalesce(jsonb_typeof(v_table_data), '') <> 'object' then
    raise exception 'Backup is missing its table manifest or table data.';
  end if;

  select count(*) into v_live_count
  from information_schema.tables
  where table_schema='public' and table_type='BASE TABLE';
  if jsonb_array_length(v_manifest_tables) <> v_live_count
     or (select count(distinct value->>'table') from jsonb_array_elements(v_manifest_tables)) <> v_live_count
     or exists (
       select 1 from information_schema.tables live
       where live.table_schema='public' and live.table_type='BASE TABLE'
         and not exists (
           select 1 from jsonb_array_elements(v_manifest_tables) m(value)
           where m.value->>'table'=live.table_name
         )
     ) then
    raise exception 'Backup table inventory does not match this database schema. No data was changed.';
  end if;

  -- Complete preflight: every current public table must be present, with the
  -- exact row count declared by the manifest and only known, non-secret fields.
  for v_table in
    select value as entry from jsonb_array_elements(v_manifest_tables)
  loop
    v_name := v_table.entry->>'table';
    if v_name is null or v_name !~ '^[a-zA-Z_][a-zA-Z0-9_]*$'
       or not exists (select 1 from information_schema.tables
                      where table_schema='public' and table_name=v_name and table_type='BASE TABLE') then
      raise exception 'Backup contains an unknown public table: %', coalesce(v_name,'(missing)');
    end if;
    if not (v_table_data ? v_name) or jsonb_typeof(v_table_data->v_name) <> 'array' then
      raise exception 'Backup data is missing table %.', v_name;
    end if;
    select coalesce(array_agg(c.column_name order by c.ordinal_position), array[]::text[])
      into v_live_columns
    from information_schema.columns c
    where c.table_schema='public' and c.table_name=v_name
      and c.column_name !~* '(^|_)(password|passwd|secret|credential|api_key|token|jwt|private_key|client_secret|service_role_key|signing_key|encryption_key)(_|$)';
    select coalesce(array_agg(x.column_name order by x.ordinality), array[]::text[])
      into v_manifest_columns
    from jsonb_array_elements_text(v_table.entry->'columns') with ordinality x(column_name, ordinality);
    if v_live_columns <> v_manifest_columns then
      raise exception 'Schema columns do not match for %. No data was changed.', v_name;
    end if;
    v_expected := coalesce((v_table.entry->>'row_count')::integer, -1);
    v_actual := jsonb_array_length(v_table_data->v_name);
    if v_expected < 0 or v_expected <> v_actual then
      raise exception 'Row-count validation failed for %. Expected %, received %.', v_name, v_expected, v_actual;
    end if;
    if exists (
      select 1
      from jsonb_array_elements(v_table_data->v_name) as r(value),
           lateral jsonb_object_keys(r.value) as k(key)
      where k.key !~ '^[a-zA-Z_][a-zA-Z0-9_]* '(^|_)(password|passwd|secret|credential|api_key|token|jwt|private_key|client_secret|service_role_key|signing_key|encryption_key)(_|$)'
         or not exists (
           select 1 from information_schema.columns c
           where c.table_schema='public' and c.table_name=v_name and c.column_name=k.key
         )
    ) then
      raise exception 'Backup for % contains an unknown, generated or sensitive column.', v_name;
    end if;
  end loop;

  if exists (
    select 1 from jsonb_object_keys(v_table_data) as supplied(table_name)
    where not exists (
      select 1 from jsonb_array_elements(v_manifest_tables) m(value)
      where m.value->>'table' = supplied.table_name
    )
  ) then
    raise exception 'Backup contains table data that is not declared in its manifest.';
  end if;

  -- Do not create or delete Auth users. A profile can only be restored if its
  -- Auth identity already exists in this Supabase project.
  if exists (
    select 1
    from jsonb_array_elements(coalesce(v_table_data->'profiles','[]'::jsonb)) p(value)
    where not exists (select 1 from auth.users u where u.id = (p.value->>'id')::uuid)
  ) then
    raise exception 'Backup references Auth users that do not exist here. No data was changed.';
  end if;

  -- Tables containing credentials/tokens are deliberately preserved in place.
  -- This avoids replacing a live secret with an empty value from a safe backup.
  select coalesce(array_agg(distinct c.table_name), array[]::text[])
    into v_preserved
  from information_schema.columns c
  where c.table_schema='public'
    and c.column_name ~* '(^|_)(password|passwd|secret|credential|api_key|token|jwt|private_key|client_secret|service_role_key|signing_key|encryption_key)(_|$)';

  -- Preserve any table with no insertable non-secret columns as well.
  v_preserved := v_preserved || coalesce((
    select array_agg(t.table_name)
    from information_schema.tables t
    where t.table_schema='public' and t.table_type='BASE TABLE'
      and not exists (
        select 1 from information_schema.columns c
        where c.table_schema='public' and c.table_name=t.table_name
          and c.is_generated='NEVER'
          and c.column_name !~* '(^|_)(password|passwd|secret|credential|api_key|token|jwt|private_key|client_secret|service_role_key|signing_key|encryption_key)(_|$)'
      )
  ), array[]::text[]);

  -- These two tables can be safely upserted without exporting/replacing their
  -- nullable live secrets. Required-secret tables remain preserved in place.
  v_preserved := array_remove(v_preserved, 'ai_settings');
  v_preserved := array_remove(v_preserved, 'ka_settings');
  -- Profiles are upserted below; never truncate them or modify Admin profiles.
  v_preserved := array_append(v_preserved, 'profiles');

  -- Disable user triggers/FK checks only inside this transaction. Every FK is
  -- explicitly validated below before the function can commit.
  set local session_replication_role = replica;

  for v_table in
    select table_name
    from information_schema.tables
    where table_schema='public' and table_type='BASE TABLE'
    order by table_name
  loop
    if not (v_table.table_name = any(v_preserved)) and not (v_table.table_name = any(v_secret_merge)) then
      execute format('delete from public.%I', v_table.table_name);
    end if;
  end loop;

  for v_table in
    select value as entry from jsonb_array_elements(v_manifest_tables)
    order by value->>'table'
  loop
    v_name := v_table.entry->>'table';
    if v_name = any(v_preserved) then
      continue;
    end if;
    v_rows := v_table_data->v_name;
    if jsonb_array_length(v_rows) = 0 then
      v_restored := v_restored || jsonb_build_object(v_name, 0);
      continue;
    end if;

    select string_agg(format('%I', c.column_name), ', ' order by c.ordinal_position),
           string_agg(format('(jsonb_populate_record(null::public.%I, src.item)).%I', v_name, c.column_name), ', ' order by c.ordinal_position),
           string_agg(format('%I = excluded.%I', c.column_name, c.column_name), ', ' order by c.ordinal_position)
      into v_columns, v_select_columns, v_update_columns
    from information_schema.columns c
    where c.table_schema='public' and c.table_name=v_name
      and c.is_generated='NEVER'
      and c.column_name = any(array(select jsonb_array_elements_text(v_table.entry->'columns')))
      and c.column_name !~* '(^|_)(password|passwd|secret|credential|api_key|token|jwt|private_key|client_secret|service_role_key|signing_key|encryption_key)(_|$)';

    if v_columns is null then
      -- A table with no restorable fields is left untouched and reported.
      v_preserved := array_append(v_preserved, v_name);
      continue;
    end if;

    if v_name = 'profiles' then
      continue;
    end if;

    v_sql := format(
      'insert into public.%I (%s) overriding system value select %s from jsonb_array_elements($1) as src(item)',
      v_name, v_columns, v_select_columns
    );
    if v_name = any(v_secret_merge) then
      -- ai_settings.api_key and ka_settings.worker_lease_token are omitted from
      -- the export and left untouched on existing rows; both columns are nullable.
      v_sql := v_sql || ' on conflict (id) do update set ' || v_update_columns;
    end if;
    execute v_sql using v_rows;
    v_restored := v_restored || jsonb_build_object(v_name, jsonb_array_length(v_rows));
  end loop;

  -- Restore non-Admin profile metadata only. Current Admin/Superadmin profiles
  -- and any Auth accounts created after the backup remain intact.
  if v_table_data ? 'profiles' and jsonb_array_length(v_table_data->'profiles') > 0 then
    select string_agg(format('%I', c.column_name), ', ' order by c.ordinal_position),
           string_agg(format('(jsonb_populate_record(null::public.profiles, src.item)).%I', c.column_name), ', ' order by c.ordinal_position),
           string_agg(format('%I = excluded.%I', c.column_name, c.column_name), ', ' order by c.ordinal_position)
      into v_columns, v_select_columns, v_update_columns
    from information_schema.columns c
    where c.table_schema='public' and c.table_name='profiles'
      and c.is_generated='NEVER'
      and c.column_name = any(array(select jsonb_array_elements_text(
        (select entry->'columns' from jsonb_array_elements(v_manifest_tables) entry where entry->>'table'='profiles' limit 1)
      )));
    if v_columns is not null then
      v_sql := format(
        'insert into public.profiles (%s) overriding system value
         select %s from jsonb_array_elements($1) as src(item)
         where coalesce((jsonb_populate_record(null::public.profiles, src.item)).role, '''') <> ''Admin''
         on conflict (id) do update set %s
         where public.profiles.role <> ''Admin''',
        v_columns, v_select_columns,
        (select string_agg(format('%I = excluded.%I', c.column_name, c.column_name), ', ' order by c.ordinal_position)
         from information_schema.columns c
         where c.table_schema='public' and c.table_name='profiles'
           and c.column_name <> 'id' and c.is_generated='NEVER'
           and c.column_name = any(array(select jsonb_array_elements_text(
             (select entry->'columns' from jsonb_array_elements(v_manifest_tables) entry where entry->>'table'='profiles' limit 1)
           )))
      );
      execute v_sql using v_table_data->'profiles';
      select count(*) into v_profile_rows from jsonb_array_elements(v_table_data->'profiles') p(value) where coalesce(p.value->>'role','') <> 'Admin';
      v_restored := v_restored || jsonb_build_object('profiles_non_admin_upserted', v_profile_rows);
    end if;
  end if;

  -- Re-enable triggers, then validate every public foreign key before commit.
  set local session_replication_role = origin;

  for v_fk in
    select con.oid, child.oid as child_relid, parent.oid as parent_relid,
           child.relname as child_table, parent.relname as parent_table,
           con.conkey, con.confkey
    from pg_constraint con
    join pg_class child on child.oid=con.conrelid
    join pg_namespace child_ns on child_ns.oid=child.relnamespace
    join pg_class parent on parent.oid=con.confrelid
    where con.contype='f' and child_ns.nspname='public'
  loop
    select string_agg(format('child.%I = parent.%I', ca.attname, pa.attname), ' AND ' order by k.ord),
           string_agg(format('child.%I IS NOT NULL', ca.attname), ' AND ' order by k.ord)
      into v_join, v_nonnull
    from unnest(v_fk.conkey, v_fk.confkey) with ordinality k(child_attnum, parent_attnum, ord)
    join pg_attribute ca on ca.attrelid=v_fk.child_relid and ca.attnum=k.child_attnum
    join pg_attribute pa on pa.attrelid=v_fk.parent_relid and pa.attnum=k.parent_attnum;
    if v_join is not null then
      execute format(
        'select count(*) from public.%I child where %s and not exists (select 1 from public.%I parent where %s)',
        v_fk.child_table, v_nonnull, v_fk.parent_table, v_join
      ) into v_bad;
      if v_bad > 0 then
        raise exception 'Restore failed FK validation: %.% has % orphaned row(s).', v_fk.child_table, v_fk.oid, v_bad;
      end if;
    end if;
  end loop;

  -- Advance serial/identity sequences to the restored maximum.
  for v_seq in
    select table_name, column_name
    from information_schema.columns
    where table_schema='public'
      and (is_identity='YES' or column_default like 'nextval(%')
  loop
    v_sequence := pg_get_serial_sequence(format('public.%I', v_seq.table_name), v_seq.column_name);
    if v_sequence is not null then
      execute format('select max(%I)::numeric from public.%I', v_seq.column_name, v_seq.table_name) into v_max;
      if v_max is null then
        perform setval(v_sequence, 1, false);
      else
        perform setval(v_sequence, v_max::bigint, true);
      end if;
    end if;
  end loop;

  return jsonb_build_object(
    'status', 'database_restored',
    'restored_rows_by_table', v_restored,
    'preserved_tables', to_jsonb(v_preserved),
    'secret_configuration_tables_merged', to_jsonb(v_secret_merge),
    'auth_users_created_or_deleted', 0,
    'message', 'Database restore committed. Auth identities and sensitive configuration tables were preserved.'
  );
end;
$$;

revoke all on function public.superadmin_restore_full_backup(jsonb) from public, anon;
grant execute on function public.superadmin_restore_full_backup(jsonb) to authenticated;

         or not (k.key = any(array(select jsonb_array_elements_text(v_table.entry->'columns'))))
         or k.key ~* '(^|_)(password|passwd|secret|credential|api_key|token|jwt|private_key|client_secret|service_role_key|signing_key|encryption_key)(_|$)'
         or not exists (
           select 1 from information_schema.columns c
           where c.table_schema='public' and c.table_name=v_name and c.column_name=k.key
         )
    ) then
      raise exception 'Backup for % contains an unknown, generated or sensitive column.', v_name;
    end if;
  end loop;

  if exists (
    select 1 from jsonb_object_keys(v_table_data) as supplied(table_name)
    where not exists (
      select 1 from jsonb_array_elements(v_manifest_tables) m(value)
      where m.value->>'table' = supplied.table_name
    )
  ) then
    raise exception 'Backup contains table data that is not declared in its manifest.';
  end if;

  -- Do not create or delete Auth users. A profile can only be restored if its
  -- Auth identity already exists in this Supabase project.
  if exists (
    select 1
    from jsonb_array_elements(coalesce(v_table_data->'profiles','[]'::jsonb)) p(value)
    where not exists (select 1 from auth.users u where u.id = (p.value->>'id')::uuid)
  ) then
    raise exception 'Backup references Auth users that do not exist here. No data was changed.';
  end if;

  -- Tables containing credentials/tokens are deliberately preserved in place.
  -- This avoids replacing a live secret with an empty value from a safe backup.
  select coalesce(array_agg(distinct c.table_name), array[]::text[])
    into v_preserved
  from information_schema.columns c
  where c.table_schema='public'
    and c.column_name ~* '(^|_)(password|passwd|secret|credential|api_key|token|jwt|private_key|client_secret|service_role_key|signing_key|encryption_key)(_|$)';

  -- Preserve any table with no insertable non-secret columns as well.
  v_preserved := v_preserved || coalesce((
    select array_agg(t.table_name)
    from information_schema.tables t
    where t.table_schema='public' and t.table_type='BASE TABLE'
      and not exists (
        select 1 from information_schema.columns c
        where c.table_schema='public' and c.table_name=t.table_name
          and c.is_generated='NEVER'
          and c.column_name !~* '(^|_)(password|passwd|secret|credential|api_key|token|jwt|private_key|client_secret|service_role_key|signing_key|encryption_key)(_|$)'
      )
  ), array[]::text[]);

  -- These two tables can be safely upserted without exporting/replacing their
  -- nullable live secrets. Required-secret tables remain preserved in place.
  v_preserved := array_remove(v_preserved, 'ai_settings');
  v_preserved := array_remove(v_preserved, 'ka_settings');
  -- Profiles are upserted below; never truncate them or modify Admin profiles.
  v_preserved := array_append(v_preserved, 'profiles');

  -- Disable user triggers/FK checks only inside this transaction. Every FK is
  -- explicitly validated below before the function can commit.
  set local session_replication_role = replica;

  for v_table in
    select table_name
    from information_schema.tables
    where table_schema='public' and table_type='BASE TABLE'
    order by table_name
  loop
    if not (v_table.table_name = any(v_preserved)) and not (v_table.table_name = any(v_secret_merge)) then
      execute format('delete from public.%I', v_table.table_name);
    end if;
  end loop;

  for v_table in
    select value as entry from jsonb_array_elements(v_manifest_tables)
    order by value->>'table'
  loop
    v_name := v_table.entry->>'table';
    if v_name = any(v_preserved) then
      continue;
    end if;
    v_rows := v_table_data->v_name;
    if jsonb_array_length(v_rows) = 0 then
      v_restored := v_restored || jsonb_build_object(v_name, 0);
      continue;
    end if;

    select string_agg(format('%I', c.column_name), ', ' order by c.ordinal_position),
           string_agg(format('(jsonb_populate_record(null::public.%I, src.item)).%I', v_name, c.column_name), ', ' order by c.ordinal_position),
           string_agg(format('%I = excluded.%I', c.column_name, c.column_name), ', ' order by c.ordinal_position)
      into v_columns, v_select_columns, v_update_columns
    from information_schema.columns c
    where c.table_schema='public' and c.table_name=v_name
      and c.is_generated='NEVER'
      and c.column_name = any(array(select jsonb_array_elements_text(v_table.entry->'columns')))
      and c.column_name !~* '(^|_)(password|passwd|secret|credential|api_key|token|jwt|private_key|client_secret|service_role_key|signing_key|encryption_key)(_|$)';

    if v_columns is null then
      -- A table with no restorable fields is left untouched and reported.
      v_preserved := array_append(v_preserved, v_name);
      continue;
    end if;

    if v_name = 'profiles' then
      continue;
    end if;

    v_sql := format(
      'insert into public.%I (%s) overriding system value select %s from jsonb_array_elements($1) as src(item)',
      v_name, v_columns, v_select_columns
    );
    if v_name = any(v_secret_merge) then
      -- ai_settings.api_key and ka_settings.worker_lease_token are omitted from
      -- the export and left untouched on existing rows; both columns are nullable.
      v_sql := v_sql || ' on conflict (id) do update set ' || v_update_columns;
    end if;
    execute v_sql using v_rows;
    v_restored := v_restored || jsonb_build_object(v_name, jsonb_array_length(v_rows));
  end loop;

  -- Restore non-Admin profile metadata only. Current Admin/Superadmin profiles
  -- and any Auth accounts created after the backup remain intact.
  if v_table_data ? 'profiles' and jsonb_array_length(v_table_data->'profiles') > 0 then
    select string_agg(format('%I', c.column_name), ', ' order by c.ordinal_position),
           string_agg(format('(jsonb_populate_record(null::public.profiles, src.item)).%I', c.column_name), ', ' order by c.ordinal_position),
           string_agg(format('%I = excluded.%I', c.column_name, c.column_name), ', ' order by c.ordinal_position)
      into v_columns, v_select_columns, v_update_columns
    from information_schema.columns c
    where c.table_schema='public' and c.table_name='profiles'
      and c.is_generated='NEVER'
      and c.column_name = any(array(select jsonb_array_elements_text(
        (select entry->'columns' from jsonb_array_elements(v_manifest_tables) entry where entry->>'table'='profiles' limit 1)
      )));
    if v_columns is not null then
      v_sql := format(
        'insert into public.profiles (%s) overriding system value
         select %s from jsonb_array_elements($1) as src(item)
         where coalesce((jsonb_populate_record(null::public.profiles, src.item)).role, '''') <> ''Admin''
         on conflict (id) do update set %s
         where public.profiles.role <> ''Admin''',
        v_columns, v_select_columns,
        (select string_agg(format('%I = excluded.%I', c.column_name, c.column_name), ', ' order by c.ordinal_position)
         from information_schema.columns c
         where c.table_schema='public' and c.table_name='profiles'
           and c.column_name <> 'id' and c.is_generated='NEVER'
           and c.column_name = any(array(select jsonb_array_elements_text(
             (select entry->'columns' from jsonb_array_elements(v_manifest_tables) entry where entry->>'table'='profiles' limit 1)
           )))
      );
      execute v_sql using v_table_data->'profiles';
      select count(*) into v_profile_rows from jsonb_array_elements(v_table_data->'profiles') p(value) where coalesce(p.value->>'role','') <> 'Admin';
      v_restored := v_restored || jsonb_build_object('profiles_non_admin_upserted', v_profile_rows);
    end if;
  end if;

  -- Re-enable triggers, then validate every public foreign key before commit.
  set local session_replication_role = origin;

  for v_fk in
    select con.oid, child.oid as child_relid, parent.oid as parent_relid,
           child.relname as child_table, parent.relname as parent_table,
           con.conkey, con.confkey
    from pg_constraint con
    join pg_class child on child.oid=con.conrelid
    join pg_namespace child_ns on child_ns.oid=child.relnamespace
    join pg_class parent on parent.oid=con.confrelid
    where con.contype='f' and child_ns.nspname='public'
  loop
    select string_agg(format('child.%I = parent.%I', ca.attname, pa.attname), ' AND ' order by k.ord),
           string_agg(format('child.%I IS NOT NULL', ca.attname), ' AND ' order by k.ord)
      into v_join, v_nonnull
    from unnest(v_fk.conkey, v_fk.confkey) with ordinality k(child_attnum, parent_attnum, ord)
    join pg_attribute ca on ca.attrelid=v_fk.child_relid and ca.attnum=k.child_attnum
    join pg_attribute pa on pa.attrelid=v_fk.parent_relid and pa.attnum=k.parent_attnum;
    if v_join is not null then
      execute format(
        'select count(*) from public.%I child where %s and not exists (select 1 from public.%I parent where %s)',
        v_fk.child_table, v_nonnull, v_fk.parent_table, v_join
      ) into v_bad;
      if v_bad > 0 then
        raise exception 'Restore failed FK validation: %.% has % orphaned row(s).', v_fk.child_table, v_fk.oid, v_bad;
      end if;
    end if;
  end loop;

  -- Advance serial/identity sequences to the restored maximum.
  for v_seq in
    select table_name, column_name
    from information_schema.columns
    where table_schema='public'
      and (is_identity='YES' or column_default like 'nextval(%')
  loop
    v_sequence := pg_get_serial_sequence(format('public.%I', v_seq.table_name), v_seq.column_name);
    if v_sequence is not null then
      execute format('select max(%I)::numeric from public.%I', v_seq.column_name, v_seq.table_name) into v_max;
      if v_max is null then
        perform setval(v_sequence, 1, false);
      else
        perform setval(v_sequence, v_max::bigint, true);
      end if;
    end if;
  end loop;

  return jsonb_build_object(
    'status', 'database_restored',
    'restored_rows_by_table', v_restored,
    'preserved_tables', to_jsonb(v_preserved),
    'secret_configuration_tables_merged', to_jsonb(v_secret_merge),
    'auth_users_created_or_deleted', 0,
    'message', 'Database restore committed. Auth identities and sensitive configuration tables were preserved.'
  );
end;
$$;

revoke all on function public.superadmin_restore_full_backup(jsonb) from public, anon;
grant execute on function public.superadmin_restore_full_backup(jsonb) to authenticated;
