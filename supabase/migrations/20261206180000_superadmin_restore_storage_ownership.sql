-- Restore Storage object ownership after bytes are uploaded. Ownership can
-- only be assigned to Auth users that already exist in this project.
create or replace function public.superadmin_restore_storage_ownership(p_objects jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, storage, pg_temp
as $$
declare
  v_item jsonb;
  v_owner text;
  v_updated integer := 0;
  v_skipped integer := 0;
begin
  if coalesce(my_role(), '') <> 'Admin' or not coalesce(am_i_superuser_admin(), false) then
    raise exception 'Only a Superadmin can restore Storage object ownership.';
  end if;
  if coalesce(jsonb_typeof(p_objects), '') <> 'array' then
    raise exception 'Storage ownership manifest must be an array.';
  end if;

  for v_item in select value from jsonb_array_elements(p_objects)
  loop
    v_owner := nullif(v_item->>'owner_id', '');
    if v_owner is null then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    if v_owner !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       or not exists (select 1 from auth.users u where u.id = v_owner::uuid) then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    update storage.objects
       set owner = v_owner::uuid,
           owner_id = v_owner
     where bucket_id = v_item->>'bucket'
       and name = v_item->>'path';
    if found then
      v_updated := v_updated + 1;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  return jsonb_build_object('ownership_updated', v_updated, 'ownership_skipped', v_skipped);
end;
$$;

revoke all on function public.superadmin_restore_storage_ownership(jsonb) from public, anon;
grant execute on function public.superadmin_restore_storage_ownership(jsonb) to authenticated;
