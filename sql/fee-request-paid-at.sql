-- Add a database-authoritative timestamp for Pending Fee Requests verification.
-- Only Request -> Payment transitions receive paid_at. Reverting a payment to
-- Request clears it, so the verification window cannot show a pending request as paid.

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS paid_at timestamptz;

CREATE OR REPLACE FUNCTION public.set_subscriptions_paid_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.kind = 'Payment' THEN
    NEW.paid_at := COALESCE(NEW.paid_at, now());
  ELSIF TG_OP = 'UPDATE' AND NEW.kind = 'Payment' AND OLD.kind IS DISTINCT FROM 'Payment' THEN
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
