-- Link Meli Full devolution invoices (when Meli emits one) onto the
-- fiscal_cancellation_audits row so Saint Germain doesn't re-emit a NF de
-- entrada that already exists.
--
-- meli-sync-full-invoices already pulls every NF Meli Full emits in SG's
-- name into public.mercadolivre_invoices (incl. invoice_type='devolution').
-- Today nothing wires those rows back to the fiscal audit — so the actions
-- worker walks past the existing devolution and either emits a duplicate
-- via Bling or (more often) bails with no_original_invoice_do_not_emit.
--
-- This RPC scans ml_full audits whose return_invoice is empty, finds a
-- matching authorized devolution invoice for the same order, and copies the
-- relevant fields. Returns the count of rows touched so the worker can log
-- meaningful progress.

CREATE OR REPLACE FUNCTION public.link_meli_full_return_invoices(
  p_limit integer DEFAULT 200
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
BEGIN
  WITH targets AS (
    SELECT
      a.case_key,
      a.marketplace_order_id,
      a.original_invoice_id
    FROM public.fiscal_cancellation_audits a
    JOIN public.fiscal_cancellation_candidates c USING (case_key)
    WHERE c.marketplace = 'ml'
      AND c.is_full = true
      AND a.return_invoice_id IS NULL
      AND EXISTS (
        SELECT 1
        FROM public.mercadolivre_invoices i
        WHERE i.order_id = a.marketplace_order_id
          AND i.invoice_type = 'devolution'
          AND i.status = 'authorized'
      )
    LIMIT GREATEST(1, p_limit)
  ),
  picked AS (
    SELECT DISTINCT ON (t.case_key)
      t.case_key,
      i.id            AS return_invoice_id,
      i.invoice_number AS return_invoice_number,
      i.invoice_key   AS return_invoice_key,
      i.status        AS return_invoice_status,
      i.authorization_date AS return_invoice_issued_at,
      i.total_amount  AS return_invoice_amount
    FROM targets t
    JOIN public.mercadolivre_invoices i
      ON i.order_id = t.marketplace_order_id
     AND i.invoice_type = 'devolution'
     AND i.status = 'authorized'
    ORDER BY t.case_key, i.authorization_date DESC NULLS LAST, i.id
  ),
  updated AS (
    UPDATE public.fiscal_cancellation_audits a
    SET
      return_invoice_id       = p.return_invoice_id,
      return_invoice_number   = p.return_invoice_number,
      return_invoice_key      = p.return_invoice_key,
      return_invoice_status   = p.return_invoice_status,
      return_invoice_issued_at = p.return_invoice_issued_at,
      return_invoice_amount   = p.return_invoice_amount,
      decision_status         = 'return_invoice_authorized',
      updated_at              = now()
    FROM picked p
    WHERE a.case_key = p.case_key
    RETURNING a.case_key
  )
  SELECT COUNT(*) INTO v_count FROM updated;

  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.link_meli_full_return_invoices(integer)
  TO anon, authenticated, service_role;

-- Schedule via pg_cron — every 10 min, batches of 200 at a time.
DO $$
BEGIN
  PERFORM cron.unschedule('link_meli_full_return_invoices_every_10min')
  WHERE EXISTS (
    SELECT 1 FROM cron.job WHERE jobname = 'link_meli_full_return_invoices_every_10min'
  );
EXCEPTION WHEN OTHERS THEN
  -- ignore: cron schema may not exist on the linked project
  NULL;
END;
$$;

SELECT cron.schedule(
  'link_meli_full_return_invoices_every_10min',
  '*/10 * * * *',
  $job$SELECT public.link_meli_full_return_invoices(200);$job$
);

NOTIFY pgrst, 'reload schema';
