-- Disposable PostgreSQL only. No actual Storage or production records.
\set ON_ERROR_STOP on
create schema auth;
create schema storage;
create schema cron;
grant usage on schema auth,storage to authenticated;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;

create table public.profiles(id uuid primary key,role text,is_superuser_admin boolean);
insert into public.profiles values
 ('10000000-0000-0000-0000-000000000001','Admin',true),
 ('10000000-0000-0000-0000-000000000002','Admin',false),
 ('10000000-0000-0000-0000-000000000003','Teacher',false),
 ('10000000-0000-0000-0000-000000000004','Admin',true);
create function public.my_role() returns text language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select role from public.profiles where id=auth.uid()
$$;
create function public.am_i_superuser_admin() returns boolean language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select coalesce((select is_superuser_admin from public.profiles where id=auth.uid() and role='Admin'),false)
$$;
create table public.backup_fixture(id integer primary key, name text, api_key text, details jsonb);
insert into public.backup_fixture values
 (1,'original','synthetic-top-level-secret','{"display":"keep","nested":{"api_key":"synthetic-nested-secret","visible":true},"array":[{"password_hash":"synthetic-hash","value":7}]}'),
 (2,'second',null,null);
create table auth.fixture_parent(id int primary key);
create table public.backup_empty(id int references auth.fixture_parent(id));
create table storage.buckets(id text primary key);
create table storage.objects(id integer primary key,bucket_id text,name text);
insert into storage.buckets values ('private');
insert into storage.objects values(1,'private','fixture.txt');
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
grant select,insert,update,delete on storage.buckets,storage.objects to authenticated;
create table cron.job(jobname text primary key,schedule text,command text);
create function cron.schedule(job_name text,schedule text,command text) returns bigint language sql as $$
 insert into cron.job values($1,$2,$3) on conflict(jobname) do update set schedule=excluded.schedule,command=excluded.command returning 1::bigint
$$;
\ir ../migrations/20261212160000_superadmin_backup_download_enablement.sql
begin;
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
do $$
begin
  begin
    perform public.superadmin_backup_start();
    raise exception 'Normal Admin could start backup';
  exception when others then
    if sqlerrm not like 'Only a Superadmin%' then raise; end if;
  end;
  assert (select count(*) from storage.buckets)=0;
  assert (select count(*) from storage.objects)=0;
end;
$$;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
do $$
declare started jsonb; page jsonb; job uuid; manifest jsonb;
begin
  started := public.superadmin_backup_start();
  job := (started->>'job_id')::uuid;
  perform set_config('test.job_id',job::text,true);
  manifest := started->'manifest';
  assert (select (e->>'row_count')::int from jsonb_array_elements(manifest->'tables') e where e->>'table'='backup_fixture')=2;
  assert (select (e->>'row_count')::int from jsonb_array_elements(manifest->'tables') e where e->>'table'='backup_empty')=0;
  assert (select e->'foreign_keys'->0->>'references_schema' from jsonb_array_elements(manifest->'tables') e where e->>'table'='backup_empty')='auth';
  page := public.superadmin_backup_snapshot_page(job,'backup_fixture',1,0);
  assert (page->>'total')::int=2 and jsonb_array_length(page->'rows')=1;
  assert (page->'rows'->0->>'name')='original';
  assert not ((page->'rows'->0) ? 'api_key');
  assert not ((page->'rows'->0->'details'->'nested') ? 'api_key');
  assert not ((page->'rows'->0->'details'->'array'->0) ? 'password_hash');
  assert (page->'rows'->0->'details'->>'display')='keep';
  assert (select count(*) from storage.buckets)=1 and (select count(*) from storage.objects)=1;
  begin
    insert into storage.objects values(2,'private','forbidden.txt');
    raise exception 'Backup role could insert storage object';
  exception when insufficient_privilege then null;
  end;
  update storage.objects set name='forbidden.txt' where id=1;
  assert not found, 'Backup role could update storage';
  delete from storage.objects where id=1;
  assert not found, 'Backup role could delete storage';
end;
$$;
reset role;
update public.backup_fixture set name='changed' where id=1;
set role authenticated;
do $$
declare job uuid := current_setting('test.job_id')::uuid;
begin
  assert (public.superadmin_backup_snapshot_page(job,'backup_fixture',1,0)->'rows'->0->>'name')='original';
  assert (public.superadmin_backup_snapshot_page(job,'backup_fixture',1,1)->'rows'->0->>'name')='second';
end;
$$;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000004',true);
do $$
begin
  begin
    perform public.superadmin_backup_snapshot_page(current_setting('test.job_id')::uuid,'backup_fixture',1,0);
    raise exception 'Another Superadmin could access snapshot';
  exception when others then
    if sqlerrm not like 'Backup snapshot is missing%' then raise; end if;
  end;
  assert not public.superadmin_backup_finish(current_setting('test.job_id')::uuid);
end;
$$;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
select public.superadmin_backup_finish(current_setting('test.job_id')::uuid);
reset role;
do $$
begin
  assert not exists(select 1 from backup_private.jobs);
  assert not exists(select 1 from backup_private.rows);
  assert not has_schema_privilege('authenticated','backup_private','USAGE');
  assert not has_function_privilege('anon','public.superadmin_backup_start()','EXECUTE');
  assert to_regprocedure('public.superadmin_restore_start(jsonb)') is null;
  assert (select count(*) from storage.objects)=1;
  assert exists(select 1 from cron.job where jobname='mylib-superadmin-backup-staging-cleanup');
end;
$$;
rollback;
