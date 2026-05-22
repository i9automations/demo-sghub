import { useState, useMemo, useRef, useEffect } from "react";
import { ChevronDown, ChevronRight, Image, Video, Tag, X, ImageOff, Loader2, CheckSquare, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { SG_COLORS, formatCurrency, formatNumber } from "@/lib/sg-utils";
import { useMetaCampaigns, useMetaAdsets, useMetaAds, useMetaAllAdsLight, useUpdateCampaignCategory, useUpdateCreativeCategory } from "@/hooks/useMetaCampaigns";
import { useMetaCreatives } from "@/hooks/useMetaCreatives";
import { useMetaInsights } from "@/hooks/useMetaInsights";
import { supabaseSG } from "@/lib/supabase";
import type { DateRange, MetaCreative } from "@/lib/sg-types";

export const META_CATEGORIES = [
  // Relógios
  { value: "relogio_feminino",    label: "Relógio Feminino",       color: "#F59E0B" },
  { value: "relogio_masculino",   label: "Relógio Masculino",      color: "#D97706" },
  { value: "vintage",             label: "Vintage",                 color: "#B45309" },
  { value: "lancamento_feminino", label: "Lançamento Feminino",     color: "#FBBF24" },
  { value: "lancamento_masculino",label: "Lançamento Masculino",    color: "#CA8A04" },
  // Óculos
  { value: "oculos_de_sol",       label: "Óculos de sol",           color: "#3B82F6" },
  { value: "oculos_de_grau",      label: "Óculos de Grau",         color: "#2563EB" },
  { value: "lente_de_grau",       label: "Lente de Grau",          color: "#1D4ED8" },
  // Oferta Oculta
  { value: "oferta_oculta",       label: "Oferta Oculta",          color: "#8B5CF6" },
  // Semijoias
  { value: "semijoia_feminina",   label: "Semijoia Feminina",      color: "#EC4899" },
  { value: "semijoia_masculina",  label: "Semijoia Masculina",     color: "#DB2777" },
  { value: "semijoia_personalizada", label: "Semijoia Personalizada", color: "#BE185D" },
] as const;

export type MetaCategory = typeof META_CATEGORIES[number]["value"];

function getCategoryMeta(value: string | null | undefined) {
  return META_CATEGORIES.find((c) => c.value === value) ?? null;
}

interface CategoryPickerProps {
  campaignId: string;
  current: string | null;
}

function CategoryPicker({ campaignId, current }: CategoryPickerProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const updateCategory = useUpdateCampaignCategory();
  const cat = getCategoryMeta(current);

  useEffect(() => {
    if (!open) return;
    function onOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [open]);

  const handleSelect = async (value: string | null) => {
    setOpen(false);
    try {
      await updateCategory.mutateAsync({ campaignId, category: value });
    } catch {
      toast.error("Erro ao salvar categoria");
    }
  };

  return (
    <div ref={ref} className="relative inline-block" onClick={(e) => e.stopPropagation()}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium transition-opacity hover:opacity-80"
        style={{
          background: cat ? cat.color + "22" : "var(--sg-active-bg)",
          color: cat ? cat.color : "var(--sg-text-tertiary)",
          border: `1px solid ${cat ? cat.color + "44" : "var(--sg-border)"}`,
        }}
      >
        <Tag className="w-2.5 h-2.5" />
        {cat ? cat.label : "—"}
      </button>
      {open && (
        <div
          className="absolute z-50 top-full mt-1 left-0 rounded-lg shadow-xl py-1 min-w-[130px]"
          style={{ background: "rgb(var(--sg-surface))", border: "1px solid var(--sg-border)" }}
        >
          {META_CATEGORIES.map((c) => (
            <button
              key={c.value}
              onClick={() => handleSelect(c.value)}
              className="w-full text-left px-3 py-1.5 text-[11px] flex items-center gap-2 hover:bg-sg-hover-bg transition-colors"
              style={{ color: c.color }}
            >
              <span className="w-2 h-2 rounded-full shrink-0" style={{ background: c.color }} />
              {c.label}
            </button>
          ))}
          {current && (
            <button
              onClick={() => handleSelect(null)}
              className="w-full text-left px-3 py-1.5 text-[11px] flex items-center gap-2 hover:bg-sg-hover-bg transition-colors border-t border-sg-border-subtle mt-1 pt-1.5"
              style={{ color: "var(--sg-text-tertiary)" }}
            >
              Limpar
            </button>
          )}
        </div>
      )}
    </div>
  );
}

interface CreativeCategoryPickerProps {
  creativeId: string;
  current: string | null;
}

export function CreativeCategoryPicker({ creativeId, current }: CreativeCategoryPickerProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const updateCategory = useUpdateCreativeCategory();
  const cat = getCategoryMeta(current);

  useEffect(() => {
    if (!open) return;
    function onOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [open]);

  const handleSelect = async (value: string | null) => {
    setOpen(false);
    try {
      await updateCategory.mutateAsync({ creativeId, category: value });
    } catch {
      toast.error("Erro ao salvar categoria");
    }
  };

  return (
    <div ref={ref} className="relative inline-block" onClick={(e) => e.stopPropagation()}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-medium transition-opacity hover:opacity-80"
        style={{
          background: cat ? cat.color + "22" : "var(--sg-active-bg)",
          color: cat ? cat.color : "var(--sg-text-tertiary)",
          border: `1px solid ${cat ? cat.color + "44" : "var(--sg-border)"}`,
        }}
      >
        {cat ? cat.label : "—"}
      </button>
      {open && (
        <div
          className="absolute z-50 top-full mt-1 left-0 rounded-lg shadow-xl py-1 min-w-[130px]"
          style={{ background: "rgb(var(--sg-surface))", border: "1px solid var(--sg-border)" }}
        >
          {META_CATEGORIES.map((c) => (
            <button
              key={c.value}
              onClick={() => handleSelect(c.value)}
              className="w-full text-left px-3 py-1.5 text-[11px] flex items-center gap-2 hover:bg-sg-hover-bg transition-colors"
              style={{ color: c.color }}
            >
              <span className="w-2 h-2 rounded-full shrink-0" style={{ background: c.color }} />
              {c.label}
            </button>
          ))}
          {current && (
            <button
              onClick={() => handleSelect(null)}
              className="w-full text-left px-3 py-1.5 text-[11px] flex items-center gap-2 hover:bg-sg-hover-bg transition-colors border-t border-sg-border-subtle mt-1 pt-1.5"
              style={{ color: "var(--sg-text-tertiary)" }}
            >
              Limpar
            </button>
          )}
        </div>
      )}
    </div>
  );
}

interface CampaignCategoryPickerProps {
  campaignId: string;
  current: string | null;
  compact?: boolean;
  /**
   * Required to categorize a campaign that isn't yet in meta_campaigns.
   * When present, the mutation upserts (so it works for ads whose parent
   * campaign hasn't been caught by the structural sync).
   */
  accountId?: string;
}

/**
 * Compact variant of CategoryPicker — exported for use in the "sem categoria"
 * banner where we need the same size/styling as CreativeCategoryPicker.
 */
export function CampaignCategoryPicker({ campaignId, current, compact = true, accountId }: CampaignCategoryPickerProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const updateCategory = useUpdateCampaignCategory();
  const cat = getCategoryMeta(current);

  useEffect(() => {
    if (!open) return;
    function onOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [open]);

  const handleSelect = async (value: string | null) => {
    setOpen(false);
    try {
      await updateCategory.mutateAsync({ campaignId, category: value, accountId });
    } catch {
      toast.error("Erro ao salvar categoria");
    }
  };

  const size = compact
    ? { pad: "px-1.5 py-0.5", text: "text-[9px]" }
    : { pad: "px-2 py-0.5", text: "text-[10px]" };

  return (
    <div ref={ref} className="relative inline-block" onClick={(e) => e.stopPropagation()}>
      <button
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-1 ${size.pad} rounded-full ${size.text} font-medium transition-opacity hover:opacity-80`}
        style={{
          background: cat ? cat.color + "22" : "var(--sg-active-bg)",
          color: cat ? cat.color : "var(--sg-text-tertiary)",
          border: `1px solid ${cat ? cat.color + "44" : "var(--sg-border)"}`,
        }}
      >
        {cat ? cat.label : "Categorizar"}
      </button>
      {open && (
        <div
          className="absolute z-50 top-full mt-1 left-0 rounded-lg shadow-xl py-1 min-w-[130px]"
          style={{ background: "rgb(var(--sg-surface))", border: "1px solid var(--sg-border)" }}
        >
          {META_CATEGORIES.map((c) => (
            <button
              key={c.value}
              onClick={() => handleSelect(c.value)}
              className="w-full text-left px-3 py-1.5 text-[11px] flex items-center gap-2 hover:bg-sg-hover-bg transition-colors"
              style={{ color: c.color }}
            >
              <span className="w-2 h-2 rounded-full shrink-0" style={{ background: c.color }} />
              {c.label}
            </button>
          ))}
          {current && (
            <button
              onClick={() => handleSelect(null)}
              className="w-full text-left px-3 py-1.5 text-[11px] flex items-center gap-2 hover:bg-sg-hover-bg transition-colors border-t border-sg-border-subtle mt-1 pt-1.5"
              style={{ color: "var(--sg-text-tertiary)" }}
            >
              Limpar
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const META_BLUE = "#0081FB";

interface Props {
  range: DateRange;
  accountId?: string | null;
  excludeAccountId?: string;
  filteredAdIds?: Set<string> | null; // null or undefined = no filter
}

export default function MetaCampaignTable({ range, accountId, excludeAccountId, filteredAdIds }: Props) {
  const [expandedCampaign, setExpandedCampaign] = useState<string | null>(null);
  const [expandedAdset, setExpandedAdset] = useState<string | null>(null);
  const [zoomImg, setZoomImg] = useState<string | null>(null);
  const [brokenImgs, setBrokenImgs] = useState<Set<string>>(new Set());
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);
  const [previewModal, setPreviewModal] = useState<{ url: string; title: string } | null>(null);
  const [selectedCreatives, setSelectedCreatives] = useState<Set<string>>(new Set());
  const [bulkPickerOpen, setBulkPickerOpen] = useState(false);
  const [refreshingCreativeId, setRefreshingCreativeId] = useState<string | null>(null);
  const [cacheBuster, setCacheBuster] = useState<Map<string, number>>(new Map());
  const bulkRef = useRef<HTMLDivElement>(null);

  const toggleCreative = (creativeId: string) => {
    setSelectedCreatives((prev) => {
      const next = new Set(prev);
      if (next.has(creativeId)) next.delete(creativeId);
      else next.add(creativeId);
      return next;
    });
  };

  const updateCategory = useUpdateCreativeCategory();

  const bulkAssign = async (category: string | null) => {
    setBulkPickerOpen(false);
    const ids = [...selectedCreatives];
    try {
      await Promise.all(ids.map((id) => updateCategory.mutateAsync({ creativeId: id, category })));
      toast.success(`${ids.length} criativo(s) atualizado(s)`);
      setSelectedCreatives(new Set());
    } catch {
      toast.error("Erro ao atualizar criativos");
    }
  };

  useEffect(() => {
    if (!bulkPickerOpen) return;
    function onOutside(e: MouseEvent) {
      if (bulkRef.current && !bulkRef.current.contains(e.target as Node)) setBulkPickerOpen(false);
    }
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [bulkPickerOpen]);

  // Reset expanded state when filter changes
  useEffect(() => {
    setExpandedCampaign(null);
    setExpandedAdset(null);
  }, [filteredAdIds]);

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

  const campaigns = useMetaCampaigns(accountId || undefined);
  const insights = useMetaInsights(range, accountId, excludeAccountId);
  const adsets = useMetaAdsets(expandedCampaign || undefined);
  const ads = useMetaAds(expandedAdset || undefined);
  const creatives = useMetaCreatives();
  const allAdsLight = useMetaAllAdsLight();

  // Build campaign spend map from insights
  const campaignSpend = useMemo(() => {
    if (!insights.data) return new Map<string, { spend: number; impressions: number; clicks: number }>();
    const map = new Map<string, { spend: number; impressions: number; clicks: number }>();
    for (const c of insights.data.spendByCampaign) {
      map.set(c.campaign_id, { spend: c.spend, impressions: c.impressions, clicks: c.clicks });
    }
    return map;
  }, [insights.data]);

  // Build adset spend map from insights
  const adsetSpend = useMemo(() => {
    if (!insights.data) return new Map<string, { spend: number; impressions: number; clicks: number }>();
    const map = new Map<string, { spend: number; impressions: number; clicks: number }>();
    for (const a of insights.data.spendByAdset) {
      map.set(a.adset_id, { spend: a.spend, impressions: a.impressions, clicks: a.clicks });
    }
    return map;
  }, [insights.data]);

  // Build ad spend map from insights
  const adSpend = useMemo(() => {
    if (!insights.data) return new Map<string, { spend: number; impressions: number; clicks: number }>();
    const map = new Map<string, { spend: number; impressions: number; clicks: number }>();
    for (const a of insights.data.spendByAd) {
      map.set(a.ad_id, { spend: a.spend, impressions: a.impressions, clicks: a.clicks });
    }
    return map;
  }, [insights.data]);

  // Map ad_id → { campaignId, adsetId } for filter re-aggregation
  const adToParents = useMemo(() => {
    const map = new Map<string, { campaignId: string; adsetId: string }>();
    for (const ad of allAdsLight.data ?? []) {
      map.set(ad.id, { campaignId: ad.campaign_id, adsetId: ad.adset_id });
    }
    return map;
  }, [allAdsLight.data]);

  // Effective campaign spend — filtered when filteredAdIds is active
  const effectiveCampaignSpend = useMemo(() => {
    if (!filteredAdIds || !insights.data) return campaignSpend;
    const map = new Map<string, { spend: number; impressions: number; clicks: number }>();
    for (const adRow of insights.data.spendByAd) {
      if (!filteredAdIds.has(adRow.ad_id)) continue;
      const parents = adToParents.get(adRow.ad_id);
      if (!parents) continue;
      const cur = map.get(parents.campaignId) ?? { spend: 0, impressions: 0, clicks: 0 };
      cur.spend += adRow.spend;
      cur.impressions += adRow.impressions;
      cur.clicks += adRow.clicks;
      map.set(parents.campaignId, cur);
    }
    return map;
  }, [filteredAdIds, insights.data, campaignSpend, adToParents]);

  // Effective adset spend — filtered when filteredAdIds is active
  const effectiveAdsetSpend = useMemo(() => {
    if (!filteredAdIds || !insights.data) return adsetSpend;
    const map = new Map<string, { spend: number; impressions: number; clicks: number }>();
    for (const adRow of insights.data.spendByAd) {
      if (!filteredAdIds.has(adRow.ad_id)) continue;
      const parents = adToParents.get(adRow.ad_id);
      if (!parents) continue;
      const cur = map.get(parents.adsetId) ?? { spend: 0, impressions: 0, clicks: 0 };
      cur.spend += adRow.spend;
      cur.impressions += adRow.impressions;
      cur.clicks += adRow.clicks;
      map.set(parents.adsetId, cur);
    }
    return map;
  }, [filteredAdIds, insights.data, adsetSpend, adToParents]);

  // Filter campaigns by selected account and hide zero-spend in period
  const filteredCampaigns = useMemo(() => {
    if (!campaigns.data) return [];
    let list = campaigns.data;
    if (accountId) {
      list = list.filter((c) => c.account_id === accountId);
    }
    // Only show campaigns that had spend in the selected period (using effective spend for filter support)
    list = list.filter((c) => (effectiveCampaignSpend.get(c.id)?.spend || 0) > 0);
    // Sort by spend descending
    return list.sort((a, b) => {
      const sa = effectiveCampaignSpend.get(a.id)?.spend || 0;
      const sb = effectiveCampaignSpend.get(b.id)?.spend || 0;
      return sb - sa;
    });
  }, [campaigns.data, accountId, effectiveCampaignSpend]);

  // Creative map for quick lookup
  const creativeMap = useMemo(() => {
    const map = new Map<string, MetaCreative>();
    for (const c of creatives.data || []) {
      map.set(c.id, c);
    }
    return map;
  }, [creatives.data]);


  // Categorization progress stats per campaign and adset
  const categorizationStats = useMemo(() => {
    if (!allAdsLight.data || !creatives.data) return { byCampaign: new Map<string, { total: number; categorized: number }>(), byAdset: new Map<string, { total: number; categorized: number }>() };

    const categorySet = new Set<string>();
    for (const c of creatives.data) {
      if (c.product_category) categorySet.add(c.id);
    }

    const byCampaign = new Map<string, { total: number; categorized: number }>();
    const byAdset = new Map<string, { total: number; categorized: number }>();

    for (const ad of allAdsLight.data) {
      const hasCat = ad.creative_id ? categorySet.has(ad.creative_id) : false;

      // Campaign stats
      const cs = byCampaign.get(ad.campaign_id) ?? { total: 0, categorized: 0 };
      cs.total++;
      if (hasCat) cs.categorized++;
      byCampaign.set(ad.campaign_id, cs);

      // Adset stats
      const as_ = byAdset.get(ad.adset_id) ?? { total: 0, categorized: 0 };
      as_.total++;
      if (hasCat) as_.categorized++;
      byAdset.set(ad.adset_id, as_);
    }

    return { byCampaign, byAdset };
  }, [allAdsLight.data, creatives.data]);

  const statusColor = (status: string) => {
    switch (status) {
      case "ACTIVE": return SG_COLORS.success;
      case "PAUSED": return SG_COLORS.warning;
      default: return SG_COLORS.textTertiary;
    }
  };

  if (!campaigns.data || campaigns.data.length === 0) {
    return null;
  }

  return (
    <>
      {/* Image zoom modal */}
      {zoomImg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80"
          onClick={() => setZoomImg(null)}
        >
          <div className="relative max-w-lg w-full mx-4" onClick={(e) => e.stopPropagation()}>
            <button
              onClick={() => setZoomImg(null)}
              className="absolute -top-3 -right-3 z-10 w-7 h-7 rounded-full bg-sg-surface border border-sg-border flex items-center justify-center text-sg-text-tertiary hover:text-sg-text-primary transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
            <img src={zoomImg} alt="" className="w-full h-auto rounded-lg object-contain max-h-[80vh]" />
          </div>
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

      {/* Bulk action bar */}
      {selectedCreatives.size > 0 && (
        <div className="rounded-xl border bg-sg-surface border-sg-border px-5 py-3 mb-3 flex items-center gap-3">
          <CheckSquare className="w-4 h-4 text-sg-text-tertiary" />
          <span className="text-sg-xs text-sg-text-secondary">{selectedCreatives.size} selecionado(s)</span>
          <div ref={bulkRef} className="relative">
            <button
              onClick={() => setBulkPickerOpen((v) => !v)}
              className="px-3 py-1 rounded-lg text-[11px] font-medium bg-sg-active-bg text-sg-text-secondary hover:bg-sg-hover-bg transition-colors"
            >
              Categorizar
            </button>
            {bulkPickerOpen && (
              <div
                className="absolute z-50 top-full mt-1 left-0 rounded-lg shadow-xl py-1 min-w-[160px]"
                style={{ background: "rgb(var(--sg-surface))", border: "1px solid var(--sg-border)" }}
              >
                {META_CATEGORIES.map((c) => (
                  <button
                    key={c.value}
                    onClick={() => bulkAssign(c.value)}
                    className="w-full text-left px-3 py-1.5 text-[11px] flex items-center gap-2 hover:bg-sg-hover-bg transition-colors"
                    style={{ color: c.color }}
                  >
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: c.color }} />
                    {c.label}
                  </button>
                ))}
                <button
                  onClick={() => bulkAssign(null)}
                  className="w-full text-left px-3 py-1.5 text-[11px] flex items-center gap-2 hover:bg-sg-hover-bg transition-colors border-t border-sg-border-subtle mt-1 pt-1.5"
                  style={{ color: "var(--sg-text-tertiary)" }}
                >
                  Limpar
                </button>
              </div>
            )}
          </div>
          <button
            onClick={() => setSelectedCreatives(new Set())}
            className="ml-auto text-[11px] text-sg-text-tertiary hover:text-sg-text-secondary transition-colors"
          >
            Limpar seleção
          </button>
        </div>
      )}

      <div className="rounded-xl border overflow-hidden bg-sg-surface border-sg-border">
        <div className="flex items-center gap-2 px-5 py-4 border-b border-sg-border">
          <h3 className="text-sg-sm font-semibold text-sg-text-primary">Campanhas</h3>
          <span className="text-sg-xs text-sg-text-tertiary">{filteredCampaigns.length} campanhas</span>
        </div>

        <div className="overflow-x-auto sg-scroll">
          <table className="w-full text-sg-xs">
            <thead>
              <tr className="border-b border-sg-border" style={{ background: 'rgb(var(--sg-surface-header))' }}>
                <th className="px-3.5 py-2.5 text-left text-[8px] font-semibold text-sg-text-tertiary uppercase tracking-[0.10em] w-8"></th>
                <th className="px-3.5 py-2.5 text-left text-[8px] font-semibold text-sg-text-tertiary uppercase tracking-[0.10em]">Campanha</th>
                <th className="px-3.5 py-2.5 text-left text-[8px] font-semibold text-sg-text-tertiary uppercase tracking-[0.10em]">Categoria</th>
                <th className="px-3.5 py-2.5 text-center text-[8px] font-semibold text-sg-text-tertiary uppercase tracking-[0.10em]">Status</th>
                <th className="px-3.5 py-2.5 text-right text-[8px] font-semibold text-sg-text-tertiary uppercase tracking-[0.10em]">Investimento</th>
                <th className="px-3.5 py-2.5 text-right text-[8px] font-semibold text-sg-text-tertiary uppercase tracking-[0.10em]">Impressoes</th>
                <th className="px-3.5 py-2.5 text-right text-[8px] font-semibold text-sg-text-tertiary uppercase tracking-[0.10em]">Cliques</th>
              </tr>
            </thead>
            <tbody>
              {filteredCampaigns.map((campaign) => {
                const isExpanded = expandedCampaign === campaign.id;
                const spend = effectiveCampaignSpend.get(campaign.id);

                return (
                  <CampaignGroup key={campaign.id}>
                    {/* Campaign row */}
                    <tr
                      className="border-b border-sg-border/50 hover:bg-sg-hover-bg cursor-pointer"
                      onClick={() => {
                        setExpandedCampaign(isExpanded ? null : campaign.id);
                        setExpandedAdset(null);
                      }}
                    >
                      <td className="px-5 py-2.5">
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-sg-text-tertiary" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-sg-text-tertiary" />
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-sg-text-primary font-medium max-w-[260px] truncate">
                        {campaign.name}
                      </td>
                      <td className="px-3 py-2.5">
                        {(() => {
                          const stats = categorizationStats.byCampaign.get(campaign.id);
                          return stats ? <CategorizationBar total={stats.total} categorized={stats.categorized} /> : null;
                        })()}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <span
                          className="inline-block w-2 h-2 rounded-full"
                          style={{ backgroundColor: statusColor(campaign.effective_status) }}
                        />
                      </td>
                      <td className="px-3 py-2.5 text-right text-sg-text-primary">
                        {spend ? formatCurrency(spend.spend) : "–"}
                      </td>
                      <td className="px-3 py-2.5 text-right text-sg-text-secondary">
                        {spend ? formatNumber(spend.impressions) : "–"}
                      </td>
                      <td className="px-5 py-2.5 text-right text-sg-text-secondary">
                        {spend ? formatNumber(spend.clicks) : "–"}
                      </td>
                    </tr>

                    {/* Ad sets (expanded) */}
                    {isExpanded && adsets.data && adsets.data.map((adset) => {
                      if (filteredAdIds && !(effectiveAdsetSpend.get(adset.id)?.spend)) return null;
                      const isAdsetExpanded = expandedAdset === adset.id;
                      const adsetMetrics = effectiveAdsetSpend.get(adset.id);
                      return (
                        <AdsetGroup key={adset.id}>
                          <tr
                            className="border-b border-sg-border/30 hover:bg-sg-hover-bg cursor-pointer"
                            style={{ backgroundColor: "var(--sg-hover-bg)" }}
                            onClick={() => setExpandedAdset(isAdsetExpanded ? null : adset.id)}
                          >
                            <td className="px-5 py-2 pl-10">
                              {isAdsetExpanded ? (
                                <ChevronDown className="w-3 h-3 text-sg-text-tertiary" />
                              ) : (
                                <ChevronRight className="w-3 h-3 text-sg-text-tertiary" />
                              )}
                            </td>
                            <td className="px-3 py-2 text-sg-text-secondary text-sg-xs max-w-[240px] truncate">
                              {adset.name}
                            </td>
                            <td className="px-3 py-2">
                              {(() => {
                                const stats = categorizationStats.byAdset.get(adset.id);
                                return stats ? <CategorizationBar total={stats.total} categorized={stats.categorized} /> : null;
                              })()}
                            </td>
                            <td className="px-3 py-2 text-center">
                              <span
                                className="inline-block w-1.5 h-1.5 rounded-full"
                                style={{ backgroundColor: statusColor(adset.effective_status) }}
                              />
                            </td>
                            <td className="px-3 py-2 text-right text-sg-text-secondary text-sg-xs">
                              {adsetMetrics ? formatCurrency(adsetMetrics.spend) : "–"}
                            </td>
                            <td className="px-3 py-2 text-right text-sg-text-tertiary text-sg-xs">
                              {adsetMetrics ? formatNumber(adsetMetrics.impressions) : "–"}
                            </td>
                            <td className="px-5 py-2 text-right text-sg-text-tertiary text-sg-xs">
                              {adsetMetrics ? formatNumber(adsetMetrics.clicks) : "–"}
                            </td>
                          </tr>

                          {/* Ads (expanded) — loading */}
                          {isAdsetExpanded && ads.isLoading && (
                            <tr>
                              <td colSpan={7} className="px-14 py-3">
                                <div className="flex gap-2">
                                  <div className="w-3 h-3 rounded-full animate-pulse bg-sg-surface-alt" />
                                  <span className="text-sg-xs text-sg-text-tertiary">Carregando anúncios...</span>
                                </div>
                              </td>
                            </tr>
                          )}
                          {isAdsetExpanded && !ads.isLoading && ads.data?.length === 0 && (
                            <tr>
                              <td colSpan={7} className="px-14 py-2">
                                <span className="text-sg-xs text-sg-text-tertiary">Sem anúncios sincronizados</span>
                              </td>
                            </tr>
                          )}
                          {/* Ads (expanded) */}
                          {isAdsetExpanded && ads.data && ads.data.map((ad) => {
                            if (filteredAdIds && !filteredAdIds.has(ad.id)) return null;
                            const creative = ad.creative_id ? creativeMap.get(ad.creative_id) : null;
                            const adMetrics = adSpend.get(ad.id);

                            return (
                              <tr
                                key={ad.id}
                                className="border-b border-sg-border/20 hover:bg-sg-hover-bg"
                                style={{ backgroundColor: "var(--sg-hover-bg)" }}
                              >
                                <td className="px-5 py-2 pl-12">
                                  {creative && (
                                    <input
                                      type="checkbox"
                                      checked={selectedCreatives.has(creative.id)}
                                      onChange={() => toggleCreative(creative.id)}
                                      onClick={(e) => e.stopPropagation()}
                                      className="w-3.5 h-3.5 rounded border-sg-border bg-sg-active-bg accent-[#0081FB] cursor-pointer"
                                    />
                                  )}
                                </td>
                                <td className="px-3 py-2" colSpan={2}>
                                  <div className="flex items-center gap-2">
                                    {(() => {
                                      const rawImg = creative?.thumbnail_url || creative?.image_url;
                                      const bust = creative ? cacheBuster.get(creative.id) : undefined;
                                      const imgSrc = rawImg && bust ? `${rawImg}${rawImg.includes("?") ? "&" : "?"}v=${bust}` : rawImg;
                                      const isBroken = creative ? brokenImgs.has(creative.id) : false;

                                      if (imgSrc && !isBroken) {
                                        return (
                                          <img
                                            src={imgSrc} alt=""
                                            className="w-8 h-8 rounded object-cover shrink-0 cursor-pointer hover:ring-1 hover:ring-sg-border transition-all"
                                            onError={() => setBrokenImgs((s) => new Set(s).add(creative!.id))}
                                            onClick={() => setZoomImg(imgSrc)}
                                          />
                                        );
                                      }
                                      if (isBroken) {
                                        const isRefreshing = refreshingCreativeId === creative!.id;
                                        return (
                                          <button
                                            onClick={(e) => { e.stopPropagation(); refreshCreative(creative!.id); }}
                                            disabled={isRefreshing}
                                            className="w-8 h-8 rounded bg-sg-active-bg flex items-center justify-center shrink-0 cursor-pointer hover:bg-sg-hover-bg transition-all group"
                                            title="Clique para atualizar imagem"
                                          >
                                            {isRefreshing
                                              ? <Loader2 className="w-4 h-4 text-sg-text-tertiary animate-spin" />
                                              : <RefreshCw className="w-3.5 h-3.5 text-sg-text-tertiary group-hover:text-sg-text-secondary transition-colors" />
                                            }
                                          </button>
                                        );
                                      }
                                      return (
                                        <div className="w-8 h-8 rounded bg-sg-surface-alt flex items-center justify-center shrink-0">
                                          <Image className="w-4 h-4 text-sg-text-tertiary" />
                                        </div>
                                      );
                                    })()}
                                    <div className="flex flex-col gap-0.5 min-w-0">
                                      <p className="text-sg-text-secondary text-sg-xs truncate max-w-[220px]">{ad.name}</p>
                                      <div className="flex items-center gap-1.5">
                                        {creative && (
                                          <CreativeCategoryPicker
                                            creativeId={creative.id}
                                            current={creative.product_category ?? null}
                                          />
                                        )}
                                        {creative?.video_id && (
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
                                  </div>
                                </td>
                                <td className="px-3 py-2 text-center">
                                  <span
                                    className="inline-block w-1.5 h-1.5 rounded-full"
                                    style={{ backgroundColor: statusColor(ad.effective_status) }}
                                  />
                                </td>
                                <td className="px-3 py-2 text-right text-sg-text-secondary text-sg-xs">
                                  {adMetrics ? formatCurrency(adMetrics.spend) : "–"}
                                </td>
                                <td className="px-3 py-2 text-right text-sg-text-tertiary text-sg-xs">
                                  {adMetrics ? formatNumber(adMetrics.impressions) : "–"}
                                </td>
                                <td className="px-5 py-2 text-right text-sg-text-tertiary text-sg-xs">
                                  {adMetrics ? formatNumber(adMetrics.clicks) : "–"}
                                </td>
                              </tr>
                            );
                          })}
                        </AdsetGroup>
                      );
                    })}

                    {isExpanded && adsets.isLoading && (
                      <tr>
                        <td colSpan={7} className="px-10 py-4">
                          <div className="flex gap-2">
                            <div className="w-4 h-4 rounded-full animate-pulse bg-sg-surface-alt" />
                            <span className="text-sg-xs text-sg-text-tertiary">Carregando conjuntos...</span>
                          </div>
                        </td>
                      </tr>
                    )}
                    {isExpanded && !adsets.isLoading && adsets.data?.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-10 py-3">
                          <span className="text-sg-xs text-sg-text-tertiary">Sem conjuntos sincronizados para esta campanha</span>
                        </td>
                      </tr>
                    )}
                  </CampaignGroup>
                );
              })}
            </tbody>
          </table>
        </div>
        {filteredAdIds && filteredCampaigns.length === 0 && (
          <table className="w-full text-sg-xs">
            <tbody>
              <tr>
                <td colSpan={7} className="px-5 py-8 text-center">
                  <p className="text-sg-text-tertiary text-[11px]">Nenhuma campanha encontrada para esta categoria.</p>
                </td>
              </tr>
            </tbody>
          </table>
        )}
      </div>

    </>
  );
}

/** Battery-style categorization progress bar */
function CategorizationBar({ total, categorized }: { total: number; categorized: number }) {
  if (total === 0) return null;
  const pct = Math.round((categorized / total) * 100);
  const barColor = pct === 100 ? "#22c55e" : pct >= 60 ? "#eab308" : pct >= 30 ? "#f97316" : "#ef4444";

  return (
    <div className="flex items-center gap-1.5" title={`${categorized}/${total} categorizados (${pct}%)`}>
      <div className="flex items-center">
        <div className="relative w-[30px] h-[13px] rounded-[3px] border border-sg-border bg-sg-active-bg overflow-hidden">
          <div
            className="absolute inset-y-0 left-0 rounded-[2px] transition-all duration-300"
            style={{ width: `${pct}%`, backgroundColor: barColor, opacity: 0.8 }}
          />
        </div>
        <div className="w-[2px] h-[6px] rounded-r-sm bg-sg-border" />
      </div>
      <span className="text-[9px] tabular-nums" style={{ color: barColor }}>{pct}%</span>
    </div>
  );
}

// Simple wrapper components for grouping table rows
function CampaignGroup({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

function AdsetGroup({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
