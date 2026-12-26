-- Preserve all enrolments, payments, schedules and attendance. Existing rows default to Active.
alter table public.student_subjects
  add column enrolment_status text not null default 'Active'
    check (enrolment_status in ('Active','One-time','Paused','Stopped')),
  add column enrolment_status_changed_at timestamptz,
  add column enrolment_status_changed_by uuid,
  add column enrolment_status_reason text check (length(enrolment_status_reason) <= 500),
  add column enrolment_resume_on date,
  add constraint enrolment_resume_paused_only check (enrolment_status='Paused' or enrolment_resume_on is null);

-- Invoker, not exposed as a privileged RPC. Existing audit trigger captures UPDATE
-- old/new fields when global audit logging is enabled; stamp every status change.
create function public.mylib_stamp_enrolment_status()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  -- A trusted, unauthenticated database restore may replay the original audit metadata.
  if tg_op='INSERT' and auth.uid() is null and current_user in ('postgres','service_role','supabase_admin') then return new; end if;
  if tg_op = 'UPDATE' then
    if (new.enrolment_status,new.enrolment_status_reason,new.enrolment_resume_on)
       is not distinct from (old.enrolment_status,old.enrolment_status_reason,old.enrolment_resume_on) then
      new.enrolment_status_changed_at := old.enrolment_status_changed_at;
      new.enrolment_status_changed_by := old.enrolment_status_changed_by;
      return new;
    end if;
  elsif new.enrolment_status = 'Active' and new.enrolment_status_reason is null and new.enrolment_resume_on is null then
    new.enrolment_status_changed_at := null;
    new.enrolment_status_changed_by := null;
    return new;
  end if;
  if current_user not in ('postgres','service_role','supabase_admin') and coalesce(public.my_role(),'') <> 'Admin' then
    raise exception 'Only Admin can change enrolment status' using errcode='42501';
  end if;
  new.enrolment_status_changed_at := now();
  new.enrolment_status_changed_by := auth.uid();
  return new;
end;
$$;
revoke execute on function public.mylib_stamp_enrolment_status() from public,anon,authenticated;
create trigger trg_stamp_enrolment_status before insert or update on public.student_subjects
for each row execute function public.mylib_stamp_enrolment_status();

-- Protect automated monthly writes even from an older client or a stale preview.
-- A manual request/payment and any existing request remain untouched.
create function public.mylib_guard_enrolment_monthly_request()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  -- Do not prevent a trusted database restore from replaying historical requests.
  if auth.uid() is null and current_user in ('postgres','service_role','supabase_admin') then return new; end if;
  if new.kind='Request' and coalesce(new.payment_reference,'') ~ '^AUTO-[0-9]{4}-[0-9]{2}$' then
    perform 1 from public.student_subjects e where e.student_id=new.student_id and e.subject_id=new.subject_id for share;
    if exists(select 1 from public.student_subjects e where e.student_id=new.student_id and e.subject_id=new.subject_id and e.enrolment_status<>'Active') then
      raise exception 'Monthly fee request excluded: enrolment is not Active' using errcode='23514';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.mylib_guard_enrolment_monthly_request() from public,anon,authenticated;
create trigger trg_guard_enrolment_monthly_request before insert on public.subscriptions
for each row execute function public.mylib_guard_enrolment_monthly_request();

-- All new Pending schedule inserts, including direct/RPC paths, honor the status.
-- Existing scheduled classes and historical attendance are deliberately not modified.
create function public.mylib_guard_enrolment_schedule()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
  remaining numeric;
  pending_count numeric;
begin
  -- Nightly generation is filtered in its function below. Trusted database restores
  -- must be able to replay already-existing pending and completed classes.
  if auth.uid() is null and current_user in ('postgres','service_role','supabase_admin') and coalesce(current_setting('mylib.enrolment_scheduler',true),'')<>'1' then return new; end if;
  if coalesce(new.status,'Pending') <> 'Pending' then return new; end if;
  perform 1 from public.student_subjects e where e.student_id=new.student_id and e.subject_id=new.subject_id for share;
  if exists(select 1 from public.student_subjects e where e.student_id=new.student_id and e.subject_id=new.subject_id and e.enrolment_status in ('Paused','Stopped')) then
    raise exception 'Enrolment is Paused or Stopped. Reactivate before scheduling.' using errcode='23514';
  end if;
  if exists(select 1 from public.student_subjects e where e.student_id=new.student_id and e.subject_id=new.subject_id and e.enrolment_status='One-time') then
    select coalesce(sum(classes),0) into remaining from public.subscriptions
      where student_id=new.student_id and subject_id=new.subject_id and type=new.class_type and kind <> 'Request';
    remaining := remaining - coalesce((select sum(count) from public.sessions where student_id=new.student_id and subject_id=new.subject_id and class_type=new.class_type),0);
    select count(*) into pending_count from public.scheduled_classes where student_id=new.student_id and subject_id=new.subject_id and class_type=new.class_type and status='Pending' and date>=public.ist_today();
    if remaining-pending_count<1 then raise exception 'One-time enrolment has no unscheduled paid credit.' using errcode='23514'; end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.mylib_guard_enrolment_schedule() from public,anon,authenticated;
create trigger trg_guard_enrolment_schedule before insert on public.scheduled_classes
for each row execute function public.mylib_guard_enrolment_schedule();

-- Preserve the existing nightly scheduler, filtering excluded combinations before generation.
CREATE OR REPLACE FUNCTION public.schedule_new_subscription_classes(p_student_id uuid DEFAULT NULL::uuid, p_dry_run boolean DEFAULT true, p_source text DEFAULT 'app'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_uid uuid := auth.uid();
  r record;
  v_gap integer;
  v_added integer;
  v_conflicts integer;
  v_leave integer;
  v_first date;
  v_last date;
  v_cur date;
  v_days integer;
  v_dow integer;
  v_cnt integer;
  v_n integer;
  v_time time;
  v_txt text;
  v_times jsonb;
  v_any boolean;
  v_indiv boolean;
  v_note text;
  v_rows jsonb := '[]'::jsonb;
  v_setup jsonb := '[]'::jsonb;
  v_total integer := 0;
begin
  -- From the app only admins may run it. The nightly job has no logged-in user.
  if v_uid is not null and coalesce(my_role(), '') <> 'Admin' then
    return jsonb_build_object('ok', false, 'error', 'Only admins can schedule classes for new subscriptions.');
  end if;

  perform set_config('mylib.enrolment_scheduler','1',true);
  for r in
    with bal as (
      select student_id, subject_id, type as class_type, sum(classes) as bought
      from subscriptions where kind <> 'Request'
      group by 1, 2, 3
    ), used as (
      select student_id, subject_id, class_type, sum(count) as used
      from sessions group by 1, 2, 3
    ), sch as (
      select student_id, subject_id, class_type,
             count(*) filter (where status = 'Pending' and date >= v_today) as fut,
             count(*) filter (where status = 'Done') as done_cnt,
             max(date) filter (where status in ('Pending', 'Done') and date >= v_today) as last_date
      from scheduled_classes group by 1, 2, 3
    )
    select b.student_id, b.subject_id, b.class_type,
           st.name as student_name, sb.name as subject_name, sb.teacher_id,
           coalesce(t.archived, false) as teacher_archived,
           exists(select 1 from public.student_subjects es where es.student_id=b.student_id and es.subject_id=b.subject_id and es.enrolment_status='One-time') as one_time,
           b.bought - coalesce(u.used, 0) as classes_left,
           coalesce(s.fut, 0) as fut,
           least(b.bought - coalesce(u.used, 0) - coalesce(s.fut, 0),
                 b.bought - coalesce(s.done_cnt, 0) - coalesce(s.fut, 0))::integer as gap,
           s.last_date,
           f.id as freq_id, f.weekly_times,
           coalesce(f.monday_count, 0) as c1, coalesce(f.tuesday_count, 0) as c2,
           coalesce(f.wednesday_count, 0) as c3, coalesce(f.thursday_count, 0) as c4,
           coalesce(f.friday_count, 0) as c5, coalesce(f.saturday_count, 0) as c6,
           coalesce(f.sunday_count, 0) as c0
    from bal b
    join students st on st.id = b.student_id and coalesce(st.archived, false) = false
    join subjects sb on sb.id = b.subject_id
    left join teachers t on t.id = sb.teacher_id
    left join used u on u.student_id = b.student_id and u.subject_id = b.subject_id and u.class_type = b.class_type
    left join sch s on s.student_id = b.student_id and s.subject_id = b.subject_id and s.class_type = b.class_type
    left join student_subject_frequency f on f.student_id = b.student_id and f.subject_id = b.subject_id
    where (p_student_id is null or b.student_id = p_student_id)
      and not exists (select 1 from public.student_subjects es where es.student_id=b.student_id and es.subject_id=b.subject_id and es.enrolment_status in ('Paused','Stopped'))
    order by st.name, sb.name, b.class_type
  loop
    v_gap := coalesce(r.gap, 0);
    if r.one_time then v_gap := least(v_gap, floor(r.classes_left-r.fut)::integer); end if;
    if v_gap <= 0 then continue; end if;

    v_note := null;
    if r.teacher_id is null then v_note := 'No teacher on this subject';
    elsif r.teacher_archived then v_note := 'The subject''s teacher is archived';
    elsif r.freq_id is null then v_note := 'No Class Frequency';
    elsif (r.c0 + r.c1 + r.c2 + r.c3 + r.c4 + r.c5 + r.c6) <= 0 then v_note := 'Class Frequency has no days';
    end if;
    if v_note is not null then
      v_setup := v_setup || jsonb_build_object('student_id', r.student_id, 'student', r.student_name,
        'subject_id', r.subject_id, 'subject', r.subject_name, 'class_type', r.class_type,
        'not_scheduled', v_gap, 'note', v_note);
      continue;
    end if;

    v_times := case when jsonb_typeof(r.weekly_times -> r.class_type) = 'array'
                    then r.weekly_times -> r.class_type else '[]'::jsonb end;
    v_added := 0; v_conflicts := 0; v_leave := 0; v_first := null; v_last := null;
    v_cur := greatest(v_today, coalesce(r.last_date + 1, v_today));
    v_days := 0;

    while v_added < v_gap and v_days < 366 loop
      v_days := v_days + 1;
      v_dow := extract(dow from v_cur)::int;
      v_cnt := case v_dow when 0 then r.c0 when 1 then r.c1 when 2 then r.c2 when 3 then r.c3
                          when 4 then r.c4 when 5 then r.c5 else r.c6 end;
      if v_cnt > 0 and is_teacher_on_leave(r.teacher_id, v_cur) then
        v_leave := v_leave + v_cnt;
        v_cnt := 0;
      end if;
      v_n := 0;
      while v_n < v_cnt and v_added < v_gap loop
        v_n := v_n + 1;
        select e ->> 'time' into v_txt
        from jsonb_array_elements(v_times) e
        where (e ->> 'weekday') ~ '^[0-6]$' and (e ->> 'weekday')::int = v_dow
          and coalesce(nullif(e ->> 'occurrence', ''), '1') ~ '^[0-9]+$'
          and coalesce(nullif(e ->> 'occurrence', ''), '1')::int = v_n
        limit 1;
        if v_txt is not null and v_txt ~ '^[0-2][0-9]:[0-5][0-9]' then
          v_time := left(v_txt, 5)::time;
        elsif r.class_type = 'Group' then v_time := '00:00';
        elsif v_n % 2 = 1 then v_time := '01:00';
        else v_time := '02:00';
        end if;

        -- Same clash rule as the weekly schedule: an Individual class needs a free teacher slot;
        -- a Group class can share a slot with other Group classes but not with an Individual one.
        select exists(select 1 from scheduled_classes
                      where teacher_id = r.teacher_id and date = v_cur and time = v_time and status in ('Pending', 'Done')),
               exists(select 1 from scheduled_classes
                      where teacher_id = r.teacher_id and date = v_cur and time = v_time and status in ('Pending', 'Done')
                        and class_type = 'Individual')
          into v_any, v_indiv;
        if (r.class_type = 'Individual' and v_any) or (r.class_type = 'Group' and v_indiv) then
          v_conflicts := v_conflicts + 1;
          continue;
        end if;

        if not p_dry_run then
          insert into scheduled_classes (date, time, student_id, teacher_id, subject_id, class_type, created_by_role)
          values (v_cur, v_time, r.student_id, r.teacher_id, r.subject_id, r.class_type, 'Admin');
        end if;
        v_added := v_added + 1;
        v_first := coalesce(v_first, v_cur);
        v_last := v_cur;
      end loop;
      v_cur := v_cur + 1;
    end loop;

    v_note := concat_ws('; ',
      case when v_conflicts > 0 then v_conflicts || ' skipped (teacher already has a class at that time)' end,
      case when v_leave > 0 then v_leave || ' skipped (teacher on leave)' end,
      case when v_added < v_gap then (v_gap - v_added) || ' still not scheduled' end);
    if v_note = '' then v_note := null; end if;

    v_total := v_total + v_added;
    v_rows := v_rows || jsonb_build_object('student_id', r.student_id, 'student', r.student_name,
      'subject_id', r.subject_id, 'subject', r.subject_name, 'class_type', r.class_type,
      'teacher_id', r.teacher_id, 'classes_left', r.classes_left, 'already_scheduled', r.fut,
      'not_scheduled', v_gap, 'added', v_added, 'first_date', v_first, 'last_date', v_last, 'note', v_note);

    if not p_dry_run and (v_added > 0 or v_note is not null) then
      insert into auto_schedule_log (source, run_by, student_id, subject_id, class_type, not_scheduled, added, first_date, last_date, note)
      values (coalesce(nullif(p_source, ''), 'app'), v_uid, r.student_id, r.subject_id, r.class_type, v_gap, v_added, v_first, v_last, v_note);
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'dry_run', p_dry_run, 'today', v_today,
    'added_total', v_total, 'rows', v_rows, 'needs_setup', v_setup);
end;
$function$;
