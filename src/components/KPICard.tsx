import { TrendingUp, TrendingDown } from "lucide-react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import type { SGKpi } from "@/lib/sg-types";

interface KPICardProps {
  kpi: SGKpi;
  useBlur?: boolean;
}

export default function KPICard({ kpi, useBlur = false }: KPICardProps) {
  const trendColor = kpi.trend !== null
    ? kpi.trend >= 0 ? "text-sg-success" : "text-sg-danger"
    : undefined;

  void useBlur;

  const card = (
    <motion.div
      whileHover={{ y: -2 }}
      transition={{ duration: 0.12, ease: [0.25, 0.1, 0.25, 1] }}
      className="sg-card h-full touch-manipulation"
      style={{ padding: '14px 16px', position: 'relative', zIndex: 0 }}
    >
      {/* Top shimmer line */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 1,
          background: 'linear-gradient(90deg, rgba(20,20,20,0.12), rgba(20,20,20,0.04) 50%, transparent 100%)',
          pointerEvents: 'none',
        }}
      />
      {/* Corner glow */}
      <div
        style={{
          position: 'absolute',
          top: -30,
          left: -20,
          width: 120,
          height: 120,
          background: 'radial-gradient(circle, rgba(255,255,255,0.55) 0%, transparent 70%)',
          pointerEvents: 'none',
        }}
      />
      <p
        className="text-xs font-medium"
        style={{
          color: 'rgba(20,20,20,0.46)',
          marginBottom: 6,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          letterSpacing: '0.10em',
          fontSize: 9,
          position: 'relative',
          zIndex: 1,
          textTransform: 'uppercase',
        }}
      >
        {kpi.label}
      </p>
      <p
        className={cn("text-2xl font-semibold", !kpi.color && "text-sg-text-primary")}
        style={{
          ...(kpi.color ? { color: kpi.color } : {}),
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {kpi.formatted}
      </p>
      {kpi.trend !== null && (
        <div className="flex items-center gap-1" style={{ marginTop: 4 }}>
          {kpi.trend >= 0 ? (
            <TrendingUp className={cn("w-3 h-3", trendColor)} />
          ) : (
            <TrendingDown className={cn("w-3 h-3", trendColor)} />
          )}
          <span className={cn("text-xs font-medium", trendColor)}>
            {kpi.trend >= 0 ? "+" : ""}{kpi.trend.toFixed(1)}%
          </span>
          <span className="text-[10px]" style={{ color: 'rgba(20,20,20,0.40)' }}>
            vs periodo anterior
          </span>
        </div>
      )}
    </motion.div>
  );

  if (!kpi.byChannel) return card;

  return (
    <Popover>
      <PopoverTrigger asChild>{card}</PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={8}
        className="w-64 p-0 border bg-white border-black/10 rounded-xl shadow-lg"
      >
        <div className="px-4 pt-3 pb-1">
          <p className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'rgba(20,20,20,0.55)' }}>
            {kpi.label}
          </p>
        </div>
        <div className="px-2 pb-2">
          {kpi.byChannel.map((ch) => {
            const chTrendColor = ch.trend !== null
              ? ch.trend >= 0 ? "text-sg-success" : "text-sg-danger"
              : undefined;
            return (
              <div
                key={ch.channel}
                className="flex items-center justify-between px-2 py-1.5 rounded-lg"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                    style={{ backgroundColor: ch.color }}
                  />
                  <span className="text-xs text-sg-text-secondary truncate">
                    {ch.label}
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  {ch.trend !== null && (
                    <span
                      className={cn("text-[10px] font-medium tabular-nums", chTrendColor)}
                    >
                      {ch.trend >= 0 ? "+" : ""}{ch.trend.toFixed(1)}%
                    </span>
                  )}
                  <span
                    className="text-xs font-medium text-sg-text-primary"
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {ch.formatted}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
