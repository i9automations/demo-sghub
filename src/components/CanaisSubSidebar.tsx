import { useState } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

export type CanaisView = "dashboard" | "meta-ads" | "google-ads" | "affiliates" | "finance";

interface CanaisSubSidebarProps {
  active: CanaisView;
  onChange: (v: CanaisView) => void;
  views?: CanaisView[];
}

const VIEWS: { key: CanaisView; label: string }[] = [
  { key: "dashboard", label: "Dashboard" },
  { key: "meta-ads", label: "Meta Ads" },
  { key: "google-ads", label: "Google Ads" },
  { key: "affiliates", label: "Afiliados" },
  { key: "finance", label: "Financeiro" },
];

/** All nav icons are monocromatic — use currentColor only */
function ViewIcon({ view }: { view: CanaisView }) {
  switch (view) {
    case "dashboard":
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
          <rect x="9" y="1.5" width="5.5" height="5.5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
          <rect x="1.5" y="9" width="5.5" height="5.5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
          <rect x="9" y="9" width="5.5" height="5.5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "meta-ads":
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
          <path
            d="M12 2C6.477 2 2 6.477 2 12c0 4.991 3.657 9.128 8.438 9.879V14.89h-2.54V12h2.54V9.797c0-2.506 1.492-3.89 3.777-3.89 1.094 0 2.238.195 2.238.195v2.46h-1.26c-1.243 0-1.63.771-1.63 1.562V12h2.773l-.443 2.89h-2.33v6.989C18.343 21.129 22 16.99 22 12c0-5.523-4.477-10-10-10Z"
            fill="currentColor"
          />
        </svg>
      );
    case "google-ads":
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
          <path d="M3.272 16.092l6.093-10.545a3.364 3.364 0 115.827 3.364L9.099 19.456a3.364 3.364 0 11-5.827-3.364z" fill="currentColor" opacity="0.6" />
          <path d="M14.635 16.092l6.093-10.545a3.364 3.364 0 00-5.827-3.364L8.808 12.728a3.364 3.364 0 005.827 3.364z" fill="currentColor" />
          <circle cx="6.182" cy="17.773" r="3.364" fill="currentColor" opacity="0.45" />
        </svg>
      );
    case "affiliates":
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
          <path d="M4 7.5V5a1 1 0 011-1h2.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          <path d="M20 16.5V19a1 1 0 01-1 1h-2.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          <path d="M8 16l8-8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          <circle cx="8" cy="8" r="2.2" stroke="currentColor" strokeWidth="1.7" />
          <circle cx="16" cy="16" r="2.2" stroke="currentColor" strokeWidth="1.7" />
        </svg>
      );
    case "finance":
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
          <path d="M4 5.5A2.5 2.5 0 016.5 3h11A2.5 2.5 0 0120 5.5v13a2.5 2.5 0 01-2.5 2.5h-11A2.5 2.5 0 014 18.5v-13Z" stroke="currentColor" strokeWidth="1.7" />
          <path d="M8 8h8M8 12h8M8 16h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      );
  }
}

export default function CanaisSubSidebar({ active, onChange, views }: CanaisSubSidebarProps) {
  const [hovered, setHovered] = useState<CanaisView | null>(null);
  const visibleViews = views ? VIEWS.filter((view) => views.includes(view.key)) : VIEWS;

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
        {visibleViews.map(({ key, label }) => {
          const isActive = active === key;
          const isHovered = hovered === key;
          return (
            <Tooltip key={key}>
              <TooltipTrigger asChild>
                <button
                  onClick={() => onChange(key)}
                  onMouseEnter={() => setHovered(key)}
                  onMouseLeave={() => setHovered(null)}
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
                    color: isActive
                      ? "rgba(242,241,237,0.90)"
                      : isHovered
                        ? "rgba(242,241,237,0.65)"
                        : "rgba(242,241,237,0.28)",
                    transition: "all 160ms ease",
                    flexShrink: 0,
                  }}
                >
                  <ViewIcon view={key} />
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
                <p style={{ fontFamily: "'Poppins', sans-serif", fontSize: 12, fontWeight: 600 }}>{label}</p>
              </TooltipContent>
            </Tooltip>
          );
        })}
      </TooltipProvider>
    </aside>
  );
}
