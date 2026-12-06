-- Restore the four chat RPCs referenced by the live MY LIB frontend.
-- This migration creates functions and permissions only; it does not alter existing rows.
-- Group deletion is performed only when the authenticated creator invokes the
-- existing frontend action after its explicit confirmation.

create or replace function public.edit_chat_message(msg_id uuid, new_body text)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_user_id uuid := auth.uid(); v_body text := nullif(btrim(coalesce(new_body, '')), '');
begin
  if v_user_id is null then raise exception 'Not signed in.'; end if;
  if v_body is null then raise exception 'Message cannot be empty.'; end if;
  if length(v_body) > 4000 then raise exception 'Message is too long.'; end if;
  update public.messages m set body = v_body, edited_at = now()
   where m.id = msg_id and m.sender_id = v_user_id
     and exists (select 1 from public.conversation_members cm where cm.conversation_id = m.conversation_id and cm.user_id = v_user_id);
  if not found then raise exception 'Message not found or you are not permitted to edit it.'; end if;
end;
$function$;

create or replace function public.delete_group_conversation(p_conv_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_user_id uuid := auth.uid();
begin
  if v_user_id is null then raise exception 'Not signed in.'; end if;
  delete from public.conversations c where c.id = p_conv_id and c.type = 'group' and c.created_by = v_user_id;
  if not found then raise exception 'Group not found or only its creator can delete it.'; end if;
end;
$function$;

create or replace function public.remove_group_member(p_conv_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_actor uuid := auth.uid(); v_role text; v_creator uuid; v_type text;
begin
  if v_actor is null then raise exception 'Not signed in.'; end if;
  select p.role into v_role from public.profiles p where p.id = v_actor;
  select c.created_by, c.type into v_creator, v_type from public.conversations c where c.id = p_conv_id;
  if v_type is distinct from 'group' then raise exception 'Group not found.'; end if;
  if not exists (select 1 from public.conversation_members cm where cm.conversation_id = p_conv_id and cm.user_id = v_actor) then raise exception 'You are not a member of this group.'; end if;
  if p_user_id is distinct from v_actor and v_actor is distinct from v_creator and coalesce(v_role, '') <> 'Admin' then
    raise exception 'Only the group creator or an Admin can remove another member.';
  end if;
  delete from public.conversation_members cm where cm.conversation_id = p_conv_id and cm.user_id = p_user_id;
  if not found then raise exception 'That user is not a member of this group.'; end if;
end;
$function$;

create or replace function public.add_group_member(p_conv_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_actor uuid := auth.uid(); v_role text; v_creator uuid; v_type text;
begin
  if v_actor is null then raise exception 'Not signed in.'; end if;
  select p.role into v_role from public.profiles p where p.id = v_actor;
  select c.created_by, c.type into v_creator, v_type from public.conversations c where c.id = p_conv_id;
  if v_type is distinct from 'group' then raise exception 'Group not found.'; end if;
  if not exists (select 1 from public.conversation_members cm where cm.conversation_id = p_conv_id and cm.user_id = v_actor) then raise exception 'You are not a member of this group.'; end if;
  if v_actor is distinct from v_creator and coalesce(v_role, '') <> 'Admin' then raise exception 'Only the group creator or an Admin can add members.'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id and coalesce(p.archived, false) = false) then raise exception 'That user does not exist or is archived.'; end if;
  if not exists (select 1 from public.chat_eligible_contacts() eligible where eligible.user_id = p_user_id) then raise exception 'You are not permitted to add that person.'; end if;
  insert into public.conversation_members (conversation_id, user_id) values (p_conv_id, p_user_id) on conflict do nothing;
end;
$function$;

revoke all on function public.edit_chat_message(uuid, text) from public, anon;
grant execute on function public.edit_chat_message(uuid, text) to authenticated;
revoke all on function public.delete_group_conversation(uuid) from public, anon;
grant execute on function public.delete_group_conversation(uuid) to authenticated;
revoke all on function public.remove_group_member(uuid, uuid) from public, anon;
grant execute on function public.remove_group_member(uuid, uuid) to authenticated;
revoke all on function public.add_group_member(uuid, uuid) from public, anon;
grant execute on function public.add_group_member(uuid, uuid) to authenticated;

comment on function public.edit_chat_message(uuid, text) is 'Allows a conversation member to edit only their own message.';
comment on function public.delete_group_conversation(uuid) is 'Allows only the group creator to delete that group after the frontend confirmation.';
comment on function public.remove_group_member(uuid, uuid) is 'Allows a member to leave a group, or its creator/Admin to remove another member.';
comment on function public.add_group_member(uuid, uuid) is 'Allows a group creator/Admin to add an active, eligible contact.';