import { useState, useMemo } from "react";
import { formatNumber } from "@/lib/sg-utils";
import { cn } from "@/lib/utils";
import { useOrdersByState } from "@/hooks/useOrdersByState";
import { BRAZIL_STATES, STATE_NAMES } from "./brazil-states";
import type { DateRange } from "@/lib/sg-types";
import { Loader2 } from "lucide-react";
interface BrazilMapProps {
  range: DateRange;
  compact?: boolean;
  enabled?: boolean;
}

export default function BrazilMap({ range, compact, enabled = true }: BrazilMapProps) {
  const { ordersByState: rawOrders, totalMapped: rawTotal, isLoading } = useOrdersByState(range, undefined, enabled);
  const ordersByState = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(rawOrders)) out[k] = v;
    return out;
  }, [rawOrders]);
  const totalMapped = rawTotal;
  const [hoveredState, setHoveredState] = useState<string | null>(null);

  const maxOrders = Math.max(...Object.values(ordersByState), 1);

  const getStateFill = (uf: string) => {
    const count = ordersByState[uf] || 0;
    if (count === 0) return "rgba(20,20,20,0.04)";
    const intensity = count / maxOrders;
    // Monochrome ink: rgba(20,20,20, 0.10 to 0.68)
    const opacity = 0.10 + intensity * 0.58;
    return `rgba(20,20,20,${opacity.toFixed(2)})`;
  };

  const hoveredCount = hoveredState ? (ordersByState[hoveredState] || 0) : 0;

  const rankedStates = useMemo(() =>
    Object.entries(ordersByState)
      .filter(([, count]) => count > 0)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 10)
      .map(([uf, count]) => ({
        uf,
        name: STATE_NAMES[uf] || uf,
        count,
      })),
    [ordersByState]
  );

  return (
    <div
      className={cn("sg-card h-full", compact ? "p-3" : "p-5")}
      style={{
        position: "relative",
        overflow: "hidden",
      }}
    >
      <div style={{ position: "relative", zIndex: 2 }}>
        <div className={`flex items-center justify-between ${compact ? "mb-2" : "mb-4"}`}>
          <h3
            style={{
              fontFamily: "'Poppins', sans-serif",
              fontWeight: 600,
              fontSize: 12,
              color: "rgba(20,20,20,0.62)",
              letterSpacing: "0.06em",
            }}
          >
            Pedidos por Estado
          </h3>
          {!compact && !isLoading && totalMapped > 0 && (
            <span
              style={{
                fontFamily: "'Poppins', sans-serif",
                fontSize: 10,
                color: "rgba(20,20,20,0.46)",
              }}
            >
              {formatNumber(totalMapped)} pedidos mapeados
            </span>
          )}
        </div>

        {isLoading ? (
          <div className={`flex items-center justify-center ${compact ? "py-8" : "py-16"}`}>
            <Loader2 className="w-5 h-5 animate-spin" style={{ color: "rgba(20,20,20,0.40)" }} />
            {!compact && (
              <span
                className="ml-2"
                style={{
                  fontFamily: "'Poppins', sans-serif",
                  fontSize: 12,
                  color: "rgba(20,20,20,0.46)",
                }}
              >
                Carregando dados...
              </span>
            )}
          </div>
        ) : totalMapped === 0 ? (
          <div className={`flex items-center justify-center ${compact ? "py-8" : "py-16"}`}>
            <p
              style={{
                fontFamily: "'Poppins', sans-serif",
                fontSize: compact ? 11 : 12,
                color: "rgba(20,20,20,0.40)",
              }}
            >
              Dados indisponíveis
            </p>
          </div>
        ) : (
          <div style={{ display: "flex", gap: 0, alignItems: "stretch", height: compact ? 280 : 340 }}>
            {/* Mapa SVG */}
            <div className="relative" style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", minWidth: 0 }}>
              <svg
                viewBox="0 0 460 470"
                style={{ overflow: "visible", width: "100%", maxHeight: "100%" }}
              >
                {BRAZIL_STATES.map((state) => (
                  <path
                    key={state.uf}
                    d={state.path}
                    fill={hoveredState === state.uf ? "rgba(20,20,20,0.58)" : getStateFill(state.uf)}
                    stroke={hoveredState === state.uf ? "rgba(20,20,20,0.32)" : "rgba(255,255,255,0.72)"}
                    strokeWidth={hoveredState === state.uf ? 1.5 : 0.7}
                    className="transition-colors duration-150 cursor-pointer"
                    onMouseEnter={() => setHoveredState(state.uf)}
                    onMouseLeave={() => setHoveredState(null)}
                  />
                ))}
              </svg>

              {/* Tooltip */}
              {hoveredState && (
                <div
                  className="absolute top-1 left-1 rounded-lg sg-light-control"
                  style={{
                    padding: "6px 8px",
                    zIndex: 20,
                  }}
                >
                  <p style={{ fontFamily: "'Poppins', sans-serif", fontWeight: 500, fontSize: 9, color: "rgba(20,20,20,0.60)", marginBottom: 2 }}>
                    {STATE_NAMES[hoveredState] || hoveredState} ({hoveredState})
                  </p>
                  <p style={{ fontFamily: "'Poppins', sans-serif", fontWeight: 700, fontSize: 12, color: hoveredCount > 0 ? "#141414" : "rgba(20,20,20,0.40)", fontVariantNumeric: "tabular-nums", letterSpacing: "-0.02em" }}>
                    {formatNumber(hoveredCount)} ped.
                  </p>
                </div>
              )}
            </div>

            {/* Ranking lateral */}
            <div
              style={{
                width: compact ? 155 : 175,
                flexShrink: 0,
                height: "100%",
                overflowY: "auto",
                borderLeft: "1px solid rgba(20,20,20,0.08)",
                padding: "0 0 4px 0",
                scrollbarWidth: "thin",
                scrollbarColor: "rgba(20,20,20,0.16) transparent",
              }}
            >
              <div
                style={{
                  fontFamily: "'Poppins', sans-serif",
                  fontSize: 8,
                  fontWeight: 600,
                  letterSpacing: "0.12em",
                  color: "rgba(20,20,20,0.46)",
                  textTransform: "uppercase",
                  padding: "10px 14px 6px",
                  position: "sticky",
                  top: 0,
                  background: "rgba(255,255,255,0.92)",
                  backdropFilter: "blur(8px)",
                  zIndex: 1,
                }}
              >
                Top Estados · Pedidos
              </div>
              {rankedStates.map((st, i) => {
                const barWidth = Math.round((st.count / maxOrders) * 100);
                const pct = totalMapped > 0 ? ((st.count / totalMapped) * 100) : 0;
                const avgPct = totalMapped > 0 ? 100 / Object.keys(ordersByState).length : 0;
                const isHigh = pct >= avgPct;
                return (
                  <div
                    key={st.uf}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "7px 14px",
                      borderBottom: i < rankedStates.length - 1 ? "1px solid rgba(20,20,20,0.05)" : "none",
                      cursor: "default",
                      transition: "background .15s",
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(20,20,20,0.03)")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                  >
                    <div style={{ display: "flex", flexDirection: "column", gap: 1, flex: 1, minWidth: 0 }}>
                      <div style={{ fontFamily: "'Poppins', sans-serif", fontSize: 10, fontWeight: 500, color: "rgba(20,20,20,0.62)", lineHeight: 1.2 }}>
                        {st.name}
                      </div>
                      <div style={{ fontFamily: "'Poppins', sans-serif", fontSize: 13, fontWeight: 700, color: "rgba(20,20,20,0.92)", lineHeight: 1.2, letterSpacing: "-0.02em" }}>
                        {formatNumber(st.count)}
                        <span style={{ fontSize: 9, fontWeight: 400, color: "rgba(20,20,20,0.46)", marginLeft: 2, letterSpacing: 0 }}>ped.</span>
                      </div>
                      <div style={{ height: 2, background: "rgba(20,20,20,0.06)", borderRadius: 2, marginTop: 4, width: "100%" }}>
                        <div style={{ height: 2, borderRadius: 2, background: i === 0 ? "rgba(20,20,20,0.55)" : "rgba(20,20,20,0.28)", width: `${barWidth}%`, transition: "width .4s ease" }} />
                      </div>
                    </div>
                    <div style={{ fontFamily: "'Poppins', sans-serif", fontSize: 11, fontWeight: 700, color: isHigh ? "rgb(21,150,93)" : "rgb(201,38,38)", marginLeft: 8, flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>
                      {isHigh ? "↑" : "↓"}{pct.toFixed(1)}%
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
