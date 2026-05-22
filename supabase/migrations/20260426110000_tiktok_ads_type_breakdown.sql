-- Add Product/LIVE GMV Max breakdown to the TikTok Ads summary RPC.
-- The dashboard still sums every row in ad_spend, so adding LIVE GMV Max rows
-- to the sync will make the total match Seller Center's combined top cards.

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
      COALESCE(NULLIF(gmv_max_type, ''), 'UNKNOWN') AS type,
      COALESCE(SUM(spend), 0)::NUMERIC AS spend,
      COALESCE(SUM(gross_revenue), 0)::NUMERIC AS gross_revenue,
      COALESCE(SUM(orders_count), 0)::BIGINT AS orders
    FROM public.ad_spend
    WHERE date >= p_start AND date <= p_end
    GROUP BY
      COALESCE(NULLIF(campaign_id, ''), 'sem-campanha'),
      COALESCE(NULLIF(gmv_max_type, ''), 'UNKNOWN')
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
  type_campaign_totals AS (
    SELECT
      COALESCE(NULLIF(gmv_max_type, ''), 'UNKNOWN') AS type,
      COALESCE(SUM(spend), 0)::NUMERIC AS spend,
      COALESCE(SUM(gross_revenue), 0)::NUMERIC AS gross_revenue,
      COALESCE(SUM(orders_count), 0)::BIGINT AS orders
    FROM public.ad_spend
    WHERE date >= p_start AND date <= p_end
    GROUP BY 1
  ),
  type_credit_totals AS (
    SELECT
      COALESCE(NULLIF(gmv_max_type, ''), 'UNKNOWN') AS type,
      COALESCE(SUM(spend), 0)::NUMERIC AS product_attributed_spend,
      COALESCE(SUM(estimated_roi_credit), 0)::NUMERIC AS roi_credit,
      COALESCE(SUM(effective_spend), 0)::NUMERIC AS effective_spend
    FROM public.ad_spend_products
    WHERE date >= p_start AND date <= p_end
    GROUP BY 1
  ),
  type_totals AS (
    SELECT
      c.type,
      c.spend,
      c.gross_revenue,
      c.orders,
      COALESCE(pc.roi_credit, 0)::NUMERIC AS roi_credit,
      COALESCE(pc.effective_spend, GREATEST(0, c.spend - COALESCE(pc.roi_credit, 0)))::NUMERIC AS effective_spend,
      COALESCE(pc.product_attributed_spend, 0)::NUMERIC AS product_attributed_spend
    FROM type_campaign_totals c
    LEFT JOIN type_credit_totals pc ON pc.type = c.type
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
    'spend', totals.spend_gross,
    'spendGross', totals.spend_gross,
    'grossRevenue', totals.gross_revenue,
    'orders', totals.orders,
    'roiCredit', totals.roi_credit,
    'effectiveSpend', GREATEST(0, totals.spend_gross - totals.roi_credit),
    'productAttributedSpend', totals.product_attributed_spend,
    'types', COALESCE((SELECT jsonb_agg(to_jsonb(type_totals) ORDER BY spend DESC) FROM type_totals), '[]'::JSONB),
    'campaigns', COALESCE((SELECT jsonb_agg(to_jsonb(top_campaigns) ORDER BY spend DESC) FROM top_campaigns), '[]'::JSONB),
    'products', COALESCE((SELECT jsonb_agg(to_jsonb(top_products) ORDER BY spend DESC) FROM top_products), '[]'::JSONB),
    'creatives', COALESCE((SELECT jsonb_agg(to_jsonb(top_creatives) ORDER BY spend DESC) FROM top_creatives), '[]'::JSONB),
    'productTotals', COALESCE((SELECT jsonb_agg(to_jsonb(product_totals) ORDER BY spend DESC) FROM product_totals), '[]'::JSONB)
  )
  FROM totals;
$$;

GRANT EXECUTE ON FUNCTION public.get_sg_ad_spend_summary(DATE, DATE) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
