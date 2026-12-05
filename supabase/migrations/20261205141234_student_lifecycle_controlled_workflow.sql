-- Controlled Student Lifecycle foundation. Additive only; preserve existing academic data.
ALTER TABLE public.study_plans
  ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS approved_by uuid,
  ADD COLUMN IF NOT EXISTS approval_source text;

UPDATE public.study_plans
SET approval_status='approved', approved_at=COALESCE(created_at,now()), approval_source='legacy'
WHERE approval_status='draft'
  AND jsonb_typeof(COALESCE(items,'[]'::jsonb))='array'
  AND jsonb_array_length(COALESCE(items,'[]'::jsonb))>0;

ALTER TABLE public.study_plans DROP CONSTRAINT IF EXISTS study_plans_approval_status_check;
ALTER TABLE public.study_plans ADD CONSTRAINT study_plans_approval_status_check CHECK (approval_status IN ('draft','approved'));

CREATE TABLE IF NOT EXISTS public.lesson_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL, student_id uuid NOT NULL, subject_id uuid NOT NULL,
  study_plan_id uuid NOT NULL REFERENCES public.study_plans(id) ON DELETE RESTRICT,
  study_plan_item_id text, topic_snapshot text NOT NULL,
  scheduled_class_id uuid REFERENCES public.scheduled_classes(id) ON DELETE SET NULL,
  planned_for date, title text NOT NULL, learning_objectives text,
  teaching_steps jsonb NOT NULL DEFAULT '[]'::jsonb, materials text,
  homework_notes text, assessment_notes text, teacher_reflection text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','ready','archived')),
  ready_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid
);
CREATE INDEX IF NOT EXISTS lesson_plans_teacher_student_subject_idx ON public.lesson_plans(teacher_id,student_id,subject_id,planned_for);
CREATE INDEX IF NOT EXISTS lesson_plans_scheduled_class_idx ON public.lesson_plans(scheduled_class_id);
CREATE INDEX IF NOT EXISTS lesson_plans_study_plan_idx ON public.lesson_plans(study_plan_id);

CREATE TABLE IF NOT EXISTS public.student_lifecycle_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL, student_id uuid NOT NULL, subject_id uuid NOT NULL,
  stage text NOT NULL CHECK (stage IN ('lesson_plan_ready')),
  scheduled_class_id uuid REFERENCES public.scheduled_classes(id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (length(trim(reason))>=10),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','used','expired')),
  requested_by uuid NOT NULL, requested_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid, approved_at timestamptz, decision_note text, expires_at timestamptz, used_at timestamptz
);
CREATE INDEX IF NOT EXISTS student_lifecycle_exceptions_teacher_status_idx ON public.student_lifecycle_exceptions(teacher_id,status,requested_at DESC);
CREATE INDEX IF NOT EXISTS student_lifecycle_exceptions_scope_idx ON public.student_lifecycle_exceptions(student_id,subject_id,stage,status);

CREATE TABLE IF NOT EXISTS public.student_lifecycle_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid, student_id uuid, subject_id uuid, actor_id uuid,
  event_type text NOT NULL, entity_type text NOT NULL, entity_id uuid,
  details jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS student_lifecycle_events_student_idx ON public.student_lifecycle_events(student_id,subject_id,created_at DESC);
CREATE INDEX IF NOT EXISTS student_lifecycle_events_teacher_idx ON public.student_lifecycle_events(teacher_id,created_at DESC);

ALTER TABLE public.lesson_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_lifecycle_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_lifecycle_events ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='lesson_plans' AND policyname='lesson_plans_teacher_all') THEN
    CREATE POLICY lesson_plans_teacher_all ON public.lesson_plans FOR ALL TO authenticated
      USING (my_role()='Teacher' AND teacher_id=my_teacher_id())
      WITH CHECK (my_role()='Teacher' AND teacher_id=my_teacher_id());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='lesson_plans' AND policyname='lesson_plans_admin_all') THEN
    CREATE POLICY lesson_plans_admin_all ON public.lesson_plans FOR ALL TO authenticated
      USING (my_role()='Admin') WITH CHECK (my_role()='Admin');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='student_lifecycle_exceptions' AND policyname='lifecycle_exceptions_teacher_read_insert') THEN
    CREATE POLICY lifecycle_exceptions_teacher_read_insert ON public.student_lifecycle_exceptions FOR SELECT TO authenticated
      USING (my_role()='Teacher' AND teacher_id=my_teacher_id());
    CREATE POLICY lifecycle_exceptions_teacher_insert ON public.student_lifecycle_exceptions FOR INSERT TO authenticated
      WITH CHECK (my_role()='Teacher' AND teacher_id=my_teacher_id() AND requested_by=auth.uid() AND status='pending');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='student_lifecycle_exceptions' AND policyname='lifecycle_exceptions_admin_all') THEN
    CREATE POLICY lifecycle_exceptions_admin_all ON public.student_lifecycle_exceptions FOR ALL TO authenticated
      USING (my_role()='Admin') WITH CHECK (my_role()='Admin');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='student_lifecycle_events' AND policyname='lifecycle_events_teacher_read') THEN
    CREATE POLICY lifecycle_events_teacher_read ON public.student_lifecycle_events FOR SELECT TO authenticated
      USING (my_role()='Teacher' AND teacher_id=my_teacher_id());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='student_lifecycle_events' AND policyname='lifecycle_events_admin_read') THEN
    CREATE POLICY lifecycle_events_admin_read ON public.student_lifecycle_events FOR SELECT TO authenticated
      USING (my_role()='Admin');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.lifecycle_log_event(
  p_teacher_id uuid,p_student_id uuid,p_subject_id uuid,p_event_type text,p_entity_type text,p_entity_id uuid,p_details jsonb DEFAULT '{}'::jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  INSERT INTO public.student_lifecycle_events(teacher_id,student_id,subject_id,actor_id,event_type,entity_type,entity_id,details)
  VALUES(p_teacher_id,p_student_id,p_subject_id,auth.uid(),p_event_type,p_entity_type,p_entity_id,COALESCE(p_details,'{}'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.lifecycle_log_event(uuid,uuid,uuid,text,text,uuid,jsonb) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.lifecycle_study_plan_topic_change()
RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE old_topics jsonb; new_topics jsonb;
BEGIN
  IF TG_OP='UPDATE' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id',x->>'id','topic',x->>'topic') ORDER BY ord),'[]'::jsonb)
      INTO old_topics FROM jsonb_array_elements(COALESCE(OLD.items,'[]'::jsonb)) WITH ORDINALITY e(x,ord);
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id',x->>'id','topic',x->>'topic') ORDER BY ord),'[]'::jsonb)
      INTO new_topics FROM jsonb_array_elements(COALESCE(NEW.items,'[]'::jsonb)) WITH ORDINALITY e(x,ord);
    IF old_topics IS DISTINCT FROM new_topics AND OLD.approval_status='approved' THEN
      NEW.approval_status:='draft'; NEW.approved_at:=NULL; NEW.approved_by:=NULL; NEW.approval_source:=NULL;
    END IF;
  END IF;
  NEW.updated_at:=now(); RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS study_plans_lifecycle_topic_change ON public.study_plans;
CREATE TRIGGER study_plans_lifecycle_topic_change BEFORE UPDATE OF items ON public.study_plans
FOR EACH ROW EXECUTE FUNCTION public.lifecycle_study_plan_topic_change();

CREATE OR REPLACE FUNCTION public.approve_student_study_plan(p_study_plan_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.study_plans%ROWTYPE; topic_count integer;
BEGIN
  SELECT * INTO p FROM public.study_plans WHERE id=p_study_plan_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Study Plan not found'; END IF;
  IF NOT (my_role()='Admin' OR (my_role()='Teacher' AND p.teacher_id=my_teacher_id())) THEN RAISE EXCEPTION 'Not authorised to approve this Study Plan'; END IF;
  SELECT count(*) INTO topic_count FROM jsonb_array_elements(COALESCE(p.items,'[]'::jsonb)) i WHERE length(trim(COALESCE(i->>'topic','')))>0;
  IF topic_count=0 THEN RAISE EXCEPTION 'Add at least one topic before approving the Study Plan'; END IF;
  UPDATE public.study_plans SET approval_status='approved',approved_at=now(),approved_by=auth.uid(),approval_source='teacher_or_admin',updated_at=now() WHERE id=p_study_plan_id;
  PERFORM public.lifecycle_log_event(p.teacher_id,p.student_id,p.subject_id,'study_plan_approved','study_plan',p.id,jsonb_build_object('topic_count',topic_count));
  RETURN jsonb_build_object('success',true,'approval_status','approved','topic_count',topic_count);
END;
$$;
GRANT EXECUTE ON FUNCTION public.approve_student_study_plan(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_lesson_plan_ready()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.study_plans%ROWTYPE; ex public.student_lifecycle_exceptions%ROWTYPE;
BEGIN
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
DROP TRIGGER IF EXISTS lesson_plans_ready_guard ON public.lesson_plans;
CREATE TRIGGER lesson_plans_ready_guard BEFORE INSERT OR UPDATE OF status,study_plan_id,student_id,subject_id,teacher_id
ON public.lesson_plans FOR EACH ROW EXECUTE FUNCTION public.guard_lesson_plan_ready();

CREATE OR REPLACE FUNCTION public.lifecycle_exception_audit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    PERFORM public.lifecycle_log_event(NEW.teacher_id,NEW.student_id,NEW.subject_id,'exception_requested','exception',NEW.id,jsonb_build_object('stage',NEW.stage,'reason',NEW.reason));
  ELSIF TG_OP='UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    IF my_role()<>'Admin' AND NEW.status NOT IN ('used','expired') THEN RAISE EXCEPTION 'Only Admin can approve or reject a lifecycle exception'; END IF;
    IF NEW.status IN ('approved','rejected') THEN NEW.approved_by:=auth.uid(); NEW.approved_at:=now(); END IF;
    PERFORM public.lifecycle_log_event(NEW.teacher_id,NEW.student_id,NEW.subject_id,'exception_'||NEW.status,'exception',NEW.id,jsonb_build_object('decision_note',NEW.decision_note));
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS lifecycle_exception_audit_trigger ON public.student_lifecycle_exceptions;
CREATE TRIGGER lifecycle_exception_audit_trigger BEFORE INSERT OR UPDATE OF status ON public.student_lifecycle_exceptions
FOR EACH ROW EXECUTE FUNCTION public.lifecycle_exception_audit();

CREATE OR REPLACE FUNCTION public.lifecycle_lesson_plan_audit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    PERFORM public.lifecycle_log_event(NEW.teacher_id,NEW.student_id,NEW.subject_id,'lesson_plan_created','lesson_plan',NEW.id,jsonb_build_object('status',NEW.status,'topic',NEW.topic_snapshot));
  ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM public.lifecycle_log_event(NEW.teacher_id,NEW.student_id,NEW.subject_id,'lesson_plan_'||NEW.status,'lesson_plan',NEW.id,jsonb_build_object('topic',NEW.topic_snapshot));
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS lesson_plan_audit_trigger ON public.lesson_plans;
CREATE TRIGGER lesson_plan_audit_trigger AFTER INSERT OR UPDATE OF status ON public.lesson_plans
FOR EACH ROW EXECUTE FUNCTION public.lifecycle_lesson_plan_audit();
