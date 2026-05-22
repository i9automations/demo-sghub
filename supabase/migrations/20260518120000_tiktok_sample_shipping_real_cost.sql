-- Use shipping_cost_amount as the primary signal for sample shipping cost,
-- not actual_shipping_fee_amount. They are equal for SELLER_FUND_FREE_SAMPLE
-- but diverge for PLATFORM_SUBSIDY_SAMPLE — actual_shipping_fee_amount
-- carries the gross freight charge, while shipping_cost_amount carries what
-- the seller actually pays after platform subsidy. Saint Germain only eats
-- the latter; matching the other dashboard fields keeps the picture honest.
--
-- Concrete April 2026 example for PLATFORM_SUBSIDY_SAMPLE:
--   actual_shipping_fee_amount  = R$ 2.269,30  (gross)
--   shipping_cost_amount        = R$ 1.500,00  (what SG pays)
--   diff R$ 769,30 was a TikTok subsidy SG never saw.

CREATE OR REPLACE FUNCTION public.get_tiktok_sample_shipping_summary(
  p_start timestamptz,
  p_end timestamptz
) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH period_samples AS (
    SELECT o.id, o.order_type
    FROM public.tiktok_orders o
    WHERE o.paid_time IS NOT NULL
      AND o.paid_time >= p_start
      AND o.paid_time <= p_end
      AND o.order_type IN ('SELLER_FUND_FREE_SAMPLE', 'PLATFORM_SUBSIDY_SAMPLE')
  ),
  linked AS (
    SELECT
      s.order_type,
      t.order_id,
      ABS(COALESCE(t.shipping_cost_amount, t.actual_shipping_fee_amount, 0))::numeric AS sg_pays,
      COALESCE(t.settlement_amount, 0)::numeric AS settlement
    FROM public.tiktok_statement_transactions t
    JOIN period_samples s ON s.id = t.order_id
    WHERE t.type = 'ORDER'
  ),
  per_type AS (
    SELECT
      order_type,
      COALESCE(SUM(sg_pays), 0)::numeric AS shipping,
      COALESCE(SUM(settlement), 0)::numeric AS settlement,
      COUNT(DISTINCT order_id)::integer AS orders
    FROM linked
    GROUP BY order_type
  ),
  totals AS (
    SELECT
      COALESCE(SUM(shipping), 0)::numeric AS shipping,
      COALESCE(SUM(settlement), 0)::numeric AS settlement,
      COALESCE(SUM(orders), 0)::integer AS orders
    FROM per_type
  ),
  ordered_orders AS (
    SELECT id FROM period_samples
  ),
  invoiced_orders AS (
    SELECT DISTINCT order_id FROM linked WHERE order_id IS NOT NULL
  )
  SELECT jsonb_build_object(
    'totalShipping', ROUND((SELECT shipping FROM totals), 2),
    'totalSettlement', ROUND((SELECT settlement FROM totals), 2),
    'invoicedOrders', (SELECT COUNT(*) FROM invoiced_orders),
    'sampleOrdersInPeriod', (SELECT COUNT(*) FROM ordered_orders),
    'byType', COALESCE(
      (SELECT jsonb_object_agg(
        order_type,
        jsonb_build_object(
          'shipping', ROUND(shipping, 2),
          'settlement', ROUND(settlement, 2),
          'orders', orders
        )
      ) FROM per_type),
      '{}'::jsonb
    )
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_tiktok_sample_shipping_summary(timestamptz, timestamptz)
  TO anon, authenticated, service_role;

-- Now mirror the same fix inside get_tiktok_sales_summary so the Dashboard
-- 'Frete Amostras' KPI uses the same definition. Only the
-- sample_shipping_from_stmt CTE changes versus the previous version.

CREATE OR REPLACE FUNCTION public.get_tiktok_sales_summary(p_start timestamp with time zone, p_end timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH bounds AS (
    SELECT
      (p_start AT TIME ZONE 'America/Sao_Paulo')::date AS start_d,
      (p_end   AT TIME ZONE 'America/Sao_Paulo')::date AS end_d,
      ((p_end AT TIME ZONE 'America/Sao_Paulo')::time < time '23:59:59') AS has_partial_end,
      ((p_end AT TIME ZONE 'America/Sao_Paulo')::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AS partial_start_at
  ),
  sample_shipping_from_stmt AS (
    SELECT
      ROUND(COALESCE(SUM(
        ABS(COALESCE(t.shipping_cost_amount, t.actual_shipping_fee_amount, 0))
      ), 0)::numeric, 2) AS amount
    FROM public.tiktok_statement_transactions t
    JOIN public.tiktok_orders o ON o.id = t.order_id
    WHERE t.type = 'ORDER'
      AND o.paid_time IS NOT NULL
      AND o.paid_time >= p_start
      AND o.paid_time <= p_end
      AND o.order_type IN ('SELLER_FUND_FREE_SAMPLE', 'PLATFORM_SUBSIDY_SAMPLE')
  ),
  full_days AS (
    SELECT
      o.sale_date, o.revenue, o.order_count, o.gmv, o.buyer_shipping_fee,
      o.platform_discount, o.shipping_cost, o.seller_shipping_cost,
      o.orders_sale_fee, o.sale_fee_orders_count, o.sale_fee_orders_revenue,
      o.sale_fee_orders_base, o.sample_count, o.sample_shipping_cost,
      o.return_count, o.return_revenue, o.return_shipping_cost,
      o.refunded_count, o.refunded_revenue,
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
    SELECT o.id, o.paid_time,
      ((o.paid_time AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
      o.sub_total, o.total_amount, o.original_total_product_price,
      o.seller_discount, o.platform_discount, o.shipping_fee,
      o.shipping_fee_seller_discount, o.sale_fee, o.order_type, o.status, o.return_status,
      COALESCE(o.original_total_product_price - COALESCE(o.seller_discount, 0) - COALESCE(o.platform_discount, 0), o.sub_total, 0)::numeric AS order_revenue,
      COALESCE(o.original_total_product_price - COALESCE(o.seller_discount, 0), o.sub_total, 0)::numeric AS order_revenue_summary,
      (COALESCE(o.order_type, '') = 'SELLER_FUND_FREE_SAMPLE') AS is_sample,
      (COALESCE(o.status, '') IN ('CANCELLED', 'ON_HOLD')) AS is_cancelled,
      (COALESCE(o.return_status, '') IN ('RETURN_OR_REFUND_REQUEST_COMPLETE', 'RETURN_OR_REFUND_REQUEST_SUCCESS')) AS is_refunded,
      (o.return_status IS NOT NULL AND o.return_status <> 'RETURN_OR_REFUND_REQUEST_CANCEL') AS is_return
    FROM public.tiktok_orders o
    CROSS JOIN bounds b
    WHERE b.has_partial_end
      AND o.paid_time IS NOT NULL AND o.paid_time >= p_start
      AND o.paid_time >= b.partial_start_at AND o.paid_time <= p_end
  ),
  partial_financial_shipping AS (
    SELECT t.order_id, SUM(ABS(COALESCE(t.shipping_cost_amount, 0)))::numeric AS shipping_cost
    FROM public.tiktok_statement_transactions t
    JOIN partial_classified c ON c.id = t.order_id
    WHERE t.type = 'ORDER' AND t.order_id IS NOT NULL
    GROUP BY t.order_id
  ),
  partial_orders_with_shipping AS (
    SELECT c.*, (NOT c.is_sample) AS is_non_sample,
      (NOT c.is_sample AND NOT c.is_cancelled AND NOT c.is_refunded) AS is_in_order_list,
      CASE WHEN fs.shipping_cost IS NOT NULL THEN fs.shipping_cost ELSE COALESCE(c.shipping_fee_seller_discount, 0) END AS effective_seller_shipping_cost
    FROM partial_classified c
    LEFT JOIN partial_financial_shipping fs ON fs.order_id = c.id
  ),
  partial_order_days AS (
    SELECT sale_date,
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
    FROM partial_orders_with_shipping WHERE is_in_order_list
  ),
  partial_units_days AS (
    SELECT ol.sale_date, COALESCE(SUM(li.quantity), 0)::integer AS units_sold
    FROM partial_order_list ol
    LEFT JOIN public.tiktok_order_line_items li ON li.order_id = ol.id
    GROUP BY ol.sale_date
  ),
  partial_non_sample_orders AS (
    SELECT id, sale_date, is_in_order_list FROM partial_orders_with_shipping WHERE is_non_sample
  ),
  partial_order_txns AS (
    SELECT nso.sale_date,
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
    SELECT nso.sale_date, t.type, COALESCE(t.adjustment_amount, 0)::numeric AS adj_amount
    FROM public.tiktok_statement_transactions t
    JOIN partial_non_sample_orders nso ON nso.id = COALESCE(t.order_id, t.adjustment_order_id)
    WHERE t.type <> 'ORDER'
  ),
  partial_order_stmt_agg AS (
    SELECT sale_date,
      ROUND(SUM(fee_abs)::numeric, 2) AS taxes_and_fees_total,
      ROUND(SUM(plat_comm)::numeric, 2) AS platform_commission,
      ROUND(SUM(aff_dir)::numeric, 2) AS affiliate_commission_direct,
      ROUND(SUM(aff_ads)::numeric, 2) AS affiliate_ads_commission,
      ROUND(SUM(aff_part)::numeric, 2) AS affiliate_partner_commission,
      ROUND(SUM(ref_fee)::numeric, 2) AS referral_fee,
      ROUND(SUM(tx_fee)::numeric, 2) AS transaction_fee,
      ROUND(SUM(return_ship_fee)::numeric, 2) AS financial_return_shipping_cost
    FROM partial_order_txns GROUP BY sale_date
  ),
  partial_adj_stmt_agg AS (
    SELECT sale_date,
      ROUND(SUM(adj_amount) FILTER (WHERE type = 'LOGISTICS_REIMBURSEMENT')::numeric, 2) AS logistics_reimbursement,
      COUNT(*) FILTER (WHERE type = 'LOGISTICS_REIMBURSEMENT')::integer AS logistics_reimbursement_count,
      ROUND(SUM(adj_amount) FILTER (WHERE type = 'PLATFORM_REIMBURSEMENT')::numeric, 2) AS platform_reimbursement
    FROM partial_adj_txns GROUP BY sale_date
  ),
  partial_statements_days AS (
    SELECT d.sale_date,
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
    FROM (SELECT sale_date FROM partial_order_stmt_agg UNION SELECT sale_date FROM partial_adj_stmt_agg) d
    LEFT JOIN partial_order_stmt_agg o ON o.sale_date = d.sale_date
    LEFT JOIN partial_adj_stmt_agg a ON a.sale_date = d.sale_date
  ),
  partial_days AS (
    SELECT o.sale_date, o.revenue, o.order_count, o.gmv, o.buyer_shipping_fee,
      o.platform_discount, o.shipping_cost, o.seller_shipping_cost,
      o.orders_sale_fee, o.sale_fee_orders_count, o.sale_fee_orders_revenue,
      o.sale_fee_orders_base, o.sample_count, o.sample_shipping_cost,
      o.return_count, o.return_revenue, o.return_shipping_cost,
      o.refunded_count, o.refunded_revenue,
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
  days AS (SELECT * FROM full_days UNION ALL SELECT * FROM partial_days),
  full_skus AS (
    SELECT sku, title, qty, revenue
    FROM public.tiktok_daily_sku_agg, bounds b
    WHERE sale_date BETWEEN b.start_d AND CASE WHEN b.has_partial_end THEN b.end_d - 1 ELSE b.end_d END
  ),
  partial_skus AS (
    SELECT li.seller_sku AS sku,
      (ARRAY_AGG(li.product_name) FILTER (WHERE li.product_name IS NOT NULL))[1] AS title,
      COALESCE(SUM(li.quantity), 0)::integer AS qty,
      ROUND(SUM(COALESCE(li.sale_price, 0) * COALESCE(li.quantity, 0) *
        CASE WHEN ol.sub_total IS NULL OR ol.sub_total = 0 THEN 1::numeric
        ELSE ol.order_revenue_summary::numeric / ol.sub_total::numeric END)::numeric, 2) AS revenue
    FROM partial_order_list ol
    JOIN public.tiktok_order_line_items li ON li.order_id = ol.id
    WHERE li.seller_sku IS NOT NULL GROUP BY li.seller_sku
  ),
  skus AS (
    SELECT sku, (ARRAY_AGG(title) FILTER (WHERE title IS NOT NULL))[1] AS title,
      SUM(qty)::integer AS qty, ROUND(SUM(revenue)::numeric, 2) AS revenue
    FROM (SELECT * FROM full_skus UNION ALL SELECT * FROM partial_skus) s
    GROUP BY sku
  ),
  full_sample_skus AS (
    SELECT sku, name, quantity FROM public.tiktok_daily_sample_items_agg, bounds b
    WHERE sale_date BETWEEN b.start_d AND CASE WHEN b.has_partial_end THEN b.end_d - 1 ELSE b.end_d END
  ),
  partial_sample_skus AS (
    SELECT COALESCE(li.seller_sku, li.sku_id) AS sku,
      (ARRAY_AGG(li.product_name) FILTER (WHERE li.product_name IS NOT NULL))[1] AS name,
      SUM(COALESCE(li.quantity, 1))::integer AS quantity
    FROM partial_orders_with_shipping so
    JOIN public.tiktok_order_line_items li ON li.order_id = so.id
    WHERE so.is_sample AND COALESCE(li.seller_sku, li.sku_id) IS NOT NULL
    GROUP BY COALESCE(li.seller_sku, li.sku_id)
  ),
  sample_skus AS (
    SELECT sku, (ARRAY_AGG(name) FILTER (WHERE name IS NOT NULL))[1] AS name, SUM(quantity)::integer AS quantity
    FROM (SELECT * FROM full_sample_skus UNION ALL SELECT * FROM partial_sample_skus) s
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
      COALESCE(SUM(sample_shipping_cost), 0) AS sample_shipping_cost_legacy,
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
  fee_rate AS (SELECT public.get_tiktok_recent_fee_rate(p_end) AS payload),
  computed AS (
    SELECT a.*, (fr.payload->>'rate')::numeric AS estimated_fee_rate,
      (fr.payload->>'daysUsed')::integer AS estimated_fee_rate_days_used
    FROM agg a, fee_rate fr
  ),
  final AS (
    SELECT c.*, (c.revenue + c.buyer_shipping_fee) AS fee_base,
      GREATEST(0, (c.revenue + c.buyer_shipping_fee) - c.sale_fee_orders_base) AS missing_fee_base
    FROM computed c
  ),
  final_with_taxes AS (
    SELECT f.*, GREATEST(f.orders_sale_fee, f.taxes_and_fees_total) AS actual_sale_fee_total,
      CASE WHEN f.sale_fee_orders_count < f.order_count THEN f.missing_fee_base * f.estimated_fee_rate ELSE 0 END AS estimated_extra_taxes
    FROM final f
  )
  SELECT jsonb_build_object(
    'revenue', ROUND(revenue::numeric, 2),
    'orderCount', order_count, 'unitsSold', units_sold,
    'gmv', ROUND(gmv::numeric, 2),
    'buyerShippingFee', ROUND(buyer_shipping_fee::numeric, 2),
    'platformDiscount', ROUND(platform_discount::numeric, 2),
    'shippingCost', ROUND(shipping_cost::numeric, 2),
    'sellerShippingCost', ROUND(seller_shipping_cost::numeric, 2),
    'ordersSaleFee', ROUND(orders_sale_fee::numeric, 2),
    'saleFeeOrdersCount', sale_fee_orders_count,
    'saleFeeOrdersRevenue', ROUND(sale_fee_orders_revenue::numeric, 2),
    'sampleCount', sample_count,
    'sampleShippingCost', (SELECT amount FROM sample_shipping_from_stmt),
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
    'byDate', COALESCE((SELECT jsonb_agg(jsonb_build_object('date', sale_date::text, 'revenue', revenue) ORDER BY sale_date) FROM days), '[]'::jsonb),
    'bySku', COALESCE((SELECT jsonb_agg(jsonb_build_object('sku', sku, 'title', title, 'qty', qty, 'revenue', revenue) ORDER BY revenue DESC) FROM skus), '[]'::jsonb),
    'sampleItems', COALESCE((SELECT jsonb_agg(jsonb_build_object('sku', sku, 'quantity', quantity, 'name', name)) FROM sample_skus), '[]'::jsonb)
  )
  FROM final_with_taxes;
$function$;

NOTIFY pgrst, 'reload schema';
