-- Database-backed five-minute verification window for fee settlements.
-- A timestamp is stamped only when a request becomes a payment; reverting the row
-- to Request clears it. Existing payment history is retained.

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS paid_at timestamptz;

CREATE OR REPLACE FUNCTION public.set_subscriptions_paid_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.kind = 'Payment' AND OLD.kind IS DISTINCT FROM 'Payment' THEN
    NEW.paid_at := now();
  ELSIF NEW.kind IS DISTINCT FROM 'Payment' THEN
    NEW.paid_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS subscriptions_set_paid_at ON public.subscriptions;
CREATE TRIGGER subscriptions_set_paid_at
  BEFORE INSERT OR UPDATE ON public.subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_subscriptions_paid_at();

-- One transaction per request: a part-payment is only confirmed if its unpaid
-- remainder is inserted successfully. Any insert error rolls back the payment
-- conversion automatically, leaving the original row as Request.
CREATE OR REPLACE FUNCTION public.settle_fee_request(
  p_request_id uuid,
  p_payment jsonb,
  p_remainder jsonb DEFAULT NULL
)
RETURNS TABLE(id uuid, kind text, paid_at timestamptz)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  updated public.subscriptions%ROWTYPE;
BEGIN
  UPDATE public.subscriptions AS s
  SET
    kind = 'Payment',
    date = COALESCE((p_payment->>'date')::date, s.date),
    payment_reference = CASE WHEN p_payment ? 'payment_reference' THEN NULLIF(p_payment->>'payment_reference', '') ELSE s.payment_reference END,
    payment_remarks = CASE WHEN p_payment ? 'payment_remarks' THEN NULLIF(p_payment->>'payment_remarks', '') ELSE s.payment_remarks END,
    classes = CASE WHEN p_payment ? 'classes' THEN (p_payment->>'classes')::numeric ELSE s.classes END,
    amount_paid = CASE WHEN p_payment ? 'amount_paid' THEN (p_payment->>'amount_paid')::numeric ELSE s.amount_paid END,
    base_amount = CASE WHEN p_payment ? 'base_amount' THEN (p_payment->>'base_amount')::numeric ELSE s.base_amount END,
    discount_percent = CASE WHEN p_payment ? 'discount_percent' THEN (p_payment->>'discount_percent')::numeric ELSE s.discount_percent END,
    discount_basis = CASE WHEN p_payment ? 'discount_basis' THEN NULLIF(p_payment->>'discount_basis', '') ELSE s.discount_basis END,
    discount_classes = CASE WHEN p_payment ? 'discount_classes' THEN (p_payment->>'discount_classes')::numeric ELSE s.discount_classes END,
    discount_group = CASE WHEN p_payment ? 'discount_group' THEN NULLIF(p_payment->>'discount_group', '') ELSE s.discount_group END
  WHERE s.id = p_request_id AND s.kind = 'Request'
  RETURNING s.* INTO updated;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF p_remainder IS NOT NULL THEN
    INSERT INTO public.subscriptions (
      student_id, subject_id, type, classes, amount_paid, date, kind,
      calc_note, request_month, base_amount, discount_percent, discount_basis,
      discount_classes, discount_group
    ) VALUES (
      (p_remainder->>'student_id')::uuid,
      (p_remainder->>'subject_id')::uuid,
      p_remainder->>'type',
      (p_remainder->>'classes')::numeric,
      (p_remainder->>'amount_paid')::numeric,
      (p_remainder->>'date')::date,
      COALESCE(p_remainder->>'kind', 'Request'),
      NULLIF(p_remainder->>'calc_note', ''),
      NULLIF(p_remainder->>'request_month', '')::date,
      NULLIF(p_remainder->>'base_amount', '')::numeric,
      NULLIF(p_remainder->>'discount_percent', '')::numeric,
      NULLIF(p_remainder->>'discount_basis', ''),
      NULLIF(p_remainder->>'discount_classes', '')::numeric,
      NULLIF(p_remainder->>'discount_group', '')
    );
  END IF;

  RETURN QUERY SELECT updated.id, updated.kind, updated.paid_at;
END;
$$;

REVOKE ALL ON FUNCTION public.settle_fee_request(uuid, jsonb, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.settle_fee_request(uuid, jsonb, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.settle_fee_request(uuid, jsonb, jsonb) TO authenticated;
