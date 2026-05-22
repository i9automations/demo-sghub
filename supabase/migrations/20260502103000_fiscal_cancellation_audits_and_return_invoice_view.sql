CREATE TABLE IF NOT EXISTS public.bling_tokens (
  id text PRIMARY KEY DEFAULT 'default',
  refresh_token text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.bling_tokens
  ADD COLUMN IF NOT EXISTS access_token text,
  ADD COLUMN IF NOT EXISTS token_type text,
  ADD COLUMN IF NOT EXISTS scope text,
  ADD COLUMN IF NOT EXISTS access_token_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS refresh_token_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS raw_json jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.bling_tokens ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.fiscal_cancellation_audits (
  case_key text PRIMARY KEY,
  marketplace text NOT NULL,
  marketplace_order_id text NOT NULL,

  decision_status text NOT NULL DEFAULT 'needs_bling_lookup',
  bling_lookup_status text NOT NULL DEFAULT 'pending',
  needs_manual_review boolean NOT NULL DEFAULT false,
  automation_enabled boolean NOT NULL DEFAULT false,

  bling_contact_id text,
  bling_order_id text,

  original_invoice_id text,
  original_invoice_number text,
  original_invoice_series text,
  original_invoice_key text,
  original_invoice_status text,
  original_invoice_issued_at timestamptz,
  original_invoice_amount numeric(14,2),
  original_invoice_can_cancel boolean,

  return_invoice_id text,
  return_invoice_number text,
  return_invoice_series text,
  return_invoice_key text,
  return_invoice_status text,
  return_invoice_issued_at timestamptz,
  return_invoice_amount numeric(14,2),
  return_nature_operation_id text,
  return_observation text,

  emission_attempts integer NOT NULL DEFAULT 0,
  last_emit_attempt_at timestamptz,
  last_emit_error text,
  last_checked_at timestamptz,
  last_error text,

  bling_lookup_payload jsonb,
  original_invoice_raw jsonb,
  return_invoice_raw jsonb,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fiscal_cancellation_audits_marketplace_order
  ON public.fiscal_cancellation_audits (marketplace, marketplace_order_id);

CREATE INDEX IF NOT EXISTS idx_fiscal_cancellation_audits_decision
  ON public.fiscal_cancellation_audits (decision_status);

CREATE INDEX IF NOT EXISTS idx_fiscal_cancellation_audits_checked
  ON public.fiscal_cancellation_audits (last_checked_at DESC);

CREATE INDEX IF NOT EXISTS idx_fiscal_cancellation_audits_original_invoice_key
  ON public.fiscal_cancellation_audits (original_invoice_key)
  WHERE original_invoice_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_fiscal_cancellation_audits_return_invoice_key
  ON public.fiscal_cancellation_audits (return_invoice_key)
  WHERE return_invoice_key IS NOT NULL;

ALTER TABLE public.fiscal_cancellation_audits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_fiscal_cancellation_audits"
  ON public.fiscal_cancellation_audits;

CREATE POLICY "read_fiscal_cancellation_audits"
  ON public.fiscal_cancellation_audits
  FOR SELECT TO anon, authenticated USING (true);

CREATE TABLE IF NOT EXISTS public.fiscal_action_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_key text REFERENCES public.fiscal_cancellation_audits(case_key) ON DELETE SET NULL,
  marketplace text,
  marketplace_order_id text,
  action text NOT NULL,
  status text NOT NULL,
  request_payload jsonb,
  response_payload jsonb,
  error_message text,
  idempotency_key text UNIQUE,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fiscal_action_logs_case_key
  ON public.fiscal_action_logs (case_key, created_at DESC);

ALTER TABLE public.fiscal_action_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_fiscal_action_logs"
  ON public.fiscal_action_logs;

CREATE POLICY "read_fiscal_action_logs"
  ON public.fiscal_action_logs
  FOR SELECT TO anon, authenticated USING (true);

CREATE OR REPLACE VIEW public.fiscal_cancellation_audited_orders AS
SELECT
  c.*,
  a.decision_status,
  a.bling_lookup_status,
  a.needs_manual_review,
  a.automation_enabled,
  a.bling_contact_id,
  a.bling_order_id,
  a.original_invoice_id,
  a.original_invoice_number,
  a.original_invoice_series,
  a.original_invoice_key,
  a.original_invoice_status,
  a.original_invoice_issued_at,
  a.original_invoice_amount,
  a.original_invoice_can_cancel,
  a.return_invoice_id,
  a.return_invoice_number,
  a.return_invoice_series,
  a.return_invoice_key,
  a.return_invoice_status,
  a.return_invoice_issued_at,
  a.return_invoice_amount,
  a.return_nature_operation_id,
  a.return_observation,
  a.emission_attempts,
  a.last_emit_attempt_at,
  a.last_emit_error,
  a.last_checked_at,
  a.last_error,
  (
    COALESCE(a.return_invoice_id, '') <> ''
    OR COALESCE(a.return_invoice_key, '') <> ''
  ) AS has_return_invoice,
  (
    (
      COALESCE(a.return_invoice_id, '') <> ''
      OR COALESCE(a.return_invoice_key, '') <> ''
    )
    AND lower(COALESCE(a.return_invoice_status, '')) NOT LIKE '%cancel%'
  ) AS has_active_return_invoice
FROM public.fiscal_cancellation_candidates c
JOIN public.fiscal_cancellation_audits a
  ON a.case_key = c.case_key
WHERE
  COALESCE(c.fiscal_pre_status, '') NOT IN ('ignored_full', 'ignored_unpaid')
  AND (
    COALESCE(a.return_invoice_id, '') <> ''
    OR COALESCE(a.return_invoice_key, '') <> ''
  );

GRANT SELECT ON public.fiscal_cancellation_audited_orders
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
