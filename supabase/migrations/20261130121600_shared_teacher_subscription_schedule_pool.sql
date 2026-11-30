-- Ensure scheduled-class quotas consume the same pooled credits as attendance.
create or replace function public.schedule_new_class(
  p_student_id uuid,
  p_teacher_id uuid,
  p_subject_id uuid,
  p_class_type text,
  p_date date,
  p_time time without time zone
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_role text;
  subscribed numeric;
  already_scheduled numeric;
  new_id uuid;
begin
  caller_role := coalesce(my_role(), '');
  if caller_role not in ('Admin','Teacher') then
    return jsonb_build_object('ok', false, 'error', 'Not authorized.');
  end if;
  if caller_role = 'Teacher' and p_teacher_id != my_teacher_id() then
    return jsonb_build_object('ok', false, 'error', 'Not your student.');
  end if;
  if caller_role = 'Teacher' and is_teacher_on_leave(p_teacher_id, p_date) then
    return jsonb_build_object('ok', false, 'error', 'on_leave');
  end if;

  subscribed := coalesce((
    select sum(classes)
    from subscriptions
    where student_id = p_student_id
      and teacher_id = p_teacher_id
      and type = p_class_type
      and coalesce(kind, 'Payment') <> 'Request'
  ), 0);

  if caller_role = 'Teacher' then
    if subscribed <= 0 then
      return jsonb_build_object('ok', false, 'error', 'not_subscribed');
    end if;

    -- Count future Pending and Done classes across every subject in this teacher's shared pool.
    already_scheduled := coalesce((
      select count(*)
      from scheduled_classes
      where student_id = p_student_id
        and teacher_id = p_teacher_id
        and class_type = p_class_type
        and (
          status = 'Done'
          or (status = 'Pending' and date >= current_date)
        )
    ), 0);

    if already_scheduled >= subscribed then
      return jsonb_build_object('ok', false, 'error', 'over_limit', 'subscribed', subscribed, 'already_scheduled', already_scheduled);
    end if;
  end if;

  insert into scheduled_classes (date, time, student_id, teacher_id, subject_id, class_type, created_by_role)
  values (p_date, p_time, p_student_id, p_teacher_id, p_subject_id, p_class_type, caller_role)
  returning id into new_id;

  return jsonb_build_object('ok', true, 'id', new_id);
end;
$$;

-- Teachers can see their own teacher-stamped credit batches, including pooled batches
-- originally purchased against a subject that has since moved to another teacher.
create or replace function public.teacher_my_subscriptions()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id,
           'student_id', s.student_id,
           'subject_id', s.subject_id,
           'teacher_id', s.teacher_id,
           'type', s.type,
           'classes', s.classes,
           'date', s.date,
           'kind', s.kind,
           'transfer_group_id', to_jsonb(s) -> 'transfer_group_id',
           'expires_on', to_jsonb(s) -> 'expires_on',
           'expired_batch_id', to_jsonb(s) -> 'expired_batch_id'
         ) order by s.date), '[]'::jsonb)
  from subscriptions s
  where my_role() = 'Teacher'
    and s.teacher_id = my_teacher_id()
    and coalesce(s.kind, 'Payment') <> 'Request';
$$;
