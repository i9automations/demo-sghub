export const COUPON_UNLINKED = "sem_vinculo";

export const COUPON_ATTRIBUTION_TYPES = [
  { value: "afiliado", label: "Afiliado" },
  { value: "afiliado_prospectado", label: "Afiliado prospectado" },
  { value: "clientes_embaixadores", label: "Clientes embaixadores" },
  { value: "email_marketing", label: "E-mail marketing" },
  { value: "crm", label: "CRM" },
  { value: "grupo_vip", label: "Grupo VIP" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "influenciador", label: "Influenciador" },
  { value: "interno", label: "Interno" },
  { value: "outros", label: "Outros" },
  { value: COUPON_UNLINKED, label: "Sem vinculo" },
] as const;

export type CouponAttributionType = (typeof COUPON_ATTRIBUTION_TYPES)[number]["value"];

const LABEL_BY_TYPE = new Map<string, string>(
  COUPON_ATTRIBUTION_TYPES.map((type) => [type.value, type.label]),
);

export function normalizeCouponCode(value: unknown) {
  return String(value ?? "").trim().toUpperCase();
}

export function getCouponAttributionLabel(type: string | null | undefined) {
  return LABEL_BY_TYPE.get(type || COUPON_UNLINKED) ?? type ?? "Sem vinculo";
}

export function isLinkedCouponType(type: string | null | undefined) {
  return !!type && type !== COUPON_UNLINKED;
}
