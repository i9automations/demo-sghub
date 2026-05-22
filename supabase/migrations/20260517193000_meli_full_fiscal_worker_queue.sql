BEGIN;

CREATE OR REPLACE VIEW public.fiscal_cancellation_auto_enqueue_queue AS
SELECT
  ao.case_key,
  ao.marketplace,
  ao.marketplace_order_id,
  ao.marketplace_status,
  ao.marketplace_substatus,
  ao.case_type,
  ao.decision_status,
  ao.bling_lookup_status,
  ao.needs_manual_review,
  ao.event_at,
  ao.paid_at,
  ao.amount,
  ao.customer_name,
  ao.fulfillment_type,
  ao.shipping_carrier,
  ao.original_invoice_id,
  ao.original_invoice_number,
  ao.original_invoice_series,
  ao.original_invoice_key,
  ao.original_invoice_status,
  ao.original_invoice_issued_at,
  ao.original_invoice_amount,
  ao.return_invoice_id,
  ao.marketplace_context
FROM public.fiscal_cancellation_audited_orders ao
JOIN public.fiscal_cancellation_audits a
  ON a.case_key = ao.case_key
WHERE
  (
    ao.event_at >= '2026-05-01 00:00:00-03'::timestamptz
    OR (
      ao.marketplace = 'tiktok'
      AND ao.event_at >= '2026-03-01 00:00:00-03'::timestamptz
    )
  )
  -- ML Full uses Mercado Livre fiscal documents as the original NF source.
  -- It must not enter the generic Bling-original worker.
  AND NOT (ao.marketplace = 'ml' AND ao.is_full = true)
  AND ao.automation_enabled = true
  AND ao.has_active_return_invoice = false
  AND a.last_checked_at IS NOT NULL
  AND COALESCE(a.original_invoice_id, '') <> ''
  AND ao.decision_status NOT IN (
    'no_original_invoice_do_not_emit',
    'no_payment_do_not_emit',
    'original_invoice_cancelled',
    'return_invoice_authorized',
    'return_invoice_exists',
    'return_invoice_created',
    'return_invoice_recovered_after_error',
    'meli_full_devolution_authorized',
    'meli_full_invoice_authorized',
    'meli_full_invoice_cancelled'
  )
  AND NOT EXISTS (
    SELECT 1
      FROM public.fiscal_action_requests r
     WHERE r.case_key = ao.case_key
       AND r.status IN ('queued', 'processing')
  )
  AND (
    ao.decision_status IN (
      'within_24h_cancel_original',
      'needs_return_invoice',
      'return_invoice_cancelled'
    )
    OR (
      ao.decision_status = 'return_invoice_emit_error'
      AND COALESCE(ao.return_invoice_id, '') = ''
    )
  );

GRANT SELECT ON public.fiscal_cancellation_auto_enqueue_queue
  TO anon, authenticated, service_role;

CREATE OR REPLACE VIEW public.fiscal_meli_full_return_queue AS
SELECT
  ao.*
FROM public.fiscal_cancellation_audited_orders ao
WHERE ao.marketplace = 'ml'
  AND ao.is_full = true
  AND ao.event_at >= '2026-05-01 00:00:00-03'::timestamptz
  AND ao.has_active_return_invoice = false
  AND ao.decision_status IN (
    'meli_full_invoice_lookup_pending',
    'meli_full_invoice_not_found',
    'meli_full_invoice_lookup_error',
    'meli_full_invoice_found',
    'meli_full_sale_invoice_authorized',
    'meli_full_devolution_issue'
  );

GRANT SELECT ON public.fiscal_meli_full_return_queue
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
