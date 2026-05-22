CREATE TABLE IF NOT EXISTS public.sg_coupon_attributions (
  coupon_code text PRIMARY KEY,
  attribution_type text NOT NULL DEFAULT 'sem_vinculo',
  source text NOT NULL DEFAULT 'manual',
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sg_coupon_attributions_type_idx
  ON public.sg_coupon_attributions (attribution_type);

ALTER TABLE public.sg_coupon_attributions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sg_coupon_attributions_select" ON public.sg_coupon_attributions;
CREATE POLICY "sg_coupon_attributions_select"
  ON public.sg_coupon_attributions
  FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "sg_coupon_attributions_insert" ON public.sg_coupon_attributions;
CREATE POLICY "sg_coupon_attributions_insert"
  ON public.sg_coupon_attributions
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "sg_coupon_attributions_update" ON public.sg_coupon_attributions;
CREATE POLICY "sg_coupon_attributions_update"
  ON public.sg_coupon_attributions
  FOR UPDATE
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.set_sg_coupon_attributions_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sg_coupon_attributions_updated_at ON public.sg_coupon_attributions;
CREATE TRIGGER sg_coupon_attributions_updated_at
  BEFORE UPDATE ON public.sg_coupon_attributions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_sg_coupon_attributions_updated_at();

NOTIFY pgrst, 'reload schema';
