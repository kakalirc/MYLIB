-- Must run ONLY against disposable fixture.
set role restore_owner;
do $$begin
  if has_parameter_privilege(current_user,'session_replication_role','SET') then
    raise exception 'Test would not model hosted Supabase non-superuser permissions';
  end if;
end$$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
do $$
declare snap jsonb; page jsonb; e record; tables jsonb:='{}'; j uuid; n integer; off integer;
begin
  snap:=public.superadmin_backup_start();
  j:=(snap->>'job_id')::uuid;
  for e in select value as entry from jsonb_array_elements(snap->'manifest'->'tables') loop
    n:=(e.entry->>'row_count')::int;
    page:=public.superadmin_backup_snapshot_page(j,e.entry->>'table',500,0);
    if jsonb_array_length(page->'rows')<>n then raise exception 'Unexpected fixture size'; end if;
    tables:=tables||jsonb_build_object(e.entry->>'table',page->'rows');
  end loop;
  perform public.superadmin_backup_finish(j);
  perform set_config('test.restore_snapshot',jsonb_build_object('format','MYLIB_FULL_BACKUP','version',1,'manifest',snap->'manifest','tables',tables)::text,false);
end$$;
reset role;
-- Simulate data changed after the snapshot.
update public.restore_parent set label='later' where id=7;
update public.restore_keep_secret set api_key='LIVE_SECRET' where id=1;
insert into public.restore_parent(id,label) values(9,'later row');
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
do $$
declare db jsonb:=current_setting('test.restore_snapshot')::jsonb; e record; j uuid; result jsonb;
begin
  j:=(public.superadmin_restore_start(db->'manifest')->>'job_id')::uuid;
  for e in select key, value from jsonb_each(db->'tables') loop
    if jsonb_array_length(e.value)>0 then
      perform public.superadmin_restore_stage_page(j,e.key,e.value,0);
    end if;
  end loop;
  result:=public.superadmin_restore_commit(j);
  if result->>'status'<>'database_restored' then raise exception 'Restore failed: %',result; end if;
  if public.superadmin_restore_status(j)->>'status'<>'committed' then raise exception 'Job status broken'; end if;
  if public.superadmin_restore_commit(j)<>result then raise exception 'Restore commit not idempotent'; end if;
end$$;
reset role;
do $$begin
  if (select count(*) from public.restore_parent)<>1 or (select label from public.restore_parent where id=7)<>'original' then raise exception 'Parent not restored'; end if;
  if (select doubled from public.restore_child where id=10)<>20 then raise exception 'Generated column failed'; end if;
  if (select parent_id from public.restore_keep_secret where id=1)<>7 or (select api_key from public.restore_keep_secret where id=1)<>'LIVE_SECRET' then raise exception 'Preserved secret table or FK altered'; end if;
  if (select count(*) from public.restore_audit)<>1 then raise exception 'Triggers fired during restore'; end if;
  if (select count(*) from pg_constraint where conrelid='public.restore_parent'::regclass and contype='f')<>1 then raise exception 'FK disappeared'; end if;
  if (select tgenabled from pg_trigger where tgrelid='public.restore_parent'::regclass and tgname='fixture_trigger')<>'O' then raise exception 'Trigger disabled after restore'; end if;
  if (select nextval(pg_get_serial_sequence('public.restore_parent','id')))<>8 then raise exception 'Identity sequence incorrect'; end if;
end$$;
-- Force a late constraint failure; prove data, constraints and trigger states roll back.
update public.restore_parent set label='after verified restore' where id=7;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
do $$
declare db jsonb:=current_setting('test.restore_snapshot')::jsonb;
begin
  db:=jsonb_set(db,'{tables,restore_child,0,parent_id}','9999'::jsonb);
  begin
    perform public.superadmin_restore_full_backup(db);
    raise exception 'Corrupt FK restore unexpectedly committed';
  exception when foreign_key_violation then null;
  end;
end$$;
reset role;
do $$begin
  if (select label from public.restore_parent where id=7)<>'after verified restore' then raise exception 'Failed restore changed live row'; end if;
  if (select count(*) from public.restore_child where parent_id=7)<>1 then raise exception 'Failed restore changed child'; end if;
  if (select tgenabled from pg_trigger where tgrelid='public.restore_parent'::regclass and tgname='fixture_trigger')<>'O' then raise exception 'Failed restore changed trigger'; end if;
  if (select count(*) from pg_constraint where conrelid='public.restore_child'::regclass and contype='f')<>1 then raise exception 'Failed restore changed FK'; end if;
end$$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',false);
do $$begin
  begin
    perform public.superadmin_restore_start(current_setting('test.restore_snapshot')::jsonb->'manifest');
    raise exception 'Backup-only identity authorized for restore';
  exception when raise_exception then
    if sqlerrm not like 'Only a Superadmin%' then raise; end if;
  end;
end$$;
reset role;
select 'Isolated DB restore verified: non-superuser, cyclic FK actions, preserved credentials, generated columns, sequence, trigger state, idempotency, rollback and backup-only denial' result;
