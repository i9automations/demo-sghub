import { useState, useMemo, useRef, useEffect } from "react";
import { format, subDays } from "date-fns";
import { ptBR } from "date-fns/locale";
import { AlertTriangle, X, ChevronDown, ChevronUp, Image, Video, ImageOff, Loader2, Filter, RefreshCw, Tag } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { motion } from "framer-motion";
import { toast } from "sonner";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from "recharts";
import { SG_COLORS, formatCurrency, formatNumber, ATACADO_META_ACCOUNT_ID, META_TAX_MULTIPLIER } from "@/lib/sg-utils";
import { useIsMobile } from "@/hooks/use-mobile";
import { useMetaInsights } from "@/hooks/useMetaInsights";
import { useMetaAdAccounts, useMetaAllAdsLight } from "@/hooks/useMetaCampaigns";
import { useMetaCreatives } from "@/hooks/useMetaCreatives";
import { supabaseSG } from "@/lib/supabase";
import PeriodFilter from "@/components/PeriodFilter";
import MetaCampaignTable, { META_CATEGORIES, CreativeCategoryPicker, CampaignCategoryPicker } from "@/components/MetaCampaignTable";
import { useMetaCampaigns } from "@/hooks/useMetaCampaigns";
import { useQueryClient } from "@tanstack/react-query";
import { SGKPIHero } from "@/components/sg/SGKPIHero";
import { SGKPICard } from "@/components/sg/SGKPICard";
import type { DateRange, MetaCreative } from "@/lib/sg-types";

const META_COLOR = "#1877F2";

const defaultRange: DateRange = {
  startDate: format(subDays(new Date(), 29), "yyyy-MM-dd"),
  endDate: format(new Date(), "yyyy-MM-dd"),
};

const kpiContainerVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { staggerChildren: 0.04, delayChildren: 0.02 } },
};

const kpiItemVariants = {
  hidden: { opacity: 0, y: 6 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.15, ease: [0.25, 0.1, 0.25, 1] } },
};


interface MetaAdsViewProps {
  channel?: "site" | "atacado";
}

export default function MetaAdsView({ channel }: MetaAdsViewProps) {
  const [range, setRange] = useState(defaultRange);
  const [selectedAccount, setSelectedAccount] = useState<string | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [bannerExpanded, setBannerExpanded] = useState(false);
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const categoryRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();

  useEffect(() => {
    if (!categoryOpen) return;
    function onOutside(e: MouseEvent) {
      if (categoryRef.current && !categoryRef.current.contains(e.target as Node)) setCategoryOpen(false);
    }
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [categoryOpen]);

  // When channel is "atacado", force to atacado account; when "site" with no selection, fetch all (filtered client-side)
  const effectiveAccountId = channel === "atacado"
    ? (selectedAccount ?? ATACADO_META_ACCOUNT_ID)
    : selectedAccount;  // site: null = all (we exclude atacado from account list)

  const insights = useMetaInsights(range, effectiveAccountId, channel === "site" ? ATACADO_META_ACCOUNT_ID : undefined);
  const allAccounts = useMetaAdAccounts();
  const creatives = useMetaCreatives();
  const allAdsLight = useMetaAllAdsLight();
  const campaigns = useMetaCampaigns();
  const queryClient = useQueryClient();
  const [fillingGaps, setFillingGaps] = useState(false);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);
  const [previewModal, setPreviewModal] = useState<{ url: string; title: string } | null>(null);
  const [brokenImgs, setBrokenImgs] = useState<Set<string>>(new Set());
  const [refreshingCreativeId, setRefreshingCreativeId] = useState<string | null>(null);
  const [cacheBuster, setCacheBuster] = useState<Map<string, number>>(new Map());

  const refreshCreative = async (creativeId: string) => {
    setRefreshingCreativeId(creativeId);
    try {
      const { data, error } = await supabaseSG.functions.invoke("meta-refresh-creative", {
        body: { creative_id: creativeId },
      });
      if (error) throw new Error(error.message);
      if (data?.thumbnail_url || data?.image_url) {
        await creatives.refetch();
        setCacheBuster((m) => new Map(m).set(creativeId, Date.now()));
        setBrokenImgs((s) => { const n = new Set(s); n.delete(creativeId); return n; });
        toast.success("Imagem atualizada");
      } else {
        toast.error("Imagem não disponível no Meta");
      }
    } catch (e: any) {
      toast.error(`Erro ao atualizar: ${e.message}`);
    } finally {
      setRefreshingCreativeId(null);
    }
  };

  // Filter accounts based on channel
  const accounts = useMemo(() => {
    if (!allAccounts.data) return allAccounts;
    let filtered = allAccounts.data;
    if (channel === "atacado") {
      filtered = allAccounts.data.filter((a) => a.id === ATACADO_META_ACCOUNT_ID);
    } else if (channel === "site") {
      filtered = allAccounts.data.filter((a) => a.id !== ATACADO_META_ACCOUNT_ID);
    }
    return { ...allAccounts, data: filtered };
  }, [allAccounts, channel]);

  const data = insights.data;
  const isLoading = insights.isLoading;

  // Filter daily spend by selected account
  const filteredDailySpend = useMemo(() => {
    if (!data) return [];
    return data.dailySpend;
  }, [data]);

  // Map creativeId → full creative object (from cache, updates optimistically)
  const creativeMap = useMemo(() => {
    const map = new Map<string, MetaCreative>();
    for (const c of creatives.data ?? []) map.set(c.id, c);
    return map;
  }, [creatives.data]);

  // Derive filtered ad IDs based on selected category
  const filteredAdIds = useMemo<Set<string> | null>(() => {
    if (!selectedCategory || !allAdsLight.data || !creativeMap.size) return null;
    const ids = new Set<string>();
    for (const ad of allAdsLight.data) {
      if (!ad.creative_id) continue;
      const creative = creativeMap.get(ad.creative_id);
      if (creative?.product_category === selectedCategory) ids.add(ad.id);
    }
    return ids;
  }, [selectedCategory, allAdsLight.data, creativeMap]);

  // Derive displayData for filtered KPIs
  const displayData = useMemo(() => {
    if (!data || !filteredAdIds) return data;
    let spend = 0, impressions = 0, clicks = 0;
    for (const adRow of data.spendByAd) {
      if (!filteredAdIds.has(adRow.ad_id)) continue;
      spend += adRow.spend;
      impressions += adRow.impressions;
      clicks += adRow.clicks;
    }
    const catEntry = data.spendByCategory.find(c => c.category === selectedCategory);
    const purchaseValue = catEntry?.purchase_value ?? 0;
    return {
      ...data,
      totalSpend: spend,
      totalImpressions: impressions,
      totalClicks: clicks,
      totalReach: 0,
      avgCpc: clicks > 0 ? spend / clicks : 0,
      avgCpm: impressions > 0 ? (spend / impressions) * 1000 : 0,
      avgCtr: impressions > 0 ? (clicks / impressions) * 100 : 0,
      roas: spend > 0 ? purchaseValue / spend : 0,
      totalPurchaseValue: purchaseValue,
      totalPurchases: 0,
    };
  }, [data, filteredAdIds, selectedCategory]);

  // Map creative_id → first ad that uses it (for name + preview)
  const adByCreative = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const ad of allAdsLight.data ?? []) {
      if (ad.creative_id && !map.has(ad.creative_id)) {
        map.set(ad.creative_id, { id: ad.id, name: ad.name });
      }
    }
    return map;
  }, [allAdsLight.data]);

  const openPreview = async (adId: string, adName: string) => {
    setLoadingPreviewId(adId);
    try {
      const { data, error } = await supabaseSG.functions.invoke("meta-get-video-url", {
        body: { ad_id: adId },
      });
      if (error) throw new Error(error.message);
      if (!data?.preview_url) throw new Error(data?.error || "Preview não disponível");
      setPreviewModal({ url: data.preview_url, title: adName });
    } catch (e: any) {
      toast.error(`Erro ao carregar preview: ${e.message}`);
    } finally {
      setLoadingPreviewId(null);
    }
  };

  // Unclassified spend in current period (respects date + account filter)
  const uncategorizedSpend = useMemo(() => {
    return insights.data?.spendByCategory.find((r) => r.category === "__sem_categoria__")?.spend ?? 0;
  }, [insights.data]);

  // Unclassified creatives with spend in the period — filtered live from optimistic cache
  const uncategorizedList = useMemo(() => {
    if (!insights.data?.uncategorizedCreatives) return [];
    return insights.data.uncategorizedCreatives
      .map(({ creativeId, spend }) => ({ creative: creativeMap.get(creativeId), spend }))
      .filter((item): item is { creative: MetaCreative; spend: number } =>
        !!item.creative && !item.creative.product_category
      );
  }, [insights.data?.uncategorizedCreatives, creativeMap]);

  // Unclassified CAMPAIGNS — spend whose ads aren't linked to any creative
  // (so there's no creative to offer). Categorizing the campaign resolves via
  // the campaign-level fallback in useMetaInsights.
  const campaignMap = useMemo(() => {
    const map = new Map<string, { name: string; product_category: string | null }>();
    for (const c of campaigns.data ?? []) {
      map.set(c.id, { name: c.name ?? "", product_category: (c as any).product_category ?? null });
    }
    return map;
  }, [campaigns.data]);

  const uncategorizedCampaignsList = useMemo(() => {
    if (!insights.data?.uncategorizedCampaigns) return [];
    return insights.data.uncategorizedCampaigns
      .map(({ campaignId, accountId, spend }) => {
        const campaign = campaignMap.get(campaignId);
        return {
          campaignId,
          accountId,
          name: campaign?.name || `Campanha #${campaignId.slice(-8)}`,
          hasCategory: !!campaign?.product_category,
          inCatalog: !!campaign,
          spend,
        };
      })
      // If the campaign has since been categorized via another path, hide it
      .filter((c) => !c.hasCategory);
  }, [insights.data?.uncategorizedCampaigns, campaignMap]);

  const forceSyncFillGaps = async (silent = false) => {
    setFillingGaps(true);
    const toastId = silent
      ? null
      : toast.loading("Sincronizando catálogo de ads/criativos a partir dos insights...");
    try {
      const { data, error } = await supabaseSG.functions.invoke("meta-sync-insights", {
        body: { fill_gaps: true },
      });
      if (toastId) toast.dismiss(toastId);
      if (error) throw new Error(error.message);
      const adsAdded = data?.ads ?? 0;
      const creativesAdded = data?.creatives ?? 0;
      if (!silent) {
        if (adsAdded > 0 || creativesAdded > 0) {
          toast.success(
            `Sincronizado: ${adsAdded} ad${adsAdded !== 1 ? "s" : ""}, ${creativesAdded} criativo${creativesAdded !== 1 ? "s" : ""}`,
          );
        } else {
          toast.success("Nada novo para sincronizar");
        }
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["sg-meta-insights"], exact: false }),
        queryClient.invalidateQueries({ queryKey: ["sg-meta-campaigns"] }),
        queryClient.invalidateQueries({ queryKey: ["sg-meta-creatives"] }),
        queryClient.invalidateQueries({ queryKey: ["sg-meta-all-ads-light"] }),
      ]);
    } catch (e: any) {
      if (toastId) toast.dismiss(toastId);
      if (!silent) toast.error(`Erro ao forçar sync: ${e.message}`);
      else console.warn("[auto fill_gaps]", e.message);
    } finally {
      setFillingGaps(false);
    }
  };

  // Auto-fire fill_gaps when the view loads with orphan campaigns (ads whose
  // parent campaign/creative never made it into the catalog tables). Fires
  // once per mount — a manual click on "Forçar sync" still works for retries.
  const autoSyncFiredRef = useRef(false);
  useEffect(() => {
    if (autoSyncFiredRef.current) return;
    if (insights.isLoading || fillingGaps) return;
    const hasOrphans = uncategorizedCampaignsList.some((c) => !c.inCatalog);
    if (!hasOrphans) return;
    autoSyncFiredRef.current = true;
    forceSyncFillGaps(true);
    // forceSyncFillGaps is stable enough — deps kept minimal to avoid re-firing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uncategorizedCampaignsList, insights.isLoading, fillingGaps]);

  // Clean display name for a creative (strips Meta template vars and UUID segments)
  function creativeName(name: string | null | undefined, id: string): string {
    if (!name) return `Criativo #${id.slice(-8)}`;
    const cleaned = name
      .replace(/\{\{[^}]+\}\}/g, "") // strip {{product.name}} etc
      .replace(/\b[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}\b/gi, "") // strip UUIDs
      .replace(/\b[0-9a-f]{24,}\b/gi, "") // strip long hex IDs
      .replace(/\s+/g, " ")
      .trim();
    return cleaned || `Criativo #${id.slice(-8)}`;
  }

  // Spend by product_category — only show known categories (from META_CATEGORIES)
  const categorySpendRows = useMemo(() => {
    if (!insights.data?.spendByCategory) return [];
    const knownValues = new Set(META_CATEGORIES.map((c) => c.value));
    const known = insights.data.spendByCategory
      .filter((r) => knownValues.has(r.category))
      .map((r) => {
        const catMeta = META_CATEGORIES.find((c) => c.value === r.category)!;
        return {
          key: r.category,
          label: catMeta.label,
          color: catMeta.color,
          spend: r.spend,
          purchaseValue: r.purchase_value,
          roas: r.spend > 0 ? r.purchase_value / r.spend : 0,
        };
      });

    // Aggregate all unknown/uncategorized categories into one row
    let uncatSpend = 0;
    let uncatPurchase = 0;
    for (const r of insights.data.spendByCategory) {
      if (!knownValues.has(r.category)) {
        uncatSpend += r.spend;
        uncatPurchase += r.purchase_value;
      }
    }
    if (uncatSpend > 0) {
      known.push({
        key: "__sem_categoria__",
        label: "Sem Categoria",
        color: "rgba(255,255,255,0.15)",
        spend: uncatSpend,
        purchaseValue: uncatPurchase,
        roas: uncatSpend > 0 ? uncatPurchase / uncatSpend : 0,
      });
    }

    return known;
  }, [insights.data]);

  return (
    <div className="flex-1 min-w-0 overflow-auto p-4 lg:p-8 max-w-[1400px]">
      {/* Unclassified creatives banner */}
      {!bannerDismissed && uncategorizedSpend > 0 && (
        <div
          className="rounded-xl mb-5"
          style={{ background: "rgba(245, 158, 11, 0.08)", border: "1px solid rgba(245, 158, 11, 0.25)" }}
        >
          {/* Header row */}
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <button
              className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
              onClick={() => setBannerExpanded((v) => !v)}
            >
              <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: "#a17722" }} />
              <span className="text-sm" style={{ color: "rgba(20,20,20,0.78)" }}>
                <span className="font-semibold" style={{ color: "#a17722" }}>
                  {formatCurrency(uncategorizedSpend)} sem categoria
                </span>
                {" "}no período
                {(uncategorizedList.length > 0 || uncategorizedCampaignsList.length > 0) && (
                  <span style={{ color: "rgba(20,20,20,0.50)" }}>
                    {" "}— {uncategorizedList.length} criativo{uncategorizedList.length !== 1 ? "s" : ""}
                    {uncategorizedCampaignsList.length > 0 && (
                      <> · {uncategorizedCampaignsList.length} campanha{uncategorizedCampaignsList.length !== 1 ? "s" : ""}</>
                    )}
                  </span>
                )}
              </span>
              {bannerExpanded
                ? <ChevronUp className="w-3.5 h-3.5 shrink-0 ml-1" style={{ color: "#a17722" }} />
                : <ChevronDown className="w-3.5 h-3.5 shrink-0 ml-1" style={{ color: "#a17722" }} />
              }
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); forceSyncFillGaps(); }}
              disabled={fillingGaps}
              className="shrink-0 flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors disabled:opacity-50"
              style={{
                background: "rgba(161, 119, 34, 0.10)",
                border: "1px solid rgba(161, 119, 34, 0.32)",
                color: "#a17722",
              }}
              title="Importa ads/criativos que aparecem em insights mas estão ausentes do catálogo (auto-executa ao abrir a view — use para retry)"
            >
              {fillingGaps
                ? <Loader2 className="w-3 h-3 animate-spin" />
                : <RefreshCw className="w-3 h-3" />
              }
              {fillingGaps ? "Sincronizando..." : "Forçar sync"}
            </button>
            <button
              onClick={() => setBannerDismissed(true)}
              className="shrink-0 p-1 rounded hover:bg-sg-hover-bg transition-colors"
              style={{ color: "var(--sg-text-tertiary)" }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Expanded creative list */}
          {bannerExpanded && uncategorizedList.length > 0 && (
            <div
              className="border-t max-h-72 overflow-y-auto"
              style={{ borderColor: "rgba(245, 158, 11, 0.15)" }}
            >
              {uncategorizedList.map(({ creative, spend }) => {
                const ad = adByCreative.get(creative.id);
                const rawImg = creative.thumbnail_url || creative.image_url;
                const bust = cacheBuster.get(creative.id);
                const imgSrc = rawImg && bust ? `${rawImg}${rawImg.includes("?") ? "&" : "?"}v=${bust}` : rawImg;
                const isBroken = brokenImgs.has(creative.id);
                const hasVideo = !!(creative.video_id);

                return (
                  <div
                    key={creative.id}
                    className="flex items-center gap-3 px-4 py-2.5 border-b hover:bg-sg-hover-bg transition-colors"
                    style={{ borderColor: "rgba(245, 158, 11, 0.08)" }}
                  >
                    {/* Thumbnail — same as campaign table */}
                    {imgSrc && !isBroken ? (
                      <img
                        src={imgSrc} alt=""
                        className="w-8 h-8 rounded object-cover shrink-0 cursor-pointer hover:ring-1 hover:ring-sg-border transition-all"
                        onError={() => setBrokenImgs((s) => new Set(s).add(creative.id))}
                        onClick={() => setZoomUrl(imgSrc)}
                      />
                    ) : isBroken ? (
                      <button
                        onClick={(e) => { e.stopPropagation(); refreshCreative(creative.id); }}
                        disabled={refreshingCreativeId === creative.id}
                        className="w-8 h-8 rounded bg-sg-active-bg flex items-center justify-center shrink-0 cursor-pointer hover:bg-sg-hover-bg transition-all group"
                        title="Clique para atualizar imagem"
                      >
                        {refreshingCreativeId === creative.id
                          ? <Loader2 className="w-4 h-4 text-sg-text-tertiary animate-spin" />
                          : <RefreshCw className="w-3.5 h-3.5 text-sg-text-tertiary group-hover:text-sg-text-secondary transition-colors" />
                        }
                      </button>
                    ) : (
                      <div className="w-8 h-8 rounded bg-sg-surface-alt flex items-center justify-center shrink-0">
                        <Image className="w-4 h-4 text-sg-text-tertiary" />
                      </div>
                    )}

                    {/* Name + category picker + preview — matching table layout */}
                    <div className="flex flex-col gap-0.5 flex-1 min-w-0">
                      <p className="text-sg-xs text-sg-text-secondary truncate max-w-[280px]">
                        {ad?.name ?? creativeName(creative.name, creative.id)}
                      </p>
                      <div className="flex items-center gap-1.5">
                        <CreativeCategoryPicker creativeId={creative.id} current={null} />
                        {hasVideo && ad && (
                          <button
                            onClick={(e) => { e.stopPropagation(); openPreview(ad.id, ad.name); }}
                            disabled={loadingPreviewId === ad.id}
                            className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-medium bg-sg-active-bg text-sg-text-secondary border border-sg-border hover:text-sg-text-primary hover:bg-sg-hover-bg transition-all"
                            title="Ver preview do criativo"
                          >
                            {loadingPreviewId === ad.id
                              ? <Loader2 className="w-2.5 h-2.5 animate-spin" />
                              : <Video className="w-2.5 h-2.5" />
                            }
                            Preview
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Spend */}
                    <span className="text-sg-xs text-sg-text-secondary shrink-0">
                      {formatCurrency(spend)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Expanded campaign list — gasto sem ad/creative no catálogo */}
          {bannerExpanded && uncategorizedCampaignsList.length > 0 && (
            <div
              className="border-t max-h-72 overflow-y-auto rounded-b-xl"
              style={{ borderColor: "rgba(245, 158, 11, 0.15)" }}
            >
              <div
                className="px-4 py-1.5 text-[10px] uppercase tracking-wider"
                style={{ color: "rgba(245, 158, 11, 0.55)", background: "rgba(245, 158, 11, 0.04)" }}
              >
                Campanhas sem categoria · selecione a categoria — funciona mesmo antes do sync completar
              </div>
              {uncategorizedCampaignsList.map(({ campaignId, accountId, name, inCatalog, spend }) => (
                <div
                  key={campaignId}
                  className="flex items-center gap-3 px-4 py-2.5 border-b hover:bg-sg-hover-bg transition-colors"
                  style={{ borderColor: "rgba(245, 158, 11, 0.08)" }}
                >
                  <div className="w-8 h-8 rounded bg-sg-surface-alt flex items-center justify-center shrink-0">
                    <Tag className="w-4 h-4 text-sg-text-tertiary" />
                  </div>
                  <div className="flex flex-col gap-0.5 flex-1 min-w-0">
                    <p className="text-sg-xs text-sg-text-secondary truncate max-w-[320px]">
                      {name}
                    </p>
                    <div className="flex items-center gap-1.5">
                      <CampaignCategoryPicker campaignId={campaignId} current={null} accountId={accountId} />
                      {!inCatalog && (
                        <span
                          className="text-[9px] px-1.5 py-0.5 rounded-full"
                          style={{
                            background: "rgba(59, 130, 246, 0.1)",
                            color: "#60A5FA",
                            border: "1px solid rgba(59, 130, 246, 0.2)",
                          }}
                          title="Campanha ainda não sincronizada pelo cron — pode categorizar assim mesmo; quando sync rodar, o nome é preenchido"
                        >
                          aguardando sync
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="text-sg-xs text-sg-text-secondary shrink-0">
                    {formatCurrency(spend)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Header */}
      <div className="flex items-center justify-between mb-6 lg:mb-8">
        <div>
          <h1 className="text-2xl font-bold text-sg-text-primary">
            Meta Ads{channel === "atacado" ? " — Atacado" : channel === "site" ? " — Site" : ""}
          </h1>
          <p className="text-sg-sm mt-1 text-sg-text-tertiary">
            Consolidacao de investimento Meta Ads
          </p>
        </div>
        <PeriodFilter value={range} onChange={setRange} />
      </div>

      {/* Account selector */}
      {accounts.data && accounts.data.length > 1 && (
        <div className="flex gap-1 mb-4 overflow-x-auto border-b border-sg-border-subtle">
          <button
            onClick={() => setSelectedAccount(null)}
            className="text-[10px] px-3 py-1.5 border-b-2 transition-all shrink-0"
            style={{
              fontWeight: !selectedAccount ? 600 : 400,
              color: !selectedAccount ? 'rgb(var(--sg-text-primary))' : 'var(--sg-text-tertiary)',
              borderColor: !selectedAccount ? META_COLOR : 'transparent',
              background: !selectedAccount ? 'var(--sg-active-bg)' : 'transparent',
              borderRadius: '6px 6px 0 0',
            }}
          >
            Todas as contas
          </button>
          {accounts.data.map((acct) => {
            const isActive = selectedAccount === acct.id;
            return (
              <button
                key={acct.id}
                onClick={() => setSelectedAccount(acct.id)}
                className="text-[10px] px-3 py-1.5 border-b-2 transition-all shrink-0"
                style={{
                  fontWeight: isActive ? 600 : 400,
                  color: isActive ? 'rgb(var(--sg-text-primary))' : 'var(--sg-text-tertiary)',
                  borderColor: isActive ? META_COLOR : 'transparent',
                  background: isActive ? 'var(--sg-active-bg)' : 'transparent',
                  borderRadius: '6px 6px 0 0',
                }}
              >
                {acct.name}
              </button>
            );
          })}
        </div>
      )}

      {isLoading ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
            {[...Array(8)].map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-[260px] rounded-xl mb-6" />
          <Skeleton className="h-[360px] rounded-xl" />
        </>
      ) : data ? (
        <>
          {/* Hero KPI -- Investimento Total */}
          <motion.div className="mb-2" variants={kpiContainerVariants} initial="hidden" animate="visible">
            <motion.div variants={kpiItemVariants}>
              <SGKPIHero
                label="Investimento Total"
                value={formatCurrency(displayData!.totalSpend)}
                subtitle={`Ads: ${formatCurrency(displayData!.totalSpend / META_TAX_MULTIPLIER)}  ·  Imposto: ${formatCurrency(displayData!.totalSpend - displayData!.totalSpend / META_TAX_MULTIPLIER)}`}
                channelColor={META_COLOR}
              />
            </motion.div>
          </motion.div>

          {/* KPI Row 1 (4 cards md) */}
          <motion.div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-2" variants={kpiContainerVariants} initial="hidden" animate="visible">
            <motion.div variants={kpiItemVariants}>
              <SGKPICard label="Impressoes" value={formatNumber(displayData!.totalImpressions)} channelColor={META_COLOR} />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard label="Cliques" value={formatNumber(displayData!.totalClicks)} channelColor={META_COLOR} />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard label="Alcance" value={formatNumber(displayData!.totalReach)} channelColor={META_COLOR} />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard label="ROAS" value={displayData!.roas > 0 ? `${displayData!.roas.toFixed(2)}x` : undefined} subtitle={displayData!.totalPurchases > 0 ? `${formatNumber(displayData!.totalPurchases)} compras` : undefined} channelColor={META_COLOR} />
            </motion.div>
          </motion.div>

          {/* KPI Row 2 (4 cards sm) */}
          <motion.div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-2" variants={kpiContainerVariants} initial="hidden" animate="visible">
            <motion.div variants={kpiItemVariants}>
              <SGKPICard label="CPC" value={displayData!.avgCpc > 0 ? formatCurrency(displayData!.avgCpc) : undefined} subtitle="Custo por clique" size="sm" />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard label="CPM" value={displayData!.avgCpm > 0 ? formatCurrency(displayData!.avgCpm) : undefined} subtitle="Por 1.000 impressoes" size="sm" />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard label="CTR" value={displayData!.avgCtr > 0 ? `${displayData!.avgCtr.toFixed(2)}%` : undefined} subtitle="Taxa de clique" size="sm" />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard label="ROAS" value={displayData!.roas > 0 ? `${displayData!.roas.toFixed(2)}x` : undefined} size="sm" />
            </motion.div>
          </motion.div>

          {/* Daily Spend Chart */}
          {filteredDailySpend.length > 0 && (
            <div className="rounded-xl border bg-sg-surface border-sg-border p-3 lg:p-5 mb-6">
              <h3 className="text-sg-sm font-semibold text-sg-text-primary mb-4">
                Investimento Diario
              </h3>
              <ResponsiveContainer width="100%" height={isMobile ? 200 : 260}>
                <BarChart data={filteredDailySpend}>
                  <defs>
                    <linearGradient id="grad-meta" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={META_COLOR} stopOpacity={0.8} />
                      <stop offset="100%" stopColor={META_COLOR} stopOpacity={0.3} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(20,20,20,0.08)" />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(d: string) => format(new Date(d + "T12:00:00"), "dd/MM", { locale: ptBR })}
                    interval={isMobile ? Math.ceil(filteredDailySpend.length / 5) : 0}
                    tick={{ fill: SG_COLORS.textTertiary, fontSize: isMobile ? 10 : 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v: number) => v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(Math.round(v))}
                    tick={{ fill: SG_COLORS.textTertiary, fontSize: isMobile ? 10 : 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={isMobile ? 40 : 50}
                  />
                  <Tooltip
                    trigger="click"
                    contentStyle={{
                      backgroundColor: SG_COLORS.bg,
                      border: `1px solid ${SG_COLORS.border}`,
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    labelFormatter={(d: string) => format(new Date(d + "T12:00:00"), "dd/MM/yyyy")}
                    formatter={(v: number) => [formatCurrency(v), "Investimento"]}
                  />
                  <Bar dataKey="spend" fill="url(#grad-meta)" radius={[4, 4, 0, 0]} maxBarSize={32} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Category filter */}
          <div ref={categoryRef} className="relative mb-4">
            <button
              onClick={() => setCategoryOpen(v => !v)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-[11px] font-medium transition-colors border bg-sg-active-bg border-sg-border text-sg-text-secondary hover:bg-sg-hover-bg"
            >
              <Filter className="w-3.5 h-3.5 text-sg-text-tertiary" />
              {selectedCategory
                ? (META_CATEGORIES.find(c => c.value === selectedCategory)?.label ?? selectedCategory)
                : "Todas as categorias"}
              <ChevronDown className="w-3 h-3" />
            </button>
            {categoryOpen && (
              <div
                className="absolute z-50 top-full mt-1 left-0 rounded-lg shadow-xl py-1 min-w-[180px]"
                style={{ background: "rgb(var(--sg-surface))", border: "1px solid var(--sg-border)" }}
              >
                <button
                  onClick={() => { setSelectedCategory(null); setCategoryOpen(false); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-sg-hover-bg transition-colors"
                  style={{ color: !selectedCategory ? "rgb(var(--sg-text-primary))" : "var(--sg-text-tertiary)" }}
                >
                  Todas as categorias
                </button>
                {META_CATEGORIES.map(c => (
                  <button
                    key={c.value}
                    onClick={() => { setSelectedCategory(c.value); setCategoryOpen(false); }}
                    className="w-full text-left px-3 py-1.5 text-[11px] flex items-center gap-2 hover:bg-sg-hover-bg transition-colors"
                    style={{ color: selectedCategory === c.value ? c.color : "var(--sg-text-secondary)" }}
                  >
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: c.color }} />
                    {c.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Campaign Table */}
          <MetaCampaignTable range={range} accountId={selectedAccount} excludeAccountId={channel === "site" ? ATACADO_META_ACCOUNT_ID : undefined} filteredAdIds={filteredAdIds} />

          {/* Investimento por Categoria */}
          {categorySpendRows.length > 0 && (
            <div className="rounded-xl border overflow-hidden mt-6 bg-sg-surface border-sg-border">
              <div className="flex items-center gap-2 px-5 py-4 border-b border-sg-border">
                <h3 className="text-sg-sm font-semibold text-sg-text-primary">Investimento por Categoria</h3>
              </div>
              <div className="overflow-x-auto sg-scroll">
                <table className="w-full text-sg-xs">
                  <thead>
                    <tr style={{ background: 'rgb(var(--sg-surface-header))', borderBottom: '1px solid var(--sg-border)' }}>
                      <th className="text-left px-5 py-2.5 text-[8px] font-semibold text-sg-text-tertiary uppercase tracking-[0.10em]">Categoria</th>
                      <th className="text-right px-3.5 py-2.5 text-[8px] font-semibold text-sg-text-tertiary uppercase tracking-[0.10em]">Investimento</th>
                      <th className="text-right px-3.5 py-2.5 text-[8px] font-semibold text-sg-text-tertiary uppercase tracking-[0.10em]">ROAS</th>
                      <th className="text-right px-5 py-2.5 text-[8px] font-semibold text-sg-text-tertiary uppercase tracking-[0.10em]">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categorySpendRows.map((row) => {
                      const pct = data.totalSpend > 0 ? (row.spend / data.totalSpend) * 100 : 0;
                      return (
                        <tr key={row.key} className="border-b border-sg-border/50 hover:bg-sg-hover-bg">
                          <td className="px-5 py-3">
                            <div className="flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: row.color }} />
                              <span className="text-sg-text-primary font-medium">{row.label}</span>
                            </div>
                            <div
                              className="mt-1.5 h-1 rounded-full"
                              style={{ width: `${Math.max(pct, 1)}%`, background: row.color + "88", maxWidth: "100%" }}
                            />
                          </td>
                          <td className="px-3 py-3 text-right text-sg-text-primary font-medium">{formatCurrency(row.spend)}</td>
                          <td className="px-3 py-3 text-right font-medium" style={{ color: row.roas >= 3 ? '#4ade80' : row.roas >= 1 ? '#fbbf24' : '#f87171' }}>
                            {row.roas > 0 ? `${row.roas.toFixed(2)}x` : "—"}
                          </td>
                          <td className="px-5 py-3 text-right text-sg-text-secondary">{pct.toFixed(1)}%</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-col items-center justify-center py-24 gap-4 rounded-lg border border-dashed border-sg-border-subtle" style={{ background: 'rgb(var(--sg-surface))' }}>
          <div className="w-12 h-12 rounded-xl flex items-center justify-center" style={{ background: 'var(--sg-surface-alt)', border: '1px solid var(--sg-border-subtle)' }}>
            <svg className="w-5 h-5 text-sg-text-tertiary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="20" x2="18" y2="10" /><line x1="12" y1="20" x2="12" y2="4" /><line x1="6" y1="20" x2="6" y2="14" /></svg>
          </div>
          <p className="text-sm font-semibold text-sg-text-tertiary">Sem dados</p>
          <p className="text-xs text-sg-text-tertiary text-center max-w-xs leading-relaxed">
            Nenhum dado de Meta Ads encontrado para o periodo selecionado.
          </p>
        </div>
      )}

      {/* Ad preview modal (iframe) */}
      {previewModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80"
          onClick={() => setPreviewModal(null)}
        >
          <div
            className="relative bg-sg-surface border border-sg-border rounded-2xl overflow-hidden shadow-2xl w-full max-w-sm mx-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-sg-border">
              <p className="text-sg-xs font-medium text-sg-text-primary truncate pr-4">
                {previewModal.title}
              </p>
              <button
                onClick={() => setPreviewModal(null)}
                className="p-1.5 rounded hover:bg-sg-hover-bg transition-colors text-sg-text-tertiary hover:text-sg-text-secondary shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <iframe
              src={previewModal.url}
              className="w-full bg-white"
              style={{ height: "580px" }}
              sandbox="allow-scripts allow-same-origin"
            />
          </div>
        </div>
      )}

      {/* Zoom dialog */}
      <Dialog open={!!zoomUrl} onOpenChange={() => setZoomUrl(null)}>
        <DialogContent className="bg-sg-surface border-sg-border p-2 max-w-lg">
          {zoomUrl && (
            <img src={zoomUrl} alt="" className="w-full h-auto rounded-lg object-contain max-h-[80vh]" />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
