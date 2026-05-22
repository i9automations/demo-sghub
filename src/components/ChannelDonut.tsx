import { memo } from "react";
import { formatCurrency, type Channel, channelConfig } from "@/lib/sg-utils";
interface ChannelDonutProps {
  revenueByChannel: Record<Channel, number>;
  ordersByChannel?: Record<Channel, number>;
}

function ChannelDonut({ revenueByChannel: rawRevenue }: ChannelDonutProps) {
  const revenueByChannel = {
    site: rawRevenue.site,
    atacado: rawRevenue.atacado,
    ml: rawRevenue.ml,
    shopee: rawRevenue.shopee,
    tiktok: rawRevenue.tiktok,
  } as Record<Channel, number>;
  const total = Object.values(revenueByChannel).reduce((s, v) => s + v, 0);
  const sortedChannels = (["site", "atacado", "ml", "shopee", "tiktok"] as Channel[]).sort(
    (a, b) => revenueByChannel[b] - revenueByChannel[a]
  );
  void sortedChannels.filter((ch) => revenueByChannel[ch] > 0);

  const data = sortedChannels.map((ch) => ({
    name: channelConfig[ch].label,
    value: revenueByChannel[ch],
    color: channelConfig[ch].color,
    channel: ch,
    pct: total > 0 ? (revenueByChannel[ch] / total) * 100 : 0,
  }));

  // SVG donut math (circumference = 2πr = 2π×40 ≈ 251.3)
  const C = 2 * Math.PI * 40;
  let offset = 0;
  const arcs = data.map((d) => {
    const dash = (d.pct / 100) * C;
    const gap = C - dash;
    const arc = { dash, gap, offset, color: d.color };
    offset -= dash;
    return arc;
  });

  return (
    <div
      className="sg-card h-full p-3"
      style={{
        position: "relative",
        overflow: "hidden",
      }}
    >
      {/* Accent line */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: 1,
          background: "linear-gradient(90deg, rgba(20,20,20,0.10), transparent 70%)",
        }}
      />

      {/* Grain */}
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          zIndex: 1,
          opacity: 0.025,
          backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 512 512' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.72' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,
        }}
      />

      <div style={{ position: "relative", zIndex: 2 }}>
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
          <h3
            style={{
              fontFamily: "'Poppins', sans-serif",
              fontWeight: 600,
              fontSize: 12,
              color: "rgba(20,20,20,0.62)",
              letterSpacing: "0.06em",
            }}
          >
            Participação por Canal
          </h3>
          <span
            style={{
              fontSize: 8,
              fontWeight: 700,
              letterSpacing: "0.12em",
              textTransform: "uppercase",
              padding: "3px 8px",
              borderRadius: 999,
              background: "rgba(20,20,20,0.05)",
              color: "rgba(20,20,20,0.48)",
              border: "1px solid rgba(20,20,20,0.08)",
            }}
          >
            30 dias
          </span>
        </div>

        {/* Donut centered */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 14 }}>
          <svg width="100" height="100" viewBox="0 0 100 100">
            {arcs.map((arc, i) => (
              <circle
                key={data[i].channel}
                cx="50"
                cy="50"
                r="40"
                fill="none"
                stroke={arc.color}
                strokeWidth="12"
                strokeDasharray={`${arc.dash} ${arc.gap}`}
                strokeDashoffset={arc.offset}
                transform="rotate(-90 50 50)"
              />
            ))}
            <circle cx="50" cy="50" r="26" fill="#ffffff" />
          </svg>
        </div>

        {/* Channel rows: nome | barra | % | valor */}
        <div>
          {data.filter((d) => d.value > 0).map((d) => (
            <div
              key={d.channel}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "7px 0",
                borderBottom: "1px solid rgba(20,20,20,0.06)",
              }}
            >
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 500,
                  color: "rgba(20,20,20,0.60)",
                  width: 90,
                  flexShrink: 0,
                }}
              >
                {d.name}
              </span>
              <div
                style={{
                  flex: 1,
                  height: 3,
                  background: "rgba(20,20,20,0.06)",
                  borderRadius: 2,
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: `${d.pct}%`,
                    height: "100%",
                    borderRadius: 2,
                    background: d.color,
                    transition: "width 0.4s ease",
                  }}
                />
              </div>
              <span
                style={{
                  fontFamily: "'Poppins', sans-serif",
                  fontSize: 11,
                  fontWeight: 700,
                  color: "#141414",
                  fontVariantNumeric: "tabular-nums",
                  width: 30,
                  textAlign: "right",
                  flexShrink: 0,
                }}
              >
                {Math.round(d.pct)}%
              </span>
              <span
                style={{
                  fontFamily: "'Poppins', sans-serif",
                  fontSize: 11,
                  fontWeight: 700,
                  color: "#141414",
                  fontVariantNumeric: "tabular-nums",
                  letterSpacing: "-0.01em",
                  width: 85,
                  textAlign: "right",
                  flexShrink: 0,
                }}
              >
                {formatCurrency(d.value).replace("R$\u00a0", "")}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default memo(ChannelDonut);
