-- Align Mercado Livre revenue with the seller sale basis shown in ML/MP.
--
-- mercadolivre_orders.coupon_amount contains every coupon visible on the order,
-- including discounts funded by Mercado Livre. Account Money COUPON_AMOUNT is
-- the seller-funded discount that actually reduces the settlement. Dashboard
-- revenue must subtract only that seller-funded coupon; otherwise margin is
-- overstated and the finance view appears to charge an extra deduction.

CREATE OR REPLACE VIEW public.ml_order_seller_coupon_summary AS
WITH account_money_deduped AS (
  SELECT *
  FROM (
    SELECT
      m.*,
      ROW_NUMBER() OVER (
        PARTITION BY
          COALESCE(m.source_id, ''),
          COALESCE(m.order_id, ''),
          COALESCE(m.external_reference, ''),
          COALESCE(m.transaction_type, ''),
          COALESCE(m.raw_row->>'TRANSACTION_DATE', ''),
          COALESCE(m.raw_row->>'SETTLEMENT_DATE', ''),
          COALESCE(m.transaction_amount::text, ''),
          COALESCE(m.settlement_net_amount::text, ''),
          COALESCE(m.real_amount::text, '')
        ORDER BY m.synced_at DESC, m.report_id DESC, m.id DESC
      ) AS dedupe_rank
    FROM public.mercadopago_account_money_movements m
    WHERE COALESCE(m.order_id, m.external_reference) IS NOT NULL
      AND (m.transaction_type IS NULL OR m.transaction_type = 'SETTLEMENT')
  ) ranked
  WHERE dedupe_rank = 1
)
SELECT
  COALESCE(order_id, external_reference) AS order_id,
  ROUND(ABS(COALESCE(SUM(coupon_amount), 0))::numeric, 2) AS seller_coupon_amount
FROM account_money_deduped
GROUP BY COALESCE(order_id, external_reference);

GRANT SELECT ON public.ml_order_seller_coupon_summary TO anon, authenticated, service_role;

DROP MATERIALIZED VIEW IF EXISTS public.ml_daily_sku_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.ml_daily_units_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.ml_daily_agg CASCADE;

CREATE MATERIALIZED VIEW public.ml_daily_agg AS
SELECT
  ((o.date_created AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
  COUNT(*)::integer AS order_count,
  ROUND(SUM(GREATEST(
    COALESCE(o.paid_amount, o.total_amount, 0)::numeric
    - COALESCE(sc.seller_coupon_amount, 0)::numeric,
    0
  ))::numeric, 2) AS revenue,
  ROUND(SUM(COALESCE(sc.seller_coupon_amount, 0))::numeric, 2) AS seller_coupon_amount,
  ROUND(SUM(COALESCE(o.seller_shipping_cost, 0))::numeric, 2) AS shipping_cost
FROM public.mercadolivre_orders o
LEFT JOIN public.ml_order_seller_coupon_summary sc
  ON sc.order_id = o.id::text
WHERE o.status = 'paid'
  AND o.date_created IS NOT NULL
GROUP BY ((o.date_created AT TIME ZONE 'America/Sao_Paulo'))::date;

CREATE UNIQUE INDEX ml_daily_agg_sale_date_idx ON public.ml_daily_agg (sale_date);

CREATE MATERIALIZED VIEW public.ml_daily_units_agg AS
SELECT
  ((o.date_created AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
  COALESCE(SUM(i.quantity) FILTER (WHERE i.sku IS NOT NULL AND i.sku <> ''), 0)::integer AS units_sold,
  ROUND(COALESCE(SUM(i.sale_fee), 0)::numeric, 2) AS sale_fee
FROM public.mercadolivre_orders o
LEFT JOIN public.mercadolivre_order_items i
  ON i.order_id::bigint = o.id
WHERE o.status = 'paid'
  AND o.date_created IS NOT NULL
GROUP BY ((o.date_created AT TIME ZONE 'America/Sao_Paulo'))::date;

CREATE UNIQUE INDEX ml_daily_units_agg_sale_date_idx ON public.ml_daily_units_agg (sale_date);

CREATE MATERIALIZED VIEW public.ml_daily_sku_agg AS
WITH order_item_rows AS (
  SELECT
    o.id AS order_id,
    ((o.date_created AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
    i.sku,
    i.title,
    COALESCE(i.quantity, 0)::numeric AS quantity,
    COALESCE(i.total_price, i.unit_price * i.quantity, 0)::numeric AS gross_item_amount,
    GREATEST(
      COALESCE(o.paid_amount, o.total_amount, 0)::numeric
      - COALESCE(sc.seller_coupon_amount, 0)::numeric,
      0
    ) AS net_order_amount
  FROM public.mercadolivre_orders o
  JOIN public.mercadolivre_order_items i
    ON i.order_id::bigint = o.id
  LEFT JOIN public.ml_order_seller_coupon_summary sc
    ON sc.order_id = o.id::text
  WHERE o.status = 'paid'
    AND o.date_created IS NOT NULL
    AND i.sku IS NOT NULL
    AND i.sku <> ''
),
order_item_totals AS (
  SELECT
    order_id,
    SUM(gross_item_amount)::numeric AS gross_items_amount
  FROM order_item_rows
  GROUP BY order_id
)
SELECT
  r.sale_date,
  r.sku,
  MAX(r.title) AS title,
  SUM(r.quantity)::integer AS qty,
  ROUND(SUM(
    CASE
      WHEN t.gross_items_amount > 0
      THEN r.gross_item_amount * (r.net_order_amount / t.gross_items_amount)
      ELSE r.gross_item_amount
    END
  )::numeric, 2) AS revenue
FROM order_item_rows r
JOIN order_item_totals t ON t.order_id = r.order_id
GROUP BY r.sale_date, r.sku;

CREATE UNIQUE INDEX ml_daily_sku_agg_date_sku_idx ON public.ml_daily_sku_agg (sale_date, sku);
CREATE INDEX ml_daily_sku_agg_sku_idx ON public.ml_daily_sku_agg (sku);

GRANT SELECT ON public.ml_daily_agg, public.ml_daily_units_agg, public.ml_daily_sku_agg TO anon, authenticated, service_role;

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
      a.seller_coupon_amount,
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
      COALESCE(o.paid_amount, o.total_amount, 0)::numeric AS gross_revenue,
      COALESCE(sc.seller_coupon_amount, 0)::numeric AS seller_coupon_amount,
      GREATEST(
        COALESCE(o.paid_amount, o.total_amount, 0)::numeric
        - COALESCE(sc.seller_coupon_amount, 0)::numeric,
        0
      ) AS revenue,
      COALESCE(o.seller_shipping_cost, 0)::numeric AS shipping_cost
    FROM public.mercadolivre_orders o
    LEFT JOIN public.ml_order_seller_coupon_summary sc
      ON sc.order_id = o.id::text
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
      ROUND(SUM(seller_coupon_amount)::numeric, 2) AS seller_coupon_amount,
      ROUND(SUM(shipping_cost)::numeric, 2) AS shipping_cost
    FROM partial_orders
    GROUP BY sale_date
  ),
  partial_item_rows AS (
    SELECT
      po.id AS order_id,
      po.sale_date,
      po.revenue AS net_order_amount,
      i.sku,
      i.title,
      COALESCE(i.quantity, 0)::numeric AS quantity,
      COALESCE(i.total_price, i.unit_price * i.quantity, 0)::numeric AS gross_item_amount,
      COALESCE(i.sale_fee, 0)::numeric AS sale_fee
    FROM partial_orders po
    LEFT JOIN public.mercadolivre_order_items i ON i.order_id::bigint = po.id
  ),
  partial_item_totals AS (
    SELECT order_id, SUM(gross_item_amount)::numeric AS gross_items_amount
    FROM partial_item_rows
    GROUP BY order_id
  ),
  partial_item_days AS (
    SELECT
      sale_date,
      COALESCE(SUM(quantity) FILTER (WHERE sku IS NOT NULL AND sku <> ''), 0)::integer AS units_sold,
      ROUND(COALESCE(SUM(sale_fee), 0)::numeric, 2) AS sale_fee
    FROM partial_item_rows
    GROUP BY sale_date
  ),
  partial_days AS (
    SELECT
      od.sale_date,
      od.order_count,
      od.revenue,
      od.seller_coupon_amount,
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
      r.sku,
      MAX(r.title) AS title,
      SUM(r.quantity)::integer AS qty,
      ROUND(SUM(
        CASE
          WHEN t.gross_items_amount > 0
          THEN r.gross_item_amount * (r.net_order_amount / t.gross_items_amount)
          ELSE r.gross_item_amount
        END
      )::numeric, 2) AS revenue
    FROM partial_item_rows r
    JOIN partial_item_totals t ON t.order_id = r.order_id
    WHERE r.sku IS NOT NULL
      AND r.sku <> ''
    GROUP BY r.sku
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
    'grossRevenue', ROUND(COALESCE((SELECT SUM(revenue + seller_coupon_amount) FROM days), 0)::numeric, 2),
    'sellerCouponAmount', ROUND(COALESCE((SELECT SUM(seller_coupon_amount) FROM days), 0)::numeric, 2),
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

CREATE OR REPLACE FUNCTION public.get_ml_finance_summary(
  p_start timestamptz,
  p_end timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH period_rows AS (
    SELECT
      r.*,
      ABS(COALESCE(r.settlement_coupon_amount, 0))::numeric AS seller_coupon_amount,
      GREATEST(
        COALESCE(r.paid_amount, 0)::numeric
        - ABS(COALESCE(r.settlement_coupon_amount, 0))::numeric,
        0
      ) AS sale_amount
    FROM public.ml_order_finance_summary r
    WHERE r.status = 'paid'
      AND r.date_created IS NOT NULL
      AND r.date_created >= p_start
      AND r.date_created <= p_end
  ),
  rate_source AS (
    SELECT
      COALESCE(SUM(sale_amount), 0)::numeric AS revenue,
      COALESCE(SUM(CASE
        WHEN finance_status = 'settled' THEN GREATEST(
          COALESCE(sale_amount, 0)
          - COALESCE(settlement_net_amount, 0)
          - COALESCE(shipping_fee_effective, 0),
          0
        )
        ELSE GREATEST(
          COALESCE(charges_total_effective, 0)
          - COALESCE(financing_fee_effective, 0)
          - COALESCE(shipping_fee_effective, 0),
          0
        )
      END), 0)::numeric AS non_shipping_charges,
      COUNT(*)::integer AS orders_used
    FROM period_rows
    WHERE date_created >= (p_end - interval '30 days')
      AND date_created <= p_end
      AND finance_status IN ('settled', 'billed')
      AND COALESCE(charges_total_effective, 0) > 0
  ),
  rate AS (
    SELECT
      CASE WHEN revenue > 0 THEN non_shipping_charges / revenue ELSE 0 END AS estimated_fee_rate,
      CASE WHEN orders_used > 0 THEN 30 ELSE 0 END AS estimated_fee_rate_days_used
    FROM rate_source
  ),
  calc AS (
    SELECT
      r.*,
      ((r.date_created AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
      (r.finance_status IN ('settled', 'billed')) AS is_effective,
      (r.finance_status = 'settled') AS is_settled,
      CASE
        WHEN r.finance_status IN ('settled', 'billed') THEN COALESCE(r.charges_total_effective, 0)
        ELSE 0
      END AS financial_charges_calc,
      CASE
        WHEN r.finance_status = 'settled' THEN GREATEST(
          COALESCE(r.settlement_transaction_amount, 0) - COALESCE(r.paid_amount, 0),
          0
        )
        WHEN r.finance_status = 'billed' THEN COALESCE(r.financing_fee_effective, 0)
        ELSE 0
      END AS pass_through_financing_calc,
      CASE
        WHEN r.finance_status = 'settled' THEN GREATEST(
          COALESCE(r.financing_fee_effective, 0)
          - GREATEST(COALESCE(r.settlement_transaction_amount, 0) - COALESCE(r.paid_amount, 0), 0),
          0
        )
        WHEN r.finance_status = 'billed' THEN 0
        ELSE 0
      END AS net_financing_cost_calc,
      CASE
        WHEN r.finance_status IN ('settled', 'billed') THEN r.seller_coupon_amount
        ELSE 0
      END AS coupon_deduction_calc,
      CASE
        WHEN r.finance_status = 'settled' THEN GREATEST(
          COALESCE(r.sale_amount, 0) - COALESCE(r.settlement_net_amount, 0),
          0
        )
        WHEN r.finance_status = 'billed' THEN
          GREATEST(COALESCE(r.charges_total_effective, 0) - COALESCE(r.financing_fee_effective, 0), 0)
        ELSE 0
      END AS effective_charges_calc,
      CASE
        WHEN r.finance_status NOT IN ('settled', 'billed') THEN
          COALESCE(r.expected_shipping_amount, 0) +
          GREATEST(COALESCE(r.expected_fee_floor_amount, 0), COALESCE(r.sale_amount, 0) * rate.estimated_fee_rate)
        ELSE 0
      END AS expected_charges_calc,
      CASE
        WHEN r.finance_status = 'settled' THEN COALESCE(r.settlement_net_amount, 0)
        WHEN r.finance_status = 'billed' THEN
          COALESCE(r.sale_amount, 0)
          - GREATEST(COALESCE(r.charges_total_effective, 0) - COALESCE(r.financing_fee_effective, 0), 0)
        ELSE 0
      END AS effective_net_calc,
      CASE
        WHEN r.finance_status NOT IN ('settled', 'billed') THEN
          COALESCE(r.sale_amount, 0) -
          (
            COALESCE(r.expected_shipping_amount, 0) +
            GREATEST(COALESCE(r.expected_fee_floor_amount, 0), COALESCE(r.sale_amount, 0) * rate.estimated_fee_rate)
          )
        ELSE 0
      END AS expected_net_calc,
      rate.estimated_fee_rate,
      rate.estimated_fee_rate_days_used
    FROM period_rows r
    CROSS JOIN rate
  ),
  agg AS (
    SELECT
      COALESCE(SUM(paid_amount), 0)::numeric AS gross_revenue,
      COALESCE(SUM(seller_coupon_amount), 0)::numeric AS seller_coupon_amount,
      COALESCE(SUM(sale_amount), 0)::numeric AS revenue,
      COUNT(*)::integer AS order_count,
      COALESCE(SUM(sale_amount) FILTER (WHERE is_effective), 0)::numeric AS effective_revenue,
      COUNT(*) FILTER (WHERE is_effective)::integer AS effective_orders_count,
      COALESCE(SUM(sale_amount) FILTER (WHERE is_settled), 0)::numeric AS settled_revenue,
      COUNT(*) FILTER (WHERE is_settled)::integer AS settled_orders_count,
      COALESCE(SUM(sale_amount) FILTER (WHERE NOT is_effective), 0)::numeric AS expected_revenue,
      COUNT(*) FILTER (WHERE NOT is_effective)::integer AS expected_orders_count,
      COALESCE(SUM(effective_charges_calc), 0)::numeric AS effective_charges_total,
      COALESCE(SUM(financial_charges_calc), 0)::numeric AS effective_financial_charges_total,
      COALESCE(SUM(pass_through_financing_calc), 0)::numeric AS effective_pass_through_financing_fee,
      COALESCE(SUM(net_financing_cost_calc), 0)::numeric AS effective_net_financing_cost,
      COALESCE(SUM(coupon_deduction_calc), 0)::numeric AS effective_coupon_amount,
      COALESCE(SUM(sale_fee_net) FILTER (WHERE is_effective), 0)::numeric AS effective_sale_fee,
      COALESCE(SUM(ml_fee_effective) FILTER (WHERE is_effective), 0)::numeric AS effective_ml_fee,
      COALESCE(SUM(mp_fee_effective) FILTER (WHERE is_effective), 0)::numeric AS effective_mp_fee,
      COALESCE(SUM(financing_fee_effective) FILTER (WHERE is_effective), 0)::numeric AS effective_financing_fee,
      COALESCE(SUM(shipping_fee_effective) FILTER (WHERE is_effective), 0)::numeric AS effective_shipping_fee,
      COALESCE(SUM(taxes_effective) FILTER (WHERE is_effective), 0)::numeric AS effective_taxes,
      COALESCE(SUM(effective_net_calc), 0)::numeric AS effective_net_received,
      COALESCE(SUM(settlement_transaction_amount) FILTER (WHERE is_settled), 0)::numeric AS settled_transaction_amount,
      COALESCE(SUM(settlement_net_amount) FILTER (WHERE is_settled), 0)::numeric AS settled_net_received,
      COALESCE(SUM(expected_charges_calc), 0)::numeric AS expected_charges_total,
      COALESCE(SUM(expected_net_calc), 0)::numeric AS expected_net_received,
      COALESCE(SUM(expected_fee_floor_amount) FILTER (WHERE NOT is_effective), 0)::numeric AS expected_fee_floor_total,
      COALESCE(SUM(expected_shipping_amount) FILTER (WHERE NOT is_effective), 0)::numeric AS expected_shipping_total,
      MAX(estimated_fee_rate) AS estimated_fee_rate,
      MAX(estimated_fee_rate_days_used) AS estimated_fee_rate_days_used
    FROM calc
  )
  SELECT jsonb_build_object(
    'grossRevenue', ROUND(a.gross_revenue::numeric, 2),
    'sellerCouponAmount', ROUND(a.seller_coupon_amount::numeric, 2),
    'revenue', ROUND(a.revenue::numeric, 2),
    'orderCount', a.order_count,
    'effectiveRevenue', ROUND(a.effective_revenue::numeric, 2),
    'effectiveOrdersCount', a.effective_orders_count,
    'settledRevenue', ROUND(a.settled_revenue::numeric, 2),
    'settledOrdersCount', a.settled_orders_count,
    'expectedRevenue', ROUND(a.expected_revenue::numeric, 2),
    'expectedOrdersCount', a.expected_orders_count,
    'effectiveChargesTotal', ROUND(a.effective_charges_total::numeric, 2),
    'effectiveSellerDeductionsTotal', ROUND(a.effective_charges_total::numeric, 2),
    'effectiveFinancialChargesTotal', ROUND(a.effective_financial_charges_total::numeric, 2),
    'effectivePassThroughFinancingFee', ROUND(a.effective_pass_through_financing_fee::numeric, 2),
    'effectiveNetFinancingCost', ROUND(a.effective_net_financing_cost::numeric, 2),
    'effectiveCouponAmount', ROUND(a.effective_coupon_amount::numeric, 2),
    'effectiveSaleFee', ROUND(a.effective_sale_fee::numeric, 2),
    'effectiveMlFee', ROUND(a.effective_ml_fee::numeric, 2),
    'effectiveMpFee', ROUND(a.effective_mp_fee::numeric, 2),
    'effectiveFinancingFee', ROUND(a.effective_financing_fee::numeric, 2),
    'effectiveShippingFee', ROUND(a.effective_shipping_fee::numeric, 2),
    'effectiveTaxes', ROUND(a.effective_taxes::numeric, 2),
    'effectiveNetReceived', ROUND(a.effective_net_received::numeric, 2),
    'settledTransactionAmount', ROUND(a.settled_transaction_amount::numeric, 2),
    'settledNetReceived', ROUND(a.settled_net_received::numeric, 2),
    'expectedChargesTotal', ROUND(a.expected_charges_total::numeric, 2),
    'expectedNetReceived', ROUND(a.expected_net_received::numeric, 2),
    'expectedFeeFloorTotal', ROUND(a.expected_fee_floor_total::numeric, 2),
    'expectedShippingTotal', ROUND(a.expected_shipping_total::numeric, 2),
    'adjustedChargesTotal', ROUND((a.effective_charges_total + a.expected_charges_total)::numeric, 2),
    'adjustedSellerDeductionsTotal', ROUND((a.effective_charges_total + a.expected_charges_total)::numeric, 2),
    'adjustedNetReceived', ROUND((a.effective_net_received + a.expected_net_received)::numeric, 2),
    'financeCoverageRevenuePct', CASE WHEN a.revenue > 0 THEN ROUND((a.effective_revenue / a.revenue * 100)::numeric, 2) ELSE 0 END,
    'financeCoverageOrdersPct', CASE WHEN a.order_count > 0 THEN ROUND((a.effective_orders_count::numeric / a.order_count::numeric * 100)::numeric, 2) ELSE 0 END,
    'settlementCoverageRevenuePct', CASE WHEN a.revenue > 0 THEN ROUND((a.settled_revenue / a.revenue * 100)::numeric, 2) ELSE 0 END,
    'settlementCoverageOrdersPct', CASE WHEN a.order_count > 0 THEN ROUND((a.settled_orders_count::numeric / a.order_count::numeric * 100)::numeric, 2) ELSE 0 END,
    'estimatedFeeRate', COALESCE(a.estimated_fee_rate, 0),
    'estimatedFeeRateDaysUsed', COALESCE(a.estimated_fee_rate_days_used, 0),
    'pendingBillingOrdersCount', COALESCE((SELECT COUNT(*) FROM calc WHERE finance_status IN ('payment_seen', 'estimated')), 0),
    'pendingSettlementOrdersCount', COALESCE((SELECT COUNT(*) FROM calc WHERE finance_status <> 'settled'), 0),
    'byStatus', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'status', finance_status,
        'orders', orders,
        'revenue', ROUND(revenue::numeric, 2)
      ) ORDER BY finance_status)
      FROM (
        SELECT finance_status, COUNT(*)::integer AS orders, SUM(sale_amount)::numeric AS revenue
        FROM calc
        GROUP BY finance_status
      ) s
    ), '[]'::jsonb),
    'byDate', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'date', sale_date::text,
        'revenue', ROUND(revenue::numeric, 2),
        'effectiveCharges', ROUND(effective_charges::numeric, 2),
        'expectedCharges', ROUND(expected_charges::numeric, 2),
        'settledOrders', settled_orders,
        'orders', orders
      ) ORDER BY sale_date)
      FROM (
        SELECT
          sale_date,
          SUM(sale_amount)::numeric AS revenue,
          SUM(effective_charges_calc)::numeric AS effective_charges,
          SUM(expected_charges_calc)::numeric AS expected_charges,
          COUNT(*) FILTER (WHERE is_settled)::integer AS settled_orders,
          COUNT(*)::integer AS orders
        FROM calc
        GROUP BY sale_date
      ) d
    ), '[]'::jsonb)
  )
  FROM agg a;
$$;

GRANT EXECUTE ON FUNCTION public.get_ml_finance_summary(timestamptz, timestamptz)
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
