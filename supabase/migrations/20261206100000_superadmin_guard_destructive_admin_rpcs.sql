-- Restrict destructive maintenance RPCs to Superadmin, not merely Admin.
-- Preserve the existing function bodies, SECURITY DEFINER settings and search_path.
do $migration$
declare
  v_signature text;
  v_definition text;
  v_updated text;
  v_signatures text[] := array[
    'public.full_database_reset()',
    'public.import_backup_data(jsonb)',
    'public.truncate_audit_log_before(timestamp with time zone)',
    'public.truncate_login_log_before(timestamp with time zone)'
  ];
begin
  foreach v_signature in array v_signatures loop
    select pg_get_functiondef(to_regprocedure(v_signature)) into v_definition;
    if v_definition is null then
      raise exception 'Required maintenance function % was not found', v_signature;
    end if;
    if position('if coalesce(my_role(), '''') <> ''Admin'' then' in v_definition) = 0 then
      raise exception 'Expected Admin-only guard was not found in %; refusing an unsafe rewrite', v_signature;
    end if;
    v_updated := replace(
      v_definition,
      'if coalesce(my_role(), '''') <> ''Admin'' then',
      'if coalesce(my_role(), '''') <> ''Admin'' or not am_i_superuser_admin() then'
    );
    if v_updated = v_definition then
      raise exception 'No authorization change was made to %', v_signature;
    end if;
    execute v_updated;
  end loop;
end
$migration$;

-- Verify all four destructive RPCs now require both Admin role and Superadmin flag.
do $verify$
declare
  v_signature text;
  v_definition text;
  v_signatures text[] := array[
    'public.full_database_reset()',
    'public.import_backup_data(jsonb)',
    'public.truncate_audit_log_before(timestamp with time zone)',
    'public.truncate_login_log_before(timestamp with time zone)'
  ];
begin
  foreach v_signature in array v_signatures loop
    select pg_get_functiondef(to_regprocedure(v_signature)) into v_definition;
    if position('or not am_i_superuser_admin()' in v_definition) = 0 then
      raise exception 'Superadmin authorization verification failed for %', v_signature;
    end if;
  end loop;
end
$verify$;
