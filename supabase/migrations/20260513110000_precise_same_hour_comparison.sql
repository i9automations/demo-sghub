-- Keep dashboard/canais comparisons fair when the selected period ends before
-- the end of the day. Full days still use the daily materialized views; only
-- the final partial day is read from raw indexed tables.

CREATE INDEX IF NOT EXISTS idx_sg_ml_orders_paid_date_created
  ON public.mercadolivre_orders (date_created)
  WHERE status = 'paid' AND date_created IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sg_ml_orders_cancelled_date_created
  ON public.mercadolivre_orders (date_created)
  WHERE status = 'cancelled' AND date_created IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sg_ml_order_items_order_id
  ON public.mercadolivre_order_items (order_id);

CREATE INDEX IF NOT EXISTS idx_sg_ns_orders_paid_store_created
  ON public.nuvemshop_orders (store_id, nuvemshop_created_at)
  WHERE payment_status = 'paid' AND nuvemshop_created_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sg_ns_orders_cancelled_store_created
  ON public.nuvemshop_orders (store_id, nuvemshop_created_at)
  WHERE status = 'cancelled'
    AND payment_status IN ('paid', 'refunded')
    AND cancelled_at IS NOT NULL
    AND nuvemshop_created_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sg_ns_order_items_order_store
  ON public.nuvemshop_order_items (order_id, store_id);

CREATE INDEX IF NOT EXISTS idx_sg_shopee_orders_paid_create_time
  ON public.shopee_orders (create_time)
  WHERE order_status IN ('PROCESSED', 'SHIPPED', 'READY_TO_SHIP', 'TO_CONFIRM_RECEIVE', 'COMPLETED')
    AND create_time IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sg_shopee_orders_cancelled_create_time
  ON public.shopee_orders (create_time)
  WHERE order_status IN ('CANCELLED', 'TO_RETURN')
    AND pay_time IS NOT NULL
    AND create_time IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sg_shopee_line_items_order_sn
  ON public.shopee_order_line_items (order_sn);

CREATE OR REPLACE FUNCTION public.get_ml_sales_summary(
  p_start timestamptz,
  p_end timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH bounds AS (
    SELECT
      (p_start AT TIME ZONE 'America/Sao_Paulo')::date AS start_d,
      (p_end   AT TIME ZONE 'America/Sao_Paulo')::date AS end_d,
      ((p_end AT TIME ZONE 'America/Sao_Paulo')::time < time '23:59:59') AS has_partial_end,
      ((p_end AT TIME ZONE 'America/Sao_Paulo')::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AS partial_start_at
  ),
  full_days AS (
    SELECT
      a.sale_date,
      a.order_count,
      a.revenue,
      a.shipping_cost,
      COALESCE(u.units_sold, 0) AS units_sold,
      COALESCE(u.sale_fee, 0) AS sale_fee
    FROM public.ml_daily_agg a
    LEFT JOIN public.ml_daily_units_agg u ON u.sale_date = a.sale_date
    CROSS JOIN bounds b
    WHERE a.sale_date BETWEEN b.start_d AND CASE WHEN b.has_partial_end THEN b.end_d - 1 ELSE b.end_d END
  ),
  partial_orders AS (
    SELECT
      o.id,
      ((o.date_created AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
      COALESCE(o.paid_amount, o.total_amount, 0)::numeric AS revenue,
      COALESCE(o.seller_shipping_cost, 0)::numeric AS shipping_cost
    FROM public.mercadolivre_orders o
    CROSS JOIN bounds b
    WHERE b.has_partial_end
      AND o.status = 'paid'
      AND o.date_created IS NOT NULL
      AND o.date_created >= p_start
      AND o.date_created >= b.partial_start_at
      AND o.date_created <= p_end
  ),
  partial_order_days AS (
    SELECT
      sale_date,
      COUNT(*)::integer AS order_count,
      ROUND(SUM(revenue)::numeric, 2) AS revenue,
      ROUND(SUM(shipping_cost)::numeric, 2) AS shipping_cost
    FROM partial_orders
    GROUP BY sale_date
  ),
  partial_item_days AS (
    SELECT
      po.sale_date,
      COALESCE(SUM(i.quantity) FILTER (WHERE i.sku IS NOT NULL AND i.sku <> ''), 0)::integer AS units_sold,
      ROUND(COALESCE(SUM(i.sale_fee), 0)::numeric, 2) AS sale_fee
    FROM partial_orders po
    LEFT JOIN public.mercadolivre_order_items i ON i.order_id::bigint = po.id
    GROUP BY po.sale_date
  ),
  partial_days AS (
    SELECT
      od.sale_date,
      od.order_count,
      od.revenue,
      od.shipping_cost,
      COALESCE(id.units_sold, 0) AS units_sold,
      COALESCE(id.sale_fee, 0) AS sale_fee
    FROM partial_order_days od
    LEFT JOIN partial_item_days id ON id.sale_date = od.sale_date
  ),
  days AS (
    SELECT * FROM full_days
    UNION ALL
    SELECT * FROM partial_days
  ),
  full_skus AS (
    SELECT sku, title, qty, revenue
    FROM public.ml_daily_sku_agg, bounds b
    WHERE sale_date BETWEEN b.start_d AND CASE WHEN b.has_partial_end THEN b.end_d - 1 ELSE b.end_d END
  ),
  partial_skus AS (
    SELECT
      i.sku,
      MAX(i.title) AS title,
      SUM(i.quantity)::integer AS qty,
      ROUND(SUM(COALESCE(i.total_price, i.unit_price * i.quantity, 0))::numeric, 2) AS revenue
    FROM partial_orders po
    JOIN public.mercadolivre_order_items i ON i.order_id::bigint = po.id
    WHERE i.sku IS NOT NULL
      AND i.sku <> ''
    GROUP BY i.sku
  ),
  skus AS (
    SELECT
      sku,
      MAX(title) AS title,
      SUM(qty)::integer AS qty,
      ROUND(SUM(revenue)::numeric, 2) AS revenue
    FROM (
      SELECT * FROM full_skus
      UNION ALL
      SELECT * FROM partial_skus
    ) s
    GROUP BY sku
  )
  SELECT jsonb_build_object(
    'revenue',      ROUND(COALESCE((SELECT SUM(revenue) FROM days), 0)::numeric, 2),
    'orderCount',   COALESCE((SELECT SUM(order_count) FROM days), 0),
    'unitsSold',    COALESCE((SELECT SUM(units_sold) FROM days), 0),
    'shippingCost', ROUND(COALESCE((SELECT SUM(shipping_cost) FROM days), 0)::numeric, 2),
    'saleFee',      ROUND(COALESCE((SELECT SUM(sale_fee) FROM days), 0)::numeric, 2),
    'byDate', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('date', sale_date::text, 'revenue', revenue) ORDER BY sale_date)
      FROM days
    ), '[]'::jsonb),
    'bySku', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('sku', sku, 'title', title, 'qty', qty, 'revenue', revenue) ORDER BY revenue DESC)
      FROM skus
    ), '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_ml_sales_summary(timestamptz, timestamptz)
  TO anon, authenticated, service_role;

DROP FUNCTION IF EXISTS public.get_ns_sales_summary(timestamptz, timestamptz);

CREATE OR REPLACE FUNCTION public.get_ns_sales_summary(
  p_start timestamptz,
  p_end timestamptz,
  p_store_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH bounds AS (
    SELECT
      (p_start AT TIME ZONE 'America/Sao_Paulo')::date AS start_d,
      (p_end   AT TIME ZONE 'America/Sao_Paulo')::date AS end_d,
      ((p_end AT TIME ZONE 'America/Sao_Paulo')::time < time '23:59:59') AS has_partial_end,
      ((p_end AT TIME ZONE 'America/Sao_Paulo')::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AS partial_start_at,
      p_store_id AS store_id
  ),
  full_days AS (
    SELECT a.sale_date, a.order_count, a.revenue, COALESCE(u.units_sold, 0) AS units_sold
    FROM public.ns_daily_agg a
    LEFT JOIN public.ns_daily_units_agg u
      ON u.sale_date = a.sale_date
      AND u.store_id = a.store_id
    CROSS JOIN bounds b
    WHERE a.sale_date BETWEEN b.start_d AND CASE WHEN b.has_partial_end THEN b.end_d - 1 ELSE b.end_d END
      AND (b.store_id IS NULL OR a.store_id = b.store_id)
  ),
  partial_orders AS (
    SELECT
      o.id,
      ((o.nuvemshop_created_at AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
      COALESCE(o.total, 0)::numeric AS order_total
    FROM public.nuvemshop_orders o
    CROSS JOIN bounds b
    WHERE b.has_partial_end
      AND o.payment_status = 'paid'
      AND o.nuvemshop_created_at IS NOT NULL
      AND o.nuvemshop_created_at >= p_start
      AND o.nuvemshop_created_at >= b.partial_start_at
      AND o.nuvemshop_created_at <= p_end
      AND (b.store_id IS NULL OR o.store_id = b.store_id)
  ),
  partial_items AS (
    SELECT
      po.id AS order_id,
      po.sale_date,
      po.order_total,
      i.sku,
      i.quantity,
      i.total_price,
      i.product_name
    FROM partial_orders po
    JOIN public.nuvemshop_order_items i ON i.order_id = po.id
    CROSS JOIN bounds b
    WHERE b.store_id IS NULL OR i.store_id = b.store_id
  ),
  item_sum_by_order AS (
    SELECT order_id, SUM(COALESCE(total_price, 0))::numeric AS items_sum
    FROM partial_items
    GROUP BY order_id
  ),
  partial_order_days AS (
    SELECT
      po.sale_date,
      COUNT(*)::integer AS order_count,
      ROUND(SUM(po.order_total)::numeric, 2) AS revenue
    FROM partial_orders po
    GROUP BY po.sale_date
  ),
  partial_unit_days AS (
    SELECT
      sale_date,
      COALESCE(SUM(quantity), 0)::integer AS units_sold
    FROM partial_items
    GROUP BY sale_date
  ),
  partial_days AS (
    SELECT
      od.sale_date,
      od.order_count,
      od.revenue,
      COALESCE(ud.units_sold, 0) AS units_sold
    FROM partial_order_days od
    LEFT JOIN partial_unit_days ud ON ud.sale_date = od.sale_date
  ),
  days AS (
    SELECT * FROM full_days
    UNION ALL
    SELECT * FROM partial_days
  ),
  full_skus AS (
    SELECT sku, title, qty, revenue
    FROM public.ns_daily_sku_agg s, bounds b
    WHERE s.sale_date BETWEEN b.start_d AND CASE WHEN b.has_partial_end THEN b.end_d - 1 ELSE b.end_d END
      AND (b.store_id IS NULL OR s.store_id = b.store_id)
  ),
  partial_skus AS (
    SELECT
      pi.sku,
      MAX(pi.product_name) AS title,
      SUM(COALESCE(pi.quantity, 0))::integer AS qty,
      ROUND(SUM(
        CASE
          WHEN COALESCE(iso.items_sum, 0) > 0 AND pi.order_total > 0
          THEN COALESCE(pi.total_price, 0)::numeric * (pi.order_total / iso.items_sum)
          ELSE COALESCE(pi.total_price, 0)::numeric
        END
      )::numeric, 2) AS revenue
    FROM partial_items pi
    LEFT JOIN item_sum_by_order iso ON iso.order_id = pi.order_id
    WHERE pi.sku IS NOT NULL
      AND pi.sku <> ''
    GROUP BY pi.sku
  ),
  skus AS (
    SELECT
      sku,
      MAX(title) AS title,
      SUM(qty)::integer AS qty,
      ROUND(SUM(revenue)::numeric, 2) AS revenue
    FROM (
      SELECT * FROM full_skus
      UNION ALL
      SELECT * FROM partial_skus
    ) s
    GROUP BY sku
  )
  SELECT jsonb_build_object(
    'revenue',    ROUND(COALESCE((SELECT SUM(revenue) FROM days), 0)::numeric, 2),
    'orderCount', COALESCE((SELECT SUM(order_count) FROM days), 0),
    'unitsSold',  COALESCE((SELECT SUM(units_sold) FROM days), 0),
    'byDate', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('date', sale_date::text, 'revenue', revenue) ORDER BY sale_date)
      FROM days
    ), '[]'::jsonb),
    'bySku', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('sku', sku, 'title', title, 'qty', qty, 'revenue', revenue) ORDER BY revenue DESC)
      FROM skus
    ), '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_ns_sales_summary(timestamptz, timestamptz, text)
  TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_shopee_sales_summary(
  p_start timestamptz,
  p_end timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH bounds AS (
    SELECT
      (p_start AT TIME ZONE 'America/Sao_Paulo')::date AS start_d,
      (p_end   AT TIME ZONE 'America/Sao_Paulo')::date AS end_d,
      ((p_end AT TIME ZONE 'America/Sao_Paulo')::time < time '23:59:59') AS has_partial_end,
      ((p_end AT TIME ZONE 'America/Sao_Paulo')::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AS partial_start_at
  ),
  full_days AS (
    SELECT
      a.sale_date,
      a.order_count,
      a.revenue,
      a.shipping_cost,
      COALESCE(u.units_sold, 0) AS units_sold
    FROM public.shopee_daily_agg a
    LEFT JOIN public.shopee_daily_units_agg u ON u.sale_date = a.sale_date
    CROSS JOIN bounds b
    WHERE a.sale_date BETWEEN b.start_d AND CASE WHEN b.has_partial_end THEN b.end_d - 1 ELSE b.end_d END
  ),
  partial_orders AS (
    SELECT
      o.order_sn,
      ((o.create_time AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
      COALESCE(o.total_amount, 0)::numeric AS total_amount,
      COALESCE(o.actual_shipping_fee, 0)::numeric AS shipping_fee
    FROM public.shopee_orders o
    CROSS JOIN bounds b
    WHERE b.has_partial_end
      AND o.order_status IN ('PROCESSED', 'SHIPPED', 'READY_TO_SHIP', 'TO_CONFIRM_RECEIVE', 'COMPLETED')
      AND o.create_time IS NOT NULL
      AND o.create_time >= p_start
      AND o.create_time >= b.partial_start_at
      AND o.create_time <= p_end
  ),
  partial_items AS (
    SELECT
      po.order_sn,
      po.sale_date,
      i.item_sku,
      i.item_name,
      i.quantity,
      i.discounted_price
    FROM partial_orders po
    LEFT JOIN public.shopee_order_line_items i ON i.order_sn = po.order_sn
  ),
  partial_item_totals AS (
    SELECT order_sn, SUM(COALESCE(discounted_price, 0) * COALESCE(quantity, 0))::numeric AS items_total
    FROM partial_items
    GROUP BY order_sn
  ),
  partial_order_days AS (
    SELECT
      po.sale_date,
      COUNT(*)::integer AS order_count,
      ROUND(SUM(LEAST(po.total_amount, COALESCE(pit.items_total, 0)))::numeric, 2) AS revenue,
      ROUND(SUM(po.shipping_fee)::numeric, 2) AS shipping_cost
    FROM partial_orders po
    LEFT JOIN partial_item_totals pit ON pit.order_sn = po.order_sn
    GROUP BY po.sale_date
  ),
  partial_unit_days AS (
    SELECT
      sale_date,
      COALESCE(SUM(quantity) FILTER (WHERE item_sku IS NOT NULL), 0)::integer AS units_sold
    FROM partial_items
    GROUP BY sale_date
  ),
  partial_days AS (
    SELECT
      od.sale_date,
      od.order_count,
      od.revenue,
      od.shipping_cost,
      COALESCE(ud.units_sold, 0) AS units_sold
    FROM partial_order_days od
    LEFT JOIN partial_unit_days ud ON ud.sale_date = od.sale_date
  ),
  days AS (
    SELECT * FROM full_days
    UNION ALL
    SELECT * FROM partial_days
  ),
  full_skus AS (
    SELECT sku, title, qty, revenue
    FROM public.shopee_daily_sku_agg, bounds b
    WHERE sale_date BETWEEN b.start_d AND CASE WHEN b.has_partial_end THEN b.end_d - 1 ELSE b.end_d END
  ),
  partial_skus AS (
    SELECT
      item_sku AS sku,
      MAX(item_name) AS title,
      SUM(quantity)::integer AS qty,
      ROUND(SUM(COALESCE(discounted_price, 0) * COALESCE(quantity, 0))::numeric, 2) AS revenue
    FROM partial_items
    WHERE item_sku IS NOT NULL
    GROUP BY item_sku
  ),
  skus AS (
    SELECT
      sku,
      MAX(title) AS title,
      SUM(qty)::integer AS qty,
      ROUND(SUM(revenue)::numeric, 2) AS revenue
    FROM (
      SELECT * FROM full_skus
      UNION ALL
      SELECT * FROM partial_skus
    ) s
    GROUP BY sku
  )
  SELECT jsonb_build_object(
    'revenue',      ROUND(COALESCE((SELECT SUM(revenue) FROM days), 0)::numeric, 2),
    'orderCount',   COALESCE((SELECT SUM(order_count) FROM days), 0),
    'unitsSold',    COALESCE((SELECT SUM(units_sold) FROM days), 0),
    'shippingCost', ROUND(COALESCE((SELECT SUM(shipping_cost) FROM days), 0)::numeric, 2),
    'byDate', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('date', sale_date::text, 'revenue', revenue) ORDER BY sale_date)
      FROM days
    ), '[]'::jsonb),
    'bySku', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('sku', sku, 'title', title, 'qty', qty, 'revenue', revenue) ORDER BY revenue DESC)
      FROM skus
    ), '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_shopee_sales_summary(timestamptz, timestamptz)
  TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_tiktok_sales_summary(
  p_start timestamptz,
  p_end timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH bounds AS (
    SELECT
      (p_start AT TIME ZONE 'America/Sao_Paulo')::date AS start_d,
      (p_end   AT TIME ZONE 'America/Sao_Paulo')::date AS end_d,
      ((p_end AT TIME ZONE 'America/Sao_Paulo')::time < time '23:59:59') AS has_partial_end,
      ((p_end AT TIME ZONE 'America/Sao_Paulo')::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AS partial_start_at
  ),
  full_days AS (
    SELECT
      o.sale_date,
      o.revenue,
      o.order_count,
      o.gmv,
      o.buyer_shipping_fee,
      o.platform_discount,
      o.shipping_cost,
      o.seller_shipping_cost,
      o.orders_sale_fee,
      o.sale_fee_orders_count,
      o.sale_fee_orders_revenue,
      o.sale_fee_orders_base,
      o.sample_count,
      o.sample_shipping_cost,
      o.return_count,
      o.return_revenue,
      o.return_shipping_cost,
      o.refunded_count,
      o.refunded_revenue,
      COALESCE(u.units_sold, 0) AS units_sold,
      COALESCE(s.taxes_and_fees_total, 0) AS taxes_and_fees_total,
      COALESCE(s.platform_commission, 0) AS platform_commission,
      COALESCE(s.affiliate_commission_direct, 0) AS affiliate_commission_direct,
      COALESCE(s.affiliate_ads_commission, 0) AS affiliate_ads_commission,
      COALESCE(s.affiliate_partner_commission, 0) AS affiliate_partner_commission,
      COALESCE(s.referral_fee, 0) AS referral_fee,
      COALESCE(s.transaction_fee, 0) AS transaction_fee,
      COALESCE(s.financial_return_shipping_cost, 0) AS financial_return_shipping_cost,
      COALESCE(s.logistics_reimbursement, 0) AS logistics_reimbursement,
      COALESCE(s.logistics_reimbursement_count, 0) AS logistics_reimbursement_count,
      COALESCE(s.platform_reimbursement, 0) AS platform_reimbursement
    FROM public.tiktok_daily_orders_agg o
    LEFT JOIN public.tiktok_daily_units_agg u ON u.sale_date = o.sale_date
    LEFT JOIN public.tiktok_daily_statements_agg s ON s.sale_date = o.sale_date
    CROSS JOIN bounds b
    WHERE o.sale_date BETWEEN b.start_d AND CASE WHEN b.has_partial_end THEN b.end_d - 1 ELSE b.end_d END
  ),
  partial_classified AS (
    SELECT
      o.id,
      o.paid_time,
      ((o.paid_time AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
      o.sub_total,
      o.total_amount,
      o.original_total_product_price,
      o.seller_discount,
      o.platform_discount,
      o.shipping_fee,
      o.shipping_fee_seller_discount,
      o.sale_fee,
      o.order_type,
      o.status,
      o.return_status,
      COALESCE(
        o.original_total_product_price - COALESCE(o.seller_discount, 0) - COALESCE(o.platform_discount, 0),
        o.sub_total,
        0
      )::numeric AS order_revenue,
      COALESCE(
        o.original_total_product_price - COALESCE(o.seller_discount, 0),
        o.sub_total,
        0
      )::numeric AS order_revenue_summary,
      (COALESCE(o.order_type, '') = 'SELLER_FUND_FREE_SAMPLE') AS is_sample,
      (COALESCE(o.status, '') IN ('CANCELLED', 'ON_HOLD')) AS is_cancelled,
      (COALESCE(o.return_status, '') IN ('RETURN_OR_REFUND_REQUEST_COMPLETE', 'RETURN_OR_REFUND_REQUEST_SUCCESS')) AS is_refunded,
      (o.return_status IS NOT NULL AND o.return_status <> 'RETURN_OR_REFUND_REQUEST_CANCEL') AS is_return
    FROM public.tiktok_orders o
    CROSS JOIN bounds b
    WHERE b.has_partial_end
      AND o.paid_time IS NOT NULL
      AND o.paid_time >= p_start
      AND o.paid_time >= b.partial_start_at
      AND o.paid_time <= p_end
  ),
  partial_financial_shipping AS (
    SELECT t.order_id, SUM(ABS(COALESCE(t.shipping_cost_amount, 0)))::numeric AS shipping_cost
    FROM public.tiktok_statement_transactions t
    JOIN partial_classified c ON c.id = t.order_id
    WHERE t.type = 'ORDER'
      AND t.order_id IS NOT NULL
    GROUP BY t.order_id
  ),
  partial_orders_with_shipping AS (
    SELECT
      c.*,
      (NOT c.is_sample) AS is_non_sample,
      (NOT c.is_sample AND NOT c.is_cancelled AND NOT c.is_refunded) AS is_in_order_list,
      CASE
        WHEN fs.shipping_cost IS NOT NULL THEN fs.shipping_cost
        ELSE COALESCE(c.shipping_fee_seller_discount, 0)
      END AS effective_seller_shipping_cost
    FROM partial_classified c
    LEFT JOIN partial_financial_shipping fs ON fs.order_id = c.id
  ),
  partial_order_days AS (
    SELECT
      sale_date,
      COUNT(*) FILTER (WHERE is_in_order_list)::integer AS order_count,
      ROUND(SUM(order_revenue) FILTER (WHERE is_in_order_list)::numeric, 2) AS revenue,
      ROUND(SUM(COALESCE(shipping_fee, 0)) FILTER (WHERE is_in_order_list)::numeric, 2) AS buyer_shipping_fee,
      ROUND(SUM(COALESCE(platform_discount, 0)) FILTER (WHERE is_in_order_list)::numeric, 2) AS platform_discount,
      ROUND(SUM(COALESCE(shipping_fee_seller_discount, 0)) FILTER (WHERE is_in_order_list)::numeric, 2) AS shipping_cost,
      ROUND(SUM(effective_seller_shipping_cost) FILTER (WHERE is_in_order_list)::numeric, 2) AS seller_shipping_cost,
      ROUND(SUM(COALESCE(sale_fee, 0)) FILTER (WHERE is_in_order_list)::numeric, 2) AS orders_sale_fee,
      COUNT(*) FILTER (WHERE is_in_order_list AND COALESCE(sale_fee, 0) > 0)::integer AS sale_fee_orders_count,
      ROUND(SUM(order_revenue) FILTER (WHERE is_in_order_list AND COALESCE(sale_fee, 0) > 0)::numeric, 2) AS sale_fee_orders_revenue,
      ROUND(SUM(order_revenue + COALESCE(shipping_fee, 0)) FILTER (WHERE is_in_order_list AND COALESCE(sale_fee, 0) > 0)::numeric, 2) AS sale_fee_orders_base,
      ROUND(SUM(COALESCE(total_amount, 0)) FILTER (WHERE is_non_sample)::numeric, 2) AS gmv,
      COUNT(*) FILTER (WHERE is_sample)::integer AS sample_count,
      ROUND(SUM(COALESCE(shipping_fee, 0)) FILTER (WHERE is_sample)::numeric, 2) AS sample_shipping_cost,
      COUNT(*) FILTER (WHERE is_non_sample AND is_return)::integer AS return_count,
      ROUND(SUM(order_revenue) FILTER (WHERE is_non_sample AND is_return)::numeric, 2) AS return_revenue,
      ROUND(SUM(COALESCE(shipping_fee_seller_discount, 0)) FILTER (WHERE is_non_sample AND is_return)::numeric, 2) AS return_shipping_cost,
      COUNT(*) FILTER (WHERE is_non_sample AND is_refunded)::integer AS refunded_count,
      ROUND(SUM(order_revenue) FILTER (WHERE is_non_sample AND is_refunded)::numeric, 2) AS refunded_revenue
    FROM partial_orders_with_shipping
    GROUP BY sale_date
  ),
  partial_order_list AS (
    SELECT id, sale_date, sub_total, order_revenue_summary
    FROM partial_orders_with_shipping
    WHERE is_in_order_list
  ),
  partial_units_days AS (
    SELECT
      ol.sale_date,
      COALESCE(SUM(li.quantity), 0)::integer AS units_sold
    FROM partial_order_list ol
    LEFT JOIN public.tiktok_order_line_items li ON li.order_id = ol.id
    GROUP BY ol.sale_date
  ),
  partial_non_sample_orders AS (
    SELECT id, sale_date, is_in_order_list
    FROM partial_orders_with_shipping
    WHERE is_non_sample
  ),
  partial_order_txns AS (
    SELECT
      nso.sale_date,
      ABS(COALESCE(t.fee_amount, 0))::numeric AS fee_abs,
      ABS(COALESCE(t.platform_commission_amount, 0))::numeric AS plat_comm,
      ABS(COALESCE(t.affiliate_commission_amount, 0))::numeric AS aff_dir,
      ABS(COALESCE(t.affiliate_ads_commission_amount, 0))::numeric AS aff_ads,
      ABS(COALESCE(t.affiliate_partner_commission_amount, 0))::numeric AS aff_part,
      ABS(COALESCE(t.referral_fee_amount, 0))::numeric AS ref_fee,
      ABS(COALESCE(t.transaction_fee_amount, 0))::numeric AS tx_fee,
      ABS(COALESCE(t.actual_return_shipping_fee_amount, 0))::numeric AS return_ship_fee
    FROM public.tiktok_statement_transactions t
    JOIN partial_non_sample_orders nso ON nso.id = t.order_id AND nso.is_in_order_list
    WHERE t.type = 'ORDER'
  ),
  partial_adj_txns AS (
    SELECT
      nso.sale_date,
      t.type,
      COALESCE(t.adjustment_amount, 0)::numeric AS adj_amount
    FROM public.tiktok_statement_transactions t
    JOIN partial_non_sample_orders nso ON nso.id = COALESCE(t.order_id, t.adjustment_order_id)
    WHERE t.type <> 'ORDER'
  ),
  partial_order_stmt_agg AS (
    SELECT
      sale_date,
      ROUND(SUM(fee_abs)::numeric, 2) AS taxes_and_fees_total,
      ROUND(SUM(plat_comm)::numeric, 2) AS platform_commission,
      ROUND(SUM(aff_dir)::numeric, 2) AS affiliate_commission_direct,
      ROUND(SUM(aff_ads)::numeric, 2) AS affiliate_ads_commission,
      ROUND(SUM(aff_part)::numeric, 2) AS affiliate_partner_commission,
      ROUND(SUM(ref_fee)::numeric, 2) AS referral_fee,
      ROUND(SUM(tx_fee)::numeric, 2) AS transaction_fee,
      ROUND(SUM(return_ship_fee)::numeric, 2) AS financial_return_shipping_cost
    FROM partial_order_txns
    GROUP BY sale_date
  ),
  partial_adj_stmt_agg AS (
    SELECT
      sale_date,
      ROUND(SUM(adj_amount) FILTER (WHERE type = 'LOGISTICS_REIMBURSEMENT')::numeric, 2) AS logistics_reimbursement,
      COUNT(*) FILTER (WHERE type = 'LOGISTICS_REIMBURSEMENT')::integer AS logistics_reimbursement_count,
      ROUND(SUM(adj_amount) FILTER (WHERE type = 'PLATFORM_REIMBURSEMENT')::numeric, 2) AS platform_reimbursement
    FROM partial_adj_txns
    GROUP BY sale_date
  ),
  partial_statements_days AS (
    SELECT
      d.sale_date,
      COALESCE(o.taxes_and_fees_total, 0) AS taxes_and_fees_total,
      COALESCE(o.platform_commission, 0) AS platform_commission,
      COALESCE(o.affiliate_commission_direct, 0) AS affiliate_commission_direct,
      COALESCE(o.affiliate_ads_commission, 0) AS affiliate_ads_commission,
      COALESCE(o.affiliate_partner_commission, 0) AS affiliate_partner_commission,
      COALESCE(o.referral_fee, 0) AS referral_fee,
      COALESCE(o.transaction_fee, 0) AS transaction_fee,
      COALESCE(o.financial_return_shipping_cost, 0) AS financial_return_shipping_cost,
      COALESCE(a.logistics_reimbursement, 0) AS logistics_reimbursement,
      COALESCE(a.logistics_reimbursement_count, 0) AS logistics_reimbursement_count,
      COALESCE(a.platform_reimbursement, 0) AS platform_reimbursement
    FROM (
      SELECT sale_date FROM partial_order_stmt_agg
      UNION
      SELECT sale_date FROM partial_adj_stmt_agg
    ) d
    LEFT JOIN partial_order_stmt_agg o ON o.sale_date = d.sale_date
    LEFT JOIN partial_adj_stmt_agg a ON a.sale_date = d.sale_date
  ),
  partial_days AS (
    SELECT
      o.sale_date,
      o.revenue,
      o.order_count,
      o.gmv,
      o.buyer_shipping_fee,
      o.platform_discount,
      o.shipping_cost,
      o.seller_shipping_cost,
      o.orders_sale_fee,
      o.sale_fee_orders_count,
      o.sale_fee_orders_revenue,
      o.sale_fee_orders_base,
      o.sample_count,
      o.sample_shipping_cost,
      o.return_count,
      o.return_revenue,
      o.return_shipping_cost,
      o.refunded_count,
      o.refunded_revenue,
      COALESCE(u.units_sold, 0) AS units_sold,
      COALESCE(s.taxes_and_fees_total, 0) AS taxes_and_fees_total,
      COALESCE(s.platform_commission, 0) AS platform_commission,
      COALESCE(s.affiliate_commission_direct, 0) AS affiliate_commission_direct,
      COALESCE(s.affiliate_ads_commission, 0) AS affiliate_ads_commission,
      COALESCE(s.affiliate_partner_commission, 0) AS affiliate_partner_commission,
      COALESCE(s.referral_fee, 0) AS referral_fee,
      COALESCE(s.transaction_fee, 0) AS transaction_fee,
      COALESCE(s.financial_return_shipping_cost, 0) AS financial_return_shipping_cost,
      COALESCE(s.logistics_reimbursement, 0) AS logistics_reimbursement,
      COALESCE(s.logistics_reimbursement_count, 0) AS logistics_reimbursement_count,
      COALESCE(s.platform_reimbursement, 0) AS platform_reimbursement
    FROM partial_order_days o
    LEFT JOIN partial_units_days u ON u.sale_date = o.sale_date
    LEFT JOIN partial_statements_days s ON s.sale_date = o.sale_date
  ),
  days AS (
    SELECT * FROM full_days
    UNION ALL
    SELECT * FROM partial_days
  ),
  full_skus AS (
    SELECT sku, title, qty, revenue
    FROM public.tiktok_daily_sku_agg, bounds b
    WHERE sale_date BETWEEN b.start_d AND CASE WHEN b.has_partial_end THEN b.end_d - 1 ELSE b.end_d END
  ),
  partial_skus AS (
    SELECT
      li.seller_sku AS sku,
      (ARRAY_AGG(li.product_name) FILTER (WHERE li.product_name IS NOT NULL))[1] AS title,
      COALESCE(SUM(li.quantity), 0)::integer AS qty,
      ROUND(SUM(
        COALESCE(li.sale_price, 0) *
        COALESCE(li.quantity, 0) *
        CASE
          WHEN ol.sub_total IS NULL OR ol.sub_total = 0 THEN 1::numeric
          ELSE ol.order_revenue_summary::numeric / ol.sub_total::numeric
        END
      )::numeric, 2) AS revenue
    FROM partial_order_list ol
    JOIN public.tiktok_order_line_items li ON li.order_id = ol.id
    WHERE li.seller_sku IS NOT NULL
    GROUP BY li.seller_sku
  ),
  skus AS (
    SELECT
      sku,
      (ARRAY_AGG(title) FILTER (WHERE title IS NOT NULL))[1] AS title,
      SUM(qty)::integer AS qty,
      ROUND(SUM(revenue)::numeric, 2) AS revenue
    FROM (
      SELECT * FROM full_skus
      UNION ALL
      SELECT * FROM partial_skus
    ) s
    GROUP BY sku
  ),
  full_sample_skus AS (
    SELECT sku, name, quantity
    FROM public.tiktok_daily_sample_items_agg, bounds b
    WHERE sale_date BETWEEN b.start_d AND CASE WHEN b.has_partial_end THEN b.end_d - 1 ELSE b.end_d END
  ),
  partial_sample_skus AS (
    SELECT
      COALESCE(li.seller_sku, li.sku_id) AS sku,
      (ARRAY_AGG(li.product_name) FILTER (WHERE li.product_name IS NOT NULL))[1] AS name,
      SUM(COALESCE(li.quantity, 1))::integer AS quantity
    FROM partial_orders_with_shipping so
    JOIN public.tiktok_order_line_items li ON li.order_id = so.id
    WHERE so.is_sample
      AND COALESCE(li.seller_sku, li.sku_id) IS NOT NULL
    GROUP BY COALESCE(li.seller_sku, li.sku_id)
  ),
  sample_skus AS (
    SELECT
      sku,
      (ARRAY_AGG(name) FILTER (WHERE name IS NOT NULL))[1] AS name,
      SUM(quantity)::integer AS quantity
    FROM (
      SELECT * FROM full_sample_skus
      UNION ALL
      SELECT * FROM partial_sample_skus
    ) s
    GROUP BY sku
  ),
  agg AS (
    SELECT
      COALESCE(SUM(revenue), 0) AS revenue,
      COALESCE(SUM(order_count), 0) AS order_count,
      COALESCE(SUM(units_sold), 0) AS units_sold,
      COALESCE(SUM(gmv), 0) AS gmv,
      COALESCE(SUM(buyer_shipping_fee), 0) AS buyer_shipping_fee,
      COALESCE(SUM(platform_discount), 0) AS platform_discount,
      COALESCE(SUM(shipping_cost), 0) AS shipping_cost,
      COALESCE(SUM(seller_shipping_cost), 0) AS seller_shipping_cost,
      COALESCE(SUM(orders_sale_fee), 0) AS orders_sale_fee,
      COALESCE(SUM(sale_fee_orders_count), 0) AS sale_fee_orders_count,
      COALESCE(SUM(sale_fee_orders_revenue), 0) AS sale_fee_orders_revenue,
      COALESCE(SUM(sale_fee_orders_base), 0) AS sale_fee_orders_base,
      COALESCE(SUM(sample_count), 0) AS sample_count,
      COALESCE(SUM(sample_shipping_cost), 0) AS sample_shipping_cost,
      COALESCE(SUM(return_count), 0) AS return_count,
      COALESCE(SUM(return_revenue), 0) AS return_revenue,
      COALESCE(SUM(return_shipping_cost), 0) AS return_shipping_cost,
      COALESCE(SUM(refunded_count), 0) AS refunded_count,
      COALESCE(SUM(refunded_revenue), 0) AS refunded_revenue,
      COALESCE(SUM(taxes_and_fees_total), 0) AS taxes_and_fees_total,
      COALESCE(SUM(platform_commission), 0) AS platform_commission,
      COALESCE(SUM(affiliate_commission_direct), 0) AS affiliate_commission_direct,
      COALESCE(SUM(affiliate_ads_commission), 0) AS affiliate_ads_commission,
      COALESCE(SUM(affiliate_partner_commission), 0) AS affiliate_partner_commission,
      COALESCE(SUM(referral_fee), 0) AS referral_fee,
      COALESCE(SUM(transaction_fee), 0) AS transaction_fee,
      COALESCE(SUM(financial_return_shipping_cost), 0) AS financial_return_shipping_cost,
      COALESCE(SUM(logistics_reimbursement), 0) AS logistics_reimbursement,
      COALESCE(SUM(logistics_reimbursement_count), 0) AS logistics_reimbursement_count,
      COALESCE(SUM(platform_reimbursement), 0) AS platform_reimbursement
    FROM days
  ),
  fee_rate AS (
    SELECT public.get_tiktok_recent_fee_rate(p_end) AS payload
  ),
  computed AS (
    SELECT
      a.*,
      (fr.payload->>'rate')::numeric AS estimated_fee_rate,
      (fr.payload->>'daysUsed')::integer AS estimated_fee_rate_days_used
    FROM agg a, fee_rate fr
  ),
  final AS (
    SELECT
      c.*,
      (c.revenue + c.buyer_shipping_fee) AS fee_base,
      GREATEST(0, (c.revenue + c.buyer_shipping_fee) - c.sale_fee_orders_base) AS missing_fee_base
    FROM computed c
  ),
  final_with_taxes AS (
    SELECT
      f.*,
      GREATEST(f.orders_sale_fee, f.taxes_and_fees_total) AS actual_sale_fee_total,
      CASE
        WHEN f.sale_fee_orders_count < f.order_count
        THEN f.missing_fee_base * f.estimated_fee_rate
        ELSE 0
      END AS estimated_extra_taxes
    FROM final f
  )
  SELECT jsonb_build_object(
    'revenue', ROUND(revenue::numeric, 2),
    'orderCount', order_count,
    'unitsSold', units_sold,
    'gmv', ROUND(gmv::numeric, 2),
    'buyerShippingFee', ROUND(buyer_shipping_fee::numeric, 2),
    'platformDiscount', ROUND(platform_discount::numeric, 2),
    'shippingCost', ROUND(shipping_cost::numeric, 2),
    'sellerShippingCost', ROUND(seller_shipping_cost::numeric, 2),
    'ordersSaleFee', ROUND(orders_sale_fee::numeric, 2),
    'saleFeeOrdersCount', sale_fee_orders_count,
    'saleFeeOrdersRevenue', ROUND(sale_fee_orders_revenue::numeric, 2),
    'sampleCount', sample_count,
    'sampleShippingCost', ROUND(sample_shipping_cost::numeric, 2),
    'returnCount', return_count,
    'returnRevenue', ROUND(return_revenue::numeric, 2),
    'returnShippingCost', ROUND(return_shipping_cost::numeric, 2),
    'refundedCount', refunded_count,
    'refundedRevenue', ROUND(refunded_revenue::numeric, 2),
    'taxesAndFeesTotal', ROUND(taxes_and_fees_total::numeric, 2),
    'platformCommission', ROUND(platform_commission::numeric, 2),
    'affiliateCommissionDirect', ROUND(affiliate_commission_direct::numeric, 2),
    'affiliateAdsCommission', ROUND(affiliate_ads_commission::numeric, 2),
    'affiliatePartnerCommission', ROUND(affiliate_partner_commission::numeric, 2),
    'affiliateCommission', ROUND((affiliate_commission_direct + affiliate_ads_commission + affiliate_partner_commission)::numeric, 2),
    'referralFee', ROUND(referral_fee::numeric, 2),
    'transactionFee', ROUND(transaction_fee::numeric, 2),
    'serviceFee', ROUND(GREATEST(0, taxes_and_fees_total - platform_commission - (affiliate_commission_direct + affiliate_ads_commission + affiliate_partner_commission) - referral_fee - transaction_fee)::numeric, 2),
    'financialReturnShippingCost', ROUND(financial_return_shipping_cost::numeric, 2),
    'logisticsReimbursement', ROUND(logistics_reimbursement::numeric, 2),
    'logisticsReimbursementCount', logistics_reimbursement_count,
    'platformReimbursement', ROUND(platform_reimbursement::numeric, 2),
    'estimatedFeeRate', estimated_fee_rate,
    'estimatedFeeRateDaysUsed', estimated_fee_rate_days_used,
    'estimatedExtraTaxes', ROUND(estimated_extra_taxes::numeric, 2),
    'actualSaleFeeTotal', ROUND(actual_sale_fee_total::numeric, 2),
    'taxesAndFeesTotalAdjusted', ROUND((actual_sale_fee_total + estimated_extra_taxes)::numeric, 2),
    'saleFee', ROUND(GREATEST(actual_sale_fee_total + estimated_extra_taxes, orders_sale_fee)::numeric, 2),
    'byDate', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('date', sale_date::text, 'revenue', revenue) ORDER BY sale_date)
      FROM days
    ), '[]'::jsonb),
    'bySku', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('sku', sku, 'title', title, 'qty', qty, 'revenue', revenue) ORDER BY revenue DESC)
      FROM skus
    ), '[]'::jsonb),
    'sampleItems', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('sku', sku, 'quantity', quantity, 'name', name))
      FROM sample_skus
    ), '[]'::jsonb)
  )
  FROM final_with_taxes;
$$;

GRANT EXECUTE ON FUNCTION public.get_tiktok_sales_summary(timestamptz, timestamptz)
  TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_cancelled_orders_summary(
  p_start timestamptz,
  p_end timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH bounds AS (
    SELECT
      (p_start AT TIME ZONE 'America/Sao_Paulo')::date AS start_d,
      (p_end   AT TIME ZONE 'America/Sao_Paulo')::date AS end_d,
      ((p_end AT TIME ZONE 'America/Sao_Paulo')::time < time '23:59:59') AS has_partial_end,
      ((p_end AT TIME ZONE 'America/Sao_Paulo')::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AS partial_start_at
  ),
  full_rows AS (
    SELECT
      channel,
      SUM(revenue)::numeric AS revenue,
      SUM(orders)::bigint AS orders,
      SUM(tiktok_shipping_cost_lost)::numeric AS tiktok_shipping_cost_lost,
      SUM(tiktok_return_count)::bigint AS tiktok_return_count,
      SUM(tiktok_return_revenue)::numeric AS tiktok_return_revenue
    FROM public.sg_cancelled_orders_daily, bounds b
    WHERE sale_date BETWEEN b.start_d AND CASE WHEN b.has_partial_end THEN b.end_d - 1 ELSE b.end_d END
    GROUP BY channel
  ),
  partial_ml AS (
    SELECT
      'ml'::text AS channel,
      COALESCE(total_amount, 0)::numeric AS revenue,
      FALSE AS is_tiktok_return,
      0::numeric AS shipping_cost_lost
    FROM public.mercadolivre_orders o
    CROSS JOIN bounds b
    WHERE b.has_partial_end
      AND o.status = 'cancelled'
      AND o.date_created IS NOT NULL
      AND o.date_created >= p_start
      AND o.date_created >= b.partial_start_at
      AND o.date_created <= p_end
  ),
  partial_site AS (
    SELECT
      'site'::text AS channel,
      COALESCE(total, 0)::numeric AS revenue,
      FALSE AS is_tiktok_return,
      0::numeric AS shipping_cost_lost
    FROM public.nuvemshop_orders o
    CROSS JOIN bounds b
    WHERE b.has_partial_end
      AND o.status = 'cancelled'
      AND o.payment_status IN ('paid', 'refunded')
      AND o.cancelled_at IS NOT NULL
      AND o.store_id = '1116055'
      AND o.nuvemshop_created_at IS NOT NULL
      AND o.nuvemshop_created_at >= p_start
      AND o.nuvemshop_created_at >= b.partial_start_at
      AND o.nuvemshop_created_at <= p_end
  ),
  partial_atacado AS (
    SELECT
      'atacado'::text AS channel,
      COALESCE(total, 0)::numeric AS revenue,
      FALSE AS is_tiktok_return,
      0::numeric AS shipping_cost_lost
    FROM public.nuvemshop_orders o
    CROSS JOIN bounds b
    WHERE b.has_partial_end
      AND o.status = 'cancelled'
      AND o.payment_status IN ('paid', 'refunded')
      AND o.cancelled_at IS NOT NULL
      AND o.store_id = '4766214'
      AND o.nuvemshop_created_at IS NOT NULL
      AND o.nuvemshop_created_at >= p_start
      AND o.nuvemshop_created_at >= b.partial_start_at
      AND o.nuvemshop_created_at <= p_end
  ),
  partial_shopee AS (
    SELECT
      'shopee'::text AS channel,
      COALESCE(total_amount, 0)::numeric AS revenue,
      FALSE AS is_tiktok_return,
      0::numeric AS shipping_cost_lost
    FROM public.shopee_orders o
    CROSS JOIN bounds b
    WHERE b.has_partial_end
      AND o.order_status IN ('CANCELLED', 'TO_RETURN')
      AND o.pay_time IS NOT NULL
      AND o.create_time IS NOT NULL
      AND o.create_time >= p_start
      AND o.create_time >= b.partial_start_at
      AND o.create_time <= p_end
  ),
  partial_tiktok_combined AS (
    SELECT
      id,
      COALESCE(sub_total, 0)::numeric AS sub_total,
      0::numeric AS shipping_cost_lost,
      FALSE AS is_return,
      1 AS sort_order
    FROM public.tiktok_orders o
    CROSS JOIN bounds b
    WHERE b.has_partial_end
      AND o.status IN ('CANCELLED', 'ON_HOLD')
      AND o.order_type = 'NORMAL'
      AND o.paid_time IS NOT NULL
      AND o.paid_time >= p_start
      AND o.paid_time >= b.partial_start_at
      AND o.paid_time <= p_end
    UNION ALL
    SELECT
      id,
      COALESCE(sub_total, 0)::numeric AS sub_total,
      COALESCE(shipping_fee_seller_discount, 0)::numeric AS shipping_cost_lost,
      TRUE AS is_return,
      2 AS sort_order
    FROM public.tiktok_orders o
    CROSS JOIN bounds b
    WHERE b.has_partial_end
      AND o.return_status IS NOT NULL
      AND o.return_status <> 'RETURN_OR_REFUND_REQUEST_CANCEL'
      AND o.order_type = 'NORMAL'
      AND o.paid_time IS NOT NULL
      AND o.paid_time >= p_start
      AND o.paid_time >= b.partial_start_at
      AND o.paid_time <= p_end
  ),
  partial_tiktok_dedup AS (
    SELECT DISTINCT ON (id) id, sub_total, shipping_cost_lost, is_return
    FROM partial_tiktok_combined
    ORDER BY id, sort_order
  ),
  partial_tiktok AS (
    SELECT
      'tiktok'::text AS channel,
      sub_total AS revenue,
      is_return AS is_tiktok_return,
      shipping_cost_lost
    FROM partial_tiktok_dedup
  ),
  partial_unified AS (
    SELECT * FROM partial_ml
    UNION ALL SELECT * FROM partial_site
    UNION ALL SELECT * FROM partial_atacado
    UNION ALL SELECT * FROM partial_shopee
    UNION ALL SELECT * FROM partial_tiktok
  ),
  partial_rows AS (
    SELECT
      channel,
      COUNT(*)::bigint AS orders,
      ROUND(SUM(revenue)::numeric, 2) AS revenue,
      ROUND(SUM(CASE WHEN is_tiktok_return THEN shipping_cost_lost ELSE 0 END)::numeric, 2) AS tiktok_shipping_cost_lost,
      COUNT(*) FILTER (WHERE is_tiktok_return)::bigint AS tiktok_return_count,
      ROUND(SUM(CASE WHEN is_tiktok_return THEN revenue ELSE 0 END)::numeric, 2) AS tiktok_return_revenue
    FROM partial_unified
    GROUP BY channel
  ),
  per_channel AS (
    SELECT
      channel,
      SUM(revenue)::numeric AS revenue,
      SUM(orders)::bigint AS orders,
      SUM(tiktok_shipping_cost_lost)::numeric AS tiktok_shipping_cost_lost,
      SUM(tiktok_return_count)::bigint AS tiktok_return_count,
      SUM(tiktok_return_revenue)::numeric AS tiktok_return_revenue
    FROM (
      SELECT * FROM full_rows
      UNION ALL
      SELECT channel, revenue, orders, tiktok_shipping_cost_lost, tiktok_return_count, tiktok_return_revenue
      FROM partial_rows
    ) r
    GROUP BY channel
  ),
  totals AS (
    SELECT
      COALESCE(SUM(revenue), 0) AS revenue,
      COALESCE(SUM(orders), 0) AS orders,
      COALESCE(SUM(tiktok_shipping_cost_lost), 0) AS tiktok_shipping_cost_lost,
      COALESCE(SUM(tiktok_return_count), 0) AS tiktok_return_count,
      COALESCE(SUM(tiktok_return_revenue), 0) AS tiktok_return_revenue
    FROM per_channel
  )
  SELECT jsonb_build_object(
    'totalCancelledRevenue', (SELECT revenue FROM totals),
    'totalCancelledOrders', (SELECT orders FROM totals),
    'byChannel', jsonb_build_object(
      'ml', jsonb_build_object('revenue', COALESCE((SELECT revenue FROM per_channel WHERE channel = 'ml'), 0),
                               'orders', COALESCE((SELECT orders FROM per_channel WHERE channel = 'ml'), 0)),
      'site', jsonb_build_object('revenue', COALESCE((SELECT revenue FROM per_channel WHERE channel = 'site'), 0),
                                 'orders', COALESCE((SELECT orders FROM per_channel WHERE channel = 'site'), 0)),
      'atacado', jsonb_build_object('revenue', COALESCE((SELECT revenue FROM per_channel WHERE channel = 'atacado'), 0),
                                    'orders', COALESCE((SELECT orders FROM per_channel WHERE channel = 'atacado'), 0)),
      'shopee', jsonb_build_object('revenue', COALESCE((SELECT revenue FROM per_channel WHERE channel = 'shopee'), 0),
                                   'orders', COALESCE((SELECT orders FROM per_channel WHERE channel = 'shopee'), 0)),
      'tiktok', jsonb_build_object('revenue', COALESCE((SELECT revenue FROM per_channel WHERE channel = 'tiktok'), 0),
                                   'orders', COALESCE((SELECT orders FROM per_channel WHERE channel = 'tiktok'), 0))
    ),
    'tiktokShippingCostLost', (SELECT tiktok_shipping_cost_lost FROM totals),
    'tiktokReturnCount', (SELECT tiktok_return_count FROM totals),
    'tiktokReturnRevenue', (SELECT tiktok_return_revenue FROM totals)
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_cancelled_orders_summary(timestamptz, timestamptz)
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
