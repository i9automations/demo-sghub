# Mobile Responsiveness Pass Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Make SG Hub usable on phones for read-only KPI / channel checks by blocking heavy routes with a single reusable card and polishing Dashboard + Canais. No editing on mobile, no responsive rewrite of dense tables.

**Architecture:** A pure routing helper decides whether the current pathname is "blocked on mobile". `SGLayout` reads `useIsMobile()` + the helper and conditionally renders a `<MobileBlocker>` instead of `<Outlet />` while keeping the bottom nav visible. The mobile bottom nav is trimmed to the two routes that remain usable on a phone. Dashboard and Canais get a visual audit and tightening pass — no new features, just sizing/overflow/touch-target fixes.

**Tech Stack:** React 18, TypeScript, Vite, Tailwind 3 (`md:` = 768px), shadcn primitives, framer-motion (already in `SGLayout`), Vitest for unit tests, lucide-react icons.

**Reference design:** `docs/plans/2026-05-19-mobile-responsive-design.md`

---

## Task 1: Routing helper + tests

Builds the single source of truth for "is this route mobile-blocked, and what's the friendly label?". Pure functions, fully unit-testable, no React.

**Files:**
- Create: `src/lib/mobile-blocked-routes.ts`
- Create: `src/lib/mobile-blocked-routes.test.ts`

### Step 1: Write the failing tests

Create `src/lib/mobile-blocked-routes.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { isMobileBlocked, blockedScreenLabel, MOBILE_BLOCKED_PREFIXES } from "./mobile-blocked-routes";

describe("mobile-blocked-routes", () => {
  describe("isMobileBlocked", () => {
    it("blocks /supply and its sub-paths", () => {
      expect(isMobileBlocked("/supply")).toBe(true);
      expect(isMobileBlocked("/supply/")).toBe(true);
      expect(isMobileBlocked("/supply/something")).toBe(true);
    });

    it("blocks /financeiro and its sub-paths", () => {
      expect(isMobileBlocked("/financeiro")).toBe(true);
      expect(isMobileBlocked("/financeiro/cancelamentos")).toBe(true);
      expect(isMobileBlocked("/financeiro/nfes-recebidas")).toBe(true);
    });

    it("does NOT block /, /canais, /login", () => {
      expect(isMobileBlocked("/")).toBe(false);
      expect(isMobileBlocked("/canais")).toBe(false);
      expect(isMobileBlocked("/login")).toBe(false);
    });

    it("does NOT match a prefix that shares the first segment", () => {
      // /supplier-portal should NOT be blocked just because it starts with "/supp"
      expect(isMobileBlocked("/supplier-portal")).toBe(false);
      // /financeiroteste should NOT be blocked just because it starts with "/financeiro"
      expect(isMobileBlocked("/financeirotesting")).toBe(false);
    });

    it("exports the prefix list for documentation/debug", () => {
      expect(MOBILE_BLOCKED_PREFIXES).toEqual(["/supply", "/financeiro"]);
    });
  });

  describe("blockedScreenLabel", () => {
    it("maps known supply subviews to PT-BR labels", () => {
      expect(blockedScreenLabel("/supply")).toBe("Estoque Unificado");
      expect(blockedScreenLabel("/supply?view=demand")).toBe("Planejamento de Demanda");
      expect(blockedScreenLabel("/supply?view=pedidos")).toBe("Recomendacao de Pedidos");
      expect(blockedScreenLabel("/supply?view=vinculo")).toBe("Vinculo de SKUs");
      expect(blockedScreenLabel("/supply?view=cotacoes")).toBe("Cotacoes");
      expect(blockedScreenLabel("/supply?view=invoice")).toBe("Notas Fiscais");
    });

    it("maps known financeiro sub-paths", () => {
      expect(blockedScreenLabel("/financeiro/cancelamentos")).toBe("Cancelamentos Fiscais");
      expect(blockedScreenLabel("/financeiro/nfes-recebidas")).toBe("NF-es Recebidas");
    });

    it("falls back to a generic label for unknown blocked paths", () => {
      expect(blockedScreenLabel("/financeiro/algo-novo")).toBe("Esta secao");
      expect(blockedScreenLabel("/supply?view=brand-new")).toBe("Esta secao");
    });
  });
});
```

### Step 2: Run the tests to verify they fail

Run: `npx vitest run src/lib/mobile-blocked-routes.test.ts`

Expected: FAIL — `Cannot find module './mobile-blocked-routes'`.

### Step 3: Write the minimal implementation

Create `src/lib/mobile-blocked-routes.ts`:

```ts
/**
 * Single source of truth for which routes refuse to render on phone-sized
 * viewports. Used by SGLayout to swap the main content for a MobileBlocker
 * card. Pure functions — no React, easily unit-testable.
 */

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
    const match = /view=([^&]+)/.exec(query);
    const view = match?.[1] ?? "stock";
    return SUPPLY_VIEW_LABELS[view] ?? "Esta secao";
  }

  if (pathname.startsWith("/financeiro")) {
    const segment = pathname.split("/")[2] ?? "";
    return FINANCEIRO_LABELS[segment] ?? "Esta secao";
  }

  return "Esta secao";
}
```

### Step 4: Run the tests to verify they pass

Run: `npx vitest run src/lib/mobile-blocked-routes.test.ts`

Expected: PASS — all 8 tests green.

### Step 5: Commit

```bash
git add src/lib/mobile-blocked-routes.ts src/lib/mobile-blocked-routes.test.ts
git commit -m "Add mobile-blocked-routes helper

Centralizes the decision of which routes refuse to render on phone-sized
viewports plus the PT-BR labels shown inside the blocker card. Pure
functions backed by unit tests so future blocked routes are a one-line
change with regression safety."
```

---

## Task 2: MobileBlocker component

Presentational card shown inside `SGLayout` when a phone hits a blocked route. Uses existing design tokens — no new theme work.

**Files:**
- Create: `src/components/MobileBlocker.tsx`

### Step 1: Write the component

Create `src/components/MobileBlocker.tsx`:

```tsx
import { Monitor } from "lucide-react";
import { Link } from "react-router-dom";

interface MobileBlockerProps {
  /** PT-BR name of the blocked screen — e.g. "Planejamento de Demanda". */
  label: string;
}

export default function MobileBlocker({ label }: MobileBlockerProps) {
  return (
    <div className="flex-1 flex items-center justify-center px-6 py-10">
      <div className="w-full max-w-sm rounded-2xl border bg-sg-surface border-sg-border p-6 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-sg-surface-alt border border-sg-border-subtle">
          <Monitor className="h-7 w-7 text-sg-text-secondary" />
        </div>
        <h2 className="text-base font-semibold text-sg-text-primary">
          {label} so abre no desktop
        </h2>
        <p className="mt-2 text-sm text-sg-text-secondary">
          Esta tela usa tabelas densas pensadas pra telas maiores. Abra num
          computador pra ver tudo sem cortar.
        </p>
        <Link
          to="/"
          className="mt-5 inline-flex items-center justify-center rounded-md border border-sg-border bg-sg-surface-alt px-4 py-2 text-sm font-medium text-sg-text-primary transition-colors hover:bg-sg-hover-bg"
          style={{ minHeight: 44 }}
        >
          Voltar para o Dashboard
        </Link>
      </div>
    </div>
  );
}
```

### Step 2: Sanity-check by type-checking

Run: `npx tsc --noEmit`

Expected: exit 0, no errors.

### Step 3: Commit

```bash
git add src/components/MobileBlocker.tsx
git commit -m "Add MobileBlocker card for phone-only blocked routes

Centered card shown in place of the route content on viewports under
768px. Names the blocked screen, explains why, and offers a single CTA
back to the Dashboard. Uses existing sg-tokens so it blends with the
light theme without extra wiring."
```

---

## Task 3: Wire SGLayout to the blocker

Where the routing helper meets the runtime. Single decision point.

**Files:**
- Modify: `src/components/SGLayout.tsx`

### Step 1: Add imports

In `src/components/SGLayout.tsx`, add to the existing imports near the top:

```tsx
import MobileBlocker from "./MobileBlocker";
import { useIsMobile } from "@/hooks/use-mobile";
import { isMobileBlocked, blockedScreenLabel } from "@/lib/mobile-blocked-routes";
```

### Step 2: Compute the gate inside the component

In the body of `SGLayout`, right after `const location = useLocation();` (currently line 17), add:

```tsx
const isMobile = useIsMobile();
const blocked = isMobile && isMobileBlocked(location.pathname);
const blockedLabel = blocked
  ? blockedScreenLabel(`${location.pathname}${location.search}`)
  : "";
```

### Step 3: Swap `<Outlet />` for the gated render

Find the existing block (currently around lines 62-64):

```tsx
<Suspense fallback={<RouteFallback />}>
  <Outlet />
</Suspense>
```

Replace with:

```tsx
<Suspense fallback={<RouteFallback />}>
  {blocked ? <MobileBlocker label={blockedLabel} /> : <Outlet />}
</Suspense>
```

The `AnimatePresence` keyed on `location.pathname` keeps animating cleanly because the key still changes per route. The bottom nav and watermark stay visible.

### Step 4: Type-check

Run: `npx tsc --noEmit`

Expected: exit 0.

### Step 5: Smoke-test in the browser

Make sure the dev server is running (`npm run dev`). In Chrome DevTools, toggle device emulation to **iPhone 14 Pro (393x852)** and visit:

- `http://localhost:3000/` → Dashboard renders.
- `http://localhost:3000/canais` → Canais renders.
- `http://localhost:3000/supply` → blocker card with "Estoque Unificado".
- `http://localhost:3000/supply?view=demand` → blocker card with "Planejamento de Demanda".
- `http://localhost:3000/financeiro/cancelamentos` → blocker card with "Cancelamentos Fiscais".

Then switch device emulation to **iPad Mini (768x1024)** and confirm `/supply` renders the full table — NOT the blocker.

If any of those don't match, stop and debug — the gate is the load-bearing piece.

### Step 6: Commit

```bash
git add src/components/SGLayout.tsx
git commit -m "Gate heavy routes behind MobileBlocker on phone viewports

SGLayout now reads useIsMobile + isMobileBlocked and swaps the Outlet
for a MobileBlocker card whenever a sub-768px viewport hits /supply or
/financeiro. The bottom nav and sidebar handling stay untouched so the
behavior is purely additive."
```

---

## Task 4: Trim the mobile bottom nav

Removes the two items that would dead-end into a blocker.

**Files:**
- Modify: `src/components/SGMobileNav.tsx`

### Step 1: Drop the Supply + Financeiro items

In `src/components/SGMobileNav.tsx`, replace the four `<MobileItem>` lines (currently 10-13) with the two surviving items:

```tsx
<MobileItem to="/" icon={<LayoutDashboard className="w-5 h-5" />} label="Home" end />
<MobileItem to="/canais" icon={<Store className="w-5 h-5" />} label="Canais" />
```

Also remove the now-unused icons from the lucide-react import. The line currently reads:

```tsx
import { LayoutDashboard, Store, Package, Landmark } from "lucide-react";
```

Change to:

```tsx
import { LayoutDashboard, Store } from "lucide-react";
```

### Step 2: Type-check

Run: `npx tsc --noEmit`

Expected: exit 0.

### Step 3: Smoke-test

In iPhone 14 Pro emulation, confirm the bottom nav now shows exactly **Home** and **Canais**. Tap each and verify navigation works. The two items should stretch evenly (the existing `flex-1` does this automatically).

### Step 4: Commit

```bash
git add src/components/SGMobileNav.tsx
git commit -m "Trim mobile bottom nav to Home and Canais

Supply and Financeiro tabs are blocked on phone viewports, so leaving
them in the bottom nav would lead straight to a dead-end blocker card.
Drop them — the two remaining items split the bar evenly via flex-1."
```

---

## Task 5: Dashboard polish pass

Pure audit + small fixes. Touch nothing without a visible problem.

**Files:**
- Modify: `src/pages/Dashboard.tsx` (only if defects found)

### Step 1: Audit in iPhone 14 Pro emulation

Open `/` and check, top to bottom:

1. **Header** — title + filter chip side by side at 393px? Currently `flex flex-col sm:flex-row` (line 158) — should stack on mobile. Verify.
2. **KPI grids** — both rows use `grid-cols-2 md:grid-cols-4` so they show 2x2 at 393px. Check that each KPI card's main number doesn't overflow horizontally. If a long currency number wraps oddly, the fix is on `KPICard.tsx`, not Dashboard.
3. **Charts row** — `grid-cols-1 lg:grid-cols-5` (line 235), so on mobile it's a single column with `RevenueChart` on top, then `ChannelDonut`, then `BrazilMap`. Confirm each `min-h-[320px]` actually renders the chart fully without horizontal scroll.
4. **`<SKUTable>`** — this table is wide. Inspect: is it overflowing the page, or does the parent already constrain it? If it overflows, this is the only Dashboard fix you make in this task.

### Step 2: If `<SKUTable>` overflows on phone

In `src/pages/Dashboard.tsx`, find the `<SKUTable>` render around line 255 and wrap with a visibility gate + hint. Replace this block:

```tsx
{tableDataEnabled ? (
  <SKUTable
    data={aggregatedSkuSummary}
    totalRevenue={sales.totalRevenue}
    stockRows={aggregatedStockRows}
    costMap={costMap}
  />
) : (
  <SKUTableSkeleton />
)}
```

With:

```tsx
{tableDataEnabled ? (
  <>
    <div className="md:hidden rounded-xl border border-sg-border-subtle bg-sg-surface px-4 py-3 text-sm text-sg-text-secondary">
      A tabela detalhada de SKUs esta disponivel no desktop.
    </div>
    <div className="hidden md:block">
      <SKUTable
        data={aggregatedSkuSummary}
        totalRevenue={sales.totalRevenue}
        stockRows={aggregatedStockRows}
        costMap={costMap}
      />
    </div>
  </>
) : (
  <SKUTableSkeleton />
)}
```

This hides the wide table at `< 768px` and shows a one-line hint instead. Tablet+ keep the table.

If `<SKUTable>` doesn't overflow on phone (e.g., it already scrolls cleanly inside its own container), skip the change.

### Step 3: Type-check (only if you edited Dashboard.tsx)

Run: `npx tsc --noEmit`

Expected: exit 0.

### Step 4: Commit

If you edited Dashboard:

```bash
git add src/pages/Dashboard.tsx
git commit -m "Hide detailed SKU table on phone Dashboard

The wide SKU table overflowed below 768px. Replace it with a one-line
hint pointing to desktop; tablet and up still get the full table."
```

If no changes were needed, write a short note in your chat output ("Dashboard audit clean, no edits") and skip the commit.

---

## Task 6: Canais polish pass

Same playbook as Dashboard — audit, fix only visible defects.

**Files:**
- Modify: `src/pages/Canais.tsx` (only if defects found)

### Step 1: Audit in iPhone 14 Pro emulation

Open `/canais` and check, top to bottom:

1. **Mobile tab strip** — `lg:hidden ... overflow-x-auto` at lines 820 and 860/880 should let you horizontally swipe through ML / NS / Shopee / TikTok tabs without breaking layout. Verify the strip doesn't push content offscreen vertically.
2. **Header** — `flex flex-col sm:flex-row` at line 908 should stack title + filter on phone.
3. **KPI grids** — lines 932/938/944: `grid-cols-2 md:grid-cols-3 lg:grid-cols-5/6`. Check for number overflow at 393px width.
4. **Charts** — `grid-cols-1 lg:grid-cols-2` (line 952). Should stack vertically.
5. **Pedidos Recentes** — the 3-column table (ID / Data / Valor). At 393px the order ID column with full marketplace IDs (ML numeric, Shopee `order_sn` strings) may wrap awkwardly. Check.
6. **Bottom-nav clearance** — scroll to the end of the page; does the last content sit BEHIND the fixed bottom nav (64px tall)? `SGLayout` adds `pb-16 lg:pb-0` (line 27) which should already handle this. Verify visually.

### Step 2: Fixes (apply only if needed)

Likely fix areas and the local change:

- **Order ID column wrapping**: add `truncate max-w-[140px]` to the `<td>` at line 1724 if IDs are wrapping ugly.
- **Tab strip taking too much vertical space**: nothing to fix here — it's already `overflow-x-auto` with horizontal swipe.
- **KPI overflow**: KPI cards (`SGKPICard.tsx`) are out of scope. If they overflow, log the file/line and move on — fix as a follow-up.

For each visible defect, make the surgical edit and re-audit.

### Step 3: Type-check (only if you edited Canais.tsx)

Run: `npx tsc --noEmit`

Expected: exit 0.

### Step 4: Commit

If you edited Canais:

```bash
git add src/pages/Canais.tsx
git commit -m "Tighten Canais layout on phone viewports

<short summary of what defects were addressed>"
```

If no edits were needed, note "Canais audit clean, no edits" and skip the commit.

---

## Task 7: Final verification + push

Single sweep across every emulated viewport to make sure nothing regressed.

### Step 1: Confirm tests still pass

Run: `npm run test`

Expected: exit 0, all suites green.

### Step 2: Production build

Run: `npm run build`

Expected: exit 0, `dist/` populated.

### Step 3: Verify the full matrix

In Chrome DevTools, walk through:

| Viewport | Route | Expected |
|---|---|---|
| iPhone SE (375x667) | `/` | Dashboard, no horizontal scroll |
| iPhone SE (375x667) | `/canais` | Tab strip swipes, KPIs stack 2x |
| iPhone SE (375x667) | `/supply?view=demand` | Blocker "Planejamento de Demanda" |
| iPhone 14 Pro (393x852) | `/` | Dashboard, charts stacked |
| iPhone 14 Pro (393x852) | `/financeiro/cancelamentos` | Blocker "Cancelamentos Fiscais" |
| iPad Mini (768x1024) | `/supply` | Full StockTable renders, NO blocker |
| Desktop 1440 | `/` | Sidebar visible, layout unchanged |

For each, take a moment to scroll the page end-to-end and confirm:
- No accidental horizontal scrollbars on phone routes.
- Bottom nav has the two items, both tappable.
- Last visible content has clearance from the bottom nav.

### Step 4: Push

Only if every check above passed:

```bash
git push origin master
```

(If you opted to work on a feature branch, push that branch and open a PR instead.)

---

## Out of scope (don't get drawn in)

- Rewriting `StockTable` / `DemandPlanningView` for mobile.
- Adding a mobile sidebar drawer.
- Touch-target overhaul of every existing button.
- Dark-theme regressions — the light theme is the only target.
- Tablet-specific layouts.
- Automated visual regression tests.

Any of these can be a future planning round. Drop them here, finish A.
