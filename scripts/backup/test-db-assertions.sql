-- Must be executed in the disposable fixture, after the original and candidate migrations.
insert into backup_private.automation_principals(user_id) values
 ('00000000-0000-4000-8000-000000000003'),
 ('00000000-0000-4000-8000-000000000004');
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',false);
do $$
begin
  if public.mylib_is_backup_automation_identity() then raise exception 'Teacher was granted backup rights'; end if;
  if (select count(*) from public.fixture_rows)<>2 then raise exception 'Ordinary app table access broke'; end if;
  perform public.mylib_backup_api_gateway_guard();
  if (select count(*) from storage.objects)<>1 then raise exception 'Ordinary teacher storage read broke'; end if;
  begin
    perform public.mylib_backup_storage_totals();
    raise exception 'Ordinary teacher accessed privileged totals';
  exception when insufficient_privilege then null; end;
  begin
    perform public.superadmin_backup_start();
    raise exception 'Teacher unexpectedly started backup';
  exception when raise_exception then
    if sqlerrm not like 'Only a Superadmin%' then raise; end if;
  end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',false);
do $$
declare snap jsonb; p jsonb; jid uuid; t jsonb;
begin
  if not public.mylib_is_backup_automation_identity() or public.my_role() is not null or public.am_i_superuser_admin() then
    raise exception 'Backup principal is not separate from app accounts';
  end if;
  if (select count(*) from public.fixture_rows)<>0 then raise exception 'Backup identity can read direct public rows'; end if;
  begin
    insert into public.fixture_rows(id,label) values(99,'denied');
    raise exception 'Backup identity can insert public rows';
  exception when insufficient_privilege then null; end;
  update public.fixture_rows set label='denied' where id=1;
  if found then raise exception 'Backup identity can update public rows'; end if;
  delete from public.fixture_rows where id=1;
  if found then raise exception 'Backup identity can delete public rows'; end if;
  if (select count(*) from storage.buckets)<>1 or (select count(*) from storage.objects)<>1 then raise exception 'Storage read not allowed'; end if;
  if public.mylib_backup_storage_totals() <> '[{"bucket":"fixture","object_count":1,"object_bytes":12,"unknown_sizes":0}]'::jsonb then raise exception 'Authoritative storage totals incorrect'; end if;
  begin
    insert into storage.objects(id,bucket_id) values(2,'fixture');
    raise exception 'Backup principal unexpectedly inserted Storage object';
  exception when insufficient_privilege then null; end;
  update storage.objects set bucket_id='altered' where id=1;
  if found then raise exception 'Backup principal unexpectedly updated Storage object'; end if;
  delete from storage.objects where id=1;
  if found then raise exception 'Backup principal unexpectedly deleted Storage object'; end if;
  snap:=public.superadmin_backup_start();
  jid:=(snap->>'job_id')::uuid;
  p:=public.superadmin_backup_snapshot_page(jid,'fixture_rows',1,0);
  if p->>'total'<>'2' or jsonb_array_length(p->'rows')<>1 then raise exception 'Wrong consistent snapshot page'; end if;
  t:=p->'rows'->0;
  if t ? 'api_key' or (t->'metadata') ? 'password' or t->'metadata'->>'safe'<>'keep' then raise exception 'Credential redaction failed'; end if;
  perform set_config('test.backup_job',jid::text,false);
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000004',false);
do $$
begin
  begin
    perform public.superadmin_backup_snapshot_page(current_setting('test.backup_job')::uuid,'fixture_rows',1,0);
    raise exception 'Cross-account snapshot read succeeded';
  exception when raise_exception then
    if sqlerrm not like 'Backup snapshot is missing%' then raise; end if;
  end;
  if public.superadmin_backup_finish(current_setting('test.backup_job')::uuid) then raise exception 'Cross-account finish succeeded'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',false);
do $$begin
  if not public.superadmin_backup_finish(current_setting('test.backup_job')::uuid) then raise exception 'Backup cleanup failed'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
do $$declare jid uuid; begin
  if public.mylib_is_backup_automation_identity() then raise exception 'Superadmin should not be automation identity'; end if;
  jid:=(public.superadmin_backup_start()->>'job_id')::uuid;
  if not public.superadmin_backup_finish(jid) then raise exception 'Existing Superadmin backup broke'; end if;
end $$;
reset role;
update backup_private.automation_principals set enabled=false where user_id='00000000-0000-4000-8000-000000000003';
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',false);
do $$begin
  if public.mylib_is_backup_automation_identity() then raise exception 'Disabled identity still authorized'; end if;
  if (select count(*) from storage.objects)<>0 then raise exception 'Revoked identity can read storage'; end if;
  begin
    perform public.mylib_backup_storage_totals();
    raise exception 'Revoked identity accessed privileged totals';
  exception when insufficient_privilege then null; end;
  begin
    perform public.superadmin_backup_start();
    raise exception 'Disabled identity unexpectedly started backup';
  exception when raise_exception then
    if sqlerrm not like 'Only a Superadmin%' then raise; end if;
  end;
end $$;
reset role;
select 'Isolated backup principal, ownership, redaction and Storage mutation checks passed' as result;
