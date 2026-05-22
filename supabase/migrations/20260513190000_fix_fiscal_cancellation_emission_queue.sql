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
    OR (
      ao.decision_status = 'meli_full_sale_invoice_authorized'
      AND COALESCE(ao.return_invoice_id, '') = ''
    )
  );

GRANT SELECT ON public.fiscal_cancellation_auto_enqueue_queue
  TO anon, authenticated, service_role;

UPDATE public.fiscal_action_requests r
SET
  status = 'cancelled',
  error_message = 'Cancelado automaticamente: caso ainda precisa de auditoria fiscal antes da emissao.',
  response_payload = COALESCE(r.response_payload, '{}'::jsonb) || jsonb_build_object(
    'cancelled_by_migration', true,
    'reason', 'pending_audit_not_emission_ready'
  ),
  processed_at = COALESCE(r.processed_at, now()),
  updated_at = now()
FROM public.fiscal_cancellation_audited_orders ao
WHERE r.case_key = ao.case_key
  AND r.status = 'queued'
  AND r.action = 'create_return_nfe'
  AND ao.decision_status IN (
    'needs_bling_lookup',
    'within_24h_check_original_invoice',
    'bling_rate_limited_recheck_pending'
  );

UPDATE public.fiscal_action_requests r
SET
  status = 'succeeded',
  error_message = NULL,
  response_payload = COALESCE(r.response_payload, '{}'::jsonb) || jsonb_build_object(
    'closed_by_migration', true,
    'reason', 'active_return_invoice_found_after_stale_processing'
  ),
  processed_at = COALESCE(r.processed_at, now()),
  updated_at = now()
FROM public.fiscal_cancellation_audited_orders ao
WHERE r.case_key = ao.case_key
  AND r.status = 'processing'
  AND r.updated_at < now() - interval '30 minutes'
  AND ao.has_active_return_invoice = true;

UPDATE public.fiscal_action_requests r
SET
  status = 'failed',
  error_message = 'Processamento antigo ficou preso; solicite novamente se ainda for elegivel.',
  response_payload = COALESCE(r.response_payload, '{}'::jsonb) || jsonb_build_object(
    'closed_by_migration', true,
    'reason', 'stale_processing_without_active_return_invoice'
  ),
  processed_at = COALESCE(r.processed_at, now()),
  updated_at = now()
FROM public.fiscal_cancellation_audited_orders ao
WHERE r.case_key = ao.case_key
  AND r.status = 'processing'
  AND r.updated_at < now() - interval '30 minutes'
  AND COALESCE(ao.has_active_return_invoice, false) = false;

NOTIFY pgrst, 'reload schema';

COMMIT;
