-- Allow the SG Hub frontend to read TikTok Ads and CMV mapping data through
-- anon/authenticated Supabase clients. The sync worker writes with service_role.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'products'
      AND policyname = 'read_all_products'
  ) THEN
    CREATE POLICY "read_all_products"
      ON public.products
      FOR SELECT
      TO anon, authenticated
      USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'ad_spend'
      AND policyname = 'read_all_ad_spend'
  ) THEN
    CREATE POLICY "read_all_ad_spend"
      ON public.ad_spend
      FOR SELECT
      TO anon, authenticated
      USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'ad_spend_products'
      AND policyname = 'read_all_ad_spend_products'
  ) THEN
    CREATE POLICY "read_all_ad_spend_products"
      ON public.ad_spend_products
      FOR SELECT
      TO anon, authenticated
      USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'ad_spend_creatives'
      AND policyname = 'read_all_ad_spend_creatives'
  ) THEN
    CREATE POLICY "read_all_ad_spend_creatives"
      ON public.ad_spend_creatives
      FOR SELECT
      TO anon, authenticated
      USING (true);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
