CREATE TABLE IF NOT EXISTS public.fiscal_action_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_key text NOT NULL REFERENCES public.fiscal_cancellation_audits(case_key) ON DELETE CASCADE,
  marketplace text NOT NULL,
  marketplace_order_id text NOT NULL,
  action text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  justification text,
  request_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  response_payload jsonb,
  error_message text,
  requested_by text,
  processed_by text,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fiscal_action_requests_action_check
    CHECK (action IN ('cancel_original_nfe', 'create_return_nfe', 'send_return_nfe')),
  CONSTRAINT fiscal_action_requests_status_check
    CHECK (status IN ('queued', 'processing', 'dry_run', 'succeeded', 'failed', 'cancelled'))
);

CREATE INDEX IF NOT EXISTS idx_fiscal_action_requests_case_created
  ON public.fiscal_action_requests (case_key, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_fiscal_action_requests_status_created
  ON public.fiscal_action_requests (status, created_at ASC);

ALTER TABLE public.fiscal_action_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_fiscal_action_requests"
  ON public.fiscal_action_requests;

CREATE POLICY "read_fiscal_action_requests"
  ON public.fiscal_action_requests
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "insert_fiscal_action_requests"
  ON public.fiscal_action_requests;

CREATE POLICY "insert_fiscal_action_requests"
  ON public.fiscal_action_requests
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    status = 'queued'
    AND action IN ('cancel_original_nfe', 'create_return_nfe', 'send_return_nfe')
  );

DROP VIEW IF EXISTS public.fiscal_cancellation_audited_orders;

CREATE VIEW public.fiscal_cancellation_audited_orders AS
SELECT
  c.*,
  COALESCE(
    a.decision_status,
    CASE
      WHEN c.within_24h_from_payment THEN 'within_24h_check_original_invoice'
      ELSE 'needs_bling_lookup'
    END
  ) AS decision_status,
  COALESCE(a.bling_lookup_status, 'pending') AS bling_lookup_status,
  COALESCE(a.needs_manual_review, false) AS needs_manual_review,
  COALESCE(a.automation_enabled, false) AS automation_enabled,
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
  latest_action.id AS fiscal_action_request_id,
  latest_action.action AS fiscal_action_request_action,
  latest_action.status AS fiscal_action_request_status,
  latest_action.error_message AS fiscal_action_request_error,
  latest_action.created_at AS fiscal_action_requested_at,
  latest_action.processed_at AS fiscal_action_processed_at,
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
LEFT JOIN public.fiscal_cancellation_audits a
  ON a.case_key = c.case_key
LEFT JOIN LATERAL (
  SELECT r.id, r.action, r.status, r.error_message, r.created_at, r.processed_at
  FROM public.fiscal_action_requests r
  WHERE r.case_key = c.case_key
  ORDER BY r.created_at DESC
  LIMIT 1
) latest_action ON true
WHERE
  c.requires_bling_audit = true
  AND COALESCE(c.fiscal_pre_status, '') NOT IN ('ignored_full', 'ignored_unpaid', 'waiting_return_finalization');

GRANT SELECT ON public.fiscal_cancellation_audited_orders
  TO anon, authenticated, service_role;

GRANT SELECT, INSERT ON public.fiscal_action_requests
  TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
