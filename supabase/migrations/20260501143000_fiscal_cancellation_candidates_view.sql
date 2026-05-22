CREATE OR REPLACE VIEW public.fiscal_cancellation_candidates AS
WITH
ml_candidates AS (
  SELECT
    'ml:' || o.id::text || ':' || o.status AS case_key,
    'ml'::text AS marketplace,
    'Mercado Livre'::text AS marketplace_label,
    o.id::text AS marketplace_order_id,
    NULL::text AS marketplace_store_id,
    'Mercado Livre'::text AS marketplace_store_label,
    o.status AS marketplace_status,
    o.status_detail AS marketplace_substatus,
    NULL::text AS return_status,
    NULL::text AS return_type,
    NULL::text AS return_reason,
    CASE
      WHEN o.status = 'cancelled' THEN 'cancelled'
      WHEN o.status = 'pending_cancel' THEN 'cancel_pending'
      WHEN o.status = 'partially_refunded' THEN 'partial_refund'
      ELSE 'unknown'
    END::text AS case_type,
    o.date_created AS order_created_at,
    o.date_closed AS paid_at,
    COALESCE(o.last_updated, o.date_closed, o.date_created) AS event_at,
    COALESCE(o.paid_amount, o.total_amount, 0)::numeric AS amount,
    o.buyer_nickname AS customer_name,
    o.shipping_type AS fulfillment_type,
    o.shipping_type,
    NULL::text AS shipping_carrier,
    (o.shipping_type = 'fulfillment') AS is_full,
    (o.shipping_type IS DISTINCT FROM 'fulfillment' AND o.shipping_type IS NOT NULL) AS is_store_fulfilled,
    (o.date_closed IS NOT NULL OR o.paid_amount IS NOT NULL OR o.total_amount > 0) AS is_paid,
    jsonb_strip_nulls(jsonb_build_object(
      'pack_id', o.pack_id,
      'shipment_id', o.shipment_id,
      'shipping_status', o.shipping_status,
      'shipping_substatus', o.shipping_substatus,
      'source', o.source,
      'tags', o.tags
    )) AS marketplace_context,
    ARRAY_REMOVE(ARRAY[
      CASE WHEN o.last_updated IS NULL THEN 'missing_last_updated' END,
      CASE WHEN o.shipping_type IS NULL THEN 'missing_shipping_type' END,
      CASE WHEN o.shipping_type IS NULL AND o.source = 'webhook' THEN 'webhook_needs_logistics_enrichment' END
    ], NULL)::text[] AS data_quality_flags
  FROM public.mercadolivre_orders o
  WHERE o.status IN ('cancelled', 'pending_cancel', 'partially_refunded')
),
shopee_candidates AS (
  SELECT
    'shopee:' || o.order_sn || ':' || o.order_status AS case_key,
    'shopee'::text AS marketplace,
    'Shopee'::text AS marketplace_label,
    o.order_sn AS marketplace_order_id,
    o.shop_id::text AS marketplace_store_id,
    'Shopee ' || o.shop_id::text AS marketplace_store_label,
    o.order_status AS marketplace_status,
    COALESCE(o.cancel_reason, o.buyer_cancel_reason) AS marketplace_substatus,
    NULL::text AS return_status,
    NULL::text AS return_type,
    NULL::text AS return_reason,
    CASE
      WHEN o.order_status = 'CANCELLED' THEN 'cancelled'
      WHEN o.order_status = 'TO_RETURN' THEN 'return_or_refund'
      ELSE 'unknown'
    END::text AS case_type,
    o.create_time AS order_created_at,
    o.pay_time AS paid_at,
    COALESCE(o.update_time, o.create_time) AS event_at,
    COALESCE(o.total_amount, 0)::numeric AS amount,
    o.buyer_username AS customer_name,
    o.fulfillment_flag AS fulfillment_type,
    NULL::text AS shipping_type,
    o.shipping_carrier,
    (o.fulfillment_flag = 'fulfilled_by_shopee' OR o.shipping_carrier = 'Full') AS is_full,
    (o.fulfillment_flag = 'fulfilled_by_local_seller') AS is_store_fulfilled,
    (o.pay_time IS NOT NULL) AS is_paid,
    jsonb_strip_nulls(jsonb_build_object(
      'shop_id', o.shop_id,
      'cancel_by', o.cancel_by,
      'cancel_reason', o.cancel_reason,
      'buyer_cancel_reason', o.buyer_cancel_reason,
      'invoice_access_key', o.invoice_access_key,
      'invoice_number', o.invoice_number,
      'invoice_series_number', o.invoice_series_number,
      'tracking_number', o.tracking_number
    )) AS marketplace_context,
    ARRAY_REMOVE(ARRAY[
      CASE WHEN o.pay_time IS NULL THEN 'unpaid_order' END,
      CASE WHEN o.fulfillment_flag IS NULL THEN 'missing_fulfillment_flag' END
    ], NULL)::text[] AS data_quality_flags
  FROM public.shopee_orders o
  WHERE o.order_status IN ('CANCELLED', 'TO_RETURN')
),
tiktok_order_cases AS (
  SELECT
    'tiktok:' || o.id || ':' || COALESCE(o.return_status, o.status) AS case_key,
    'tiktok'::text AS marketplace,
    'TikTok Shop'::text AS marketplace_label,
    o.id AS marketplace_order_id,
    NULLIF(o.warehouse_id, '') AS marketplace_store_id,
    COALESCE(NULLIF(o.warehouse_id, ''), 'TikTok Shop') AS marketplace_store_label,
    o.status AS marketplace_status,
    o.cancel_reason AS marketplace_substatus,
    o.return_status,
    o.return_type,
    o.return_reason,
    CASE
      WHEN o.status = 'CANCELLED' THEN 'cancelled'
      WHEN o.return_status IN ('RETURN_OR_REFUND_REQUEST_COMPLETE', 'RETURN_OR_REFUND_REQUEST_SUCCESS') THEN 'return_completed'
      WHEN o.return_status IS NOT NULL AND o.return_status <> 'RETURN_OR_REFUND_REQUEST_CANCEL' THEN 'return_pending'
      ELSE 'unknown'
    END::text AS case_type,
    o.create_time AS order_created_at,
    o.paid_time AS paid_at,
    COALESCE(o.cancel_time, o.return_requested_at, o.update_time, o.paid_time, o.create_time) AS event_at,
    COALESCE(o.sub_total, o.total_amount, 0)::numeric AS amount,
    COALESCE(o.cpf_name, o.recipient_name) AS customer_name,
    o.fulfillment_type,
    o.shipping_type,
    o.shipping_provider AS shipping_carrier,
    FALSE AS is_full,
    (o.fulfillment_type = 'FULFILLMENT_BY_SELLER') AS is_store_fulfilled,
    (o.paid_time IS NOT NULL) AS is_paid,
    jsonb_strip_nulls(jsonb_build_object(
      'delivery_type', o.delivery_type,
      'delivery_option_name', o.delivery_option_name,
      'shipping_provider_id', o.shipping_provider_id,
      'tracking_number', o.tracking_number,
      'need_upload_invoice', o.need_upload_invoice,
      'cancellation_initiator', o.cancellation_initiator,
      'return_requested_at', o.return_requested_at
    )) AS marketplace_context,
    ARRAY_REMOVE(ARRAY[
      CASE WHEN o.paid_time IS NULL THEN 'unpaid_order' END,
      CASE WHEN o.return_status IS NOT NULL
        AND o.return_status NOT IN (
          'RETURN_OR_REFUND_REQUEST_COMPLETE',
          'RETURN_OR_REFUND_REQUEST_SUCCESS',
          'RETURN_OR_REFUND_REQUEST_CANCEL'
        )
        THEN 'return_not_finalized' END
    ], NULL)::text[] AS data_quality_flags
  FROM public.tiktok_orders o
  WHERE
    (o.status = 'CANCELLED' AND o.paid_time IS NOT NULL)
    OR (
      o.return_status IS NOT NULL
      AND o.return_status <> 'RETURN_OR_REFUND_REQUEST_CANCEL'
      AND o.paid_time IS NOT NULL
    )
),
tiktok_logistics_reimbursements AS (
  SELECT
    'tiktok:' || COALESCE(t.order_id, t.adjustment_order_id, t.id) || ':logistics_reimbursement:' || t.id AS case_key,
    'tiktok'::text AS marketplace,
    'TikTok Shop'::text AS marketplace_label,
    COALESCE(t.order_id, t.adjustment_order_id, t.id) AS marketplace_order_id,
    NULLIF(o.warehouse_id, '') AS marketplace_store_id,
    COALESCE(NULLIF(o.warehouse_id, ''), 'TikTok Shop') AS marketplace_store_label,
    COALESCE(o.status, 'LOGISTICS_REIMBURSEMENT') AS marketplace_status,
    o.cancel_reason AS marketplace_substatus,
    o.return_status,
    o.return_type,
    COALESCE(o.return_reason, 'LOGISTICS_REIMBURSEMENT') AS return_reason,
    'logistics_reimbursement'::text AS case_type,
    o.create_time AS order_created_at,
    o.paid_time AS paid_at,
    t.statement_time AS event_at,
    COALESCE(o.sub_total, o.total_amount, ABS(t.adjustment_amount), 0)::numeric AS amount,
    COALESCE(o.cpf_name, o.recipient_name) AS customer_name,
    o.fulfillment_type,
    o.shipping_type,
    o.shipping_provider AS shipping_carrier,
    FALSE AS is_full,
    COALESCE(o.fulfillment_type = 'FULFILLMENT_BY_SELLER', TRUE) AS is_store_fulfilled,
    (o.paid_time IS NOT NULL OR t.adjustment_amount IS NOT NULL) AS is_paid,
    jsonb_strip_nulls(jsonb_build_object(
      'transaction_id', t.id,
      'statement_id', t.statement_id,
      'adjustment_amount', t.adjustment_amount,
      'order_id', t.order_id,
      'adjustment_order_id', t.adjustment_order_id,
      'tracking_number', o.tracking_number
    )) AS marketplace_context,
    ARRAY_REMOVE(ARRAY[
      CASE WHEN o.id IS NULL THEN 'missing_tiktok_order_for_reimbursement' END
    ], NULL)::text[] AS data_quality_flags
  FROM public.tiktok_statement_transactions t
  LEFT JOIN public.tiktok_orders o
    ON o.id = COALESCE(t.order_id, t.adjustment_order_id)
  WHERE t.type = 'LOGISTICS_REIMBURSEMENT'
),
all_candidates AS (
  SELECT * FROM ml_candidates
  UNION ALL
  SELECT * FROM shopee_candidates
  UNION ALL
  SELECT * FROM tiktok_order_cases
  UNION ALL
  SELECT * FROM tiktok_logistics_reimbursements
)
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
  c.customer_name,
  c.fulfillment_type,
  c.shipping_type,
  c.shipping_carrier,
  c.is_full,
  c.is_store_fulfilled,
  c.is_paid,
  c.marketplace_context,
  c.data_quality_flags,
  CASE
    WHEN c.is_full THEN FALSE
    WHEN NOT c.is_paid THEN FALSE
    WHEN c.case_type = 'return_pending' THEN FALSE
    WHEN c.marketplace = 'ml' AND 'missing_shipping_type' = ANY(c.data_quality_flags) THEN FALSE
    ELSE TRUE
  END AS requires_bling_audit,
  CASE
    WHEN c.is_full THEN 'ignored_full'
    WHEN NOT c.is_paid THEN 'ignored_unpaid'
    WHEN c.case_type = 'return_pending' THEN 'waiting_return_finalization'
    WHEN c.marketplace = 'ml' AND 'missing_shipping_type' = ANY(c.data_quality_flags) THEN 'needs_marketplace_enrichment'
    ELSE 'pending_bling_audit'
  END::text AS fiscal_pre_status,
  CASE
    WHEN c.is_full THEN 'ignore'
    WHEN NOT c.is_paid THEN 'ignore'
    WHEN c.case_type = 'return_pending' THEN 'monitor'
    WHEN c.marketplace = 'ml' AND 'missing_shipping_type' = ANY(c.data_quality_flags) THEN 'enrich_marketplace_data'
    ELSE 'audit_bling'
  END::text AS recommended_action,
  CASE
    WHEN c.paid_at IS NULL OR c.event_at IS NULL THEN NULL::numeric
    ELSE ROUND((EXTRACT(EPOCH FROM (c.event_at - c.paid_at)) / 3600.0)::numeric, 2)
  END AS hours_from_payment_to_event,
  CASE
    WHEN c.paid_at IS NULL OR c.event_at IS NULL THEN NULL::boolean
    ELSE c.event_at <= c.paid_at + INTERVAL '24 hours'
  END AS within_24h_from_payment
FROM all_candidates c;

GRANT SELECT ON public.fiscal_cancellation_candidates
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
