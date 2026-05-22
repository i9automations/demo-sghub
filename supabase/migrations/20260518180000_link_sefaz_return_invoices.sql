-- Link return invoices captured via SEFAZ DF-e back onto fiscal audits.
--
-- When a buyer, Meli, or any third party emits an NF de devolução / NF de
-- entrada against Saint Germain that references our original sale NF, the
-- SEFAZ DF-e worker pulls it into public.sefaz_dfe_documents with the
-- original key listed in referenced_access_keys[]. Today nothing wires that
-- back to fiscal_cancellation_audits, so we'd happily emit a duplicate.
--
-- This RPC scans audits whose return_invoice_* is empty and whose
-- original_invoice_key is non-empty, then looks for any authorized SEFAZ
-- doc (recipient is SG, status authorized or received) whose
-- referenced_access_keys contains that key. Returns the count of rows
-- linked. Runs after link_meli_full_return_invoices so the Meli-side
-- match takes priority.

CREATE OR REPLACE FUNCTION public.link_sefaz_return_invoices(
  p_limit integer DEFAULT 200,
  p_sg_cnpj text DEFAULT '40772534000150'
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
BEGIN
  WITH targets AS (
    SELECT a.case_key, a.original_invoice_key
    FROM public.fiscal_cancellation_audits a
    WHERE a.return_invoice_id IS NULL
      AND COALESCE(a.original_invoice_key, '') <> ''
    LIMIT GREATEST(1, p_limit)
  ),
  picked AS (
    SELECT DISTINCT ON (t.case_key)
      t.case_key,
      d.access_key             AS return_invoice_key,
      d.invoice_number         AS return_invoice_number,
      d.invoice_series         AS return_invoice_series,
      d.status                 AS return_invoice_status,
      d.issued_at              AS return_invoice_issued_at,
      d.total_amount           AS return_invoice_amount
    FROM targets t
    JOIN public.sefaz_dfe_documents d
      ON d.recipient_cnpj = p_sg_cnpj
     AND t.original_invoice_key = ANY (d.referenced_access_keys)
     AND d.status IN ('authorized', 'received')
    ORDER BY t.case_key, d.issued_at DESC NULLS LAST, d.access_key
  ),
  updated AS (
    UPDATE public.fiscal_cancellation_audits a
    SET
      return_invoice_id        = COALESCE(a.return_invoice_id, p.return_invoice_key),
      return_invoice_number    = p.return_invoice_number,
      return_invoice_series    = p.return_invoice_series,
      return_invoice_key       = p.return_invoice_key,
      return_invoice_status    = p.return_invoice_status,
      return_invoice_issued_at = p.return_invoice_issued_at,
      return_invoice_amount    = p.return_invoice_amount,
      decision_status          = 'return_invoice_authorized',
      updated_at               = now()
    FROM picked p
    WHERE a.case_key = p.case_key
    RETURNING a.case_key
  )
  SELECT COUNT(*) INTO v_count FROM updated;

  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.link_sefaz_return_invoices(integer, text)
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
