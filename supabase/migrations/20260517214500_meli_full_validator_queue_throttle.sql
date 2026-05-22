BEGIN;

CREATE OR REPLACE VIEW public.fiscal_meli_full_return_queue AS
SELECT
  ao.*,
  CASE
    WHEN ao.decision_status = 'meli_full_sale_invoice_authorized' THEN 10
    WHEN ao.decision_status = 'meli_full_invoice_found' THEN 20
    WHEN ao.decision_status = 'meli_full_devolution_issue' THEN 30
    WHEN ao.decision_status = 'meli_full_invoice_lookup_pending' THEN 40
    WHEN ao.decision_status = 'meli_full_invoice_lookup_error' THEN 80
    WHEN ao.decision_status = 'meli_full_invoice_not_found' THEN 90
    ELSE 100
  END AS worker_priority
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
  )
  AND (
    ao.last_checked_at IS NULL
    OR (
      ao.decision_status IN (
        'meli_full_invoice_found',
        'meli_full_invoice_not_found',
        'meli_full_sale_invoice_authorized',
        'meli_full_devolution_issue'
      )
      AND ao.last_checked_at <= now() - interval '6 hours'
    )
    OR (
      ao.decision_status IN (
        'meli_full_invoice_lookup_pending',
        'meli_full_invoice_lookup_error'
      )
      AND ao.last_checked_at <= now() - interval '30 minutes'
    )
  );

GRANT SELECT ON public.fiscal_meli_full_return_queue
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
