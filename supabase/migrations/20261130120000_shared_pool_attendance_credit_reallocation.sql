-- Automatically reallocate subject-attributed credits inside an existing shared
-- teacher pool before recording attendance. The pool total is unchanged.
create or replace function public.reallocate_shared_pool_credit_before_attendance()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_pool_remaining numeric;
  v_target_remaining numeric;
  v_deficit numeric;
  v_donor record;
  v_donor_remaining numeric;
  v_move numeric;
  v_group_id uuid;
  v_moves text[] := array[]::text[];
begin
  if coalesce(new.status, '') <> 'Present' or coalesce(new.count, 0) <= 0
     or new.teacher_id is null or new.subject_id is null then
    return new;
  end if;

  v_role := coalesce(public.my_role(), '');
  if v_role not in ('Admin', 'Teacher') then
    raise exception 'Only Admin or Teacher can record attendance';
  end if;
  if v_role = 'Teacher' and new.teacher_id is distinct from public.my_teacher_id() then
    raise exception 'Not authorised to record attendance for this teacher';
  end if;

  -- Serialize attendance and transfer operations for this student's shared pool.
  perform pg_advisory_xact_lock(hashtextextended(
    new.student_id::text || ':' || new.teacher_id::text || ':' || new.class_type, 0
  ));

  v_pool_remaining := public.teacher_pool_remaining_classes(
    new.student_id, new.teacher_id, new.class_type
  );

  if v_pool_remaining < new.count then
    raise exception 'Insufficient shared % credit pool: % available, % required',
      new.class_type, v_pool_remaining, new.count;
  end if;

  select
    coalesce((select sum(s.classes) from public.subscriptions s
      where s.student_id = new.student_id
        and s.subject_id = new.subject_id
        and s.teacher_id = new.teacher_id
        and s.type = new.class_type
        and coalesce(s.kind, 'Payment') <> 'Request'), 0)
    -
    coalesce((select sum(a.count) from public.sessions a
      where a.student_id = new.student_id
        and a.subject_id = new.subject_id
        and a.teacher_id = new.teacher_id
        and a.class_type = new.class_type), 0)
  into v_target_remaining;

  v_deficit := greatest(0, new.count - v_target_remaining);
  if v_deficit <= 0 then
    return new;
  end if;

  -- Move only the deficit from other subjects belonging to this same teacher.
  for v_donor in
    select sub.id as subject_id, sub.name as subject_name
    from public.subjects sub
    where sub.id <> new.subject_id
      and exists (
        select 1
        from public.subscriptions owned
        where owned.student_id = new.student_id
          and owned.subject_id = sub.id
          and owned.teacher_id = new.teacher_id
          and owned.type = new.class_type
          and coalesce(owned.kind, 'Payment') <> 'Request'
      )
    order by sub.name, sub.id
  loop
    exit when v_deficit <= 0;

    select
      coalesce((select sum(s.classes) from public.subscriptions s
        where s.student_id = new.student_id
          and s.subject_id = v_donor.subject_id
          and s.teacher_id = new.teacher_id
          and s.type = new.class_type
          and coalesce(s.kind, 'Payment') <> 'Request'), 0)
      -
      coalesce((select sum(a.count) from public.sessions a
        where a.student_id = new.student_id
          and a.subject_id = v_donor.subject_id
          and a.teacher_id = new.teacher_id
          and a.class_type = new.class_type), 0)
    into v_donor_remaining;

    if v_donor_remaining <= 0 then
      continue;
    end if;

    v_move := least(v_deficit, v_donor_remaining);
    v_group_id := gen_random_uuid();

    insert into public.subscriptions
      (student_id, subject_id, type, classes, kind, date, amount_paid, payment_remarks, transfer_group_id)
    values
      (new.student_id, v_donor.subject_id, new.class_type, -v_move, 'TransferOut',
       public.ist_today(), 0,
       'Automatic reallocation for attendance in ' ||
         (select name from public.subjects where id = new.subject_id),
       v_group_id);

    insert into public.subscriptions
      (student_id, subject_id, type, classes, kind, date, amount_paid, payment_remarks, transfer_group_id)
    values
      (new.student_id, new.subject_id, new.class_type, v_move, 'TransferIn',
       public.ist_today(), 0,
       'Automatic reallocation from ' || v_donor.subject_name,
       v_group_id);

    v_moves := array_append(v_moves, v_move::text || ' class(es) from ' || v_donor.subject_name);
    v_deficit := v_deficit - v_move;
  end loop;

  if v_deficit > 0 then
    raise exception 'Shared pool has credits, but subject balances cannot be reallocated for this attendance';
  end if;

  new.remarks := concat_ws(' | ', nullif(btrim(new.remarks), ''),
    'Credit reallocated: ' || array_to_string(v_moves, '; ') ||
    ' to ' || (select name from public.subjects where id = new.subject_id));

  return new;
end;
$$;

drop trigger if exists sessions_reallocate_shared_pool_credit on public.sessions;
create trigger sessions_reallocate_shared_pool_credit
before insert on public.sessions
for each row
execute function public.reallocate_shared_pool_credit_before_attendance();

revoke all on function public.reallocate_shared_pool_credit_before_attendance() from public, anon, authenticated;
