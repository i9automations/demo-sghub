-- Phase 2b: Comprehensive TikTok rollups so useTiktokOrders can drop the
-- per-period orders + items + statement transactions fetch and consume a
-- single RPC. The hook keeps its 40+ output fields; all aggregation moves
-- to materialized views refreshed every 15 min.

-- =============================================================================
-- 1. tiktok_daily_orders_agg — all order-level aggregates per sale_date
-- =============================================================================
-- Replaces the old tiktok_daily_agg with a much richer column set. The RPC
-- consumes this and tiktok_daily_statements_agg + sample items + fee rate.

DROP MATERIALIZED VIEW IF EXISTS public.tiktok_daily_sample_items_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.tiktok_daily_statements_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.tiktok_daily_orders_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.tiktok_daily_sku_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.tiktok_daily_units_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.tiktok_daily_agg CASCADE;

CREATE MATERIALIZED VIEW public.tiktok_daily_orders_agg AS
WITH classified AS (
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
    -- Revenue formula matches useTiktokOrders.orderRevenue:
    --   orig - sellerDisc - platformDisc when orig is present, else sub_total
    COALESCE(
      o.original_total_product_price
        - COALESCE(o.seller_discount, 0)
        - COALESCE(o.platform_discount, 0),
      o.sub_total,
      0
    )::numeric AS order_revenue,
    (COALESCE(o.order_type, '') = 'SELLER_FUND_FREE_SAMPLE') AS is_sample,
    (COALESCE(o.status, '') IN ('CANCELLED', 'ON_HOLD')) AS is_cancelled,
    (COALESCE(o.return_status, '') IN (
      'RETURN_OR_REFUND_REQUEST_COMPLETE',
      'RETURN_OR_REFUND_REQUEST_SUCCESS'
    )) AS is_refunded,
    (o.return_status IS NOT NULL
       AND o.return_status <> 'RETURN_OR_REFUND_REQUEST_CANCEL') AS is_return
  FROM public.tiktok_orders o
  WHERE o.paid_time IS NOT NULL
),
financial_shipping AS (
  -- Per-order seller shipping cost from statements (ABS sum).
  SELECT order_id, SUM(ABS(COALESCE(shipping_cost_amount, 0)))::numeric AS shipping_cost
  FROM public.tiktok_statement_transactions
  WHERE type = 'ORDER' AND order_id IS NOT NULL
  GROUP BY order_id
),
orders_with_shipping AS (
  SELECT
    c.*,
    (NOT c.is_sample) AS is_non_sample,
    (NOT c.is_sample AND NOT c.is_cancelled AND NOT c.is_refunded) AS is_in_order_list,
    -- effective seller shipping cost: prefer the financial value when present
    CASE
      WHEN fs.shipping_cost IS NOT NULL THEN fs.shipping_cost
      ELSE COALESCE(c.shipping_fee_seller_discount, 0)
    END AS effective_seller_shipping_cost
  FROM classified c
  LEFT JOIN financial_shipping fs ON fs.order_id = c.id
)
SELECT
  sale_date,
  -- orderList (active sales: not sample, not cancelled, not completed-refund)
  COUNT(*) FILTER (WHERE is_in_order_list)::integer AS order_count,
  ROUND(SUM(order_revenue) FILTER (WHERE is_in_order_list)::numeric, 2) AS revenue,
  ROUND(SUM(COALESCE(shipping_fee, 0)) FILTER (WHERE is_in_order_list)::numeric, 2) AS buyer_shipping_fee,
  ROUND(SUM(COALESCE(platform_discount, 0)) FILTER (WHERE is_in_order_list)::numeric, 2) AS platform_discount,
  ROUND(SUM(COALESCE(shipping_fee_seller_discount, 0)) FILTER (WHERE is_in_order_list)::numeric, 2) AS shipping_cost,
  ROUND(SUM(effective_seller_shipping_cost) FILTER (WHERE is_in_order_list)::numeric, 2) AS seller_shipping_cost,
  ROUND(SUM(COALESCE(sale_fee, 0)) FILTER (WHERE is_in_order_list)::numeric, 2) AS orders_sale_fee,
  -- feeOrders: subset of orderList with sale_fee > 0
  COUNT(*) FILTER (WHERE is_in_order_list AND COALESCE(sale_fee, 0) > 0)::integer AS sale_fee_orders_count,
  ROUND(SUM(order_revenue) FILTER (WHERE is_in_order_list AND COALESCE(sale_fee, 0) > 0)::numeric, 2) AS sale_fee_orders_revenue,
  ROUND(SUM(order_revenue + COALESCE(shipping_fee, 0)) FILTER (WHERE is_in_order_list AND COALESCE(sale_fee, 0) > 0)::numeric, 2) AS sale_fee_orders_base,
  -- GMV uses nonSample (includes cancelled + refunded), TikTok Seller Center semantics
  ROUND(SUM(COALESCE(total_amount, 0)) FILTER (WHERE is_non_sample)::numeric, 2) AS gmv,
  -- Samples
  COUNT(*) FILTER (WHERE is_sample)::integer AS sample_count,
  ROUND(SUM(COALESCE(shipping_fee, 0)) FILTER (WHERE is_sample)::numeric, 2) AS sample_shipping_cost,
  -- Returns (any return_status except CANCEL), non-sample
  COUNT(*) FILTER (WHERE is_non_sample AND is_return)::integer AS return_count,
  ROUND(SUM(order_revenue) FILTER (WHERE is_non_sample AND is_return)::numeric, 2) AS return_revenue,
  ROUND(SUM(COALESCE(shipping_fee_seller_discount, 0)) FILTER (WHERE is_non_sample AND is_return)::numeric, 2) AS return_shipping_cost,
  -- Refunded (completed/success), non-sample
  COUNT(*) FILTER (WHERE is_non_sample AND is_refunded)::integer AS refunded_count,
  ROUND(SUM(order_revenue) FILTER (WHERE is_non_sample AND is_refunded)::numeric, 2) AS refunded_revenue
FROM orders_with_shipping
GROUP BY sale_date;

CREATE UNIQUE INDEX tiktok_daily_orders_agg_sale_date_idx ON public.tiktok_daily_orders_agg (sale_date);

-- =============================================================================
-- 2. tiktok_daily_units_agg — units per date (from line items of orderList)
-- =============================================================================

CREATE MATERIALIZED VIEW public.tiktok_daily_units_agg AS
WITH order_list AS (
  SELECT id, ((paid_time AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date
  FROM public.tiktok_orders
  WHERE paid_time IS NOT NULL
    AND COALESCE(order_type, '') <> 'SELLER_FUND_FREE_SAMPLE'
    AND COALESCE(status, '') NOT IN ('CANCELLED', 'ON_HOLD')
    AND COALESCE(return_status, '') NOT IN (
      'RETURN_OR_REFUND_REQUEST_COMPLETE', 'RETURN_OR_REFUND_REQUEST_SUCCESS'
    )
)
SELECT
  ol.sale_date,
  COALESCE(SUM(li.quantity), 0)::integer AS units_sold
FROM order_list ol
LEFT JOIN public.tiktok_order_line_items li ON li.order_id = ol.id
GROUP BY ol.sale_date;

CREATE UNIQUE INDEX tiktok_daily_units_agg_sale_date_idx ON public.tiktok_daily_units_agg (sale_date);

-- =============================================================================
-- 3. tiktok_daily_sku_agg — per (date × seller_sku) for byDate/bySku (orderList)
-- =============================================================================

CREATE MATERIALIZED VIEW public.tiktok_daily_sku_agg AS
WITH filtered AS (
  SELECT
    id,
    paid_time,
    sub_total,
    COALESCE(
      original_total_product_price - COALESCE(seller_discount, 0),
      sub_total,
      0
    ) AS order_revenue_summary  -- matches existing summary RPC (no platform_disc)
  FROM public.tiktok_orders
  WHERE paid_time IS NOT NULL
    AND COALESCE(order_type, '') <> 'SELLER_FUND_FREE_SAMPLE'
    AND COALESCE(status, '') NOT IN ('CANCELLED', 'ON_HOLD')
    AND COALESCE(return_status, '') NOT IN (
      'RETURN_OR_REFUND_REQUEST_COMPLETE', 'RETURN_OR_REFUND_REQUEST_SUCCESS'
    )
),
items AS (
  SELECT
    ((f.paid_time AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
    li.seller_sku AS sku,
    li.product_name,
    li.quantity,
    li.sale_price,
    f.order_revenue_summary,
    CASE
      WHEN f.sub_total IS NULL OR f.sub_total = 0 THEN 1::numeric
      ELSE f.order_revenue_summary::numeric / f.sub_total::numeric
    END AS factor
  FROM filtered f
  JOIN public.tiktok_order_line_items li ON li.order_id = f.id
  WHERE li.seller_sku IS NOT NULL
)
SELECT
  sale_date,
  sku,
  (ARRAY_AGG(product_name) FILTER (WHERE product_name IS NOT NULL))[1] AS title,
  COALESCE(SUM(quantity), 0)::integer AS qty,
  ROUND(SUM(COALESCE(sale_price, 0) * COALESCE(quantity, 0) * factor)::numeric, 2) AS revenue
FROM items
GROUP BY sale_date, sku;

CREATE UNIQUE INDEX tiktok_daily_sku_agg_date_sku_idx ON public.tiktok_daily_sku_agg (sale_date, sku);
CREATE INDEX tiktok_daily_sku_agg_sku_idx ON public.tiktok_daily_sku_agg (sku);

-- =============================================================================
-- 4. tiktok_daily_statements_agg — financial transactions aggregated per
--    sale_date (using the order's paid_time AT SP for ORDER txns; using the
--    nonSample order's paid_time for adjustment txns).
-- =============================================================================

CREATE MATERIALIZED VIEW public.tiktok_daily_statements_agg AS
WITH non_sample_orders AS (
  SELECT
    id,
    ((paid_time AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
    (COALESCE(status, '') NOT IN ('CANCELLED', 'ON_HOLD')
     AND COALESCE(return_status, '') NOT IN (
       'RETURN_OR_REFUND_REQUEST_COMPLETE', 'RETURN_OR_REFUND_REQUEST_SUCCESS'
     )) AS in_order_list
  FROM public.tiktok_orders
  WHERE paid_time IS NOT NULL
    AND COALESCE(order_type, '') <> 'SELLER_FUND_FREE_SAMPLE'
),
order_txns AS (
  -- ORDER-type txns linked to orderList orders (paid, not cancelled, not refunded)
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
  JOIN non_sample_orders nso ON nso.id = t.order_id AND nso.in_order_list
  WHERE t.type = 'ORDER'
),
adj_txns AS (
  -- Adjustment txns (LOGISTICS_REIMBURSEMENT, PLATFORM_REIMBURSEMENT). Match on
  -- either order_id or adjustment_order_id to any non-sample order's date.
  SELECT
    nso.sale_date,
    t.type,
    COALESCE(t.adjustment_amount, 0)::numeric AS adj_amount
  FROM public.tiktok_statement_transactions t
  JOIN non_sample_orders nso
    ON nso.id = COALESCE(t.order_id, t.adjustment_order_id)
  WHERE t.type <> 'ORDER'
),
order_agg AS (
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
  FROM order_txns
  GROUP BY sale_date
),
adj_agg AS (
  SELECT
    sale_date,
    ROUND(SUM(adj_amount) FILTER (WHERE type = 'LOGISTICS_REIMBURSEMENT')::numeric, 2) AS logistics_reimbursement,
    COUNT(*) FILTER (WHERE type = 'LOGISTICS_REIMBURSEMENT')::integer AS logistics_reimbursement_count,
    ROUND(SUM(adj_amount) FILTER (WHERE type = 'PLATFORM_REIMBURSEMENT')::numeric, 2) AS platform_reimbursement
  FROM adj_txns
  GROUP BY sale_date
),
all_dates AS (
  SELECT sale_date FROM order_agg
  UNION
  SELECT sale_date FROM adj_agg
)
SELECT
  d.sale_date,
  COALESCE(o.taxes_and_fees_total, 0)            AS taxes_and_fees_total,
  COALESCE(o.platform_commission, 0)             AS platform_commission,
  COALESCE(o.affiliate_commission_direct, 0)     AS affiliate_commission_direct,
  COALESCE(o.affiliate_ads_commission, 0)        AS affiliate_ads_commission,
  COALESCE(o.affiliate_partner_commission, 0)    AS affiliate_partner_commission,
  COALESCE(o.referral_fee, 0)                    AS referral_fee,
  COALESCE(o.transaction_fee, 0)                 AS transaction_fee,
  COALESCE(o.financial_return_shipping_cost, 0)  AS financial_return_shipping_cost,
  COALESCE(a.logistics_reimbursement, 0)         AS logistics_reimbursement,
  COALESCE(a.logistics_reimbursement_count, 0)   AS logistics_reimbursement_count,
  COALESCE(a.platform_reimbursement, 0)          AS platform_reimbursement
FROM all_dates d
LEFT JOIN order_agg o ON o.sale_date = d.sale_date
LEFT JOIN adj_agg a   ON a.sale_date = d.sale_date;

CREATE UNIQUE INDEX tiktok_daily_statements_agg_sale_date_idx ON public.tiktok_daily_statements_agg (sale_date);

-- =============================================================================
-- 5. tiktok_daily_sample_items_agg — per (date × seller_sku) for sampleItems[]
-- =============================================================================

CREATE MATERIALIZED VIEW public.tiktok_daily_sample_items_agg AS
WITH sample_orders AS (
  SELECT
    id,
    ((paid_time AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
    sub_total,
    COALESCE(
      original_total_product_price
        - COALESCE(seller_discount, 0)
        - COALESCE(platform_discount, 0),
      sub_total,
      0
    )::numeric AS order_revenue
  FROM public.tiktok_orders
  WHERE paid_time IS NOT NULL
    AND COALESCE(order_type, '') = 'SELLER_FUND_FREE_SAMPLE'
),
items AS (
  SELECT
    so.sale_date,
    COALESCE(li.seller_sku, li.sku_id) AS sku,
    li.product_name,
    li.quantity
  FROM sample_orders so
  JOIN public.tiktok_order_line_items li ON li.order_id = so.id
  WHERE COALESCE(li.seller_sku, li.sku_id) IS NOT NULL
)
SELECT
  sale_date,
  sku,
  (ARRAY_AGG(product_name) FILTER (WHERE product_name IS NOT NULL))[1] AS name,
  SUM(COALESCE(quantity, 1))::integer AS quantity
FROM items
GROUP BY sale_date, sku;

CREATE UNIQUE INDEX tiktok_daily_sample_items_agg_date_sku_idx ON public.tiktok_daily_sample_items_agg (sale_date, sku);

GRANT SELECT ON
  public.tiktok_daily_orders_agg,
  public.tiktok_daily_units_agg,
  public.tiktok_daily_sku_agg,
  public.tiktok_daily_statements_agg,
  public.tiktok_daily_sample_items_agg
TO anon, authenticated, service_role;

-- =============================================================================
-- 6. Update refresh function: drop old tiktok_daily_agg, add new matviews
-- =============================================================================

CREATE OR REPLACE FUNCTION public.refresh_sg_dashboard_rollups()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.ml_daily_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.ml_daily_units_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.ml_daily_sku_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.shopee_daily_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.shopee_daily_units_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.shopee_daily_sku_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_orders_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_units_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_sku_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_statements_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_sample_items_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.sg_cancelled_orders_daily;
END;
$$;

-- =============================================================================
-- 7. Recent fee rate helper (range-independent; last 15 days before p_end_at)
-- =============================================================================
-- Equivalent to fetchRecentFeeEstimate() in useTiktokOrders.ts. Used to
-- estimate extra taxes for orders that don't have sale_fee yet.

CREATE OR REPLACE FUNCTION public.get_tiktok_recent_fee_rate(
  p_end_at timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH stable AS (
    SELECT
      id,
      paid_time,
      COALESCE(sale_fee, 0)::numeric AS fee,
      COALESCE(
        original_total_product_price
          - COALESCE(seller_discount, 0)
          - COALESCE(platform_discount, 0),
        sub_total,
        0
      )::numeric + COALESCE(shipping_fee, 0)::numeric AS fee_base
    FROM public.tiktok_orders
    WHERE paid_time IS NOT NULL
      AND paid_time >= (p_end_at - interval '15 days')
      AND paid_time <= p_end_at
      AND COALESCE(sale_fee, 0) > 0
      AND COALESCE(order_type, '') <> 'SELLER_FUND_FREE_SAMPLE'
      AND status IN ('DELIVERED', 'COMPLETED')
  )
  SELECT jsonb_build_object(
    'rate',
    CASE WHEN COALESCE(SUM(fee_base), 0) > 0
         THEN ROUND((SUM(fee) / SUM(fee_base))::numeric, 6)
         ELSE 0 END,
    'daysUsed',
    COUNT(DISTINCT (paid_time AT TIME ZONE 'America/Sao_Paulo')::date)::integer
  )
  FROM stable;
$$;

GRANT EXECUTE ON FUNCTION public.get_tiktok_recent_fee_rate(timestamptz)
  TO anon, authenticated, service_role;

-- =============================================================================
-- 8. Rewrite get_tiktok_sales_summary to return ALL fields useTiktokOrders needs
-- =============================================================================
-- The shape preserves the existing fields (revenue/orderCount/unitsSold/byDate/
-- bySku) so callers that only want the summary keep working. The new fields are
-- added to the JSON for useTiktokOrders to consume.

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
      (p_end   AT TIME ZONE 'America/Sao_Paulo')::date AS end_d
  ),
  days AS (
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
      COALESCE(s.taxes_and_fees_total, 0)           AS taxes_and_fees_total,
      COALESCE(s.platform_commission, 0)            AS platform_commission,
      COALESCE(s.affiliate_commission_direct, 0)    AS affiliate_commission_direct,
      COALESCE(s.affiliate_ads_commission, 0)       AS affiliate_ads_commission,
      COALESCE(s.affiliate_partner_commission, 0)   AS affiliate_partner_commission,
      COALESCE(s.referral_fee, 0)                   AS referral_fee,
      COALESCE(s.transaction_fee, 0)                AS transaction_fee,
      COALESCE(s.financial_return_shipping_cost, 0) AS financial_return_shipping_cost,
      COALESCE(s.logistics_reimbursement, 0)        AS logistics_reimbursement,
      COALESCE(s.logistics_reimbursement_count, 0)  AS logistics_reimbursement_count,
      COALESCE(s.platform_reimbursement, 0)         AS platform_reimbursement
    FROM public.tiktok_daily_orders_agg o
    LEFT JOIN public.tiktok_daily_units_agg u       ON u.sale_date = o.sale_date
    LEFT JOIN public.tiktok_daily_statements_agg s  ON s.sale_date = o.sale_date
    CROSS JOIN bounds
    WHERE o.sale_date BETWEEN bounds.start_d AND bounds.end_d
  ),
  skus AS (
    SELECT
      sku,
      (ARRAY_AGG(title) FILTER (WHERE title IS NOT NULL))[1] AS title,
      SUM(qty)::integer AS qty,
      ROUND(SUM(revenue)::numeric, 2) AS revenue
    FROM public.tiktok_daily_sku_agg, bounds
    WHERE sale_date BETWEEN bounds.start_d AND bounds.end_d
    GROUP BY sku
  ),
  sample_skus AS (
    SELECT
      sku,
      (ARRAY_AGG(name) FILTER (WHERE name IS NOT NULL))[1] AS name,
      SUM(quantity)::integer AS quantity
    FROM public.tiktok_daily_sample_items_agg, bounds
    WHERE sale_date BETWEEN bounds.start_d AND bounds.end_d
    GROUP BY sku
  ),
  agg AS (
    SELECT
      COALESCE(SUM(revenue), 0)                          AS revenue,
      COALESCE(SUM(order_count), 0)                      AS order_count,
      COALESCE(SUM(units_sold), 0)                       AS units_sold,
      COALESCE(SUM(gmv), 0)                              AS gmv,
      COALESCE(SUM(buyer_shipping_fee), 0)               AS buyer_shipping_fee,
      COALESCE(SUM(platform_discount), 0)                AS platform_discount,
      COALESCE(SUM(shipping_cost), 0)                    AS shipping_cost,
      COALESCE(SUM(seller_shipping_cost), 0)             AS seller_shipping_cost,
      COALESCE(SUM(orders_sale_fee), 0)                  AS orders_sale_fee,
      COALESCE(SUM(sale_fee_orders_count), 0)            AS sale_fee_orders_count,
      COALESCE(SUM(sale_fee_orders_revenue), 0)          AS sale_fee_orders_revenue,
      COALESCE(SUM(sale_fee_orders_base), 0)             AS sale_fee_orders_base,
      COALESCE(SUM(sample_count), 0)                     AS sample_count,
      COALESCE(SUM(sample_shipping_cost), 0)             AS sample_shipping_cost,
      COALESCE(SUM(return_count), 0)                     AS return_count,
      COALESCE(SUM(return_revenue), 0)                   AS return_revenue,
      COALESCE(SUM(return_shipping_cost), 0)             AS return_shipping_cost,
      COALESCE(SUM(refunded_count), 0)                   AS refunded_count,
      COALESCE(SUM(refunded_revenue), 0)                 AS refunded_revenue,
      COALESCE(SUM(taxes_and_fees_total), 0)             AS taxes_and_fees_total,
      COALESCE(SUM(platform_commission), 0)              AS platform_commission,
      COALESCE(SUM(affiliate_commission_direct), 0)      AS affiliate_commission_direct,
      COALESCE(SUM(affiliate_ads_commission), 0)         AS affiliate_ads_commission,
      COALESCE(SUM(affiliate_partner_commission), 0)     AS affiliate_partner_commission,
      COALESCE(SUM(referral_fee), 0)                     AS referral_fee,
      COALESCE(SUM(transaction_fee), 0)                  AS transaction_fee,
      COALESCE(SUM(financial_return_shipping_cost), 0)   AS financial_return_shipping_cost,
      COALESCE(SUM(logistics_reimbursement), 0)          AS logistics_reimbursement,
      COALESCE(SUM(logistics_reimbursement_count), 0)    AS logistics_reimbursement_count,
      COALESCE(SUM(platform_reimbursement), 0)           AS platform_reimbursement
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
    'revenue',                       ROUND(revenue::numeric, 2),
    'orderCount',                    order_count,
    'unitsSold',                     units_sold,
    'gmv',                           ROUND(gmv::numeric, 2),
    'buyerShippingFee',              ROUND(buyer_shipping_fee::numeric, 2),
    'platformDiscount',              ROUND(platform_discount::numeric, 2),
    'shippingCost',                  ROUND(shipping_cost::numeric, 2),
    'sellerShippingCost',            ROUND(seller_shipping_cost::numeric, 2),
    'ordersSaleFee',                 ROUND(orders_sale_fee::numeric, 2),
    'saleFeeOrdersCount',            sale_fee_orders_count,
    'saleFeeOrdersRevenue',          ROUND(sale_fee_orders_revenue::numeric, 2),
    'sampleCount',                   sample_count,
    'sampleShippingCost',            ROUND(sample_shipping_cost::numeric, 2),
    'returnCount',                   return_count,
    'returnRevenue',                 ROUND(return_revenue::numeric, 2),
    'returnShippingCost',            ROUND(return_shipping_cost::numeric, 2),
    'refundedCount',                 refunded_count,
    'refundedRevenue',               ROUND(refunded_revenue::numeric, 2),
    'taxesAndFeesTotal',             ROUND(taxes_and_fees_total::numeric, 2),
    'platformCommission',            ROUND(platform_commission::numeric, 2),
    'affiliateCommissionDirect',     ROUND(affiliate_commission_direct::numeric, 2),
    'affiliateAdsCommission',        ROUND(affiliate_ads_commission::numeric, 2),
    'affiliatePartnerCommission',    ROUND(affiliate_partner_commission::numeric, 2),
    'affiliateCommission',           ROUND((affiliate_commission_direct + affiliate_ads_commission + affiliate_partner_commission)::numeric, 2),
    'referralFee',                   ROUND(referral_fee::numeric, 2),
    'transactionFee',                ROUND(transaction_fee::numeric, 2),
    'serviceFee',                    ROUND(GREATEST(0, taxes_and_fees_total - platform_commission - (affiliate_commission_direct + affiliate_ads_commission + affiliate_partner_commission) - referral_fee - transaction_fee)::numeric, 2),
    'financialReturnShippingCost',   ROUND(financial_return_shipping_cost::numeric, 2),
    'logisticsReimbursement',        ROUND(logistics_reimbursement::numeric, 2),
    'logisticsReimbursementCount',   logistics_reimbursement_count,
    'platformReimbursement',         ROUND(platform_reimbursement::numeric, 2),
    'estimatedFeeRate',              estimated_fee_rate,
    'estimatedFeeRateDaysUsed',      estimated_fee_rate_days_used,
    'estimatedExtraTaxes',           ROUND(estimated_extra_taxes::numeric, 2),
    'actualSaleFeeTotal',            ROUND(actual_sale_fee_total::numeric, 2),
    'taxesAndFeesTotalAdjusted',     ROUND((actual_sale_fee_total + estimated_extra_taxes)::numeric, 2),
    'saleFee',                       ROUND(GREATEST(actual_sale_fee_total + estimated_extra_taxes, orders_sale_fee)::numeric, 2),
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

-- Re-populate the new matviews
SELECT public.refresh_sg_dashboard_rollups();

NOTIFY pgrst, 'reload schema';
