CREATE OR REPLACE FUNCTION public.guard_study_plan_approval_write()
RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF NEW.approval_status='approved' AND OLD.approval_status IS DISTINCT FROM 'approved'
     AND COALESCE(current_setting('app.lifecycle_approval_rpc',true),'')<>'true' THEN
    RAISE EXCEPTION 'Use the Study Plan approval workflow; direct approval updates are not allowed';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS study_plans_approval_write_guard ON public.study_plans;
CREATE TRIGGER study_plans_approval_write_guard BEFORE UPDATE OF approval_status ON public.study_plans
FOR EACH ROW EXECUTE FUNCTION public.guard_study_plan_approval_write();

CREATE OR REPLACE FUNCTION public.approve_student_study_plan(p_study_plan_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.study_plans%ROWTYPE; topic_count integer;
BEGIN
  SELECT * INTO p FROM public.study_plans WHERE id=p_study_plan_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Study Plan not found'; END IF;
  IF NOT (my_role()='Admin' OR (my_role()='Teacher' AND p.teacher_id=my_teacher_id())) THEN RAISE EXCEPTION 'Not authorised to approve this Study Plan'; END IF;
  SELECT count(*) INTO topic_count FROM jsonb_array_elements(COALESCE(p.items,'[]'::jsonb)) i WHERE length(trim(COALESCE(i->>'topic','')))>0;
  IF topic_count=0 THEN RAISE EXCEPTION 'Add at least one topic before approving the Study Plan'; END IF;
  PERFORM set_config('app.lifecycle_approval_rpc','true',true);
  UPDATE public.study_plans SET approval_status='approved',approved_at=now(),approved_by=auth.uid(),approval_source='teacher_or_admin',updated_at=now() WHERE id=p_study_plan_id;
  PERFORM set_config('app.lifecycle_approval_rpc','false',true);
  PERFORM public.lifecycle_log_event(p.teacher_id,p.student_id,p.subject_id,'study_plan_approved','study_plan',p.id,jsonb_build_object('topic_count',topic_count));
  RETURN jsonb_build_object('success',true,'approval_status','approved','topic_count',topic_count);
END;
$$;
GRANT EXECUTE ON FUNCTION public.approve_student_study_plan(uuid) TO authenticated;
