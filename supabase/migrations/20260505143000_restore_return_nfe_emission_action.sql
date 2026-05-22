DROP POLICY IF EXISTS "insert_fiscal_action_requests"
  ON public.fiscal_action_requests;

CREATE POLICY "insert_fiscal_action_requests"
  ON public.fiscal_action_requests
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    status = 'queued'
    AND action IN ('resolve_fiscal_case', 'create_return_nfe')
  );

NOTIFY pgrst, 'reload schema';
