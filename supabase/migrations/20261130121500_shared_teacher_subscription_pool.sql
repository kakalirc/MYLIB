-- Shared teacher subscription pool (Option B).
-- Preserve subject-level financial rows, but snapshot the owning teacher on each credit batch.
alter table public.subscriptions
  add column if not exists teacher_id uuid;

update public.subscriptions s
set teacher_id = sub.teacher_id
from public.subjects sub
where s.subject_id = sub.id
  and s.teacher_id is null;

create index if not exists subscriptions_student_teacher_type_idx
  on public.subscriptions (student_id, teacher_id, type);

create or replace function public.set_subscription_teacher_id()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  mapped_teacher_id uuid;
begin
  if tg_op = 'INSERT' then
    select teacher_id into mapped_teacher_id
    from public.subjects
    where id = new.subject_id;
    new.teacher_id := mapped_teacher_id;
  elsif new.subject_id is distinct from old.subject_id or new.teacher_id is null then
    select teacher_id into mapped_teacher_id
    from public.subjects
    where id = new.subject_id;
    new.teacher_id := mapped_teacher_id;
  end if;
  return new;
end;
$$;

drop trigger if exists subscriptions_set_teacher_id on public.subscriptions;
create trigger subscriptions_set_teacher_id
before insert or update of subject_id, teacher_id
on public.subscriptions
for each row
execute function public.set_subscription_teacher_id();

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
begin
  select teacher_id into v_teacher_id
  from public.subjects
  where id = p_subject_id;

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
