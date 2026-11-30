-- Keep the pooled-balance helper internal to authorised Admin/Teacher workflows.
create or replace function public.student_remaining_classes(
  p_student_id uuid,
  p_subject_id uuid,
  p_type text
)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_teacher_id uuid;
  v_caller_role text;
begin
  v_caller_role := coalesce(my_role(), '');
  if v_caller_role not in ('Admin','Teacher') then
    return null;
  end if;

  select teacher_id into v_teacher_id
  from public.subjects
  where id = p_subject_id;

  if v_caller_role = 'Teacher' and v_teacher_id is distinct from my_teacher_id() then
    return null;
  end if;

  if v_teacher_id is null then
    return
      coalesce((
        select sum(classes) from public.subscriptions
        where student_id = p_student_id
          and subject_id = p_subject_id
          and type = p_type
          and coalesce(kind, 'Payment') <> 'Request'
      ), 0)
      - coalesce((
        select sum(count) from public.sessions
        where student_id = p_student_id
          and subject_id = p_subject_id
          and class_type = p_type
      ), 0);
  end if;

  return
    coalesce((
      select sum(classes) from public.subscriptions
      where student_id = p_student_id
        and teacher_id = v_teacher_id
        and type = p_type
        and coalesce(kind, 'Payment') <> 'Request'
    ), 0)
    - coalesce((
      select sum(count) from public.sessions
      where student_id = p_student_id
        and teacher_id = v_teacher_id
        and class_type = p_type
    ), 0);
end;
$$;

revoke all on function public.student_remaining_classes(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.student_remaining_classes(uuid, uuid, text) to service_role;
