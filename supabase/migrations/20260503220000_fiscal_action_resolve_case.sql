ALTER TABLE public.fiscal_action_requests
  DROP CONSTRAINT IF EXISTS fiscal_action_requests_action_check;

ALTER TABLE public.fiscal_action_requests
  ADD CONSTRAINT fiscal_action_requests_action_check
    CHECK (action IN ('resolve_fiscal_case', 'cancel_original_nfe', 'create_return_nfe', 'send_return_nfe'));

DROP POLICY IF EXISTS "insert_fiscal_action_requests"
  ON public.fiscal_action_requests;

CREATE POLICY "insert_fiscal_action_requests"
  ON public.fiscal_action_requests
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    status = 'queued'
    AND action IN ('resolve_fiscal_case', 'cancel_original_nfe', 'create_return_nfe', 'send_return_nfe')
  );

NOTIFY pgrst, 'reload schema';
