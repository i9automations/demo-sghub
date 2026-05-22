import type { PurchaseOrderStatus } from "@/lib/sg-types";

export const PURCHASE_ORDER_STATUS_PRIORITY: Record<PurchaseOrderStatus, number> = {
  pending: 0,
  em_producao: 1,
  em_transito: 2,
  aguardando_custo: 3,
  entregue: 4,
  cancelled: 5,
};

export const PURCHASE_ORDER_STATUS_CONFIG: Record<
  PurchaseOrderStatus,
  { label: string; color: string; bg: string }
> = {
  pending:          { label: "Pendente",         color: "#FBBF24", bg: "rgba(251,191,36,0.12)" },
  em_producao:      { label: "Em Produção",      color: "#60A5FA", bg: "rgba(96,165,250,0.12)" },
  em_transito:      { label: "Em Trânsito",      color: "#A78BFA", bg: "rgba(167,139,250,0.12)" },
  aguardando_custo: { label: "Aguardando Custo", color: "#FB923C", bg: "rgba(251,146,60,0.15)" },
  entregue:         { label: "Entregue",         color: "#4ADE80", bg: "rgba(74,222,128,0.12)" },
  cancelled:        { label: "Cancelado",        color: "#F87171", bg: "rgba(248,113,113,0.12)" },
};

// Still "in motion" from the logistics POV (pending deliveries). Goods in
// `aguardando_custo` already arrived, so they are NOT active here.
export const ACTIVE_PURCHASE_ORDER_STATUSES: PurchaseOrderStatus[] = [
  "pending",
  "em_producao",
  "em_transito",
];

// Counts as "incoming stock" for Supply / Demand planning. `aguardando_custo`
// is excluded because the stock is already in Bling (not incoming).
export const REPLENISHMENT_PURCHASE_ORDER_STATUSES: PurchaseOrderStatus[] = [
  "em_producao",
  "em_transito",
];

// Contributes to weighted-average cost (CMV). `aguardando_custo` is excluded
// until the user enters the nationalization cost and moves to `entregue`.
export const COSTED_PURCHASE_ORDER_STATUSES: PurchaseOrderStatus[] = [
  "entregue",
];
