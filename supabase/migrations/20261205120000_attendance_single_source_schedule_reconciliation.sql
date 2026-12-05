-- Attendance is the single source of truth for completing a scheduled class.
-- Make reconciliation idempotent and make the legacy schedule-completion RPC reuse
-- an already-recorded, unlinked attendance row instead of inserting a duplicate.

CREATE OR REPLACE FUNCTION public.sync_schedule_with_direct_attendance(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  sess record;
  matched_schedule_id uuid;
  linked_schedule_id uuid;
  new_schedule_id uuid;
begin
  -- Serialize retries for the same attendance row. This prevents duplicate
  -- compensatory schedule rows if the reconciliation request is retried.
  perform pg_advisory_xact_lock(hashtext(p_session_id::text)::bigint);

  select * into sess from sessions where id = p_session_id;
  if sess is null then
    return jsonb_build_object('ok', false, 'error', 'Session not found.');
  end if;
  if not (coalesce(my_role(), '') = 'Admin' or (coalesce(my_role(), '') = 'Teacher' and sess.teacher_id = my_teacher_id())) then
    return jsonb_build_object('ok', false, 'error', 'Not authorized.');
  end if;

  -- A repeated reconciliation for the same session must be a no-op.
  select id into linked_schedule_id
  from scheduled_classes
  where linked_session_id = p_session_id
  order by id
  limit 1;
  if linked_schedule_id is not null then
    return jsonb_build_object('ok', true, 'action', 'already_linked', 'schedule_id', linked_schedule_id);
  end if;

  -- Match a Pending schedule on the actual attendance date first.
  select id into matched_schedule_id from scheduled_classes
  where student_id = sess.student_id and teacher_id = sess.teacher_id and subject_id = sess.subject_id
    and date = sess.date and class_type = sess.class_type and status = 'Pending'
  order by time asc, id asc limit 1;

  if matched_schedule_id is not null then
    update scheduled_classes set status = 'Done', linked_session_id = p_session_id where id = matched_schedule_id;
    return jsonb_build_object('ok', true, 'action', 'matched', 'schedule_id', matched_schedule_id);
  end if;

  -- No matching schedule: retain the existing compensatory Done-entry behaviour.
  insert into scheduled_classes (date, time, student_id, teacher_id, subject_id, class_type, status, linked_session_id, created_by_role)
  values (sess.date, '00:00', sess.student_id, sess.teacher_id, sess.subject_id, sess.class_type, 'Done', p_session_id, 'System')
  returning id into new_schedule_id;

  with oldest_overdue as (
    select id
    from scheduled_classes
    where student_id = sess.student_id
      and teacher_id = sess.teacher_id
      and subject_id = sess.subject_id
      and class_type = sess.class_type
      and status = 'Pending'
      and date < current_date
    order by date asc, time asc, id asc
    limit 1
  )
  delete from scheduled_classes sc
  using oldest_overdue o
  where sc.id = o.id;

  return jsonb_build_object('ok', true, 'action', 'compensatory', 'new_schedule_id', new_schedule_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.mark_scheduled_class_done(
  p_schedule_id uuid,
  p_status text,
  p_count numeric,
  p_mode text,
  p_remarks text DEFAULT NULL::text,
  p_admin_date_override date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  sched record;
  final_date date;
  remaining numeric;
  new_session_id uuid;
  existing_session_count integer;
  caller_role text;
begin
  caller_role := coalesce(my_role(), '');
  if caller_role not in ('Admin','Teacher') then
    return jsonb_build_object('ok', false, 'error', 'Not authorized.');
  end if;

  perform pg_advisory_xact_lock(hashtext(p_schedule_id::text)::bigint);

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

  -- If Give Attendance already saved this class but its schedule sync failed,
  -- reuse that unlinked attendance row. Never create a second session for it.
  select count(*)::integer, (array_agg(s.id order by s.id))[1]
  into existing_session_count, new_session_id
  from sessions s
  where s.date = final_date
    and s.student_id = sched.student_id
    and s.teacher_id = sched.teacher_id
    and s.subject_id = sched.subject_id
    and s.class_type = sched.class_type
    and not exists (
      select 1 from scheduled_classes linked
      where linked.linked_session_id = s.id
    );

  if existing_session_count > 1 then
    return jsonb_build_object('ok', false, 'error', 'multiple_matching_attendance_records');
  elsif existing_session_count = 1 then
    update scheduled_classes
    set status = 'Done', linked_session_id = new_session_id
    where id = p_schedule_id;
    return jsonb_build_object('ok', true, 'action', 'reused_existing_attendance', 'session_id', new_session_id, 'date_used', final_date);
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

  return jsonb_build_object('ok', true, 'action', 'created_attendance', 'session_id', new_session_id, 'date_used', final_date);
end;
$function$;
