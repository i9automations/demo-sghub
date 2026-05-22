// src/components/sg/SGKPICard.tsx
import { useState, type ReactNode } from "react";
import { formatCurrency } from "@/lib/sg-utils";

export interface KPIDelta {
  /** Signed percentage change vs previous period (e.g., -8.3 means -8.3%) */
  pct: number;
  /** Whether this direction is "good" (green) or "bad" (red) for this metric */
  isGood: boolean;
  /** Previous period absolute value (for hover tooltip) */
  previous: number;
  /** If true, previous value is formatted as currency in the tooltip */
  previousIsCurrency?: boolean;
  /** Pre-formatted string for the tooltip (overrides previous + previousIsCurrency) */
  previousFormatted?: string;
  /** Suffix appended after the delta number — defaults to "%". Use "pp" for percentage-point diffs. */
  unitSuffix?: string;
}

interface SGKPICardProps {
  label: string;
  labelSuffix?: string;
  value?: string;
  subtitle?: string;
  channelColor?: string;
  size?: 'md' | 'sm';
  isNegative?: boolean;
  isPositive?: boolean;
  expandContent?: ReactNode;
  hoverContent?: ReactNode;
  delta?: KPIDelta | null;
}

export function SGKPICard({
  label, labelSuffix, value, subtitle, channelColor, size = 'md', isNegative, isPositive, expandContent, hoverContent, delta
}: SGKPICardProps) {
  const [expanded, setExpanded] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [deltaHovered, setDeltaHovered] = useState(false);
  const valueSize = size === 'md' ? 'text-xl' : 'text-base';
  const padding   = size === 'md' ? '14px 16px' : '12px 14px';
  const valueColor = isNegative ? '#c92626' : isPositive ? '#15965d' : '#141414';
  const clickable = !!expandContent;

  return (
    <div
      className="sg-card relative h-full"
      style={{ padding, cursor: clickable ? 'pointer' : undefined }}
      onClick={clickable ? () => setExpanded((p) => !p) : undefined}
      onMouseEnter={hoverContent ? () => setHovered(true) : undefined}
      onMouseLeave={hoverContent ? () => setHovered(false) : undefined}
    >
      <div
        className="absolute top-0 left-0 right-0 h-[1px]"
        style={{
          background: channelColor
            ? `linear-gradient(90deg, ${channelColor}50, transparent 60%)`
            : 'linear-gradient(90deg, rgba(20,20,20,0.10), transparent 60%)',
        }}
      />

      <div className="relative z-10">
        <p style={{ fontSize: 9, fontWeight: 600, color: 'rgba(20,20,20,0.46)', textTransform: 'uppercase', letterSpacing: '0.10em', marginBottom: 4 }}>
          {label}
          {labelSuffix && (
            <span style={{ marginLeft: 6, color: 'rgba(20,20,20,0.36)', letterSpacing: 0 }}>
              {labelSuffix}
            </span>
          )}
          {clickable && (
            <span style={{ marginLeft: 4, fontSize: 8, opacity: 0.5 }}>{expanded ? '▲' : '▼'}</span>
          )}
        </p>

        {value ? (
          <>
            <div className="flex items-baseline gap-2 flex-wrap">
              <p
                className={`${valueSize} font-bold leading-none tabular-nums`}
                style={{ color: valueColor, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}
              >
                {value}
              </p>
              {delta && (
                <div
                  className="relative inline-flex items-center gap-0.5 tabular-nums"
                  style={{ fontSize: 10, fontWeight: 600, color: delta.isGood ? '#15965d' : '#c92626', cursor: 'default' }}
                  onMouseEnter={() => setDeltaHovered(true)}
                  onMouseLeave={() => setDeltaHovered(false)}
                >
                  <span>{delta.pct >= 0 ? '\u25B2' : '\u25BC'}</span>
                  <span>{Math.abs(delta.pct).toFixed(1).replace('.', ',')}{delta.unitSuffix ?? '%'}</span>
                  {deltaHovered && (
                    <div
                      className="absolute right-0 top-full z-20 whitespace-nowrap rounded-md pointer-events-none sg-light-control"
                      style={{
                        marginTop: 4,
                        padding: '4px 8px',
                        fontSize: 10,
                        color: 'rgba(20,20,20,0.85)',
                        fontWeight: 500,
                      }}
                    >
                      anterior: {delta.previousFormatted ?? (delta.previousIsCurrency === false
                        ? delta.previous.toLocaleString('pt-BR')
                        : formatCurrency(delta.previous))}
                    </div>
                  )}
                </div>
              )}
            </div>
            {subtitle && (
              <p style={{ fontSize: 9, color: 'rgba(20,20,20,0.46)', marginTop: 2 }}>{subtitle}</p>
            )}
          </>
        ) : (
          <p style={{ fontSize: 11, color: 'rgba(20,20,20,0.40)', marginTop: 2 }}>Em breve</p>
        )}

        {expanded && expandContent && (
          <div style={{ marginTop: 10, borderTop: '1px solid rgba(20,20,20,0.08)', paddingTop: 8 }}>
            {expandContent}
          </div>
        )}

        {hovered && hoverContent && (
          <div style={{ marginTop: 10, borderTop: '1px solid rgba(20,20,20,0.08)', paddingTop: 8 }}>
            {hoverContent}
          </div>
        )}
      </div>
    </div>
  );
}
