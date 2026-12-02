-- SQL 82 (2 Dec 2026): shared teacher pool fixes after the 30 Nov review.
--  * Prepaid classes FOLLOW THE SUBJECT: a pool = the subjects a teacher teaches NOW. When a subject moves to
--    another teacher, its paid and used classes move with it (whoever taught the earlier classes).
--  * Admin can again record trial / make-up classes past the balance (only teachers are stopped).
--  * Automatic credit moves remember the class they were made for and are undone when that class is deleted.
--  * student_remaining_classes can be called by logged-in Admin/Teacher again (it checks the role itself).
-- Safe to run more than once. It changes functions/triggers, adds one column and re-stamps subscriptions.teacher_id.

-- 1) Which class an automatic credit move was made for.
alter table public.subscriptions add column if not exists source_session_id uuid;
create index if not exists subscriptions_source_session_idx on public.subscriptions (source_session_id) where source_session_id is not null;

-- 2) subscriptions.teacher_id always mirrors the subject's current teacher (kept only as a label now).
update public.subscriptions s
set teacher_id = sub.teacher_id
from public.subjects sub
where s.subject_id = sub.id and s.teacher_id is distinct from sub.teacher_id and sub.teacher_id is not null;

create or replace function public.set_subscription_teacher_id()
returns trigger
language plpgsql
set search_path = public
as $$
declare mapped uuid;
begin
  select teacher_id into mapped from public.subjects where id = new.subject_id;
  if mapped is not null then new.teacher_id := mapped; end if;
  return new;
end;
$$;

create or replace function public.subjects_restamp_subscription_teacher()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.teacher_id is distinct from old.teacher_id and new.teacher_id is not null then
    update public.subscriptions set teacher_id = new.teacher_id where subject_id = new.id;
  end if;
  return new;
end;
$$;
drop trigger if exists subjects_restamp_subscription_teacher on public.subjects;
create trigger subjects_restamp_subscription_teacher
after update of teacher_id on public.subjects
for each row execute function public.subjects_restamp_subscription_teacher();
revoke all on function public.subjects_restamp_subscription_teacher() from public, anon, authenticated;

-- 3) Pool balance = classes paid on the teacher's current subjects − classes taken on them (by anyone).
create or replace function public.teacher_pool_remaining_classes(p_student_id uuid, p_teacher_id uuid, p_type text)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_role text := coalesce(my_role(), '');
begin
  if v_role not in ('Admin','Teacher') then return null; end if;
  if v_role = 'Teacher' and p_teacher_id is distinct from my_teacher_id() then return null; end if;
  return
    coalesce((select sum(s.classes) from public.subscriptions s join public.subjects sub on sub.id = s.subject_id
      where s.student_id = p_student_id and sub.teacher_id = p_teacher_id and s.type = p_type
        and coalesce(s.kind, 'Payment') <> 'Request'), 0)
    - coalesce((select sum(a.count) from public.sessions a join public.subjects sub on sub.id = a.subject_id
      where a.student_id = p_student_id and sub.teacher_id = p_teacher_id and a.class_type = p_type), 0);
end;
$$;
revoke all on function public.teacher_pool_remaining_classes(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.teacher_pool_remaining_classes(uuid, uuid, text) to service_role;

create or replace function public.student_remaining_classes(p_student_id uuid, p_subject_id uuid, p_type text)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role text := coalesce(my_role(), '');
  v_teacher_id uuid;
begin
  if v_role not in ('Admin','Teacher') then return null; end if;
  select teacher_id into v_teacher_id from public.subjects where id = p_subject_id;
  if v_role = 'Teacher' and v_teacher_id is distinct from my_teacher_id() then return null; end if;
  if v_teacher_id is null then
    return coalesce((select sum(classes) from public.subscriptions where student_id = p_student_id and subject_id = p_subject_id
                       and type = p_type and coalesce(kind, 'Payment') <> 'Request'), 0)
         - coalesce((select sum(count) from public.sessions where student_id = p_student_id and subject_id = p_subject_id
                       and class_type = p_type), 0);
  end if;
  return
    coalesce((select sum(s.classes) from public.subscriptions s join public.subjects sub on sub.id = s.subject_id
      where s.student_id = p_student_id and sub.teacher_id = v_teacher_id and s.type = p_type
        and coalesce(s.kind, 'Payment') <> 'Request'), 0)
    - coalesce((select sum(a.count) from public.sessions a join public.subjects sub on sub.id = a.subject_id
      where a.student_id = p_student_id and sub.teacher_id = v_teacher_id and a.class_type = p_type), 0);
end;
$$;
revoke all on function public.student_remaining_classes(uuid, uuid, text) from public, anon;
grant execute on function public.student_remaining_classes(uuid, uuid, text) to authenticated, service_role;

-- 4) Teachers schedule against the pool of the subjects they teach now.
create or replace function public.schedule_new_class(
  p_student_id uuid, p_teacher_id uuid, p_subject_id uuid, p_class_type text, p_date date, p_time time without time zone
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
    select sum(s.classes) from subscriptions s join subjects sub on sub.id = s.subject_id
    where s.student_id = p_student_id and sub.teacher_id = p_teacher_id and s.type = p_class_type
      and coalesce(s.kind, 'Payment') <> 'Request'
  ), 0);

  if caller_role = 'Teacher' then
    if subscribed <= 0 then
      return jsonb_build_object('ok', false, 'error', 'not_subscribed');
    end if;
    already_scheduled := coalesce((
      select count(*) from scheduled_classes sc join subjects sub on sub.id = sc.subject_id
      where sc.student_id = p_student_id and sub.teacher_id = p_teacher_id and sc.class_type = p_class_type
        and (sc.status = 'Done' or (sc.status = 'Pending' and sc.date >= current_date))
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

-- 5) Teachers see the credit rows of the subjects they teach now (never amounts or fee requests).
create or replace function public.teacher_my_subscriptions()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'student_id', s.student_id, 'subject_id', s.subject_id, 'teacher_id', sub.teacher_id,
           'type', s.type, 'classes', s.classes, 'date', s.date, 'kind', s.kind,
           'transfer_group_id', s.transfer_group_id, 'source_session_id', s.source_session_id,
           'expires_on', to_jsonb(s) -> 'expires_on', 'expired_batch_id', to_jsonb(s) -> 'expired_batch_id'
         ) order by s.date), '[]'::jsonb)
  from subscriptions s join subjects sub on sub.id = s.subject_id
  where my_role() = 'Teacher' and sub.teacher_id = my_teacher_id()
    and coalesce(s.kind, 'Payment') <> 'Request';
$$;

-- 6) Before a Present class is saved, move credits from the teacher's other subjects if this subject is short.
--    Teachers are stopped when the whole pool is short; Admin may go past it (trial / make-up / owed classes).
create or replace function public.reallocate_shared_pool_credit_before_attendance()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_owner uuid;
  v_target_name text;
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

  select teacher_id, name into v_owner, v_target_name from public.subjects where id = new.subject_id;
  if v_owner is null then return new; end if;
  if new.id is null then new.id := gen_random_uuid(); end if;

  perform pg_advisory_xact_lock(hashtextextended(new.student_id::text || ':' || v_owner::text || ':' || new.class_type, 0));

  v_pool_remaining :=
    coalesce((select sum(s.classes) from public.subscriptions s join public.subjects sub on sub.id = s.subject_id
      where s.student_id = new.student_id and sub.teacher_id = v_owner and s.type = new.class_type
        and coalesce(s.kind, 'Payment') <> 'Request'), 0)
    - coalesce((select sum(a.count) from public.sessions a join public.subjects sub on sub.id = a.subject_id
      where a.student_id = new.student_id and sub.teacher_id = v_owner and a.class_type = new.class_type), 0);

  if v_pool_remaining < new.count and v_role = 'Teacher' then
    raise exception 'Insufficient shared % credit pool: % available, % required',
      new.class_type, v_pool_remaining, new.count;
  end if;

  v_target_remaining :=
    coalesce((select sum(s.classes) from public.subscriptions s
      where s.student_id = new.student_id and s.subject_id = new.subject_id and s.type = new.class_type
        and coalesce(s.kind, 'Payment') <> 'Request'), 0)
    - coalesce((select sum(a.count) from public.sessions a
      where a.student_id = new.student_id and a.subject_id = new.subject_id and a.class_type = new.class_type), 0);

  v_deficit := greatest(0, new.count - greatest(0, v_target_remaining));
  if v_deficit <= 0 then return new; end if;

  for v_donor in
    select sub.id as subject_id, sub.name as subject_name
    from public.subjects sub
    where sub.teacher_id = v_owner and sub.id <> new.subject_id
      and exists (select 1 from public.subscriptions o
                  where o.student_id = new.student_id and o.subject_id = sub.id and o.type = new.class_type
                    and coalesce(o.kind, 'Payment') <> 'Request')
    order by sub.name, sub.id
  loop
    exit when v_deficit <= 0;
    v_donor_remaining :=
      coalesce((select sum(s.classes) from public.subscriptions s
        where s.student_id = new.student_id and s.subject_id = v_donor.subject_id and s.type = new.class_type
          and coalesce(s.kind, 'Payment') <> 'Request'), 0)
      - coalesce((select sum(a.count) from public.sessions a
        where a.student_id = new.student_id and a.subject_id = v_donor.subject_id and a.class_type = new.class_type), 0);
    if v_donor_remaining <= 0 then continue; end if;

    v_move := least(v_deficit, v_donor_remaining);
    v_group_id := gen_random_uuid();
    insert into public.subscriptions
      (student_id, subject_id, teacher_id, type, classes, kind, date, amount_paid, payment_remarks, transfer_group_id, source_session_id)
    values
      (new.student_id, v_donor.subject_id, v_owner, new.class_type, -v_move, 'TransferOut', public.ist_today(), 0,
       'Automatic reallocation for attendance in ' || v_target_name, v_group_id, new.id),
      (new.student_id, new.subject_id, v_owner, new.class_type, v_move, 'TransferIn', public.ist_today(), 0,
       'Automatic reallocation from ' || v_donor.subject_name, v_group_id, new.id);
    v_moves := array_append(v_moves, v_move::text || ' class(es) from ' || v_donor.subject_name);
    v_deficit := v_deficit - v_move;
  end loop;

  if v_deficit > 0 and v_role = 'Teacher' then
    raise exception 'Shared pool has credits, but subject balances cannot be reallocated for this attendance';
  end if;

  if array_length(v_moves, 1) > 0 then
    new.remarks := concat_ws(' | ', nullif(btrim(new.remarks), ''),
      'Credit reallocated: ' || array_to_string(v_moves, '; ') || ' to ' || v_target_name);
  end if;
  return new;
end;
$$;
drop trigger if exists sessions_reallocate_shared_pool_credit on public.sessions;
create trigger sessions_reallocate_shared_pool_credit
before insert on public.sessions
for each row execute function public.reallocate_shared_pool_credit_before_attendance();
revoke all on function public.reallocate_shared_pool_credit_before_attendance() from public, anon, authenticated;

-- 7) Deleting a class gives back the credits that were moved for it.
create or replace function public.undo_shared_pool_moves_on_session_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.subscriptions
  where source_session_id = old.id and kind in ('TransferOut', 'TransferIn');
  return old;
end;
$$;
drop trigger if exists sessions_undo_shared_pool_moves on public.sessions;
create trigger sessions_undo_shared_pool_moves
after delete on public.sessions
for each row execute function public.undo_shared_pool_moves_on_session_delete();
revoke all on function public.undo_shared_pool_moves_on_session_delete() from public, anon, authenticated;
