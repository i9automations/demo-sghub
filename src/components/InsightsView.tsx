import { useMemo, useState } from "react";
import { differenceInCalendarDays, parseISO, getDaysInMonth } from "date-fns";
import { motion } from "framer-motion";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useNSOrders } from "@/hooks/useNSOrders";
import { usePurchaseOrders } from "@/hooks/usePurchaseOrders";
import { useSkuCostWithKits } from "@/hooks/useSkuCost";
import { useSkuKits } from "@/hooks/useSkuKits";
import { useSkuHierarchy } from "@/hooks/useSkuHierarchy";
import { useSkuCategories, resolveSkuCategory, SUBCATEGORIA_TO_CATEGORIA } from "@/hooks/useSkuCategories";
import { useMetaInsights } from "@/hooks/useMetaInsights";
import { useGoogleAdsInsights } from "@/hooks/useGoogleAdsInsights";
import { useMLOrders } from "@/hooks/useMLOrders";
import { useShopeeOrders } from "@/hooks/useShopeeOrders";
import { useTiktokOrders } from "@/hooks/useTiktokOrders";
import {
  NS_SHIPPING_COST_PER_ORDER,
  NS_PAYMENT_FEE_PCT,
  PACKAGING_COST_PER_ORDER,
  MONTHLY_OPERATION_COST,
  TAX_PCT,
} from "@/lib/sg-cost-config";
import { formatCurrency, formatPercent, ATACADO_META_ACCOUNT_ID } from "@/lib/sg-utils";
import type { DateRange } from "@/lib/sg-types";

interface SubcategoryData {
  name: string;
  revenue: number;
  cmv: number;
  adSpend: number;
  adSpendMeta: number;
  adSpendGoogle: number;
  // Platform-attributed conversion value, used to compute ROAS per platform.
  // Meta: purchase_value reported by the ads API. Google: conversions_value.
  // Distinct from `revenue` (which is NS Site SKU sales) — each platform's
  // attribution is its own view of the world.
  revenueMeta: number;
  revenueGoogle: number;
  freight: number;     // Site-only; zero for subcategorias with no NS Site revenue
  paymentFee: number;  // Site-only; zero for subcategorias with no NS Site revenue
  packaging: number;   // All non-Atacado channels; proportionally distributed via NS revenue share
  operationCost: number; // (R$ 500k/month ÷ days in month + R$ 16k/day) × days in period
  tax: number;         // 22% of net revenue
}

interface CategoryData extends SubcategoryData {
  subs: SubcategoryData[];
}

interface VisibleColumn extends SubcategoryData {
  id: string;
  type: "category" | "subcategory";
  parentName?: string;
  subCount?: number;
}

interface Props {
  range: DateRange;
}

type MetricFormat = "currency" | "percent" | "number";

interface MetricRow {
  key: string;
  label: string;
  format: MetricFormat;
  highlight?: boolean;
  indent?: boolean;
}

// Maps snake_case Meta creative product_category → subcategoria display name
// Maps Meta product_category → P&L subcategoria display name.
// Categories NOT listed here are treated as uncategorized (distributed proportionally).
const META_CATEGORY_TO_SUBCATEGORIA: Record<string, string> = {
  relogio_feminino: "Relógio Feminino",
  relogio_masculino: "Relógio Masculino",
  vintage: "Vintage",
  lancamento_feminino: "Lançamento Feminino",
  lancamento_masculino: "Lançamento Masculino",
  oculos_de_sol: "Óculos de sol",
  oculos_de_grau: "Óculos de Grau",
  lente_de_grau: "Lente de grau",
  semijoia_feminina: "Semijoia Feminina",
  semijoia_masculina: "Semijoia Masculina",
  semijoia_personalizada: "Semijoia Personalizada",
  oferta_oculta: "Oferta Oculta",
  presente: "Presente",
  porta_relogio: "Porta Relógio",
  relogio_infantil: "Relógio Infantil",
};

const METRIC_ROWS: MetricRow[] = [
  { key: "faturamento",   label: "Faturamento",       format: "currency"                   },
  { key: "cmv",           label: "CMV R$",             format: "currency"                   },
  { key: "cmvPct",        label: "%CMV",               format: "percent"                    },
  { key: "adSpendMeta",   label: "Meta Ads",             format: "currency", highlight: true, indent: true  },
  { key: "roasMeta",      label: "ROAS Meta",            format: "number",   indent: true                     },
  { key: "adSpendGoogle", label: "Google Ads",           format: "currency", highlight: true, indent: true  },
  { key: "roasGoogle",    label: "ROAS Google",          format: "number",   indent: true                     },
  { key: "adSpend",       label: "Investimentos Ads",    format: "currency", highlight: true  },
  { key: "roasGlobal",    label: "ROAS Global",          format: "number",   indent: true                     },
  { key: "operacao",      label: "Custo Operação",     format: "currency"                   },
  { key: "frete",         label: "Frete",              format: "currency"                   },
  { key: "impostos",      label: "Impostos (22%)",      format: "currency"                   },
  { key: "taxaPagamento", label: "Taxa Pagamento",      format: "currency"                   },
  { key: "embalagem",     label: "Embalagem",           format: "currency"                   },
  { key: "resultado",     label: "RESULTADO",           format: "currency", highlight: true  },
  { key: "margemLiquida", label: "% Margem",            format: "percent",  highlight: true  },
  { key: "share",         label: "% Share",             format: "percent"                    },
];

export default function InsightsView({ range }: Props) {
  const nsSite = useNSOrders(range, "1116055");
  const { data: purchaseOrders = [] } = usePurchaseOrders();
  const kitsQuery = useSkuKits();
  const costMap = useSkuCostWithKits(purchaseOrders, kitsQuery.data);
  const hierarchy = useSkuHierarchy();
  const skuCategories = useSkuCategories();
  const metaInsights = useMetaInsights(range, null, ATACADO_META_ACCOUNT_ID);
  const googleAdsInsights = useGoogleAdsInsights(range);
  const ml = useMLOrders(range);
  const shopee = useShopeeOrders(range);
  const tiktok = useTiktokOrders(range);
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set());

  const isLoading =
    nsSite.isLoading ||
    ml.isLoading ||
    shopee.isLoading ||
    tiktok.isLoading ||
    skuCategories.isLoading ||
    metaInsights.isLoading ||
    googleAdsInsights.isLoading;

  // Build per-SKU list from NS items (same pattern as Canais.tsx getAllSKUs)
  const rawSKUs = useMemo(() => {
    const items = nsSite.data?.items || [];
    const map = new Map<string, { sku: string; qty: number; revenue: number }>();
    for (const item of items) {
      const sku = item.sku || "SEM-SKU";
      const existing = map.get(sku) || { sku, qty: 0, revenue: 0 };
      existing.qty += item.quantity || 0;
      existing.revenue += item.total_price || 0;
      map.set(sku, existing);
    }
    return Array.from(map.values());
  }, [nsSite.data?.items]);

  // Aggregate by subcategoria
  const { categoryColumns, totals } = useMemo(() => {
    const catMap = skuCategories.data?.map;
    const childToParent = hierarchy.data?.childToParentMap ?? new Map<string, string>();

    if (!catMap) return {
      categoryColumns: [] as CategoryData[],
      totals: { revenue: 0, cmv: 0, adSpend: 0, adSpendMeta: 0, adSpendGoogle: 0, revenueMeta: 0, revenueGoogle: 0, freight: 0, paymentFee: 0, packaging: 0, operationCost: 0, tax: 0 },
    };

    // ── Build separate ad spend + attributed revenue maps per platform ──
    // ROAS per platform must use that platform's own attribution (Meta's
    // purchase_value / Google's conversions_value) divided by its own spend —
    // not the total NS Site revenue, which inflates the ratio.
    const metaSpendMap = new Map<string, number>();
    const googleSpendMap = new Map<string, number>();
    const metaRevenueMap = new Map<string, number>();
    const googleRevenueMap = new Map<string, number>();

    // Set of valid subcategoria display names for direct-match detection
    const SUBCATEGORIA_SET = new Set(Object.values(META_CATEGORY_TO_SUBCATEGORIA));

    // Helper: accumulate categorized spend + attributed value from one source.
    // Distributes the uncategorized remainder proportionally across the keys
    // that DID match — so partial categorization still adds up to the source's
    // total spend (and total attributed value).
    const accumulateSource = (
      entries: { category: string; spend: number; revenue: number }[],
      totalSourceSpend: number,
      totalSourceRevenue: number,
      spendTarget: Map<string, number>,
      revenueTarget: Map<string, number>,
    ) => {
      let categorizedSpend = 0;
      let categorizedRevenue = 0;
      for (const entry of entries) {
        // Support both key format ("relogio_feminino") and display format ("Relógio Feminino")
        const normalized = META_CATEGORY_TO_SUBCATEGORIA[entry.category]
          ?? (SUBCATEGORIA_SET.has(entry.category) ? entry.category : null);
        if (!normalized) continue;
        spendTarget.set(normalized, (spendTarget.get(normalized) ?? 0) + entry.spend);
        revenueTarget.set(normalized, (revenueTarget.get(normalized) ?? 0) + entry.revenue);
        categorizedSpend += entry.spend;
        categorizedRevenue += entry.revenue;
      }
      // Distribute uncategorized remainder proportionally across categorized keys
      const uncategorizedSpend = totalSourceSpend - categorizedSpend;
      const uncategorizedRevenue = totalSourceRevenue - categorizedRevenue;
      if (uncategorizedSpend > 0 || uncategorizedRevenue > 0) {
        const totalSpendInMap = Array.from(spendTarget.values()).reduce((s, v) => s + v, 0);
        if (totalSpendInMap > 0) {
          for (const [key, val] of spendTarget) {
            const share = val / totalSpendInMap;
            if (uncategorizedSpend > 0) spendTarget.set(key, val + uncategorizedSpend * share);
            if (uncategorizedRevenue > 0) revenueTarget.set(key, (revenueTarget.get(key) ?? 0) + uncategorizedRevenue * share);
          }
        }
      }
    };

    // Meta spend + purchase_value
    const metaSpendByCategory = (metaInsights.data?.spendByCategory ?? [])
      .map(e => ({ category: e.category, spend: e.spend, revenue: e.purchase_value }));
    const totalMetaSpend = metaInsights.data?.totalSpend ?? 0;
    const totalMetaPurchaseValue = metaInsights.data?.totalPurchaseValue ?? 0;
    accumulateSource(metaSpendByCategory, totalMetaSpend, totalMetaPurchaseValue, metaSpendMap, metaRevenueMap);

    // Google Ads spend + conversions_value — listing-group attribution returns subcategoria display names
    const googleSpendByCategory = (googleAdsInsights.data?.spendByCategory ?? [])
      .filter(e => e.category !== "__busca__")
      .map(e => ({ category: e.category, spend: e.spend, revenue: e.conversions_value ?? 0 }));
    const googleBusca = (googleAdsInsights.data?.spendByCategory ?? [])
      .find(e => e.category === "__busca__");
    const googleBuscaSpend = googleBusca?.spend ?? 0;
    const googleBuscaConvValue = googleBusca?.conversions_value ?? 0;
    const totalGoogleSpend = googleAdsInsights.data?.totalSpend ?? 0;
    const totalGoogleConvValue = googleAdsInsights.data?.totalConversionsValue ?? 0;
    accumulateSource(
      googleSpendByCategory,
      totalGoogleSpend - googleBuscaSpend,
      totalGoogleConvValue - googleBuscaConvValue,
      googleSpendMap,
      googleRevenueMap,
    );

    // "Campanhas de Busca" — unattributed Google Ads spend + conv value
    if (googleBuscaSpend > 0 || googleBuscaConvValue > 0) {
      googleSpendMap.set("Campanhas de Busca", (googleSpendMap.get("Campanhas de Busca") ?? 0) + googleBuscaSpend);
      googleRevenueMap.set("Campanhas de Busca", (googleRevenueMap.get("Campanhas de Busca") ?? 0) + googleBuscaConvValue);
    }

    // Combined map for total adSpend
    const adSpendMap = new Map<string, number>();
    for (const [k, v] of metaSpendMap) adSpendMap.set(k, (adSpendMap.get(k) ?? 0) + v);
    for (const [k, v] of googleSpendMap) adSpendMap.set(k, (adSpendMap.get(k) ?? 0) + v);

    // Aggregate revenue + CMV by subcategoria
    const subMap = new Map<string, SubcategoryData>();

    for (const sku of rawSKUs) {
      const cat = resolveSkuCategory(catMap, sku.sku, childToParent);
      const subcategoria = cat?.subcategoria ?? "SEM CATEGORIA";

      const cost = costMap.get(sku.sku) || (childToParent.has(sku.sku) ? costMap.get(childToParent.get(sku.sku)!) : undefined);
      const skuCmv = cost ? cost.weightedAvgCost * sku.qty : 0;

      const existing = subMap.get(subcategoria) || { name: subcategoria, revenue: 0, cmv: 0, adSpend: 0, adSpendMeta: 0, adSpendGoogle: 0, revenueMeta: 0, revenueGoogle: 0, freight: 0, paymentFee: 0, packaging: 0, operationCost: 0, tax: 0 };
      existing.revenue += sku.revenue;
      existing.cmv += skuCmv;
      subMap.set(subcategoria, existing);
    }

    // Assign ad spend + attributed revenue to subcategories (Meta, Google, combined)
    const allCategories = new Set([...adSpendMap.keys(), ...metaSpendMap.keys(), ...googleSpendMap.keys()]);
    for (const category of allCategories) {
      const metaSpend = metaSpendMap.get(category) ?? 0;
      const googleSpend = googleSpendMap.get(category) ?? 0;
      const totalSpend = adSpendMap.get(category) ?? 0;
      const metaRevenue = metaRevenueMap.get(category) ?? 0;
      const googleRevenue = googleRevenueMap.get(category) ?? 0;
      const existing = subMap.get(category);
      if (existing) {
        existing.adSpend = totalSpend;
        existing.adSpendMeta = metaSpend;
        existing.adSpendGoogle = googleSpend;
        existing.revenueMeta = metaRevenue;
        existing.revenueGoogle = googleRevenue;
      } else {
        subMap.set(category, { name: category, revenue: 0, cmv: 0, adSpend: totalSpend, adSpendMeta: metaSpend, adSpendGoogle: googleSpend, revenueMeta: metaRevenue, revenueGoogle: googleRevenue, freight: 0, paymentFee: 0, packaging: 0, operationCost: 0, tax: 0 });
      }
    }

    const cols = Array.from(subMap.values())
      .filter((c) => c.revenue > 0 || c.adSpend > 0)
      .sort((a, b) => {
        // "Campanhas de Busca" always first (after TOTAL)
        if (a.name === "Campanhas de Busca") return -1;
        if (b.name === "Campanhas de Busca") return 1;
        return b.revenue - a.revenue;
      });

    // Operational cost totals (channel-level)
    const totalNsRevenue = cols.reduce((s, c) => s + c.revenue, 0);

    const totalFreight   = (nsSite.data?.orderCount ?? 0) * NS_SHIPPING_COST_PER_ORDER;
    const totalTaxa      = (nsSite.data?.revenue   ?? 0) * NS_PAYMENT_FEE_PCT;
    const totalPackaging = (nsSite.data?.orderCount ?? 0) * PACKAGING_COST_PER_ORDER;
    const totalRevenue = cols.reduce((s, c) => s + c.revenue, 0);
    const daysInRange = differenceInCalendarDays(parseISO(range.endDate), parseISO(range.startDate)) + 1;
    // Operation cost: R$ 500k/month distributed proportionally by Site's share of total revenue
    const daysInPeriodMonth = getDaysInMonth(parseISO(range.startDate));
    const fullOperationCost = daysInRange * (MONTHLY_OPERATION_COST / daysInPeriodMonth);
    const allChannelsRevenue =
      (nsSite.data?.revenue ?? 0) +
      (ml.data?.revenue ?? 0) +
      (shopee.data?.revenue ?? 0) +
      (tiktok.data?.revenue ?? 0);
    const siteRevenueShare = allChannelsRevenue > 0 ? (nsSite.data?.revenue ?? 0) / allChannelsRevenue : 0;
    const totalOperationCost = fullOperationCost * siteRevenueShare;
    const totalTax = totalRevenue * TAX_PCT;

    // Distribute proportionally using each subcategoria's share of NS Site revenue.
    // ML/Shopee/TikTok have no subcategoria breakdown -- NS revenue share is the
    // only defensible distribution basis (documented design decision).
    for (const col of cols) {
      const share = totalNsRevenue > 0 ? col.revenue / totalNsRevenue : 0;
      col.freight       = totalFreight      * share;
      col.paymentFee    = totalTaxa         * share;
      col.packaging     = totalPackaging    * share;
      col.tax           = totalTax          * share;
      // operationCost is company-wide — only shown in TOTAL column
    }

    const totalCmv = cols.reduce((s, c) => s + c.cmv, 0);
    const totalAdSpend = cols.reduce((s, c) => s + c.adSpend, 0);
    const totalAdSpendMeta = cols.reduce((s, c) => s + c.adSpendMeta, 0);
    const totalAdSpendGoogle = cols.reduce((s, c) => s + c.adSpendGoogle, 0);
    const totalRevenueMeta = cols.reduce((s, c) => s + c.revenueMeta, 0);
    const totalRevenueGoogle = cols.reduce((s, c) => s + c.revenueGoogle, 0);

    const categoryMap = new Map<string, CategoryData>();
    for (const col of cols) {
      const categoryName =
        SUBCATEGORIA_TO_CATEGORIA[col.name] ??
        (col.name === "SEM CATEGORIA" ? "SEM CATEGORIA" : col.name.toUpperCase());
      const existing = categoryMap.get(categoryName) ?? {
        name: categoryName,
        revenue: 0,
        cmv: 0,
        adSpend: 0,
        adSpendMeta: 0,
        adSpendGoogle: 0,
        revenueMeta: 0,
        revenueGoogle: 0,
        freight: 0,
        paymentFee: 0,
        packaging: 0,
        operationCost: 0,
        tax: 0,
        subs: [],
      };

      existing.revenue += col.revenue;
      existing.cmv += col.cmv;
      existing.adSpend += col.adSpend;
      existing.adSpendMeta += col.adSpendMeta;
      existing.adSpendGoogle += col.adSpendGoogle;
      existing.revenueMeta += col.revenueMeta;
      existing.revenueGoogle += col.revenueGoogle;
      existing.freight += col.freight;
      existing.paymentFee += col.paymentFee;
      existing.packaging += col.packaging;
      existing.operationCost += col.operationCost;
      existing.tax += col.tax;
      existing.subs.push(col);
      categoryMap.set(categoryName, existing);
    }

    const groupedColumns = Array.from(categoryMap.values())
      .map((cat) => ({
        ...cat,
        subs: cat.subs.sort((a, b) => {
          if (a.name === "Campanhas de Busca") return -1;
          if (b.name === "Campanhas de Busca") return 1;
          return b.revenue - a.revenue;
        }),
      }))
      .sort((a, b) => {
        if (a.name === "CAMPANHAS DE BUSCA") return -1;
        if (b.name === "CAMPANHAS DE BUSCA") return 1;
        return b.revenue - a.revenue;
      });

    return {
      categoryColumns: groupedColumns,
      totals: {
        revenue:    totalRevenue,
        cmv:        totalCmv,
        adSpend:    totalAdSpend,
        adSpendMeta: totalAdSpendMeta,
        adSpendGoogle: totalAdSpendGoogle,
        revenueMeta: totalRevenueMeta,
        revenueGoogle: totalRevenueGoogle,
        freight:       totalFreight,
        paymentFee:    totalTaxa,
        packaging:     totalPackaging,
        operationCost: totalOperationCost,
        tax:           totalTax,
      },
    };
  }, [rawSKUs, skuCategories.data, hierarchy.data, costMap, metaInsights.data, googleAdsInsights.data, ml.data, shopee.data, tiktok.data, range]);

  const visibleColumns = useMemo<VisibleColumn[]>(() => {
    return categoryColumns.flatMap((cat) => {
      const categoryColumn: VisibleColumn = {
        ...cat,
        id: `cat:${cat.name}`,
        type: "category",
        subCount: cat.subs.length,
      };

      if (!expandedCategories.has(cat.name)) return [categoryColumn];

      const subColumns = cat.subs.map((sub) => ({
        ...sub,
        id: `sub:${cat.name}:${sub.name}`,
        type: "subcategory" as const,
        parentName: cat.name,
      }));

      return [categoryColumn, ...subColumns];
    });
  }, [categoryColumns, expandedCategories]);

  const toggleCategory = (categoryName: string) => {
    setExpandedCategories((current) => {
      const next = new Set(current);
      if (next.has(categoryName)) {
        next.delete(categoryName);
      } else {
        next.add(categoryName);
      }
      return next;
    });
  };

  const getValue = (col: SubcategoryData | null, key: string) => {
    const data = col ?? {
      revenue:       totals.revenue,
      cmv:           totals.cmv,
      adSpend:       totals.adSpend,
      adSpendMeta:   totals.adSpendMeta,
      adSpendGoogle: totals.adSpendGoogle,
      revenueMeta:   totals.revenueMeta,
      revenueGoogle: totals.revenueGoogle,
      freight:       totals.freight,
      paymentFee:    totals.paymentFee,
      packaging:     totals.packaging,
      operationCost: totals.operationCost,
      tax:           totals.tax,
    };
    const { revenue: rev, cmv, adSpend, adSpendMeta, adSpendGoogle, revenueMeta, revenueGoogle, freight, paymentFee, packaging, operationCost, tax } = data;
    const totalCosts = cmv + adSpend + freight + tax + paymentFee + packaging + operationCost;

    switch (key) {
      case "faturamento":    return rev;
      case "cmv":            return cmv;
      case "cmvPct":         return rev > 0 ? (cmv / rev) * 100 : 0;
      case "adSpendMeta":    return adSpendMeta;
      // ROAS per platform = platform's own attributed revenue / its own spend.
      // Using site-wide revenue would inflate the ratio (both platforms would
      // claim the same revenue) and hide whether each campaign is paying off.
      case "roasMeta":       return adSpendMeta > 0 ? revenueMeta / adSpendMeta : 0;
      case "adSpendGoogle":  return adSpendGoogle;
      case "roasGoogle":     return adSpendGoogle > 0 ? revenueGoogle / adSpendGoogle : 0;
      case "adSpend":        return adSpend;
      // Global ROAS = sum of attributed revenue / sum of spend
      case "roasGlobal":     return adSpend > 0 ? (revenueMeta + revenueGoogle) / adSpend : 0;
      case "operacao":       return operationCost;
      case "frete":          return freight;
      case "impostos":       return tax;
      case "taxaPagamento":  return paymentFee;
      case "embalagem":      return packaging;
      case "resultado":      return rev - totalCosts;
      case "margemLiquida":  return rev > 0 ? ((rev - totalCosts) / rev) * 100 : 0;
      case "share":          return totals.revenue > 0 ? (rev / totals.revenue) * 100 : 0;
      default:               return 0;
    }
  };

  const formatValue = (value: number, format: string) => {
    switch (format) {
      case "currency": return formatCurrency(value);
      case "percent": return formatPercent(value);
      case "number": return value.toFixed(1);
      default: return String(value);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-8 w-48 bg-black/[0.06] rounded" />
        <Skeleton className="h-[400px] w-full bg-black/[0.06] rounded-xl" />
      </div>
    );
  }

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
      <div
        className="overflow-x-auto rounded-xl border bg-sg-surface border-sg-border"
        style={{ scrollbarWidth: "thin", scrollbarColor: "rgba(20,20,20,0.25) rgba(20,20,20,0.05)" }}
      >
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-sg-border">
              <th className="sticky left-0 z-10 bg-sg-surface-header px-4 py-3 text-left font-medium text-sg-text-secondary min-w-[140px]" />
              <th className="px-4 py-3 text-right font-semibold text-sg-text-primary min-w-[120px] bg-sg-surface-alt">
                TOTAL
              </th>
              {visibleColumns.map((col) => (
                <th
                  key={col.id}
                  className={`px-4 py-3 text-right font-medium min-w-[128px] whitespace-nowrap ${
                    col.type === "category"
                      ? "bg-sg-surface-alt text-sg-text-primary"
                      : "bg-sg-surface text-sg-text-tertiary"
                  }`}
                >
                  {col.type === "category" ? (
                    <button
                      type="button"
                      onClick={() => toggleCategory(col.name)}
                      className="flex w-full items-center justify-end gap-1.5 text-right transition-colors hover:text-sg-text-primary"
                      aria-expanded={expandedCategories.has(col.name)}
                    >
                      {expandedCategories.has(col.name) ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-sg-text-tertiary" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-sg-text-tertiary" />
                      )}
                      <span>{col.name}</span>
                      {col.subCount ? (
                        <span className="text-[10px] font-medium text-sg-text-tertiary">({col.subCount})</span>
                      ) : null}
                    </button>
                  ) : (
                    <span className="block text-right text-[12px] font-medium">{col.name}</span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {METRIC_ROWS.map((row) => (
              <tr
                key={row.key}
                className={
                  row.highlight
                    ? "bg-amber-500/10 border-b border-sg-border-subtle"
                    : "border-b border-sg-border-subtle hover:bg-sg-hover-bg"
                }
              >
                <td
                  className={`sticky left-0 z-10 px-4 py-2.5 font-medium min-w-[140px] ${
                    row.highlight
                      ? "bg-amber-500/20 text-amber-800"
                      : "bg-sg-surface-header text-sg-text-secondary"
                  }`}
                >
                  <span className={row.indent ? "inline-block pl-3" : undefined}>
                    {row.label}
                  </span>
                </td>
                <td
                  className={`px-4 py-2.5 text-right font-semibold tabular-nums ${
                    row.highlight ? "text-amber-800" : "text-sg-text-primary"
                  } bg-sg-surface-alt`}
                >
                  {formatValue(getValue(null, row.key), row.format)}
                </td>
                {visibleColumns.map((col) => (
                  <td
                    key={col.id}
                    className={`px-4 py-2.5 text-right tabular-nums ${
                      col.type === "category" ? "font-semibold" : ""
                    } ${
                      row.highlight
                        ? col.type === "category"
                          ? "bg-amber-500/[0.10] text-amber-900"
                          : "bg-amber-500/[0.05] text-amber-800/80"
                        : col.type === "category"
                          ? "bg-sg-surface-alt text-sg-text-primary"
                          : "bg-sg-surface text-sg-text-secondary"
                    }`}
                  >
                    {formatValue(getValue(col, row.key), row.format)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </motion.div>
  );
}
