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
      UPDATE public.lesson_plans SET status='draft',ready_at=NULL,updated_at=now() WHERE study_plan_id=OLD.id AND status='ready';
    END IF;
  END IF;
  NEW.updated_at:=now(); RETURN NEW;
END;
$$;
