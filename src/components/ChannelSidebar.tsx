import { useRef, useState } from "react";
import { channelConfig, type Channel } from "@/lib/sg-utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ChannelLogo } from "@/components/sg-icons";

interface ChannelSidebarProps {
  active: Channel;
  onChange: (ch: Channel) => void;
}

const CHANNELS: Channel[] = ["site", "atacado", "ml", "shopee", "tiktok"];

/** Brand colour used on hover for each channel */
const HOVER_COLOR: Record<Channel, string> = {
  site: "#1A56FF",
  atacado: "#6b8cff",
  ml: "#FFE600",
  shopee: "#D4400A",
  tiktok: "#69C9D0",
};


export default function ChannelSidebar({ active, onChange }: ChannelSidebarProps) {
  const [hovered, setHovered] = useState<Channel | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  return (
    <aside
      style={{
        width: 52,
        background: "#0c0c0c",
        borderRight: "none",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "10px 6px",
        gap: 2,
        height: "fit-content",
        alignSelf: "flex-start",
        flexShrink: 0,
      }}
    >
      <TooltipProvider delayDuration={0}>
        {CHANNELS.map((ch) => {
          const cfg = channelConfig[ch];
          const isActive = active === ch;
          const isHovered = hovered === ch;

          const chFill = isHovered
            ? HOVER_COLOR[ch]
            : isActive
              ? "rgba(242,241,237,0.90)"
              : "rgba(242,241,237,0.28)";

          return (
            <Tooltip key={ch}>
              <TooltipTrigger asChild>
                <button
                  onClick={() => onChange(ch)}
                  onMouseEnter={() => setHovered(ch)}
                  onMouseLeave={() => setHovered(null)}
                  aria-label={cfg.label}
                  aria-pressed={isActive}
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 8,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    border: isActive
                      ? "1px solid rgba(242,241,237,0.16)"
                      : isHovered
                        ? "1px solid rgba(242,241,237,0.10)"
                        : "1px solid transparent",
                    background: isActive
                      ? "rgba(242,241,237,0.09)"
                      : isHovered
                        ? "rgba(242,241,237,0.05)"
                        : "transparent",
                    transition: "background 160ms ease, border-color 160ms ease",
                    flexShrink: 0,
                  }}
                >
                  <span
                    style={{
                      display: "flex",
                      // Apply fill/stroke to child SVG class elements via CSS custom properties
                      // We use inline style on the wrapper so the SVG paths pick up the colour
                    }}
                    ref={(el) => {
                      if (!el) return;
                      el.querySelectorAll<SVGElement>(".ch").forEach((p) => {
                        p.style.fill = chFill;
                        p.style.transition = "fill 180ms ease";
                      });
                    }}
                  >
                    <ChannelLogo channel={ch} />
                  </span>
                </button>
              </TooltipTrigger>
              <TooltipContent
                side="right"
                style={{
                  background: "#1a1a1a",
                  border: "1px solid rgba(255,255,255,0.08)",
                  color: "#fff",
                }}
              >
                <p style={{ fontFamily: "'Poppins', sans-serif", fontSize: 12, fontWeight: 600 }}>{cfg.label}</p>
              </TooltipContent>
            </Tooltip>
          );
        })}

      </TooltipProvider>
    </aside>
  );
}
