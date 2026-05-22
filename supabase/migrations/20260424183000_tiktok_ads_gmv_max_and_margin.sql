-- TikTok Ads GMV Max + product CMV mapping + margin RPCs for SG Hub.

CREATE TABLE IF NOT EXISTS public.products (
  sku                TEXT PRIMARY KEY,
  name               TEXT,
  cmv_unit           NUMERIC(14,2) NOT NULL DEFAULT 0,
  shipping_cost_unit NUMERIC(14,2) NOT NULL DEFAULT 0,
  tax_unit           NUMERIC(14,2) NOT NULL DEFAULT 0,
  notes              TEXT,
  is_active          BOOLEAN NOT NULL DEFAULT TRUE,
  sku_id             TEXT,
  seller_sku         TEXT,
  product_id         TEXT,
  ad_item_group_id   TEXT,
  source             TEXT,
  raw_json           JSONB,
  created_at         TIMESTAMPTZ DEFAULT NOW(),
  updated_at         TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_sku_id ON public.products (sku_id);
CREATE INDEX IF NOT EXISTS idx_products_prod_id ON public.products (product_id);
CREATE INDEX IF NOT EXISTS idx_products_ad_group ON public.products (ad_item_group_id);
CREATE INDEX IF NOT EXISTS idx_products_active ON public.products (is_active) WHERE is_active = TRUE;

COMMENT ON TABLE public.products IS 'CMV por SKU TikTok. products.sku deve ser o sku_id canônico; ad_item_group_id liga com GMV Max.';

CREATE TABLE IF NOT EXISTS public.ad_spend (
  id            BIGSERIAL PRIMARY KEY,
  date          DATE NOT NULL,
  source        TEXT NOT NULL,
  advertiser_id TEXT NOT NULL DEFAULT '',
  campaign_id   TEXT NOT NULL DEFAULT '',
  campaign_name TEXT,
  spend         NUMERIC(14,2) NOT NULL DEFAULT 0,
  impressions   BIGINT,
  clicks        BIGINT,
  gross_revenue NUMERIC(14,2),
  orders_count  INTEGER,
  gmv_max_type  TEXT,
  currency      TEXT DEFAULT 'BRL',
  raw_json      JSONB,
  synced_at     TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT ad_spend_unique UNIQUE (date, source, advertiser_id, campaign_id)
);

CREATE INDEX IF NOT EXISTS idx_ad_spend_date_source ON public.ad_spend (date, source);
CREATE INDEX IF NOT EXISTS idx_ad_spend_campaign_date ON public.ad_spend (campaign_id, date DESC);

CREATE TABLE IF NOT EXISTS public.ad_spend_products (
  date                    DATE NOT NULL,
  advertiser_id           TEXT NOT NULL,
  campaign_id             TEXT NOT NULL,
  campaign_name           TEXT,
  item_group_id           TEXT NOT NULL,
  product_name            TEXT,
  spend                   NUMERIC(14,2) NOT NULL DEFAULT 0,
  gross_revenue           NUMERIC(14,2) NOT NULL DEFAULT 0,
  orders_count            INTEGER NOT NULL DEFAULT 0,
  cost_per_order          NUMERIC(14,2),
  roi_protection_enabled  BOOLEAN,
  roi_protection_status   TEXT,
  roas_bid                NUMERIC(10,2),
  estimated_roi_credit    NUMERIC(14,2) NOT NULL DEFAULT 0,
  effective_spend         NUMERIC(14,2) NOT NULL DEFAULT 0,
  gmv_max_type            TEXT,
  currency                TEXT,
  synced_at               TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (date, advertiser_id, campaign_id, item_group_id)
);

CREATE INDEX IF NOT EXISTS idx_ad_spend_products_date ON public.ad_spend_products (date DESC);
CREATE INDEX IF NOT EXISTS idx_ad_spend_products_item_group ON public.ad_spend_products (item_group_id);
CREATE INDEX IF NOT EXISTS idx_ad_spend_products_campaign ON public.ad_spend_products (campaign_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_ad_spend_products_date_item ON public.ad_spend_products (date, item_group_id);

CREATE TABLE IF NOT EXISTS public.ad_spend_creatives (
  date                    DATE NOT NULL,
  advertiser_id           TEXT NOT NULL,
  campaign_id             TEXT NOT NULL,
  campaign_name           TEXT,
  item_group_id           TEXT NOT NULL,
  creative_id             TEXT NOT NULL,
  spend                   NUMERIC(14,2) NOT NULL DEFAULT 0,
  gross_revenue           NUMERIC(14,2) NOT NULL DEFAULT 0,
  orders_count            INTEGER NOT NULL DEFAULT 0,
  roi_protection_enabled  BOOLEAN,
  roi_protection_status   TEXT,
  roas_bid                NUMERIC(10,2),
  estimated_roi_credit    NUMERIC(14,2) NOT NULL DEFAULT 0,
  effective_spend         NUMERIC(14,2) NOT NULL DEFAULT 0,
  gmv_max_type            TEXT,
  currency                TEXT,
  synced_at               TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (date, advertiser_id, campaign_id, item_group_id, creative_id)
);

CREATE INDEX IF NOT EXISTS idx_ad_spend_creatives_date ON public.ad_spend_creatives (date DESC);
CREATE INDEX IF NOT EXISTS idx_ad_spend_creatives_campaign ON public.ad_spend_creatives (campaign_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_ad_spend_creatives_item ON public.ad_spend_creatives (item_group_id);

COMMENT ON COLUMN public.ad_spend_creatives.creative_id IS 'TikTok Ads video_id. -1 = gasto nao atribuivel.';

CREATE INDEX IF NOT EXISTS idx_tiktok_orders_paid_time
  ON public.tiktok_orders (paid_time DESC)
  WHERE paid_time IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tiktok_orders_paid_status
  ON public.tiktok_orders (paid_time, status)
  WHERE paid_time IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tiktok_order_line_items_order_id
  ON public.tiktok_order_line_items (order_id);
CREATE INDEX IF NOT EXISTS idx_tiktok_order_line_items_sku_id
  ON public.tiktok_order_line_items (sku_id);
CREATE INDEX IF NOT EXISTS idx_tiktok_order_line_items_product_id
  ON public.tiktok_order_line_items (product_id);
CREATE INDEX IF NOT EXISTS idx_tiktok_statement_txns_order_id
  ON public.tiktok_statement_transactions (order_id);

CREATE OR REPLACE FUNCTION public.get_sg_ad_spend_summary(
  p_start DATE,
  p_end DATE
)
RETURNS JSONB
LANGUAGE sql
STABLE
AS $$
  WITH campaign_totals AS (
    SELECT
      COALESCE(NULLIF(campaign_id, ''), 'sem-campanha') AS id,
      COALESCE(MAX(NULLIF(campaign_name, '')), MAX(NULLIF(campaign_id, '')), 'Sem campanha') AS name,
      MAX(NULLIF(gmv_max_type, '')) AS type,
      COALESCE(SUM(spend), 0)::NUMERIC AS spend,
      COALESCE(SUM(gross_revenue), 0)::NUMERIC AS gross_revenue,
      COALESCE(SUM(orders_count), 0)::BIGINT AS orders
    FROM public.ad_spend
    WHERE date >= p_start AND date <= p_end
    GROUP BY 1
  ),
  top_campaigns AS (
    SELECT * FROM campaign_totals ORDER BY spend DESC LIMIT 10
  ),
  product_totals AS (
    SELECT
      COALESCE(NULLIF(item_group_id, ''), 'sem-produto') AS id,
      COALESCE(MAX(NULLIF(product_name, '')), MAX(NULLIF(item_group_id, '')), 'Sem produto') AS name,
      MAX(NULLIF(gmv_max_type, '')) AS type,
      COALESCE(SUM(spend), 0)::NUMERIC AS spend,
      COALESCE(SUM(gross_revenue), 0)::NUMERIC AS gross_revenue,
      COALESCE(SUM(orders_count), 0)::BIGINT AS orders,
      COALESCE(SUM(estimated_roi_credit), 0)::NUMERIC AS roi_credit,
      COALESCE(SUM(effective_spend), 0)::NUMERIC AS effective_spend
    FROM public.ad_spend_products
    WHERE date >= p_start AND date <= p_end
    GROUP BY 1
  ),
  top_products AS (
    SELECT * FROM product_totals ORDER BY spend DESC LIMIT 10
  ),
  creative_totals AS (
    SELECT
      COALESCE(NULLIF(creative_id, ''), 'sem-criativo') AS id,
      MAX(COALESCE(NULLIF(creative_id, ''), 'Sem criativo')) AS name,
      MAX(NULLIF(gmv_max_type, '')) AS type,
      COALESCE(SUM(spend), 0)::NUMERIC AS spend,
      COALESCE(SUM(gross_revenue), 0)::NUMERIC AS gross_revenue,
      COALESCE(SUM(orders_count), 0)::BIGINT AS orders,
      COALESCE(SUM(estimated_roi_credit), 0)::NUMERIC AS roi_credit,
      COALESCE(SUM(effective_spend), 0)::NUMERIC AS effective_spend
    FROM public.ad_spend_creatives
    WHERE date >= p_start AND date <= p_end
    GROUP BY 1
  ),
  top_creatives AS (
    SELECT * FROM creative_totals WHERE id <> '-1' ORDER BY spend DESC LIMIT 10
  ),
  totals AS (
    SELECT
      COALESCE((SELECT SUM(spend) FROM campaign_totals), 0)::NUMERIC AS spend_gross,
      COALESCE((SELECT SUM(gross_revenue) FROM campaign_totals), 0)::NUMERIC AS gross_revenue,
      COALESCE((SELECT SUM(orders) FROM campaign_totals), 0)::BIGINT AS orders,
      COALESCE((SELECT SUM(roi_credit) FROM product_totals), 0)::NUMERIC AS roi_credit,
      COALESCE((SELECT SUM(spend) FROM product_totals), 0)::NUMERIC AS product_attributed_spend
  )
  SELECT jsonb_build_object(
    'spend', GREATEST(0, totals.spend_gross - totals.roi_credit),
    'spendGross', totals.spend_gross,
    'grossRevenue', totals.gross_revenue,
    'orders', totals.orders,
    'roiCredit', totals.roi_credit,
    'effectiveSpend', GREATEST(0, totals.spend_gross - totals.roi_credit),
    'productAttributedSpend', totals.product_attributed_spend,
    'campaigns', COALESCE((SELECT jsonb_agg(to_jsonb(top_campaigns) ORDER BY spend DESC) FROM top_campaigns), '[]'::JSONB),
    'products', COALESCE((SELECT jsonb_agg(to_jsonb(top_products) ORDER BY spend DESC) FROM top_products), '[]'::JSONB),
    'creatives', COALESCE((SELECT jsonb_agg(to_jsonb(top_creatives) ORDER BY spend DESC) FROM top_creatives), '[]'::JSONB),
    'productTotals', COALESCE((SELECT jsonb_agg(to_jsonb(product_totals) ORDER BY spend DESC) FROM product_totals), '[]'::JSONB)
  )
  FROM totals;
$$;

GRANT EXECUTE ON FUNCTION public.get_sg_ad_spend_summary(DATE, DATE) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_sg_margin_summary(
  p_start TIMESTAMPTZ,
  p_end TIMESTAMPTZ
) RETURNS JSONB LANGUAGE sql STABLE AS $$
WITH scoped_orders AS MATERIALIZED (
  SELECT
    o.id,
    o.paid_time,
    o.recipient_state,
    o.sub_total,
    o.original_total_product_price,
    o.seller_discount,
    o.platform_discount,
    o.shipping_fee,
    o.shipping_fee_seller_discount,
    o.total_amount,
    COALESCE(o.sale_fee, 0) AS sale_fee,
    o.order_type,
    o.status,
    o.return_status,
    (
      COALESCE(o.original_total_product_price, o.sub_total)
      - COALESCE(o.seller_discount, 0)
      - COALESCE(o.platform_discount, 0)
      + COALESCE(o.shipping_fee, 0)
    ) AS net_revenue
  FROM public.tiktok_orders o
  WHERE o.paid_time IS NOT NULL
    AND o.paid_time >= p_start
    AND o.paid_time < p_end
),
non_sample_orders AS MATERIALIZED (
  SELECT * FROM scoped_orders
  WHERE order_type IS NULL OR order_type <> 'SELLER_FUND_FREE_SAMPLE'
),
sample_orders AS MATERIALIZED (
  SELECT * FROM scoped_orders
  WHERE order_type = 'SELLER_FUND_FREE_SAMPLE'
),
active_orders AS (
  SELECT *
  FROM non_sample_orders
  WHERE COALESCE(status, '') NOT IN ('CANCELLED', 'ON_HOLD')
    AND COALESCE(return_status, '') NOT IN (
      'RETURN_OR_REFUND_REQUEST_COMPLETE',
      'RETURN_OR_REFUND_REQUEST_SUCCESS'
    )
),
cancelled_totals AS (
  SELECT
    COUNT(*) AS cancelled_count,
    COALESCE(SUM(COALESCE(sub_total, 0)), 0) AS cancelled_revenue,
    COALESCE(SUM(COALESCE(shipping_fee_seller_discount, 0)), 0) AS cancelled_shipping_cost
  FROM non_sample_orders
  WHERE status IN ('CANCELLED', 'ON_HOLD')
),
refunded_totals AS (
  SELECT
    COUNT(*) AS refunded_count,
    COALESCE(SUM(COALESCE(original_total_product_price, sub_total) - COALESCE(seller_discount, 0)), 0) AS refunded_revenue,
    COALESCE(SUM(COALESCE(shipping_fee_seller_discount, 0)), 0) AS refunded_shipping_cost
  FROM non_sample_orders
  WHERE return_status IN ('RETURN_OR_REFUND_REQUEST_COMPLETE', 'RETURN_OR_REFUND_REQUEST_SUCCESS')
),
returns_totals AS (
  SELECT
    COUNT(*) AS return_count,
    COALESCE(SUM(COALESCE(original_total_product_price, sub_total) - COALESCE(seller_discount, 0)), 0) AS return_revenue,
    COALESCE(SUM(COALESCE(shipping_fee_seller_discount, 0)), 0) AS return_shipping_cost
  FROM non_sample_orders
  WHERE return_status IS NOT NULL AND return_status <> 'RETURN_OR_REFUND_REQUEST_CANCEL'
),
sample_totals AS (
  SELECT
    COUNT(*) AS sample_count,
    COALESCE(SUM(COALESCE(shipping_fee, 0)), 0) AS sample_shipping_cost
  FROM sample_orders
),
sample_items AS (
  SELECT COALESCE(SUM(li.quantity * COALESCE(p.cmv_unit, 0)), 0) AS sample_cmv
  FROM public.tiktok_order_line_items li
  JOIN sample_orders s ON s.id = li.order_id
  LEFT JOIN public.products p ON p.sku = li.sku_id
),
active_line_items AS (
  SELECT
    ao.id AS order_id,
    ao.net_revenue,
    ao.total_amount,
    ao.paid_time,
    ao.recipient_state,
    ao.sale_fee,
    ao.shipping_fee_seller_discount AS shipping_cost,
    ao.shipping_fee AS buyer_shipping,
    ao.platform_discount,
    li.sku_id,
    li.product_id,
    li.product_name,
    li.sku_name,
    li.quantity,
    COALESCE(li.sale_price, 0) AS sale_price,
    p.sku AS product_sku,
    p.name AS product_title,
    p.ad_item_group_id,
    COALESCE(p.cmv_unit, 0) AS cmv_unit
  FROM active_orders ao
  JOIN public.tiktok_order_line_items li ON li.order_id = ao.id
  LEFT JOIN public.products p ON p.sku = li.sku_id
),
order_cmv AS (
  SELECT order_id, SUM(cmv_unit * quantity) AS total_cmv
  FROM active_line_items
  GROUP BY order_id
),
order_margin AS (
  SELECT
    ao.id,
    ao.paid_time,
    ao.recipient_state,
    ao.net_revenue,
    ao.sale_fee,
    COALESCE(oc.total_cmv, 0) AS cmv,
    COALESCE(ao.shipping_fee_seller_discount, 0) AS shipping_cost,
    COALESCE(ao.shipping_fee, 0) AS buyer_shipping,
    COALESCE(ao.platform_discount, 0) AS platform_discount,
    COALESCE(ao.total_amount, 0) AS total_amount
  FROM active_orders ao
  LEFT JOIN order_cmv oc ON oc.order_id = ao.id
),
totals AS (
  SELECT
    COUNT(*) AS order_count,
    COALESCE(SUM(net_revenue), 0) AS revenue,
    COALESCE(SUM(cmv), 0) AS cmv,
    COALESCE(SUM(sale_fee), 0) AS sale_fee,
    COALESCE(SUM(shipping_cost), 0) AS shipping_cost,
    COALESCE(SUM(buyer_shipping), 0) AS buyer_shipping_fee,
    COALESCE(SUM(platform_discount), 0) AS platform_discount,
    COALESCE(SUM(total_amount), 0) AS active_total_amount
  FROM order_margin
),
totals_units AS (
  SELECT COALESCE(SUM(quantity), 0) AS units_sold FROM active_line_items
),
ad_spend_total AS (
  SELECT
    COALESCE(SUM(effective_spend), 0)::NUMERIC AS product_spend,
    COALESCE((
      SELECT SUM(spend)
      FROM public.ad_spend a
      WHERE a.date >= (p_start AT TIME ZONE 'America/Sao_Paulo')::DATE
        AND a.date < (p_end AT TIME ZONE 'America/Sao_Paulo')::DATE
    ), 0)::NUMERIC AS campaign_spend
  FROM public.ad_spend_products ap
  WHERE ap.date >= (p_start AT TIME ZONE 'America/Sao_Paulo')::DATE
    AND ap.date < (p_end AT TIME ZONE 'America/Sao_Paulo')::DATE
),
fee_orders AS (
  SELECT COUNT(*) AS sale_fee_orders_count, COALESCE(SUM(net_revenue), 0) AS sale_fee_orders_revenue
  FROM order_margin
  WHERE sale_fee > 0
),
by_date AS (
  SELECT DATE(paid_time AT TIME ZONE 'America/Sao_Paulo') AS d, SUM(net_revenue) AS revenue, COUNT(*) AS orders
  FROM order_margin
  GROUP BY 1
  ORDER BY 1
),
by_state AS (
  SELECT recipient_state AS state, COUNT(*) AS order_count, SUM(net_revenue) AS revenue
  FROM order_margin
  WHERE recipient_state IS NOT NULL
  GROUP BY 1
),
by_sku AS (
  SELECT
    sku_id AS sku,
    COALESCE(MAX(product_title), MAX(ali.product_name) || ' - ' || MAX(ali.sku_name), sku_id) AS title,
    COALESCE(SUM(quantity), 0) AS units,
    COALESCE(SUM(quantity * cmv_unit), 0) AS cmv,
    COALESCE(SUM(
      quantity * sale_price * COALESCE(net_revenue / NULLIF(total_amount - COALESCE(buyer_shipping, 0), 0), 1)
    ), 0) AS revenue,
    COALESCE(SUM(DISTINCT ap.effective_spend), 0) AS ad_spend
  FROM active_line_items ali
  LEFT JOIN public.ad_spend_products ap
    ON ap.item_group_id = ali.ad_item_group_id
   AND ap.date >= (p_start AT TIME ZONE 'America/Sao_Paulo')::DATE
   AND ap.date < (p_end AT TIME ZONE 'America/Sao_Paulo')::DATE
  WHERE sku_id IS NOT NULL
  GROUP BY sku_id
),
missing_cmv AS (
  SELECT COUNT(DISTINCT sku_id) AS missing_cmv_skus
  FROM active_line_items
  WHERE sku_id IS NOT NULL AND (product_sku IS NULL OR cmv_unit <= 0)
),
missing_fee AS (
  SELECT COUNT(*) AS missing_fee_orders FROM active_orders WHERE sale_fee = 0
),
financial_breakdown AS (
  SELECT
    ABS(COALESCE(SUM(COALESCE(st.fee_amount, 0)), 0)) AS fees_total,
    ABS(COALESCE(SUM(COALESCE(st.platform_commission_amount, 0)), 0)) AS platform_commission,
    ABS(COALESCE(SUM(COALESCE(st.affiliate_commission_amount, 0)), 0)) AS affiliate_commission,
    ABS(COALESCE(SUM(COALESCE(st.affiliate_ads_commission_amount, 0)), 0)) AS affiliate_ads_commission,
    ABS(COALESCE(SUM(COALESCE(st.affiliate_partner_commission_amount, 0)), 0)) AS affiliate_partner_commission,
    ABS(COALESCE(SUM(COALESCE(st.referral_fee_amount, 0)), 0)) AS referral_fee,
    ABS(COALESCE(SUM(COALESCE(st.transaction_fee_amount, 0)), 0)) AS transaction_fee
  FROM public.tiktok_statement_transactions st
  JOIN active_orders ao ON ao.id = st.order_id
  WHERE st.type = 'ORDER'
),
shipping_breakdown AS (
  SELECT ABS(COALESCE(SUM(COALESCE(st.shipping_cost_amount, st.actual_return_shipping_fee_amount, 0)), 0)) AS seller_shipping_cost
  FROM public.tiktok_statement_transactions st
  JOIN non_sample_orders nso ON nso.id = st.order_id
  WHERE st.type = 'ORDER'
),
logistics_reimbursement AS (
  SELECT COALESCE(SUM(COALESCE(st.adjustment_amount, 0)), 0) AS amount, COUNT(*) AS n
  FROM public.tiktok_statement_transactions st
  JOIN non_sample_orders nso ON nso.id = st.adjustment_order_id
  WHERE st.type = 'LOGISTICS_REIMBURSEMENT'
),
platform_reimbursement AS (
  SELECT COALESCE(SUM(COALESCE(st.adjustment_amount, 0)), 0) AS amount, COUNT(*) AS n
  FROM public.tiktok_statement_transactions st
  JOIN non_sample_orders nso ON nso.id = st.adjustment_order_id
  WHERE st.type = 'PLATFORM_REIMBURSEMENT'
)
SELECT jsonb_build_object(
  'revenue', totals.revenue,
  'orderCount', totals.order_count,
  'unitsSold', totals_units.units_sold,
  'avgTicket', CASE WHEN totals.order_count > 0 THEN totals.revenue / totals.order_count ELSE 0 END,
  'gmv', gmv.total_amount,
  'cancelledCount', cancelled_totals.cancelled_count,
  'cancelledRevenue', cancelled_totals.cancelled_revenue,
  'cancelledShippingCost', cancelled_totals.cancelled_shipping_cost,
  'refundedCount', refunded_totals.refunded_count,
  'refundedRevenue', refunded_totals.refunded_revenue,
  'refundedShippingCost', refunded_totals.refunded_shipping_cost,
  'returnCount', returns_totals.return_count,
  'returnRevenue', returns_totals.return_revenue,
  'returnShippingCost', returns_totals.return_shipping_cost,
  'cmv', totals.cmv,
  'saleFee', totals.sale_fee,
  'saleFeeOrdersCount', fee_orders.sale_fee_orders_count,
  'saleFeeOrdersRevenue', fee_orders.sale_fee_orders_revenue,
  'shippingCost', totals.shipping_cost,
  'buyerShippingFee', totals.buyer_shipping_fee,
  'platformDiscount', totals.platform_discount,
  'adSpend', GREATEST(ad_spend_total.product_spend, ad_spend_total.campaign_spend),
  'contributionMargin',
    totals.revenue + totals.platform_discount + logistics_reimbursement.amount
    - totals.cmv - totals.sale_fee - totals.shipping_cost
    - GREATEST(ad_spend_total.product_spend, ad_spend_total.campaign_spend),
  'marginPct',
    CASE WHEN totals.revenue > 0 THEN (
      totals.revenue + totals.platform_discount + logistics_reimbursement.amount
      - totals.cmv - totals.sale_fee - totals.shipping_cost
      - GREATEST(ad_spend_total.product_spend, ad_spend_total.campaign_spend)
    ) / totals.revenue ELSE 0 END,
  'sampleCount', sample_totals.sample_count,
  'sampleShippingCost', sample_totals.sample_shipping_cost,
  'sampleCmv', sample_items.sample_cmv,
  'missingCmvSkus', missing_cmv.missing_cmv_skus,
  'missingFeeOrders', missing_fee.missing_fee_orders,
  'platformCommission', financial_breakdown.platform_commission,
  'affiliateCommission', financial_breakdown.affiliate_commission + financial_breakdown.affiliate_ads_commission + financial_breakdown.affiliate_partner_commission,
  'affiliateCommissionDirect', financial_breakdown.affiliate_commission,
  'affiliateAdsCommission', financial_breakdown.affiliate_ads_commission,
  'affiliatePartnerCommission', financial_breakdown.affiliate_partner_commission,
  'referralFee', financial_breakdown.referral_fee,
  'transactionFee', financial_breakdown.transaction_fee,
  'serviceFee', GREATEST(
    0,
    financial_breakdown.fees_total
      - financial_breakdown.platform_commission
      - financial_breakdown.affiliate_commission
      - financial_breakdown.affiliate_ads_commission
      - financial_breakdown.affiliate_partner_commission
      - financial_breakdown.referral_fee
      - financial_breakdown.transaction_fee
  ),
  'taxesAndFeesTotal', financial_breakdown.fees_total,
  'sellerShippingCost', shipping_breakdown.seller_shipping_cost,
  'logisticsReimbursement', logistics_reimbursement.amount,
  'logisticsReimbursementCount', logistics_reimbursement.n,
  'platformReimbursement', platform_reimbursement.amount,
  'byDate', COALESCE((SELECT jsonb_agg(jsonb_build_object('date', d, 'revenue', revenue, 'orders', orders)) FROM by_date), '[]'::jsonb),
  'byState', COALESCE((SELECT jsonb_agg(jsonb_build_object('state', state, 'orderCount', order_count, 'revenue', revenue)) FROM by_state), '[]'::jsonb),
  'bySku', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'sku', sku,
      'title', title,
      'units', units,
      'revenue', revenue,
      'cmv', cmv,
      'adSpend', ad_spend,
      'margin', revenue - cmv - ad_spend,
      'marginPct', CASE WHEN revenue > 0 THEN (revenue - cmv - ad_spend) / revenue ELSE 0 END
    ) ORDER BY revenue DESC)
    FROM by_sku
  ), '[]'::jsonb)
)
FROM totals
CROSS JOIN (SELECT COALESCE(SUM(COALESCE(total_amount, 0)), 0) AS total_amount FROM non_sample_orders) AS gmv
CROSS JOIN totals_units
CROSS JOIN ad_spend_total
CROSS JOIN fee_orders
CROSS JOIN cancelled_totals
CROSS JOIN refunded_totals
CROSS JOIN returns_totals
CROSS JOIN sample_totals
CROSS JOIN sample_items
CROSS JOIN missing_cmv
CROSS JOIN missing_fee
CROSS JOIN financial_breakdown
CROSS JOIN shipping_breakdown
CROSS JOIN logistics_reimbursement
CROSS JOIN platform_reimbursement;
$$;

GRANT EXECUTE ON FUNCTION public.get_sg_margin_summary(TIMESTAMPTZ, TIMESTAMPTZ) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
