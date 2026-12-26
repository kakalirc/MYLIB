-- Disposable database fixture. Never run against the live project.
\set ON_ERROR_STOP on
create role anon; create role authenticated; create role service_role;
create schema auth; create function auth.uid() returns uuid language sql as $$select null::uuid$$;
create function public.my_role() returns text language sql as $$select coalesce(current_setting('test.app_role',true),'Teacher')$$;
create function public.ist_today() returns date language sql as $$select (now() at time zone 'Asia/Kolkata')::date$$;
create function public.is_teacher_on_leave(uuid,date) returns boolean language sql as $$select false$$;
create table public.student_subjects(id uuid default gen_random_uuid(),student_id uuid,subject_id uuid);
create table public.students(id uuid, name text, archived boolean);
create table public.teachers(id uuid, archived boolean);
create table public.subjects(id uuid,name text,teacher_id uuid);
create table public.subscriptions(id uuid default gen_random_uuid(),student_id uuid,subject_id uuid,type text,kind text,classes numeric,request_month date,payment_reference text);
create table public.sessions(student_id uuid,subject_id uuid,class_type text,count numeric);
create table public.scheduled_classes(id uuid default gen_random_uuid(),student_id uuid,subject_id uuid,teacher_id uuid,class_type text,status text default 'Pending',date date,time time,created_by_role text);
create table public.student_subject_frequency(id uuid,student_id uuid,subject_id uuid,weekly_times jsonb,monday_count int,tuesday_count int,wednesday_count int,thursday_count int,friday_count int,saturday_count int,sunday_count int);
create table public.auto_schedule_log(source text,run_by uuid,student_id uuid,subject_id uuid,class_type text,not_scheduled int,added int,first_date date,last_date date,note text);
insert into students values ('00000000-0000-0000-0000-000000000001','Student',false);
insert into teachers values ('00000000-0000-0000-0000-000000000011',false),('00000000-0000-0000-0000-000000000012',false);
insert into subjects values ('00000000-0000-0000-0000-000000000021','Hindi','00000000-0000-0000-0000-000000000011'),('00000000-0000-0000-0000-000000000022','Hindi','00000000-0000-0000-0000-000000000012');
insert into student_subjects(student_id,subject_id) select '00000000-0000-0000-0000-000000000001',id from subjects;
insert into student_subject_frequency(id,student_id,subject_id,weekly_times,monday_count,tuesday_count,wednesday_count,thursday_count,friday_count,saturday_count,sunday_count) select gen_random_uuid(),'00000000-0000-0000-0000-000000000001',id,'{}'::jsonb,1,0,0,0,0,0,0 from subjects;
insert into subscriptions(student_id,subject_id,type,kind,classes) select '00000000-0000-0000-0000-000000000001',id,'Group','Payment',1 from subjects;
\ir ../supabase/migrations/20261226133359_enrolment_status_controls.sql
grant usage on schema public,auth to authenticated;
grant select,insert,update on all tables in schema public to authenticated;
set role authenticated;
do $$
begin
 if exists(select 1 from student_subjects where enrolment_status<>'Active') then raise exception 'Wrong legacy default'; end if;
 begin
  update student_subjects set enrolment_status='Paused';
  raise exception 'Non-admin change was allowed';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('test.app_role','Admin',false);
update student_subjects set enrolment_status='One-time' where subject_id='00000000-0000-0000-0000-000000000021';
do $$
declare sid uuid:='00000000-0000-0000-0000-000000000001'; one_id uuid:='00000000-0000-0000-0000-000000000021'; regular_id uuid:='00000000-0000-0000-0000-000000000022';
begin
 if (select count(*) from student_subjects where enrolment_status='One-time' and enrolment_status_changed_at is not null)<>1 then raise exception 'Status audit stamping failed'; end if;
 begin
  insert into subscriptions(student_id,subject_id,kind,type,classes,request_month,payment_reference) values(sid,one_id,'Request','Group',1,ist_today(),'AUTO-2027-01');
  raise exception 'One-time monthly request allowed';
 exception when check_violation then null; end;
 -- Manual fee/remainder insert remains allowed, despite a carried request_month.
 insert into subscriptions(student_id,subject_id,kind,type,classes,request_month) values(sid,one_id,'Request','Group',1,ist_today());
 insert into subscriptions(student_id,subject_id,kind,type,classes,payment_reference) values(sid,regular_id,'Request','Group',1,'AUTO-2027-01');
 insert into scheduled_classes(student_id,subject_id,teacher_id,class_type,date,time) values(sid,one_id,'00000000-0000-0000-0000-000000000011','Group',ist_today(),'09:00');
 begin
  insert into scheduled_classes(student_id,subject_id,teacher_id,class_type,date,time) values(sid,one_id,'00000000-0000-0000-0000-000000000011','Group',ist_today()+1,'09:00');
  raise exception 'One-time credit limit failed';
 exception when check_violation then null; end;
 update student_subjects set enrolment_status='Paused',enrolment_resume_on=ist_today()+7 where subject_id=one_id;
 begin
  insert into scheduled_classes(student_id,subject_id,class_type,date) values(sid,one_id,'Group',ist_today()+2);
  raise exception 'Paused schedule allowed';
 exception when check_violation then null; end;
 if (select count(*) from scheduled_classes where subject_id=one_id)<>1 then raise exception 'Existing schedule changed'; end if;
 insert into subscriptions(student_id,subject_id,kind,type,classes) values(sid,one_id,'Payment','Group',1);
 if not exists(select 1 from jsonb_array_elements(schedule_new_subscription_classes(sid,true,'test')->'rows') r where r->>'subject_id'=regular_id::text) then raise exception 'Nightly failed to include active enrolment'; end if;
 if exists(select 1 from jsonb_array_elements(schedule_new_subscription_classes(sid,true,'test')->'rows') r where r->>'subject_id'=one_id::text) then raise exception 'Nightly included paused enrolment'; end if;
 update student_subjects set enrolment_status='Stopped',enrolment_resume_on=null where subject_id=one_id;
 begin
  insert into subscriptions(student_id,subject_id,kind,type,classes,payment_reference) values(sid,one_id,'Request','Group',1,'AUTO-2027-02');
  raise exception 'Stopped monthly fee allowed';
 exception when check_violation then null; end;
 update student_subjects set enrolment_status='Active' where subject_id=one_id;
 insert into subscriptions(student_id,subject_id,kind,type,classes,payment_reference) values(sid,one_id,'Request','Group',1,'AUTO-2027-02');
 if (select count(*) from subscriptions where kind='Payment')<>3 then raise exception 'Original credit changed'; end if;
end $$;
reset role;
