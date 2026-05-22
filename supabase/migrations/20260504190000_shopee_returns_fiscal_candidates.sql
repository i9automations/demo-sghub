CREATE TABLE IF NOT EXISTS public.shopee_returns (
  return_sn TEXT PRIMARY KEY,
  order_sn TEXT NOT NULL,
  shop_id BIGINT,
  status TEXT,
  reason TEXT,
  text_reason TEXT,
  reassessed_request_reason TEXT,
  refund_amount NUMERIC,
  currency TEXT,
  create_time TIMESTAMPTZ,
  update_time TIMESTAMPTZ,
  due_date TIMESTAMPTZ,
  tracking_number TEXT,
  needs_logistics BOOLEAN,
  amount_before_discount NUMERIC,
  buyer_username TEXT,
  buyer_email_mask TEXT,
  buyer_portrait TEXT,
  return_ship_due_date TIMESTAMPTZ,
  return_seller_due_date TIMESTAMPTZ,
  negotiation_status TEXT,
  seller_proof_status TEXT,
  seller_compensation_status TEXT,
  return_refund_type TEXT,
  return_solution INTEGER,
  return_refund_request_type INTEGER,
  validation_type TEXT,
  is_seller_arrange BOOLEAN,
  is_shipping_proof_mandatory BOOLEAN,
  is_arrived_at_warehouse INTEGER,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shopee_returns_order_sn
  ON public.shopee_returns(order_sn);
CREATE INDEX IF NOT EXISTS idx_shopee_returns_status
  ON public.shopee_returns(status);
CREATE INDEX IF NOT EXISTS idx_shopee_returns_create_time
  ON public.shopee_returns(create_time DESC);
CREATE INDEX IF NOT EXISTS idx_shopee_returns_update_time
  ON public.shopee_returns(update_time DESC);

CREATE TABLE IF NOT EXISTS public.shopee_return_items (
  return_sn TEXT NOT NULL REFERENCES public.shopee_returns(return_sn) ON DELETE CASCADE,
  order_sn TEXT NOT NULL,
  item_id BIGINT NOT NULL,
  model_id BIGINT NOT NULL DEFAULT 0,
  item_name TEXT,
  item_sku TEXT,
  variation_sku TEXT,
  amount INTEGER,
  item_price NUMERIC,
  refund_amount NUMERIC,
  image_url TEXT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (return_sn, item_id, model_id)
);

CREATE INDEX IF NOT EXISTS idx_shopee_return_items_order_sn
  ON public.shopee_return_items(order_sn);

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
    AND NOT EXISTS (
      SELECT 1
      FROM public.shopee_returns r
      WHERE r.order_sn = o.order_sn
        AND COALESCE(r.status, '') <> 'CANCELLED'
    )
),
shopee_return_candidates AS (
  SELECT
    'shopee:' || r.order_sn || ':return:' || r.return_sn AS case_key,
    'shopee'::text AS marketplace,
    'Shopee'::text AS marketplace_label,
    r.order_sn AS marketplace_order_id,
    COALESCE(o.shop_id::text, r.shop_id::text) AS marketplace_store_id,
    'Shopee ' || COALESCE(o.shop_id::text, r.shop_id::text, '') AS marketplace_store_label,
    COALESCE(o.order_status, 'RETURN_REFUND') AS marketplace_status,
    COALESCE(NULLIF(r.text_reason, ''), r.reason) AS marketplace_substatus,
    r.status AS return_status,
    r.return_refund_type AS return_type,
    COALESCE(NULLIF(r.text_reason, ''), r.reason) AS return_reason,
    'return_or_refund'::text AS case_type,
    o.create_time AS order_created_at,
    o.pay_time AS paid_at,
    COALESCE(r.update_time, r.create_time, o.update_time, o.create_time) AS event_at,
    COALESCE(r.refund_amount, o.total_amount, 0)::numeric AS amount,
    COALESCE(r.buyer_username, o.buyer_username) AS customer_name,
    o.fulfillment_flag AS fulfillment_type,
    NULL::text AS shipping_type,
    o.shipping_carrier,
    COALESCE(o.fulfillment_flag = 'fulfilled_by_shopee' OR o.shipping_carrier = 'Full', false) AS is_full,
    COALESCE(o.fulfillment_flag = 'fulfilled_by_local_seller', true) AS is_store_fulfilled,
    (o.pay_time IS NOT NULL OR COALESCE(r.refund_amount, 0) > 0) AS is_paid,
    jsonb_strip_nulls(jsonb_build_object(
      'shop_id', COALESCE(o.shop_id, r.shop_id),
      'return_sn', r.return_sn,
      'return_status', r.status,
      'return_reason', r.reason,
      'return_text_reason', r.text_reason,
      'refund_amount', r.refund_amount,
      'return_refund_type', r.return_refund_type,
      'return_solution', r.return_solution,
      'return_tracking_number', r.tracking_number,
      'needs_logistics', r.needs_logistics,
      'seller_proof_status', r.seller_proof_status,
      'seller_compensation_status', r.seller_compensation_status,
      'invoice_access_key', o.invoice_access_key,
      'invoice_number', o.invoice_number,
      'invoice_series_number', o.invoice_series_number,
      'tracking_number', o.tracking_number
    )) AS marketplace_context,
    ARRAY_REMOVE(ARRAY[
      'shopee_return_refund',
      CASE WHEN o.order_sn IS NULL THEN 'missing_shopee_order_for_return' END,
      CASE WHEN o.pay_time IS NULL AND COALESCE(r.refund_amount, 0) <= 0 THEN 'unpaid_order' END,
      CASE WHEN o.order_sn IS NOT NULL AND o.fulfillment_flag IS NULL THEN 'missing_fulfillment_flag' END
    ], NULL)::text[] AS data_quality_flags
  FROM public.shopee_returns r
  LEFT JOIN public.shopee_orders o
    ON o.order_sn = r.order_sn
  WHERE COALESCE(r.status, '') <> 'CANCELLED'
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
  SELECT * FROM shopee_return_candidates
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
