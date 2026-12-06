-- Add the existing application-wide Audit Log trigger to teacher workflow data.
-- This records data mutations only; screen navigation remains in App Usage.
drop trigger if exists trg_audit_homework on public.homework;
create trigger trg_audit_homework
  after insert or update or delete on public.homework
  for each row execute function public.log_audit_event();

drop trigger if exists trg_audit_study_plans on public.study_plans;
create trigger trg_audit_study_plans
  after insert or update or delete on public.study_plans
  for each row execute function public.log_audit_event();

-- Keep the existing teacher_appraisal_frequency_history trigger intact.
drop trigger if exists trg_audit_student_subject_frequency on public.student_subject_frequency;
create trigger trg_audit_student_subject_frequency
  after insert or update or delete on public.student_subject_frequency
  for each row execute function public.log_audit_event();
