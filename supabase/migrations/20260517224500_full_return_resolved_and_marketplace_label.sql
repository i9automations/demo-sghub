BEGIN;

CREATE OR REPLACE VIEW public.fiscal_cancellation_audited_orders AS
SELECT
  c.case_key,
  c.marketplace,
  CASE
    WHEN c.marketplace = 'ml' AND c.is_full THEN 'Mercado Livre Full'::text
    ELSE c.marketplace_label
  END AS marketplace_label,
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
  CASE
    WHEN c.marketplace = 'ml' AND c.is_full THEN
      COALESCE(c.marketplace_context, '{}'::jsonb) ||
      jsonb_strip_nulls(jsonb_build_object(
        'meli_invoice_lookup_status', mfi.lookup_status,
        'meli_invoice_lookup_http_status', mfi.http_status,
        'meli_invoice_lookup_last_checked_at', mfi.last_checked_at,
        'meli_invoice_lookup_last_error', mfi.last_error,
        'meli_invoice_id', mfi.invoice_id,
        'meli_invoice_number', mfi.invoice_number,
        'meli_invoice_key', mfi.invoice_key,
        'meli_invoice_status', mfi.invoice_status,
        'meli_invoice_source', mfi.invoice_source,
        'meli_invoice_authorization_date', mfi.authorization_date,
        'meli_invoice_status_code', mfi.status_code,
        'meli_invoice_status_description', mfi.status_description,
        'meli_invoice_has_authorized_invoice', mfi.has_authorized_invoice,
        'meli_invoice_has_cancelled_invoice', mfi.has_cancelled_invoice
      ))
    ELSE c.marketplace_context
  END AS marketplace_context,
  ARRAY_REMOVE(
    COALESCE(c.data_quality_flags, ARRAY[]::text[]) ||
    CASE
      WHEN c.marketplace = 'ml' AND c.is_full AND mfi.lookup_status IS NULL
        THEN ARRAY['missing_meli_full_invoice_lookup']::text[]
      WHEN c.marketplace = 'ml' AND c.is_full AND mfi.lookup_status = 'not_found'
        THEN ARRAY['meli_full_invoice_not_found']::text[]
      WHEN c.marketplace = 'ml' AND c.is_full AND mfi.lookup_status = 'error'
        THEN ARRAY['meli_full_invoice_lookup_error']::text[]
      ELSE ARRAY[]::text[]
    END,
    NULL
  ) AS data_quality_flags,
  c.requires_bling_audit,
  CASE
    WHEN c.marketplace = 'ml' AND c.is_full AND COALESCE(mfi_flags.is_devolution, false) AND COALESCE(mfi.has_authorized_invoice, false) THEN 'marketplace_devolution_authorized'
    WHEN c.marketplace = 'ml' AND c.is_full AND COALESCE(audit_flags.has_active_return_invoice, false) THEN 'return_invoice_authorized'
    WHEN c.marketplace = 'ml' AND c.is_full AND mfi.lookup_status IS NULL THEN 'needs_marketplace_invoice_lookup'
    WHEN c.marketplace = 'ml' AND c.is_full AND mfi.lookup_status = 'not_found' THEN 'marketplace_invoice_not_found'
    WHEN c.marketplace = 'ml' AND c.is_full AND mfi.lookup_status = 'error' THEN 'marketplace_invoice_lookup_error'
    WHEN c.marketplace = 'ml' AND c.is_full AND COALESCE(mfi.has_cancelled_invoice, false) THEN 'marketplace_invoice_cancelled'
    WHEN c.marketplace = 'ml' AND c.is_full AND COALESCE(mfi_flags.is_devolution, false) THEN 'marketplace_devolution_issue'
    WHEN c.marketplace = 'ml' AND c.is_full AND COALESCE(mfi.has_authorized_invoice, false) THEN 'marketplace_sale_invoice_authorized'
    WHEN c.marketplace = 'ml' AND c.is_full THEN 'marketplace_invoice_found'
    ELSE c.fiscal_pre_status
  END AS fiscal_pre_status,
  CASE
    WHEN c.marketplace = 'ml' AND c.is_full AND (
      (COALESCE(mfi_flags.is_devolution, false) AND COALESCE(mfi.has_authorized_invoice, false))
      OR COALESCE(audit_flags.has_active_return_invoice, false)
    ) THEN 'resolved'
    WHEN c.marketplace = 'ml' AND c.is_full AND mfi.lookup_status IS NULL THEN 'sync_meli_full_invoice'
    WHEN c.marketplace = 'ml' AND c.is_full AND mfi.lookup_status IN ('not_found', 'error') THEN 'review_meli_full_invoice'
    WHEN c.marketplace = 'ml' AND c.is_full THEN 'monitor_meli_full_invoice'
    ELSE c.recommended_action
  END AS recommended_action,
  c.hours_from_payment_to_event,
  c.within_24h_from_payment,
  CASE
    WHEN c.marketplace = 'ml' AND c.is_full THEN
      CASE
        WHEN COALESCE(mfi_flags.is_devolution, false) AND COALESCE(mfi.has_authorized_invoice, false) THEN 'meli_full_devolution_authorized'
        WHEN COALESCE(audit_flags.has_active_return_invoice, false) THEN 'return_invoice_authorized'
        WHEN mfi.lookup_status IS NULL THEN 'meli_full_invoice_lookup_pending'
        WHEN mfi.lookup_status = 'not_found' THEN 'meli_full_invoice_not_found'
        WHEN mfi.lookup_status = 'error' THEN 'meli_full_invoice_lookup_error'
        WHEN COALESCE(mfi.has_cancelled_invoice, false) THEN 'meli_full_invoice_cancelled'
        WHEN COALESCE(mfi_flags.is_devolution, false) THEN 'meli_full_devolution_issue'
        WHEN COALESCE(mfi.has_authorized_invoice, false) THEN 'meli_full_sale_invoice_authorized'
        WHEN mfi.invoice_id IS NOT NULL THEN 'meli_full_invoice_found'
        ELSE 'meli_full_invoice_lookup_pending'
      END
    ELSE COALESCE(a.decision_status, 'needs_bling_lookup')
  END AS decision_status,
  CASE
    WHEN c.marketplace = 'ml' AND c.is_full THEN COALESCE(mfi.lookup_status, 'pending')
    ELSE COALESCE(a.bling_lookup_status, 'pending')
  END AS bling_lookup_status,
  CASE
    WHEN c.marketplace = 'ml' AND c.is_full THEN
      NOT (
        COALESCE(audit_flags.has_active_return_invoice, false)
        OR COALESCE(mfi.has_cancelled_invoice, false)
        OR (COALESCE(mfi_flags.is_devolution, false) AND COALESCE(mfi.has_authorized_invoice, false))
      )
    ELSE COALESCE(a.needs_manual_review, false)
  END AS needs_manual_review,
  COALESCE(a.automation_enabled, false) AS automation_enabled,
  a.bling_contact_id,
  a.bling_order_id,
  CASE
    WHEN c.marketplace = 'ml' AND c.is_full AND COALESCE(mfi_flags.is_devolution, false) THEN mfi.reference_invoices #>> '{0,id}'
    WHEN c.marketplace = 'ml' AND c.is_full THEN mfi.invoice_id
    ELSE a.original_invoice_id
  END AS original_invoice_id,
  CASE WHEN c.marketplace = 'ml' AND c.is_full AND NOT COALESCE(mfi_flags.is_devolution, false) THEN mfi.invoice_number ELSE a.original_invoice_number END AS original_invoice_number,
  CASE WHEN c.marketplace = 'ml' AND c.is_full THEN NULL::text ELSE a.original_invoice_series END AS original_invoice_series,
  CASE
    WHEN c.marketplace = 'ml' AND c.is_full AND COALESCE(mfi_flags.is_devolution, false) THEN mfi.reference_invoices #>> '{0,invoice_key}'
    WHEN c.marketplace = 'ml' AND c.is_full THEN mfi.invoice_key
    ELSE a.original_invoice_key
  END AS original_invoice_key,
  CASE
    WHEN c.marketplace = 'ml' AND c.is_full THEN COALESCE(mfi.status_description, mfi.invoice_status)
    ELSE a.original_invoice_status
  END AS original_invoice_status,
  CASE WHEN c.marketplace = 'ml' AND c.is_full AND NOT COALESCE(mfi_flags.is_devolution, false) THEN mfi.authorization_date ELSE a.original_invoice_issued_at END AS original_invoice_issued_at,
  CASE WHEN c.marketplace = 'ml' AND c.is_full AND NOT COALESCE(mfi_flags.is_devolution, false) THEN mfi.total_amount ELSE a.original_invoice_amount END AS original_invoice_amount,
  CASE WHEN c.marketplace = 'ml' AND c.is_full THEN false ELSE a.original_invoice_can_cancel END AS original_invoice_can_cancel,
  CASE WHEN c.marketplace = 'ml' AND c.is_full AND COALESCE(mfi_flags.is_devolution, false) THEN mfi.invoice_id ELSE a.return_invoice_id END AS return_invoice_id,
  CASE WHEN c.marketplace = 'ml' AND c.is_full AND COALESCE(mfi_flags.is_devolution, false) THEN mfi.invoice_number ELSE a.return_invoice_number END AS return_invoice_number,
  CASE WHEN c.marketplace = 'ml' AND c.is_full AND COALESCE(mfi_flags.is_devolution, false) THEN NULL::text ELSE a.return_invoice_series END AS return_invoice_series,
  CASE WHEN c.marketplace = 'ml' AND c.is_full AND COALESCE(mfi_flags.is_devolution, false) THEN mfi.invoice_key ELSE a.return_invoice_key END AS return_invoice_key,
  CASE
    WHEN c.marketplace = 'ml' AND c.is_full AND COALESCE(mfi_flags.is_devolution, false) THEN COALESCE(mfi.status_description, mfi.invoice_status)
    ELSE a.return_invoice_status
  END AS return_invoice_status,
  CASE WHEN c.marketplace = 'ml' AND c.is_full AND COALESCE(mfi_flags.is_devolution, false) THEN mfi.authorization_date ELSE a.return_invoice_issued_at END AS return_invoice_issued_at,
  CASE WHEN c.marketplace = 'ml' AND c.is_full AND COALESCE(mfi_flags.is_devolution, false) THEN mfi.total_amount ELSE a.return_invoice_amount END AS return_invoice_amount,
  a.return_nature_operation_id,
  a.return_observation,
  a.emission_attempts,
  a.last_emit_attempt_at,
  a.last_emit_error,
  CASE WHEN c.marketplace = 'ml' AND c.is_full THEN mfi.last_checked_at ELSE a.last_checked_at END AS last_checked_at,
  CASE WHEN c.marketplace = 'ml' AND c.is_full THEN mfi.last_error ELSE a.last_error END AS last_error,
  latest_action.id AS fiscal_action_request_id,
  latest_action.action AS fiscal_action_request_action,
  latest_action.status AS fiscal_action_request_status,
  latest_action.error_message AS fiscal_action_request_error,
  latest_action.created_at AS fiscal_action_requested_at,
  latest_action.processed_at AS fiscal_action_processed_at,
  (
    COALESCE(a.return_invoice_id, '') <> ''
    OR COALESCE(a.return_invoice_key, '') <> ''
    OR (
      c.marketplace = 'ml'
      AND c.is_full
      AND COALESCE(mfi_flags.is_devolution, false)
      AND (COALESCE(mfi.invoice_id, '') <> '' OR COALESCE(mfi.invoice_key, '') <> '')
    )
  ) AS has_return_invoice,
  (
    COALESCE(audit_flags.has_active_return_invoice, false)
    OR (
      c.marketplace = 'ml'
      AND c.is_full
      AND COALESCE(mfi_flags.is_devolution, false)
      AND COALESCE(mfi.has_authorized_invoice, false)
    )
  ) AS has_active_return_invoice
FROM public.fiscal_cancellation_candidates c
LEFT JOIN public.fiscal_cancellation_audits a
  ON a.case_key = c.case_key
LEFT JOIN public.mercadolivre_full_invoice_context mfi
  ON c.marketplace = 'ml'
  AND c.is_full = true
  AND mfi.order_id = c.marketplace_order_id
LEFT JOIN LATERAL (
  SELECT
    (
      (
        COALESCE(a.return_invoice_id, '') <> ''
        OR COALESCE(a.return_invoice_key, '') <> ''
      )
      AND lower(COALESCE(a.return_invoice_status, '')) NOT LIKE '%cancel%'
    ) AS has_active_return_invoice
) audit_flags ON true
LEFT JOIN LATERAL (
  SELECT
    (
      (
        lower(COALESCE(mfi.invoice_raw_json #>> '{attributes,invoice_type}', '')) IN ('devolution', 'sale_return')
        OR lower(COALESCE(mfi.invoice_raw_json #>> '{fiscal_data,transaction_type}', '')) = 'sale_return'
        OR lower(COALESCE(mfi.external_id, mfi.invoice_raw_json #>> '{attributes,external_id}', '')) LIKE '%sale_return%'
        OR lower(COALESCE(mfi.external_id, mfi.invoice_raw_json #>> '{attributes,external_id}', '')) LIKE '%devolution%'
      )
      AND lower(COALESCE(mfi.external_id, mfi.invoice_raw_json #>> '{attributes,external_id}', '')) NOT LIKE '%symbolic_inbound_return%'
    ) AS is_devolution
) mfi_flags ON true
LEFT JOIN LATERAL (
  SELECT r.id, r.action, r.status, r.error_message, r.created_at, r.processed_at
  FROM public.fiscal_action_requests r
  WHERE r.case_key = c.case_key
  ORDER BY r.created_at DESC
  LIMIT 1
) latest_action ON true
WHERE
  (
    c.requires_bling_audit = true
    AND COALESCE(c.fiscal_pre_status, '') NOT IN ('ignored_full', 'ignored_unpaid', 'waiting_return_finalization')
  )
  OR (
    c.marketplace = 'ml'
    AND c.is_full = true
    AND c.is_paid = true
    AND c.case_type IN ('cancelled', 'cancel_pending', 'partial_refund')
  );

GRANT SELECT ON public.fiscal_cancellation_audited_orders
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
