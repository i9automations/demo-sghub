-- Auto-enqueue Meli Full silent losses (sale_invoice_authorized + not paid)
-- so the existing fiscal-cancellations-actions worker can emit NF de entrada
-- to zero out ICMS/PIS/COFINS on revenue Saint Germain never received.
--
-- Backstory:
-- For Meli Full orders that get cancelled via mediation after delivery, the
-- buyer is refunded but SG never sees the payment (paid_amount = 0). The
-- decision_status lands on 'meli_full_sale_invoice_authorized' ("Full
-- fiscal OK") and the previous auto-enqueue view explicitly blocked all
-- ml+full rows, leaving these cases stuck in Resolvido while SG carries the
-- tax burden on phantom revenue.
--
-- The worker (fiscal-cancellations-actions) already overrides
-- meli_full_sale_invoice_authorized -> needs_return_invoice when
-- original_invoice_id is set (see FORCE_EMISSION_OVERRIDE_STATUSES).
-- We just need to surface those cases in the queue with paid_amount = 0
-- so paid Full orders aren't accidentally double-deducted.
--
-- Step 1: drop and recreate the view with the new whitelist branch.

-- IMPORTANT: ao.is_paid means "buyer paid the marketplace" (true even when
-- the marketplace withholds payout from the seller). We need
-- mercadolivre_orders.paid_amount to distinguish "Meli kept the money" from
-- "SG was paid out" — the silent-loss cases have paid_amount = 0.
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
JOIN public.fiscal_cancellation_audits a ON a.case_key = ao.case_key
LEFT JOIN public.mercadolivre_orders mlo ON mlo.id::text = ao.marketplace_order_id
WHERE (
        ao.event_at >= '2026-05-01 00:00:00-03'::timestamptz
        OR (ao.marketplace = 'tiktok' AND ao.event_at >= '2026-03-01 00:00:00-03'::timestamptz)
        OR (ao.marketplace = 'ml' AND ao.is_full = true)  -- backlog of Meli Full losses
      )
  AND ao.automation_enabled = true
  AND ao.has_active_return_invoice = false
  AND a.last_checked_at IS NOT NULL
  AND COALESCE(a.original_invoice_id, '') <> ''
  AND ao.decision_status <> ALL (ARRAY[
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
      ])
  AND NOT EXISTS (
    SELECT 1
    FROM public.fiscal_action_requests r
    WHERE r.case_key = ao.case_key
      AND r.status = ANY (ARRAY['queued', 'processing'])
  )
  AND (
    ao.decision_status = ANY (ARRAY[
      'within_24h_cancel_original',
      'needs_return_invoice',
      'return_invoice_cancelled'
    ])
    OR (ao.decision_status = 'return_invoice_emit_error' AND COALESCE(ao.return_invoice_id, '') = '')
    -- Meli Full silent loss: SG entregou, Meli reteve o repasse, sem NF de devolucao.
    -- Worker auto-converts via FORCE_EMISSION_OVERRIDE_STATUSES.
    OR (ao.decision_status = 'meli_full_sale_invoice_authorized'
        AND ao.marketplace = 'ml'
        AND ao.is_full = true
        AND COALESCE(mlo.paid_amount, 0) = 0)
  );

-- Step 2: backfill automation_enabled = true on the existing Meli Full losses
-- so they actually surface in the new queue branch.
UPDATE public.fiscal_cancellation_audits a
SET automation_enabled = true
FROM public.fiscal_cancellation_audited_orders ao
WHERE a.case_key = ao.case_key
  AND ao.marketplace = 'ml'
  AND ao.is_full = true
  AND ao.is_paid = false
  AND ao.decision_status = 'meli_full_sale_invoice_authorized'
  AND ao.has_active_return_invoice = false
  AND COALESCE(a.automation_enabled, false) = false;

NOTIFY pgrst, 'reload schema';
