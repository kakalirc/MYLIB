-- Allow only authenticated Superadmins to inventory/manage Storage buckets
-- and read/write objects for the full backup and recovery workflow.
-- Existing role-specific object policies remain in place for everyone else.

drop policy if exists superadmin_storage_buckets_select on storage.buckets;
create policy superadmin_storage_buckets_select
on storage.buckets for select
to authenticated
using (coalesce(public.my_role(), '') = 'Admin'
       and coalesce(public.am_i_superuser_admin(), false));

drop policy if exists superadmin_storage_buckets_insert on storage.buckets;
create policy superadmin_storage_buckets_insert
on storage.buckets for insert
to authenticated
with check (coalesce(public.my_role(), '') = 'Admin'
            and coalesce(public.am_i_superuser_admin(), false));

drop policy if exists superadmin_storage_buckets_update on storage.buckets;
create policy superadmin_storage_buckets_update
on storage.buckets for update
to authenticated
using (coalesce(public.my_role(), '') = 'Admin'
       and coalesce(public.am_i_superuser_admin(), false))
with check (coalesce(public.my_role(), '') = 'Admin'
            and coalesce(public.am_i_superuser_admin(), false));

drop policy if exists superadmin_storage_buckets_delete on storage.buckets;
create policy superadmin_storage_buckets_delete
on storage.buckets for delete
to authenticated
using (coalesce(public.my_role(), '') = 'Admin'
       and coalesce(public.am_i_superuser_admin(), false));

drop policy if exists superadmin_storage_objects_all on storage.objects;
create policy superadmin_storage_objects_all
on storage.objects for all
to authenticated
using (coalesce(public.my_role(), '') = 'Admin'
       and coalesce(public.am_i_superuser_admin(), false))
with check (coalesce(public.my_role(), '') = 'Admin'
            and coalesce(public.am_i_superuser_admin(), false));
