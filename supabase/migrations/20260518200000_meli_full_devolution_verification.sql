-- Track per-audit verification that the Meli API has been asked directly
-- whether a devolution invoice exists for the order. Without this trail there
-- is no auditable proof that SG didn't double-emit a return NF that Meli had
-- already issued. The Bling auto-emission path will only fire on audits whose
-- meli_full_devolution_verified_at is set AND the verification found no
-- devolution.

ALTER TABLE public.fiscal_cancellation_audits
  ADD COLUMN IF NOT EXISTS meli_full_devolution_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS meli_full_devolution_check_payload jsonb;

CREATE INDEX IF NOT EXISTS idx_fiscal_audits_full_unverified
  ON public.fiscal_cancellation_audits (marketplace_order_id)
  WHERE meli_full_devolution_verified_at IS NULL;

NOTIFY pgrst, 'reload schema';
