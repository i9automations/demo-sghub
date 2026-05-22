CREATE OR REPLACE VIEW public.fiscal_cancellation_audited_orders AS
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
WHERE
  c.requires_bling_audit = true
  AND COALESCE(c.fiscal_pre_status, '') NOT IN ('ignored_full', 'ignored_unpaid', 'waiting_return_finalization');

GRANT SELECT ON public.fiscal_cancellation_audited_orders
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
