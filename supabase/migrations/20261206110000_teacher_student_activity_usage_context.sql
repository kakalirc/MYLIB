-- Attribute Teacher Student 360° usage events to the selected student and subject.
-- Existing one-argument log_app_event(text) remains unchanged for all other app usage.
alter table public.app_events
  add column if not exists student_id uuid references public.students(id) on delete set null,
  add column if not exists student_name text,
  add column if not exists student_code text,
  add column if not exists subject_id uuid references public.subjects(id) on delete set null,
  add column if not exists subject_name text;

create index if not exists app_events_teacher_student_created_idx
  on public.app_events (role, student_id, created_at desc)
  where student_id is not null;

create or replace function public.log_app_event(
  p_feature text,
  p_student_id uuid,
  p_subject_id uuid
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_profile public.profiles%rowtype;
  v_student public.students%rowtype;
  v_subject_name text;
begin
  if auth.uid() is null
     or p_feature is null
     or p_feature !~ '^[a-z0-9_:.-]{1,60}$' then
    return;
  end if;

  select * into v_profile
  from public.profiles
  where id = auth.uid();

  if not found or v_profile.role <> 'Teacher'
     or v_profile.linked_teacher_id is null
     or p_student_id is null then
    return;
  end if;

  -- Only accept a student actually linked to one of this teacher's subjects.
  select s.* into v_student
  from public.students s
  where s.id = p_student_id
    and exists (
      select 1
      from public.student_subjects ss
      join public.subjects sub on sub.id = ss.subject_id
      where ss.student_id = s.id
        and sub.teacher_id = v_profile.linked_teacher_id
        and (p_subject_id is null or sub.id = p_subject_id)
    );

  if not found then
    return;
  end if;

  if p_subject_id is not null then
    select sub.name into v_subject_name
    from public.subjects sub
    where sub.id = p_subject_id
      and sub.teacher_id = v_profile.linked_teacher_id;
    if v_subject_name is null then
      return;
    end if;
  end if;

  insert into public.app_events (
    user_id, role, linked_id, feature,
    student_id, student_name, student_code, subject_id, subject_name
  ) values (
    auth.uid(), v_profile.role, v_profile.linked_teacher_id, p_feature,
    v_student.id, v_student.name, v_student.student_code, p_subject_id, v_subject_name
  );
end
$function$;

revoke all on function public.log_app_event(text, uuid, uuid) from public;
revoke all on function public.log_app_event(text, uuid, uuid) from anon;
grant execute on function public.log_app_event(text, uuid, uuid) to authenticated;
