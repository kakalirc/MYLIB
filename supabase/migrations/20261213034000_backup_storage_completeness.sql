-- Preserve the original restrictive QB rule for ordinary users and all writes.
-- The enabled, profile-less backup identity receives a SELECT-only exception.
-- Fail closed if the existing rule is not the expected type.
do $$
declare p record;
begin
  select * into strict p from pg_policies
  where schemaname='storage' and tablename='objects' and policyname='qb_teacher_switch';
  if p.permissive <> 'RESTRICTIVE' or p.cmd <> 'ALL' or p.roles <> array['authenticated']::name[]
    or p.qual is null or p.with_check is null then
    raise exception 'Unexpected QB policy definition; review before migration';
  end if;
  -- Use the actual existing predicates verbatim so normal-account behavior does not change.
  execute 'drop policy qb_teacher_switch on storage.objects';
  execute format('create policy qb_teacher_switch on storage.objects as restrictive for select to authenticated using ((%s) or (select public.mylib_is_backup_automation_identity()))',p.qual);
  execute format('create policy qb_teacher_switch_insert on storage.objects as restrictive for insert to authenticated with check (%s)',p.with_check);
  execute format('create policy qb_teacher_switch_update on storage.objects as restrictive for update to authenticated using (%s) with check (%s)',p.qual,p.with_check);
  execute format('create policy qb_teacher_switch_delete on storage.objects as restrictive for delete to authenticated using (%s)',p.qual);
end $$;

-- Independent authoritative counts (not filtered by Storage RLS). Counts and
-- sizes only; no user data, credentials, paths or object contents returned.
create or replace function public.mylib_backup_storage_totals()
returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
declare result jsonb;
begin
  if not public.mylib_is_backup_automation_identity() then
    raise insufficient_privilege using message='Only the enabled backup identity can check Storage completeness.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'bucket',x.bucket,'object_count',x.object_count,'object_bytes',x.object_bytes,'unknown_sizes',x.unknown_sizes)
    order by x.bucket),'[]'::jsonb) into result
  from (
    select b.name as bucket,count(o.id) as object_count,
      coalesce(sum(case when coalesce(o.metadata->>'size',o.metadata->>'contentLength') ~ '^[0-9]+$'
        then coalesce(o.metadata->>'size',o.metadata->>'contentLength')::numeric else 0 end),0) as object_bytes,
      count(o.id) filter(where coalesce(o.metadata->>'size',o.metadata->>'contentLength','') !~ '^[0-9]+$') as unknown_sizes
    from storage.buckets b left join storage.objects o on o.bucket_id=b.id
      and o.name <> '__mylib_restore_staging'
      and left(o.name,length('__mylib_restore_staging/')) <> '__mylib_restore_staging/'
    group by b.name
  ) x;
  return result;
end $$;
revoke all on function public.mylib_backup_storage_totals() from public, anon, authenticated, service_role;
grant execute on function public.mylib_backup_storage_totals() to authenticated;

create or replace function public.mylib_backup_api_gateway_guard()
returns void language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if not public.mylib_is_reserved_backup_identity() then return; end if;
  if not public.mylib_is_backup_automation_identity()
     or current_setting('request.method',true) is distinct from 'POST'
     or coalesce(current_setting('request.path',true),'') not in (
       '/rpc/mylib_is_backup_automation_identity',
       '/rpc/superadmin_backup_start',
       '/rpc/superadmin_backup_snapshot_page',
       '/rpc/superadmin_backup_finish',
       '/rpc/mylib_backup_storage_totals') then
    raise insufficient_privilege using message='This identity is restricted to backup download APIs.';
  end if;
end $$;
revoke all on function public.mylib_backup_api_gateway_guard() from public;
grant execute on function public.mylib_backup_api_gateway_guard() to anon, authenticated, service_role;
notify pgrst, 'reload schema';
