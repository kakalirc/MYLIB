-- Disposable PostgreSQL only. No real app rows or production credentials.
create role anon noinherit;
create role authenticated noinherit;
create role service_role noinherit;
create role authenticator login noinherit password 'local_fixture_only';
grant anon, authenticated, service_role to authenticator;
create schema auth;
create schema storage;
create schema cron;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''), nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid;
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
create table storage.buckets(id text primary key, name text not null);
create table storage.objects(id integer primary key,bucket_id text,name text not null default 'fixture.bin',metadata jsonb not null default '{"size":12}');
insert into storage.buckets values('fixture','fixture');
insert into storage.objects(id,bucket_id) values(1,'fixture');
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
grant select,insert,update,delete on storage.buckets,storage.objects to authenticated;
-- Model an existing policy that otherwise allows ordinary authenticated uploads.
create policy fixture_upload on storage.objects for insert to authenticated with check (true);
create policy fixture_update on storage.objects for update to authenticated using (true) with check (true);
create policy fixture_delete on storage.objects for delete to authenticated using (true);

-- Deliberately broad authenticated table and SECURITY DEFINER RPC permissions.
-- They represent legacy app capabilities and must stay available to ordinary users.
alter table public.profiles enable row level security;
alter table public.fixture_rows enable row level security;
grant select,insert,update,delete on public.fixture_rows to authenticated;
create policy fixture_allow_all on public.fixture_rows for all to authenticated using (true) with check (true);
create function public.fixture_mutation(p_id integer) returns boolean
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  update public.fixture_rows set label='changed' where id=p_id;
  return found;
end;
$$;
revoke all on function public.fixture_mutation(integer) from public;
grant execute on function public.fixture_mutation(integer) to authenticated;

create policy fixture_read on storage.objects for select to authenticated using (true);
create policy qb_teacher_switch on storage.objects as restrictive for all to authenticated
using (bucket_id <> 'fixture' or public.my_role() in ('Admin','Teacher','Student','Parent'))
with check (bucket_id <> 'fixture' or public.my_role() in ('Admin','Teacher'));
