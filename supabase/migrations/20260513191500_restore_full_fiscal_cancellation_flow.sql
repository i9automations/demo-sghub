BEGIN;

INSERT INTO public.fiscal_action_requests (
  case_key,
  marketplace,
  marketplace_order_id,
  action,
  status,
  justification,
  requested_by,
  request_payload
)
SELECT
  ao.case_key,
  ao.marketplace,
  ao.marketplace_order_id,
  'resolve_fiscal_case',
  'queued',
  'Reauditoria fiscal automatica para fluxo completo de cancelamento: auditar evidencias e emitir quando elegivel.',
  'financeiro_cancelamentos_bulk_ui',
  jsonb_build_object(
    'decision_status', ao.decision_status,
    'bling_lookup_status', ao.bling_lookup_status,
    'marketplace_status', ao.marketplace_status,
    'marketplace_substatus', ao.marketplace_substatus,
    'case_type', ao.case_type,
    'paid_at', ao.paid_at,
    'event_at', ao.event_at,
    'amount', ao.amount,
    'customer_name', ao.customer_name,
    'fulfillment_type', ao.fulfillment_type,
    'shipping_carrier', ao.shipping_carrier,
    'marketplace_context', ao.marketplace_context,
    'source', 'bulk_repair_full_flow',
    'action_requested', 'resolve_fiscal_case'
  )
FROM public.fiscal_cancellation_audited_orders ao
WHERE ao.decision_status IN (
    'needs_bling_lookup',
    'within_24h_check_original_invoice',
    'bling_rate_limited_recheck_pending'
  )
  AND EXISTS (
    SELECT 1
    FROM public.fiscal_action_requests cancelled
    WHERE cancelled.case_key = ao.case_key
      AND cancelled.action = 'create_return_nfe'
      AND cancelled.status = 'cancelled'
      AND cancelled.response_payload->>'reason' = 'pending_audit_not_emission_ready'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.fiscal_action_requests active
    WHERE active.case_key = ao.case_key
      AND active.status IN ('queued', 'processing')
      AND active.action IN ('resolve_fiscal_case', 'create_return_nfe')
  );

NOTIFY pgrst, 'reload schema';

COMMIT;
