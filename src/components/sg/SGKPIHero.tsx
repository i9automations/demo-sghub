// src/components/sg/SGKPIHero.tsx
import { useState } from "react";
import { formatCurrency } from "@/lib/sg-utils";
import type { KPIDelta } from "./SGKPICard";

interface SGKPIHeroProps {
  label: string;
  value: string;
  trend?: number;
  channelColor?: string;
  period?: string;
  subtitle?: string;
  delta?: KPIDelta | null;
}

export function SGKPIHero({ label, value, trend, channelColor, period, subtitle, delta }: SGKPIHeroProps) {
  const isPos = trend === undefined || trend >= 0;
  const [deltaHovered, setDeltaHovered] = useState(false);

  return (
    <div
      className="sg-card relative"
      style={{
        padding: '18px 22px',
        borderColor: channelColor ? `${channelColor}33` : undefined,
      }}
    >
      <div
        className="absolute top-0 left-0 right-0 h-[1.5px]"
        style={{ background: `linear-gradient(90deg, ${channelColor || 'rgba(20,20,20,0.18)'}, transparent 55%)` }}
      />
      {channelColor && (
        <div
          className="absolute top-0 right-0 pointer-events-none"
          style={{ width: 160, height: 160, background: `radial-gradient(circle at top right, ${channelColor}18, transparent 70%)` }}
        />
      )}

      <div className="relative z-10">
        <p
          style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.14em', color: channelColor || 'rgba(20,20,20,0.46)', marginBottom: 4 }}
        >
          {label}
          {period && <span style={{ marginLeft: 8, opacity: 0.6, textTransform: 'none', letterSpacing: 'normal', fontWeight: 500 }}>{period}</span>}
        </p>

        <div className="flex items-end gap-3">
          <p
            className="text-[30px] font-extrabold leading-none tabular-nums"
            style={{ color: '#141414', letterSpacing: '-0.03em', fontVariantNumeric: 'tabular-nums' }}
          >
            {value}
          </p>
          {trend !== undefined && !delta && (
            <span className="text-sm font-bold mb-1" style={{ color: isPos ? '#15965d' : '#c92626' }}>
              {isPos ? '↑' : '↓'} {Math.abs(trend)}%
            </span>
          )}
          {delta && (
            <div
              className="relative inline-flex items-center gap-1 tabular-nums mb-1.5"
              style={{ fontSize: 13, fontWeight: 700, color: delta.isGood ? '#15965d' : '#c92626', cursor: 'default' }}
              onMouseEnter={() => setDeltaHovered(true)}
              onMouseLeave={() => setDeltaHovered(false)}
            >
              <span>{delta.pct >= 0 ? '▲' : '▼'}</span>
              <span>{Math.abs(delta.pct).toFixed(1).replace('.', ',')}%</span>
              {deltaHovered && (
                <div
                  className="absolute left-0 top-full z-20 whitespace-nowrap rounded-md pointer-events-none sg-light-control"
                  style={{
                    marginTop: 4,
                    padding: '5px 9px',
                    fontSize: 11,
                    color: 'rgba(20,20,20,0.85)',
                    fontWeight: 500,
                  }}
                >
                  anterior: {delta.previousIsCurrency === false
                    ? delta.previous.toLocaleString('pt-BR')
                    : formatCurrency(delta.previous)}
                </div>
              )}
            </div>
          )}
        </div>
        {subtitle && (
          <p style={{ fontSize: 11, color: 'rgba(20,20,20,0.46)', marginTop: 4 }}>
            {subtitle}
          </p>
        )}
      </div>
    </div>
  );
}
