CREATE OR REPLACE FUNCTION public.sg_coupon_attribution_label(p_type text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE COALESCE(p_type, 'sem_vinculo')
    WHEN 'afiliado' THEN 'Afiliado'
    WHEN 'afiliado_prospectado' THEN 'Afiliado prospectado'
    WHEN 'clientes_embaixadores' THEN 'Clientes embaixadores'
    WHEN 'email_marketing' THEN 'E-mail marketing'
    WHEN 'crm' THEN 'CRM'
    WHEN 'grupo_vip' THEN 'Grupo VIP'
    WHEN 'whatsapp' THEN 'WhatsApp'
    WHEN 'influenciador' THEN 'Influenciador'
    WHEN 'interno' THEN 'Interno'
    WHEN 'outros' THEN 'Outros'
    WHEN 'sem_vinculo' THEN 'Sem vinculo'
    ELSE p_type
  END;
$$;

GRANT EXECUTE ON FUNCTION public.sg_coupon_attribution_label(text) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
