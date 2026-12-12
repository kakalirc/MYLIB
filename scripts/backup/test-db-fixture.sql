-- Disposable PostgreSQL only. No real app rows or production credentials.
create role anon noinherit;
create role authenticated noinherit;
create role service_role noinherit;
create schema auth;
create schema storage;
create schema cron;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;
$$;
grant usage on schema auth,storage to authenticated,anon;
grant execute on function auth.uid() to authenticated,anon;
create table public.profiles(id uuid primary key,role text,is_superuser_admin boolean not null default false);
create table public.fixture_rows(id integer primary key,label text,api_key text,metadata jsonb);
create function public.my_role() returns text language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select role from public.profiles where id=auth.uid();
$$;
create function public.am_i_superuser_admin() returns boolean language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select coalesce((select is_superuser_admin from public.profiles where id=auth.uid() and role='Admin'),false);
$$;
create function cron.schedule(text,text,text) returns bigint language sql as $$select 1::bigint$$;
insert into auth.users(id) values
 ('00000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-000000000002'),
 ('00000000-0000-4000-8000-000000000003'),
 ('00000000-0000-4000-8000-000000000004');
insert into public.profiles values
 ('00000000-0000-4000-8000-000000000001','Admin',true),
 ('00000000-0000-4000-8000-000000000002','Teacher',false);
insert into public.fixture_rows values(1,'test','never-export','{"password":"redact","safe":"keep"}'),(2,'test2','never-export','{}');
create table storage.buckets(id text primary key);
create table storage.objects(id integer primary key,bucket_id text);
insert into storage.buckets values('fixture');
insert into storage.objects values(1,'fixture');
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
grant select,insert,update,delete on storage.buckets,storage.objects to authenticated;
-- Model an existing policy that otherwise allows ordinary authenticated uploads.
create policy fixture_upload on storage.objects for insert to authenticated with check (true);
create policy fixture_update on storage.objects for update to authenticated using (true) with check (true);
create policy fixture_delete on storage.objects for delete to authenticated using (true);
