-- Keep the five-minute Cron heartbeat, but only wake the Edge Function for useful work.
-- This readiness check mirrors ka_publish_daily_challenges: exactly one grade band,
-- ten eligible published quick-quiz questions, and all suitability rules enabled.
create or replace function public.ka_worker_due_action()
returns text
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  s public.ka_settings%rowtype;
  today_ist date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select * into s from public.ka_settings where id=1;
  if not found then
    raise exception 'Knowledge Arena settings are not initialised.';
  end if;

  -- Also wake an expired running job so the existing lease recovery can pause it
  -- and flag uncertain AI usage for review, even if the queued job list is empty.
  if s.generation_enabled
     and (s.worker_lease_until is null or s.worker_lease_until <= now())
     and exists (
       select 1 from public.ka_generation_jobs j where j.status in ('queued','running')
     ) then
    return 'generate';
  end if;

  if s.daily_challenge_enabled and s.games_enabled
     and not ('quick_quiz' = any(coalesce(s.disabled_game_types,'{}'::text[])))
     and exists (
       select 1
       from (
         select distinct coalesce(g.name,'General') as grade_label
         from public.profiles p
         join public.students st on st.id=p.linked_student_id
         left join public.grades g on g.id=st.grade_id
         where p.role='Student' and p.linked_student_id is not null
       ) target
       -- The publisher inserts with ON CONFLICT DO NOTHING; an existing row
       -- (even a non-published one) is not actionable by that publisher.
       where not exists (
         select 1 from public.ka_daily_challenges d
         where d.challenge_date=today_ist and d.grade_label=target.grade_label
       )
       and exists (
         select 1
         from public.ka_questions q
         where q.status='published' and q.game_type='quick_quiz'
           and q.grade_label in (target.grade_label,'General')
           and not (q.subject = any(coalesce(s.disabled_subjects,'{}'::text[])))
           and exists (
             select 1 from public.ka_grade_subject_rules gs
             where gs.grade_label=target.grade_label and lower(gs.subject)=lower(q.subject) and gs.enabled=true
           )
           and exists (
             select 1 from public.ka_game_grade_rules gg
             where gg.grade_label=target.grade_label and gg.game_type=q.game_type and gg.enabled=true
           )
           and exists (
             select 1 from public.ka_game_subject_rules gsr
             where gsr.game_type=q.game_type and lower(gsr.subject)=lower(q.subject) and gsr.enabled=true
           )
         group by q.grade_label
         having count(*) >= 10
       )
     ) then
    return 'publish_daily_challenges';
  end if;

  return null;
end;
$$;

revoke all on function public.ka_worker_due_action() from public, anon, authenticated, service_role;

create or replace function public.ka_invoke_worker()
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  worker_action text;
  worker_secret text;
  request_id bigint;
begin
  worker_action := public.ka_worker_due_action();
  if worker_action is null then
    return null;
  end if;

  select decrypted_secret into worker_secret
  from vault.decrypted_secrets
  where name='ka_worker_secret'
  limit 1;
  if worker_secret is null then
    raise exception 'Knowledge Arena worker secret is not configured.';
  end if;

  -- Publication-only work bypasses AI pricing/key/lease checks in the worker.
  -- The generation route retains all existing budget, validation and lease safeguards.
  select net.http_post(
    url := 'https://kqkojscbaycolaioyarh.supabase.co/functions/v1/knowledge-arena-worker',
    headers := jsonb_build_object(
      'Content-Type','application/json',
      'x-ka-worker-secret',worker_secret
    ),
    body := case when worker_action='publish_daily_challenges'
                 then jsonb_build_object('action',worker_action)
                 else '{}'::jsonb end,
    timeout_milliseconds := 300000
  ) into request_id;
  return request_id;
end;
$$;

revoke all on function public.ka_invoke_worker() from public, anon, authenticated, service_role;
comment on function public.ka_worker_due_action() is
  'Internal read-only readiness check for queued/expired generation jobs and unpublished daily challenges with sufficient eligible questions.';
comment on function public.ka_invoke_worker() is
  'Five-minute Knowledge Arena heartbeat: invokes the Edge Function only for generation, lease recovery or an eligible unpublished India-local daily challenge; returns NULL when idle.';
