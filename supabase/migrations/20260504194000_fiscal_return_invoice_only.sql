UPDATE public.fiscal_cancellation_audits
SET
  decision_status = 'needs_return_invoice',
  original_invoice_can_cancel = false,
  updated_at = NOW()
WHERE decision_status = 'within_24h_cancel_original';

UPDATE public.fiscal_action_requests
SET
  action = 'create_return_nfe',
  updated_at = NOW()
WHERE action = 'cancel_original_nfe'
  AND status = 'queued';

CREATE OR REPLACE VIEW public.fiscal_cancellation_audited_orders AS
SELECT
  c.case_key,
  c.marketplace,
  c.marketplace_label,
  c.marketplace_order_id,
  c.marketplace_store_id,
  c.marketplace_store_label,
  c.marketplace_status,
  c.marketplace_substatus,
  c.return_status,
  c.return_type,
  c.return_reason,
  c.case_type,
  c.order_created_at,
  c.paid_at,
  c.event_at,
  c.amount,
  COALESCE(
    CASE
      WHEN c.marketplace IN ('ml', 'shopee')
        THEN NULLIF(BTRIM(a.original_invoice_raw #>> '{contato,nome}'), '')
    END,
    CASE
      WHEN c.marketplace IN ('ml', 'shopee')
        THEN NULLIF(BTRIM(a.return_invoice_raw #>> '{contato,nome}'), '')
    END,
    NULLIF(NULLIF(BTRIM(c.customer_name), ''), '-'),
    NULLIF(BTRIM(a.original_invoice_raw #>> '{contato,nome}'), ''),
    NULLIF(BTRIM(a.return_invoice_raw #>> '{contato,nome}'), ''),
    NULLIF(BTRIM(a.original_invoice_raw #>> '{cliente,nome}'), ''),
    NULLIF(BTRIM(a.return_invoice_raw #>> '{cliente,nome}'), '')
  ) AS customer_name,
  c.fulfillment_type,
  c.shipping_type,
  c.shipping_carrier,
  c.is_full,
  c.is_store_fulfilled,
  c.is_paid,
  c.marketplace_context,
  c.data_quality_flags,
  c.requires_bling_audit,
  c.fiscal_pre_status,
  c.recommended_action,
  c.hours_from_payment_to_event,
  c.within_24h_from_payment,
  COALESCE(a.decision_status, 'needs_bling_lookup') AS decision_status,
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

NOTIFY pgrst, 'reload schema';
