# Mobile Responsiveness Pass — SG Hub

**Date**: 2026-05-19
**Status**: Approved, ready for implementation
**Approach**: A — "Block & Polish"

## Goal

Make SG Hub usable on phones for **read-only quick checks of KPIs and channels**, without inflating the codebase to support every dense screen on a 390px viewport.

## Non-goals

- Editing data on mobile.
- Making `StockTable`, `DemandPlanningView`, `SkuLinkingView`, `InvoiceView`, `QuoteFlowView`, or any Financeiro screen usable on a phone.
- Tablet-specific layouts.
- Adding a mobile-only navigation drawer.

## Scope decision

Three approaches were considered:

- **A — Block & Polish (chosen)**: block heavy routes on phones with a single reusable card, polish Dashboard + Canais. Contained scope.
- **B — Block + selective mobile card views**: same as A plus convert Estoque / Pedidos Recentes into stacked card layouts. Over-engineered for the stated use case.
- **C — Full responsive rewrite**: rebuild every wide table with adaptive layouts. Massive scope, not justified by the use case (read-only quick checks).

The user explicitly chose A. The use case is "consulta rápida de KPIs e canais" — anything beyond that is YAGNI for this pass.

## Architecture & breakpoints

| Width range | Sidebar | Bottom nav | Behavior |
|---|---|---|---|
| `< 768px` (phone) | hidden | visible, 2 items | Dashboard / Canais polished; heavy routes show `<MobileBlocker>` |
| `768–1023px` (tablet) | hidden | visible | Desktop layout, no extra polish (kept as-is) |
| `≥ 1024px` (lg+) | visible | hidden | Desktop, unchanged |

Mobile breakpoint: **768px**, matching the existing `useIsMobile()` hook and Tailwind's `md:` prefix.

Tablets in the 768–1023 range render the desktop experience because iPad in portrait can absorb the wide tables via horizontal scroll. Blocking that band would be too aggressive.

## Blocked routes (phone only)

Anything under these prefixes shows the blocker on `< 768px`:

- `/supply` (covers all `?view=` variants: stock, recomendacao, demanda, pedidos, cotacoes, vinculo)
- `/financeiro` (all sub-routes — cancelamentos, NFEs recebidas, etc.)

Routes that remain functional on phone: `/` (Dashboard), `/canais`, `/login`.

The supplier portal (`/cotacao/responder`) is a public route, intentionally untouched.

## Components

### New

**`<MobileBlocker label="..." />`** — `src/components/MobileBlocker.tsx`
- Centered card inside `SGLayout`, padding generous, monitor icon, PT-BR copy.
- `label` prop names the blocked screen ("Planejamento de Demanda", "Cancelamentos Fiscais", etc.).
- Secondary CTA "Voltar para o Dashboard" linking to `/`.
- Uses existing design tokens (`bg-sg-surface`, `border-sg-border`, `text-sg-text-primary`) — same light-theme look as the rest of the app.

### Modified

- **`<SGLayout>`** — wraps `<Outlet />` with the blocking gate:
  ```tsx
  {isMobile && isMobileBlocked(pathname) ? <MobileBlocker label={blockedScreenLabel(pathname)} /> : <Outlet />}
  ```
  Bottom nav stays visible — only the main content swaps.
- **`<SGMobileNav>`** — reduces from 4 items to 2 (`Home` + `Canais`). Removes `Supply` and `Financeiro` to avoid dead-end taps.
- **`<Dashboard>`** — visual polish only:
  - Confirm padding/gap at `< 768`.
  - KPI grid (`grid-cols-2 md:grid-cols-3 lg:grid-cols-6`) tested for number overflow.
  - `RevenueChart`, `ChannelDonut`, `BrazilMap` confirmed not to overflow the container.
  - Any inline detailed tables hidden with `hidden md:block` + a "open on desktop" hint.
- **`<Canais>`** — visual polish only:
  - Channel tabs at the top: confirm they scroll horizontally or collapse to a dropdown if they don't fit at 390px.
  - KPI grids verified for overflow.
  - Recent Orders `min-h` checked against bottom-nav clearance.
  - Category Breakdown stacking verified.

### Untouched

`StockTable`, `DemandPlanningView`, `SKUTable`, `InvoiceView`, `QuoteFlowView`, `SkuLinkingView`, all Financeiro components.

## Routing helper

```ts
// src/lib/mobile-blocked-routes.ts
export const MOBILE_BLOCKED_PREFIXES = ["/supply", "/financeiro"] as const;

export function isMobileBlocked(pathname: string): boolean {
  return MOBILE_BLOCKED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function blockedScreenLabel(pathname: string): string {
  // Maps pathname → friendly PT-BR label, e.g. "/supply?view=demand" → "Planejamento de Demanda"
}
```

Single source of truth — no per-page imports required.

## Data flow

No changes to data hooks. React Query keeps caching as today. When the blocker is shown, the heavy route's hooks simply don't mount because the page component isn't rendered.

## Edge cases

| Case | Handling |
|---|---|
| Portrait → landscape | `useIsMobile` listens to `resize`; blocker mounts/unmounts live without reload. |
| Tablet portrait near 768 | Treated as desktop. Accepted trade-off. |
| Deep link to blocked route on phone | Blocker shows with "Voltar ao Dashboard" CTA. URL preserved for later desktop access. |
| Login on phone | `/login` stays functional. Post-login redirects to `/` (mobile-friendly). |
| Bottom nav reaching a removed route | Removed entries (Supply, Financeiro) can no longer be tapped from the nav. |
| Existing hover popovers | shadcn `Popover` already handles tap. Visual audit during verification. |
| Recharts overflow | `<ResponsiveContainer>` already in use; confirmed in smoke test. |

## Verification

Manual — no automated tests for this pass.

Viewports to check in Chrome DevTools device emulation:
- iPhone SE (375 × 667) — worst common case.
- iPhone 14 Pro (393 × 852) — primary target.
- iPad Mini (768 × 1024) — confirm it does **not** trigger the blocker.

Routes to walk through:
- `/` — KPIs, charts render, no horizontal scroll.
- `/canais` — tabs scroll or collapse, KPI grid stacks, recent orders scroll.
- `/supply` — blocker with label "Supply Chain".
- `/supply?view=demand` — blocker with label "Planejamento de Demanda".
- `/financeiro/cancelamentos` — blocker with label "Cancelamentos Fiscais".
- Live resize 600 ↔ 900px → content swaps without reload.

Done criteria:
- No accidental horizontal scroll in Dashboard or Canais on iPhone 14 Pro.
- Touch targets ≥ 44×44px in bottom nav and CTAs.
- Blocker renders on every listed heavy route.
- No visual regression on desktop (≥ 1024).
