-- Remove the new formal Lesson Plans workflow and its Study Plan approval gate.
-- Preserve the pre-existing Study Plans table and all topic/progress data.
-- Research -> Lesson Prep (teacher_research_notes) is independent and is not changed.

DROP TRIGGER IF EXISTS lesson_plans_ready_guard ON public.lesson_plans;
DROP TRIGGER IF EXISTS lesson_plan_audit_trigger ON public.lesson_plans;
DROP TRIGGER IF EXISTS lifecycle_exception_audit_trigger ON public.student_lifecycle_exceptions;
DROP TRIGGER IF EXISTS study_plans_approval_write_guard ON public.study_plans;
DROP TRIGGER IF EXISTS study_plans_lifecycle_topic_change ON public.study_plans;

DROP FUNCTION IF EXISTS public.guard_lesson_plan_ready();
DROP FUNCTION IF EXISTS public.lifecycle_lesson_plan_audit();
DROP FUNCTION IF EXISTS public.lifecycle_exception_audit();
DROP FUNCTION IF EXISTS public.lifecycle_study_plan_topic_change();
DROP FUNCTION IF EXISTS public.guard_study_plan_approval_write();
DROP FUNCTION IF EXISTS public.approve_student_study_plan(uuid);
DROP FUNCTION IF EXISTS public.lifecycle_log_event(uuid,uuid,uuid,text,text,uuid,jsonb);

DROP TABLE IF EXISTS public.lesson_plans CASCADE;
DROP TABLE IF EXISTS public.student_lifecycle_exceptions CASCADE;
DROP TABLE IF EXISTS public.student_lifecycle_events CASCADE;

ALTER TABLE public.study_plans
  DROP CONSTRAINT IF EXISTS study_plans_approval_status_check,
  DROP COLUMN IF EXISTS approval_status,
  DROP COLUMN IF EXISTS approved_at,
  DROP COLUMN IF EXISTS approved_by,
  DROP COLUMN IF EXISTS approval_source;
