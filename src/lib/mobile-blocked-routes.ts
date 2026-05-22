/**
 * Single source of truth for which routes refuse to render on phone-sized
 * viewports. Used by SGLayout to swap the main content for a MobileBlocker
 * card. Pure functions — no React, easily unit-testable.
 */

const FALLBACK_LABEL = "Esta secao";

export const MOBILE_BLOCKED_PREFIXES = ["/supply", "/financeiro"] as const;

export function isMobileBlocked(pathname: string): boolean {
  return MOBILE_BLOCKED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

// Maps a blocked pathname (optionally with ?view=) to a PT-BR screen name that
// renders inside the blocker card. Extend this map as new blocked subviews
// appear — unknown paths fall back to "Esta secao" so the UI still reads.
const SUPPLY_VIEW_LABELS: Record<string, string> = {
  stock: "Estoque Unificado",
  demand: "Planejamento de Demanda",
  pedidos: "Recomendacao de Pedidos",
  vinculo: "Vinculo de SKUs",
  cotacoes: "Cotacoes",
  invoice: "Notas Fiscais",
};

const FINANCEIRO_LABELS: Record<string, string> = {
  cancelamentos: "Cancelamentos Fiscais",
  "nfes-recebidas": "NF-es Recebidas",
};

export function blockedScreenLabel(pathnameWithQuery: string): string {
  const [pathname, query = ""] = pathnameWithQuery.split("?");

  if (pathname.startsWith("/supply")) {
    const match = /view=([^&#]+)/.exec(query);
    const view = match?.[1] ?? "stock";
    return SUPPLY_VIEW_LABELS[view] ?? FALLBACK_LABEL;
  }

  if (pathname.startsWith("/financeiro")) {
    const segment = pathname.split("/")[2] ?? "";
    return FINANCEIRO_LABELS[segment] ?? FALLBACK_LABEL;
  }

  return FALLBACK_LABEL;
}
