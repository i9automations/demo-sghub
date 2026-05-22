import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { formatCurrency, formatNumber } from "@/lib/sg-utils";

export const CAMPAIGN_TYPE_COLORS: Record<string, { label: string; color: string }> = {
  SEARCH:          { label: "Search",    color: "#4285F4" },
  SHOPPING:        { label: "Shopping",  color: "#34A853" },
  PERFORMANCE_MAX: { label: "PMax",      color: "#FBBC04" },
  DISPLAY:         { label: "Display",   color: "#EA4335" },
  VIDEO:           { label: "Video",     color: "#FF0000" },
  DEMAND_GEN:      { label: "Demand Gen", color: "#8AB4F8" },
};

interface AssetGroupRow {
  asset_group_id: string;
  asset_group_name: string;
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
}

interface GoogleAdsCampaignTableProps {
  campaigns: {
    campaign_id: string;
    campaign_name: string;
    campaign_type: string;
    spend: number;
    impressions: number;
    clicks: number;
    conversions: number;
    assetGroups?: AssetGroupRow[];
  }[];
}

function CampaignTypeBadge({ type }: { type: string }) {
  const config = CAMPAIGN_TYPE_COLORS[type];
  const label = config?.label ?? type;
  const color = config?.color ?? "rgba(255,255,255,0.3)";

  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-semibold uppercase tracking-wide"
      style={{
        background: `${color}18`,
        color: color,
        border: `1px solid ${color}30`,
      }}
    >
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}

export default function GoogleAdsCampaignTable({ campaigns }: GoogleAdsCampaignTableProps) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  if (campaigns.length === 0) return null;

  const toggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="rounded-xl border overflow-hidden bg-sg-surface border-sg-border">
      <div className="flex items-center gap-2 px-5 py-4 border-b border-sg-border">
        <h3 className="text-sg-sm font-semibold text-sg-text-primary">Campanhas</h3>
      </div>
      <div className="overflow-x-auto sg-scroll">
        <table className="w-full text-sg-xs">
          <thead>
            <tr style={{ background: '#222222', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
              <th className="text-left px-5 py-2.5 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em]">Campanha</th>
              <th className="text-left px-3 py-2.5 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em]">Tipo</th>
              <th className="text-right px-3 py-2.5 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em]">Investimento</th>
              <th className="text-right px-3 py-2.5 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em]">Impressoes</th>
              <th className="text-right px-3 py-2.5 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em]">Cliques</th>
              <th className="text-right px-5 py-2.5 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em]">Conversoes</th>
            </tr>
          </thead>
          <tbody>
            {campaigns.map((c) => {
              const hasGroups = c.assetGroups && c.assetGroups.length > 0;
              const isExpanded = expanded.has(c.campaign_id);

              return (
                <>
                  <tr
                    key={c.campaign_id}
                    className={`border-b border-sg-border/50 ${hasGroups ? "cursor-pointer hover:bg-white/[0.03]" : "hover:bg-white/[0.02]"}`}
                    onClick={hasGroups ? () => toggle(c.campaign_id) : undefined}
                  >
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        {hasGroups && (
                          <ChevronRight
                            className={`w-3.5 h-3.5 text-white/30 shrink-0 transition-transform duration-150 ${isExpanded ? "rotate-90" : ""}`}
                          />
                        )}
                        <span className={`text-sg-text-primary font-medium truncate block max-w-[260px] ${!hasGroups ? "pl-[22px]" : ""}`}>
                          {c.campaign_name || c.campaign_id}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <CampaignTypeBadge type={c.campaign_type} />
                    </td>
                    <td className="px-3 py-3 text-right text-sg-text-primary font-medium tabular-nums">{formatCurrency(c.spend)}</td>
                    <td className="px-3 py-3 text-right text-sg-text-secondary tabular-nums">{formatNumber(c.impressions)}</td>
                    <td className="px-3 py-3 text-right text-sg-text-secondary tabular-nums">{formatNumber(c.clicks)}</td>
                    <td className="px-5 py-3 text-right text-sg-text-secondary tabular-nums">{formatNumber(c.conversions)}</td>
                  </tr>
                  {isExpanded && c.assetGroups?.map((ag) => (
                    <tr
                      key={`${c.campaign_id}-${ag.asset_group_id}`}
                      className="border-b border-sg-border/30 bg-white/[0.015]"
                    >
                      <td className="pl-12 pr-5 py-2.5" colSpan={2}>
                        <span className="text-sg-text-secondary text-[11px] truncate block max-w-[320px]">
                          {ag.asset_group_name}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right text-sg-text-secondary text-[11px] tabular-nums">{formatCurrency(ag.spend)}</td>
                      <td className="px-3 py-2.5 text-right text-white/30 text-[11px] tabular-nums">{formatNumber(ag.impressions)}</td>
                      <td className="px-3 py-2.5 text-right text-white/30 text-[11px] tabular-nums">{formatNumber(ag.clicks)}</td>
                      <td className="px-5 py-2.5 text-right text-white/30 text-[11px] tabular-nums">{formatNumber(ag.conversions)}</td>
                    </tr>
                  ))}
                </>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
