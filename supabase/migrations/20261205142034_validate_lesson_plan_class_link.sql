CREATE OR REPLACE FUNCTION public.guard_lesson_plan_ready()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.study_plans%ROWTYPE; ex public.student_lifecycle_exceptions%ROWTYPE; sc public.scheduled_classes%ROWTYPE;
BEGIN
  IF NEW.scheduled_class_id IS NOT NULL THEN
    SELECT * INTO sc FROM public.scheduled_classes WHERE id=NEW.scheduled_class_id;
    IF NOT FOUND OR sc.teacher_id<>NEW.teacher_id OR sc.student_id<>NEW.student_id OR sc.subject_id<>NEW.subject_id THEN
      RAISE EXCEPTION 'Linked scheduled class must belong to the same teacher, student and subject';
    END IF;
  END IF;
  IF NEW.status='ready' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'ready') THEN
    SELECT * INTO p FROM public.study_plans WHERE id=NEW.study_plan_id AND teacher_id=NEW.teacher_id AND student_id=NEW.student_id AND subject_id=NEW.subject_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lesson Plan must reference the matching student, subject and teacher Study Plan'; END IF;
    IF p.approval_status<>'approved' THEN
      SELECT * INTO ex FROM public.student_lifecycle_exceptions WHERE teacher_id=NEW.teacher_id AND student_id=NEW.student_id AND subject_id=NEW.subject_id
        AND stage='lesson_plan_ready' AND status='approved' AND (expires_at IS NULL OR expires_at>now())
        AND (scheduled_class_id IS NULL OR scheduled_class_id=NEW.scheduled_class_id)
        ORDER BY approved_at DESC NULLS LAST LIMIT 1 FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'An approved Study Plan is required before this Lesson Plan can be marked Ready'; END IF;
      UPDATE public.student_lifecycle_exceptions SET status='used',used_at=now() WHERE id=ex.id;
      PERFORM public.lifecycle_log_event(NEW.teacher_id,NEW.student_id,NEW.subject_id,'lifecycle_exception_used','exception',ex.id,jsonb_build_object('lesson_plan_id',NEW.id));
    END IF;
    NEW.ready_at:=now();
  END IF;
  NEW.updated_at:=now(); RETURN NEW;
END;
$$;
