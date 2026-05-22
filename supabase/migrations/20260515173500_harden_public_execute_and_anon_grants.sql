-- Defense-in-depth after tightening RLS:
-- keep internal SG Hub data unavailable to anonymous/PostgREST clients and avoid
-- future leaks from Postgres' default PUBLIC function EXECUTE privilege.

REVOKE USAGE ON SCHEMA public FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA public TO authenticated, service_role;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon;

-- Service workers and Edge Functions use service_role and should continue to be
-- able to execute internal helper RPCs after PUBLIC is revoked.
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- Frontend RPCs available only after Supabase Auth attaches an authenticated JWT.
GRANT EXECUTE ON FUNCTION public.get_dashboard_overview(timestamptz, timestamptz, timestamptz, timestamptz)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ml_sales_summary(timestamptz, timestamptz)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ns_sales_summary(timestamptz, timestamptz, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_shopee_sales_summary(timestamptz, timestamptz)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_tiktok_sales_summary(timestamptz, timestamptz)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_cancelled_orders_summary(timestamptz, timestamptz)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_sg_ad_spend_summary(date, date)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_tiktok_sku_product_revenue(timestamptz, timestamptz)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ml_finance_summary(timestamptz, timestamptz)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_tiktok_finance_statements_by_sale_period(timestamptz, timestamptz)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_tiktok_finance_statement_transactions_by_sale_period(text, timestamptz, timestamptz)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ns_customer_metrics(timestamptz, timestamptz, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_site_coupon_affiliate_summary(timestamptz, timestamptz)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_site_coupon_config(text, text, integer, timestamptz, timestamptz, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_tiktok_recent_fee_rate(timestamptz)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
