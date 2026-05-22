-- Auto-enqueue para cancelamentos fiscais a partir de 2026-05-01 (BRT).
--
-- Liga `automation_enabled = true` nos cases existentes com event_at >= 2026-05-01,
-- adiciona trigger para manter a marcacao em novos audits, e cria a view
-- `fiscal_cancellation_auto_enqueue_queue` consumida pelo cron na VPS nova.

BEGIN;

-- 1. Backfill: liga automation_enabled para audits existentes cujos candidates
-- estao no escopo coberto:
--   - Qualquer marketplace com event_at >= 2026-05-01 BRT
--   - TikTok adicional com event_at >= 2026-03-01 BRT (backlog de marco+abril)
UPDATE public.fiscal_cancellation_audits a
SET
  automation_enabled = true,
  updated_at = now()
FROM public.fiscal_cancellation_candidates c
WHERE
  a.case_key = c.case_key
  AND a.automation_enabled = false
  AND (
    c.event_at >= '2026-05-01 00:00:00-03'::timestamptz
    OR (
      c.marketplace = 'tiktok'
      AND c.event_at >= '2026-03-01 00:00:00-03'::timestamptz
    )
  );

-- 2. Trigger para acender automation_enabled em novos audits que entrarem.
-- Regras:
--   - Qualquer marketplace a partir de 2026-05-01
--   - TikTok adicional a partir de 2026-03-01 (backlog de marco+abril)
CREATE OR REPLACE FUNCTION public.fiscal_audit_set_automation_default()
RETURNS TRIGGER
LANGUAGE plpgsql AS
$$
DECLARE
  candidate_event_at timestamptz;
  candidate_marketplace text;
BEGIN
  IF NEW.automation_enabled IS TRUE THEN
    RETURN NEW;
  END IF;

  SELECT c.event_at, c.marketplace
    INTO candidate_event_at, candidate_marketplace
    FROM public.fiscal_cancellation_candidates c
   WHERE c.case_key = NEW.case_key;

  IF candidate_event_at IS NOT NULL THEN
    IF candidate_event_at >= '2026-05-01 00:00:00-03'::timestamptz THEN
      NEW.automation_enabled := true;
    ELSIF candidate_marketplace = 'tiktok'
          AND candidate_event_at >= '2026-03-01 00:00:00-03'::timestamptz THEN
      NEW.automation_enabled := true;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fiscal_audit_set_automation
  ON public.fiscal_cancellation_audits;

CREATE TRIGGER trg_fiscal_audit_set_automation
  BEFORE INSERT ON public.fiscal_cancellation_audits
  FOR EACH ROW
  EXECUTE FUNCTION public.fiscal_audit_set_automation_default();

-- 3. View que o cron auto-enqueue consome. Reproduz a logica de
-- `getBulkFiscalAction` (src/hooks/useFiscalCancellations.ts) em SQL.
DROP VIEW IF EXISTS public.fiscal_cancellation_auto_enqueue_queue;

CREATE VIEW public.fiscal_cancellation_auto_enqueue_queue AS
SELECT
  ao.case_key,
  ao.marketplace,
  ao.marketplace_order_id,
  ao.marketplace_status,
  ao.marketplace_substatus,
  ao.case_type,
  ao.decision_status,
  ao.bling_lookup_status,
  ao.needs_manual_review,
  ao.event_at,
  ao.paid_at,
  ao.amount,
  ao.customer_name,
  ao.fulfillment_type,
  ao.shipping_carrier,
  ao.original_invoice_id,
  ao.original_invoice_number,
  ao.original_invoice_series,
  ao.original_invoice_key,
  ao.original_invoice_status,
  ao.original_invoice_issued_at,
  ao.original_invoice_amount,
  ao.return_invoice_id,
  ao.marketplace_context
FROM public.fiscal_cancellation_audited_orders ao
JOIN public.fiscal_cancellation_audits a
  ON a.case_key = ao.case_key
WHERE
  (
    ao.event_at >= '2026-05-01 00:00:00-03'::timestamptz
    OR (
      ao.marketplace = 'tiktok'
      AND ao.event_at >= '2026-03-01 00:00:00-03'::timestamptz
    )
  )
  AND ao.automation_enabled = true
  AND ao.has_active_return_invoice = false
  -- Audit do Bling precisa ter rodado: garante original_invoice_id populado
  -- antes do worker tentar emitir (sem isso ele rejeita com needs_bling_lookup).
  AND a.last_checked_at IS NOT NULL
  AND COALESCE(a.original_invoice_id, '') <> ''
  AND ao.decision_status NOT IN (
    'no_original_invoice_do_not_emit',
    'no_payment_do_not_emit',
    'original_invoice_cancelled',
    'return_invoice_authorized',
    'return_invoice_exists',
    'return_invoice_created',
    'return_invoice_recovered_after_error',
    'meli_full_devolution_authorized',
    'meli_full_invoice_authorized',
    'meli_full_invoice_cancelled'
  )
  AND NOT EXISTS (
    SELECT 1
      FROM public.fiscal_action_requests r
     WHERE r.case_key = ao.case_key
       AND r.status IN ('queued', 'processing')
  )
  AND (
    ao.decision_status IN (
      'within_24h_cancel_original',
      'needs_return_invoice',
      'return_invoice_cancelled',
      'needs_bling_lookup',
      'within_24h_check_original_invoice',
      'bling_rate_limited_recheck_pending'
    )
    OR (
      ao.decision_status = 'return_invoice_emit_error'
      AND COALESCE(ao.return_invoice_id, '') = ''
    )
    OR (
      ao.decision_status = 'meli_full_sale_invoice_authorized'
      AND COALESCE(ao.return_invoice_id, '') = ''
    )
  );

GRANT SELECT ON public.fiscal_cancellation_auto_enqueue_queue
  TO anon, authenticated, service_role;

-- 4. RPC para o worker do audit pegar SOMENTE cases nao auditados (last_checked_at IS NULL).
-- Sem isso o audit cron re-audita os mesmos 100 cases (ordenado por event_at DESC) infinitamente.
CREATE OR REPLACE FUNCTION public.fiscal_cancellation_unaudited_candidates(
  p_marketplace text DEFAULT NULL,
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL,
  p_limit int DEFAULT 100
)
RETURNS SETOF public.fiscal_cancellation_candidates
LANGUAGE sql STABLE AS
$$
  SELECT c.*
  FROM public.fiscal_cancellation_candidates c
  LEFT JOIN public.fiscal_cancellation_audits a ON a.case_key = c.case_key
  WHERE c.requires_bling_audit = true
    AND COALESCE(c.fiscal_pre_status, '') NOT IN ('ignored_full','ignored_unpaid')
    AND a.last_checked_at IS NULL
    AND (p_marketplace IS NULL OR c.marketplace = p_marketplace)
    AND (p_from IS NULL OR c.event_at >= p_from)
    AND (p_to IS NULL OR c.event_at <= p_to)
  ORDER BY c.event_at ASC
  LIMIT GREATEST(LEAST(p_limit, 200), 1);
$$;

GRANT EXECUTE ON FUNCTION public.fiscal_cancellation_unaudited_candidates(text, timestamptz, timestamptz, int)
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
