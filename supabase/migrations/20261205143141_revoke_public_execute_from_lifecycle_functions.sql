-- Trigger-only SECURITY DEFINER functions must not be directly callable through the public API.
REVOKE ALL ON FUNCTION public.approve_student_study_plan(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_student_study_plan(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.lifecycle_log_event(uuid,uuid,uuid,text,text,uuid,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_lesson_plan_ready() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lifecycle_exception_audit() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lifecycle_lesson_plan_audit() FROM PUBLIC, anon, authenticated;
