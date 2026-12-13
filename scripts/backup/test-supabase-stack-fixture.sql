-- Used only in a fresh, disposable local Supabase CLI stack.
-- Auth, Storage, GoTrue and PostgREST are real services, not mocked.
create extension if not exists pg_cron;
create table public.profiles(id uuid primary key references auth.users(id),role text,is_superuser_admin boolean not null default false);
create table public.fixture_rows(id integer primary key,label text,api_key text);
insert into public.fixture_rows values(1,'fixture','not-exported');
alter table public.profiles enable row level security;
alter table public.fixture_rows enable row level security;
grant select,insert,update,delete on public.fixture_rows to authenticated;
create policy fixture_allow_all on public.fixture_rows for all to authenticated using (true) with check (true);
create function public.my_role() returns text language sql stable security definer
set search_path = pg_catalog,pg_temp as $$select role from public.profiles where id=auth.uid()$$;
create function public.am_i_superuser_admin() returns boolean language sql stable security definer
set search_path = pg_catalog,pg_temp as $$select coalesce((select is_superuser_admin from public.profiles where id=auth.uid() and role='Admin'),false)$$;
create function public.fixture_mutation(p_id integer) returns boolean language plpgsql security definer
set search_path=pg_catalog,pg_temp as $$begin update public.fixture_rows set label='changed' where id=p_id; return found;end$$;
revoke all on function public.fixture_mutation(integer) from public,anon;
grant execute on function public.fixture_mutation(integer) to authenticated;
-- Legacy authenticated Storage permission that must not extend to the backup identity.
create policy fixture_broad_storage_upload on storage.objects for insert to authenticated with check (bucket_id='backup-fixture');
create policy fixture_broad_storage_update on storage.objects for update to authenticated using (bucket_id='backup-fixture') with check (bucket_id='backup-fixture');
create policy fixture_broad_storage_delete on storage.objects for delete to authenticated using (bucket_id='backup-fixture');
create policy fixture_broad_storage_select on storage.objects for select to authenticated using (bucket_id='backup-fixture');

create policy qb_teacher_switch on storage.objects as restrictive for all to authenticated
using (bucket_id <> 'backup-fixture' or public.my_role() in ('Admin','Teacher','Student','Parent'))
with check (bucket_id <> 'backup-fixture' or public.my_role() in ('Admin','Teacher'));
