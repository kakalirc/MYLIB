-- Use the scheduled row's teacher_id, not the subject's current teacher assignment,
-- when checking a pooled balance during scheduled attendance.
create or replace function public.teacher_pool_remaining_classes(
  p_student_id uuid,
  p_teacher_id uuid,
  p_type text
)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_caller_role text;
begin
  v_caller_role := coalesce(my_role(), '');
  if v_caller_role not in ('Admin','Teacher') then
    return null;
  end if;
  if v_caller_role = 'Teacher' and p_teacher_id is distinct from my_teacher_id() then
    return null;
  end if;

  return
    coalesce((
      select sum(classes) from public.subscriptions
      where student_id = p_student_id
        and teacher_id = p_teacher_id
        and type = p_type
        and coalesce(kind, 'Payment') <> 'Request'
    ), 0)
    - coalesce((
      select sum(count) from public.sessions
      where student_id = p_student_id
        and teacher_id = p_teacher_id
        and class_type = p_type
    ), 0);
end;
$$;

revoke all on function public.teacher_pool_remaining_classes(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.teacher_pool_remaining_classes(uuid, uuid, text) to service_role;

create or replace function public.mark_scheduled_class_done(
  p_schedule_id uuid,
  p_status text,
  p_count numeric,
  p_mode text,
  p_remarks text default null,
  p_admin_date_override date default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  sched record;
  final_date date;
  remaining numeric;
  new_session_id uuid;
  caller_role text;
begin
  caller_role := coalesce(my_role(), '');
  if caller_role not in ('Admin','Teacher') then
    return jsonb_build_object('ok', false, 'error', 'Not authorized.');
  end if;

  select * into sched from scheduled_classes where id = p_schedule_id;
  if sched is null then
    return jsonb_build_object('ok', false, 'error', 'Schedule entry not found.');
  end if;
  if caller_role = 'Teacher' and sched.teacher_id != my_teacher_id() then
    return jsonb_build_object('ok', false, 'error', 'Not your schedule entry.');
  end if;
  if sched.status = 'Done' then
    return jsonb_build_object('ok', false, 'error', 'Already marked done.');
  end if;

  if sched.date > ist_today() then
    return jsonb_build_object('ok', false, 'error', 'future_date');
  end if;

  if date_trunc('month', sched.date) != date_trunc('month', ist_today()) then
    if caller_role != 'Admin' then
      return jsonb_build_object('ok', false, 'error', 'must_reschedule');
    end if;
    final_date := coalesce(p_admin_date_override, sched.date);
  else
    final_date := sched.date;
  end if;

  if caller_role = 'Teacher' and p_status = 'Present' then
    remaining := teacher_pool_remaining_classes(sched.student_id, sched.teacher_id, sched.class_type);
    if p_count > remaining then
      return jsonb_build_object('ok', false, 'error', 'over_limit', 'remaining', remaining);
    end if;
  end if;

  insert into sessions (date, student_id, teacher_id, subject_id, class_type, mode, status, count)
  values (final_date, sched.student_id, sched.teacher_id, sched.subject_id, sched.class_type, p_mode, p_status, p_count)
  returning id into new_session_id;

  update scheduled_classes set status = 'Done', linked_session_id = new_session_id where id = p_schedule_id;

  return jsonb_build_object('ok', true, 'session_id', new_session_id, 'date_used', final_date);
end;
$$;
