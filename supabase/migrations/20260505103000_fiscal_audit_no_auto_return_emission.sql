UPDATE public.fiscal_action_requests
SET
  status = 'cancelled',
  error_message = NULL,
  response_payload = COALESCE(response_payload, '{}'::jsonb) || jsonb_build_object(
    'cancelled_by_migration', true,
    'reason', 'Emissao automatica de NF de entrada/devolucao desativada; use resolve_fiscal_case para reauditoria e evidencias.'
  ),
  processed_at = COALESCE(processed_at, NOW()),
  updated_at = NOW()
WHERE action IN ('create_return_nfe', 'cancel_original_nfe', 'send_return_nfe')
  AND status IN ('queued', 'processing');

DROP POLICY IF EXISTS "insert_fiscal_action_requests"
  ON public.fiscal_action_requests;

CREATE POLICY "insert_fiscal_action_requests"
  ON public.fiscal_action_requests
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    status = 'queued'
    AND action = 'resolve_fiscal_case'
  );

NOTIFY pgrst, 'reload schema';
