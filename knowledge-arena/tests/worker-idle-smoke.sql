-- DISPOSABLE CI DATABASE ONLY. Mock Vault and pg_net; no network/AI requests.
\set ON_ERROR_STOP on
create schema vault;
create schema net;
create table vault.decrypted_secrets(name text, decrypted_secret text);
insert into vault.decrypted_secrets values ('ka_worker_secret','test-only-secret');
create table net.test_requests(id bigint generated always as identity, body jsonb);
create function net.http_post(
  url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
  headers jsonb default '{}'::jsonb, timeout_milliseconds integer default 2000
) returns bigint language sql as $$
  insert into net.test_requests(body) values ($2) returning id;
$$;

create table public.ka_settings(
  id integer primary key, generation_enabled boolean, daily_challenge_enabled boolean,
  games_enabled boolean, worker_lease_until timestamptz, disabled_game_types text[], disabled_subjects text[]
);
create table public.ka_generation_jobs(status text);
create table public.ka_daily_challenges(challenge_date date, grade_label text, status text, unique(challenge_date,grade_label));
create table public.ka_questions(grade_label text, subject text, game_type text, status text);
create table public.ka_grade_subject_rules(grade_label text, subject text, enabled boolean);
create table public.ka_game_grade_rules(grade_label text, game_type text, enabled boolean);
create table public.ka_game_subject_rules(game_type text, subject text, enabled boolean);
-- Profiles/students/grades come from the standard schema-fixture.sql.

\ir ../../supabase/migrations/20261212145000_knowledge_arena_skip_idle_worker_invocations.sql

do $$
declare
  today_ist date := (now() at time zone 'Asia/Kolkata')::date;
begin
  insert into public.ka_settings values(1,true,true,true,null,'{}','{}');
  assert public.ka_worker_due_action() is null, 'Empty queue and insufficient content must be idle';
  assert public.ka_invoke_worker() is null, 'Idle worker must not send HTTP';
  assert not exists(select 1 from net.test_requests), 'Unexpected HTTP request';

  insert into public.ka_generation_jobs values ('completed'),('partial'),('paused'),('failed');
  assert public.ka_worker_due_action() is null, 'Terminal/paused jobs are not actionable';
  insert into public.ka_generation_jobs values ('queued');
  assert public.ka_worker_due_action()='generate', 'Queued job should wake worker';
  assert public.ka_invoke_worker() is not null, 'Queued job should send HTTP';
  assert (select body from net.test_requests order by id desc limit 1)='{}'::jsonb, 'Generation must use existing worker route';

  update public.ka_settings set worker_lease_until=now()+interval '1 minute';
  assert public.ka_worker_due_action() is null, 'Active lease should prevent generation wakeup';
  update public.ka_generation_jobs set status='running' where status='queued';
  update public.ka_settings set worker_lease_until=now()-interval '1 minute';
  assert public.ka_worker_due_action()='generate', 'Expired running lease must wake recovery';
  update public.ka_settings set generation_enabled=false, worker_lease_until=null;
  assert public.ka_worker_due_action() is null, 'Paused generation must not wake';
  update public.ka_generation_jobs set status='paused' where status='running';
  update public.ka_settings set generation_enabled=true;

  insert into public.ka_grade_subject_rules values ('Class 1','Science',true);
  insert into public.ka_game_grade_rules values ('Class 1','quick_quiz',true);
  insert into public.ka_game_subject_rules values ('quick_quiz','Science',true);
  insert into public.ka_questions select 'Class 1','Science','quick_quiz','published' from generate_series(1,6);
  insert into public.ka_questions select 'General','Science','quick_quiz','published' from generate_series(1,6);
  insert into public.ka_questions select 'Class 1','Science','quick_quiz','draft' from generate_series(1,10);
  assert public.ka_worker_due_action() is null, 'Never combine exact and General bands or count drafts';

  insert into public.ka_questions select 'General','Science','quick_quiz','published' from generate_series(1,4);
  assert public.ka_worker_due_action()='publish_daily_challenges', 'Complete General set should wake publication';
  assert public.ka_invoke_worker() is not null, 'Daily-only job should send HTTP';
  assert (select body from net.test_requests order by id desc limit 1)='{"action":"publish_daily_challenges"}'::jsonb, 'Daily-only route must not trigger AI generation';

  update public.ka_settings set disabled_subjects=array['Science'];
  assert public.ka_worker_due_action() is null, 'Disabled subject must not count';
  update public.ka_settings set disabled_subjects='{}', disabled_game_types=array['quick_quiz'];
  assert public.ka_worker_due_action() is null, 'Disabled game must not publish';
  update public.ka_settings set disabled_game_types='{}', games_enabled=false;
  assert public.ka_worker_due_action() is null, 'Paused games must not publish';
  update public.ka_settings set games_enabled=true, daily_challenge_enabled=false;
  assert public.ka_worker_due_action() is null, 'Paused daily challenges must not publish';
  update public.ka_settings set daily_challenge_enabled=true, generation_enabled=false;
  assert public.ka_worker_due_action()='publish_daily_challenges', 'Daily publication independent of AI generation';
  update public.ka_grade_subject_rules set enabled=false;
  assert public.ka_worker_due_action() is null, 'Grade subject rule must be respected';
  update public.ka_grade_subject_rules set enabled=true;
  update public.ka_game_grade_rules set enabled=false;
  assert public.ka_worker_due_action() is null, 'Game grade rule must be respected';
  update public.ka_game_grade_rules set enabled=true;
  update public.ka_game_subject_rules set enabled=false;
  assert public.ka_worker_due_action() is null, 'Game subject rule must be respected';
  update public.ka_game_subject_rules set enabled=true;

  insert into public.ka_daily_challenges values (today_ist-1,'Class 1','published');
  assert public.ka_worker_due_action()='publish_daily_challenges', 'Previous day must not suppress a new challenge';
  insert into public.ka_daily_challenges values (today_ist,'Class 1','published');
  assert public.ka_worker_due_action() is null, 'Already published today must not wake';
  assert public.ka_invoke_worker() is null, 'Already published today must not send HTTP';
  assert (select count(*) from net.test_requests)=2, 'Only the two actionable calls may invoke HTTP';

  assert not has_function_privilege('anon','public.ka_invoke_worker()','EXECUTE');
  assert not has_function_privilege('authenticated','public.ka_invoke_worker()','EXECUTE');
  assert not has_function_privilege('service_role','public.ka_invoke_worker()','EXECUTE');
  assert not has_function_privilege('anon','public.ka_worker_due_action()','EXECUTE');
  assert not has_function_privilege('authenticated','public.ka_worker_due_action()','EXECUTE');
  assert not has_function_privilege('service_role','public.ka_worker_due_action()','EXECUTE');
end
$$;
