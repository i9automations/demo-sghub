import { useEffect, useMemo, useState } from "react";
import { useNavigate, useLocation, useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { LayoutDashboard, Store, Package, Landmark, LogOut, Settings, FileSpreadsheet, RefreshCw, ChevronDown, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { createDefaultFiscalCancellationFilters } from "@/hooks/useFiscalCancellations";
import {
  FISCAL_CANCELLATION_EXPORT_EVENT,
  exportFiscalCancellationReport,
  type FiscalCancellationExportDetail,
} from "@/utils/exportFiscalCancellationsExcel";

const INK = "#141414";
const INK_60 = "rgba(20,20,20,0.60)";
const INK_40 = "rgba(20,20,20,0.40)";
const INK_30 = "rgba(20,20,20,0.30)";
const INK_BORDER = "rgba(20,20,20,0.10)";
const INK_HOVER_BG = "rgba(20,20,20,0.06)";
const INK_ACTIVE_BG = "rgba(20,20,20,0.08)";

const SIDEBAR_WIDTH = 220;

type ChannelKey = "site" | "atacado" | "ml" | "shopee" | "tiktok";
type ViewKey = "dashboard" | "meta-ads" | "google-ads" | "affiliates" | "finance";
type SupplyViewKey = "stock" | "recomendacao" | "demanda" | "linking" | "invoice" | "quoteflow";

const SUPPLY_VIEWS: { key: SupplyViewKey; label: string }[] = [
  { key: "stock",        label: "Estoque Unificado" },
  { key: "recomendacao", label: "Recomendação" },
  { key: "demanda",      label: "Demanda" },
  { key: "linking",      label: "Vínculos SKU" },
  { key: "invoice",      label: "Pedidos" },
  { key: "quoteflow",    label: "Cotações" },
];

const CHANNEL_LIST: { key: ChannelKey; label: string }[] = [
  { key: "site",    label: "Site" },
  { key: "atacado", label: "Atacado" },
  { key: "ml",      label: "Mercado Livre" },
  { key: "shopee",  label: "Shopee" },
  { key: "tiktok",  label: "TikTok" },
];

const CHANNEL_VIEWS: Record<ChannelKey, { key: ViewKey; label: string }[]> = {
  site:    [
    { key: "dashboard",  label: "Dashboard" },
    { key: "meta-ads",   label: "Meta" },
    { key: "google-ads", label: "Google" },
    { key: "affiliates", label: "Afiliados" },
  ],
  atacado: [
    { key: "dashboard",  label: "Dashboard" },
  ],
  ml:      [
    { key: "dashboard", label: "Dashboard" },
    { key: "finance",   label: "Financeiro" },
  ],
  shopee:  [
    { key: "dashboard", label: "Dashboard" },
  ],
  tiktok:  [
    { key: "dashboard", label: "Dashboard" },
    { key: "finance",   label: "Financeiro" },
  ],
};

export default function SGSidebar() {
  const [isExportingFiscalReport, setIsExportingFiscalReport] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { user, logout } = useAuth();

  const isHome = location.pathname === "/";
  const isCanais = location.pathname.startsWith("/canais");
  const isSupply = location.pathname.startsWith("/supply");
  const isFinanceiro = location.pathname.startsWith("/financeiro");

  const activeChannel = (searchParams.get("channel") as ChannelKey) || "site";
  const activeView = (searchParams.get("view") as ViewKey) || "dashboard";
  const activeSupplyView = (searchParams.get("view") as SupplyViewKey) || "stock";

  // Canais expanded when on /canais; manually toggleable when not.
  const [canaisOpen, setCanaisOpen] = useState(isCanais);
  // Which channel is expanded in the nested nav (defaults to active channel if on Canais)
  const [openChannel, setOpenChannel] = useState<ChannelKey | null>(isCanais ? activeChannel : null);
  // Supply expanded when on /supply; manually toggleable when not.
  const [supplyOpen, setSupplyOpen] = useState(isSupply);

  useEffect(() => {
    if (isCanais) {
      setCanaisOpen(true);
      setOpenChannel(activeChannel);
    }
  }, [isCanais, activeChannel]);

  useEffect(() => {
    if (isSupply) setSupplyOpen(true);
  }, [isSupply]);

  const userInitials = user?.name
    ? user.name.split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase()
    : "?";

  const navItems = useMemo(() => [
    { icon: LayoutDashboard, label: "Home", active: isHome, path: "/" },
    { icon: Store, label: "Canais", active: isCanais, path: "/canais", expandable: "canais" as const },
    { icon: Package, label: "Supply", active: isSupply, path: "/supply", expandable: "supply" as const },
    { icon: Landmark, label: "Financeiro", active: isFinanceiro, path: "/financeiro/cancelamentos" },
  ], [isHome, isCanais, isSupply, isFinanceiro]);

  const handleSupplyViewClick = (key: SupplyViewKey) => {
    navigate(`/supply?view=${key}`);
  };

  const handleChannelClick = (ch: ChannelKey) => {
    setOpenChannel((prev) => (prev === ch ? null : ch));
    // Switch URL to first view of this channel
    const firstView = CHANNEL_VIEWS[ch][0].key;
    navigate(`/canais?channel=${ch}&view=${firstView}`);
  };

  const handleViewClick = (ch: ChannelKey, view: ViewKey) => {
    navigate(`/canais?channel=${ch}&view=${view}`);
  };

  const exportFiscalReport = async () => {
    if (isExportingFiscalReport) return;
    setIsExportingFiscalReport(true);

    try {
      const detail: FiscalCancellationExportDetail = { handled: false };

      if (location.pathname.startsWith("/financeiro/cancelamentos")) {
        window.dispatchEvent(new CustomEvent(FISCAL_CANCELLATION_EXPORT_EVENT, { detail }));
      }

      if (detail.handled && detail.promise) {
        await detail.promise;
        return;
      }

      await exportFiscalCancellationReport(createDefaultFiscalCancellationFilters());
    } catch (err) {
      const message = err instanceof Error ? err.message : "Erro ao exportar relatorio financeiro";
      toast.error(message);
    } finally {
      setIsExportingFiscalReport(false);
    }
  };

  return (
    <div
      className="sg-sidebar-shell"
      style={{
        position: "relative",
        top: 0,
        left: 0,
        bottom: 0,
        width: SIDEBAR_WIDTH,
        minHeight: "100vh",
        overflow: "hidden",
        zIndex: 40,
        display: "flex",
        flexDirection: "column",
        flexShrink: 0,
      }}
    >
      {/* Brand header */}
      <div
        style={{
          padding: "22px 18px 14px",
          flexShrink: 0,
        }}
      >
        <div
          style={{
            fontFamily: "'Poppins', sans-serif",
            fontSize: 17,
            lineHeight: 1.05,
            letterSpacing: "-0.015em",
            color: INK,
          }}
        >
          <span style={{ fontWeight: 700 }}>SG</span>{" "}
          <span style={{ fontWeight: 300 }}>Hub</span>
        </div>
        <p
          style={{
            marginTop: 4,
            fontFamily: "'Poppins', sans-serif",
            fontSize: 10,
            letterSpacing: "0.06em",
            color: "rgba(20,20,20,0.45)",
            lineHeight: 1,
            textTransform: "uppercase",
          }}
        >Saint Germain</p>
      </div>

      {/* Navigation */}
      <div
        style={{
          padding: "8px 8px",
          flex: 1,
          overflowY: "auto",
        }}
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const expandKind = item.expandable;
          const isExpandable = expandKind === "canais" || expandKind === "supply";
          const isOpen = expandKind === "canais" ? canaisOpen : expandKind === "supply" ? supplyOpen : false;
          const setOpen = expandKind === "canais" ? setCanaisOpen : expandKind === "supply" ? setSupplyOpen : null;
          return (
            <div key={item.path}>
              <button
                onClick={() => {
                  if (isExpandable && setOpen) {
                    if (item.active) {
                      setOpen((v) => !v);
                    } else {
                      setOpen(true);
                      navigate(item.path);
                    }
                  } else {
                    navigate(item.path);
                  }
                }}
                onMouseEnter={(e) => {
                  if (!item.active) e.currentTarget.style.background = INK_HOVER_BG;
                }}
                onMouseLeave={(e) => {
                  if (!item.active) e.currentTarget.style.background = "transparent";
                }}
                style={{
                  height: 38,
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  padding: "0 10px",
                  borderRadius: 10,
                  border: "1px solid transparent",
                  background: item.active ? INK_ACTIVE_BG : "transparent",
                  marginBottom: 2,
                  width: "100%",
                  cursor: "pointer",
                  transition: "background 140ms ease",
                }}
              >
                <Icon
                  size={17}
                  strokeWidth={item.active ? 2.1 : 1.7}
                  style={{ flexShrink: 0, color: item.active ? INK : INK_60 }}
                />
                <span
                  style={{
                    fontFamily: "'Poppins', sans-serif",
                    fontSize: 12.5,
                    fontWeight: item.active ? 600 : 450,
                    color: item.active ? INK : INK_60,
                    whiteSpace: "nowrap",
                    letterSpacing: "-0.005em",
                    flex: 1,
                    textAlign: "left",
                  }}
                >
                  {item.label}
                </span>
                {isExpandable && (
                  isOpen
                    ? <ChevronDown size={14} style={{ color: INK_40 }} />
                    : <ChevronRight size={14} style={{ color: INK_40 }} />
                )}
              </button>

              {isExpandable && isOpen && expandKind === "supply" && (
                <div style={{ marginLeft: 14, paddingLeft: 10, borderLeft: `1px solid ${INK_BORDER}`, marginBottom: 4, paddingBottom: 4 }}>
                  {SUPPLY_VIEWS.map((v) => {
                    const viewActive = isSupply && activeSupplyView === v.key;
                    return (
                      <button
                        key={v.key}
                        onClick={() => handleSupplyViewClick(v.key)}
                        onMouseEnter={(e) => { if (!viewActive) e.currentTarget.style.background = INK_HOVER_BG; }}
                        onMouseLeave={(e) => { if (!viewActive) e.currentTarget.style.background = "transparent"; }}
                        style={{
                          height: 30,
                          display: "flex",
                          alignItems: "center",
                          padding: "0 10px",
                          borderRadius: 8,
                          width: "100%",
                          background: viewActive ? INK_ACTIVE_BG : "transparent",
                          cursor: "pointer",
                          transition: "background 140ms ease",
                          marginBottom: 1,
                        }}
                      >
                        <span
                          style={{
                            fontFamily: "'Poppins', sans-serif",
                            fontSize: 11,
                            fontWeight: viewActive ? 600 : 500,
                            color: viewActive ? INK : INK_60,
                            letterSpacing: "0.05em",
                            textTransform: "uppercase",
                          }}
                        >
                          {v.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {isExpandable && isOpen && expandKind === "canais" && (
                <div style={{ marginLeft: 14, paddingLeft: 10, borderLeft: `1px solid ${INK_BORDER}`, marginBottom: 4 }}>
                  {CHANNEL_LIST.map((ch) => {
                    const chActive = isCanais && activeChannel === ch.key;
                    const chOpen = openChannel === ch.key;
                    const views = CHANNEL_VIEWS[ch.key];
                    return (
                      <div key={ch.key}>
                        <button
                          onClick={() => handleChannelClick(ch.key)}
                          onMouseEnter={(e) => { if (!chActive) e.currentTarget.style.background = INK_HOVER_BG; }}
                          onMouseLeave={(e) => { if (!chActive) e.currentTarget.style.background = "transparent"; }}
                          style={{
                            height: 30,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            padding: "0 10px",
                            borderRadius: 8,
                            width: "100%",
                            background: chActive ? INK_ACTIVE_BG : "transparent",
                            cursor: "pointer",
                            transition: "background 140ms ease",
                            marginBottom: 1,
                          }}
                        >
                          <span
                            style={{
                              fontFamily: "'Poppins', sans-serif",
                              fontSize: 11,
                              fontWeight: chActive ? 600 : 500,
                              color: chActive ? INK : INK_60,
                              letterSpacing: "0.05em",
                              textTransform: "uppercase",
                            }}
                          >
                            {ch.label}
                          </span>
                          {views.length > 1 && (
                            chOpen
                              ? <ChevronDown size={12} style={{ color: INK_40 }} />
                              : <ChevronRight size={12} style={{ color: INK_40 }} />
                          )}
                        </button>

                        {chOpen && views.length > 0 && (
                          <div style={{ marginLeft: 8, paddingLeft: 8, borderLeft: `1px solid ${INK_BORDER}`, paddingBottom: 4 }}>
                            {views.map((v) => {
                              const viewActive = chActive && activeView === v.key;
                              return (
                                <button
                                  key={v.key}
                                  onClick={() => handleViewClick(ch.key, v.key)}
                                  onMouseEnter={(e) => { if (!viewActive) e.currentTarget.style.background = INK_HOVER_BG; }}
                                  onMouseLeave={(e) => { if (!viewActive) e.currentTarget.style.background = "transparent"; }}
                                  style={{
                                    height: 26,
                                    display: "flex",
                                    alignItems: "center",
                                    padding: "0 10px",
                                    borderRadius: 6,
                                    width: "100%",
                                    background: viewActive ? INK_ACTIVE_BG : "transparent",
                                    cursor: "pointer",
                                    transition: "background 140ms ease",
                                  }}
                                >
                                  <span
                                    style={{
                                      fontFamily: "'Poppins', sans-serif",
                                      fontSize: 10.5,
                                      fontWeight: viewActive ? 600 : 400,
                                      color: viewActive ? INK : INK_60,
                                      textTransform: "uppercase",
                                      letterSpacing: "0.04em",
                                    }}
                                  >
                                    {v.label}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        <button
          type="button"
          onClick={exportFiscalReport}
          disabled={isExportingFiscalReport}
          style={{
            height: 38,
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "0 10px",
            borderRadius: 10,
            border: "1px solid rgba(21,150,93,0.22)",
            background: "rgba(21,150,93,0.10)",
            marginTop: 10,
            width: "100%",
            cursor: isExportingFiscalReport ? "default" : "pointer",
            opacity: isExportingFiscalReport ? 0.72 : 1,
          }}
        >
          {isExportingFiscalReport ? (
            <RefreshCw size={16} className="animate-spin" style={{ flexShrink: 0, color: "rgb(21,150,93)" }} />
          ) : (
            <FileSpreadsheet size={16} style={{ flexShrink: 0, color: "rgb(21,150,93)" }} />
          )}
          <span
            style={{
              fontFamily: "'Poppins', sans-serif",
              fontSize: 12.5,
              fontWeight: 500,
              color: "rgb(21,150,93)",
              whiteSpace: "nowrap",
            }}
          >
            Exportar Excel
          </span>
        </button>
      </div>

      {/* Footer */}
      <div
        style={{
          padding: "12px 10px",
          flexShrink: 0,
          borderTop: `1px solid ${INK_BORDER}`,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "0 4px",
          }}
        >
          <div
            style={{
              width: 28,
              height: 28,
              borderRadius: "50%",
              background: INK,
              color: "#f4f3ef",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontFamily: "'Poppins', sans-serif",
              fontSize: 10,
              fontWeight: 600,
              flexShrink: 0,
              letterSpacing: "0.04em",
            }}
          >
            {userInitials}
          </div>

          <div
            style={{
              whiteSpace: "nowrap",
              overflow: "hidden",
              flex: 1,
              minWidth: 0,
            }}
          >
            <div
              style={{
                fontFamily: "'Poppins', sans-serif",
                fontSize: 11.5,
                fontWeight: 600,
                color: INK,
                overflow: "hidden",
                textOverflow: "ellipsis",
                lineHeight: 1.2,
              }}
            >
              {user?.name}
            </div>
            <div
              style={{
                fontFamily: "'Poppins', sans-serif",
                fontSize: 9.5,
                fontWeight: 400,
                color: INK_40,
                textTransform: "capitalize",
                lineHeight: 1.2,
              }}
            >
              {user?.role}
            </div>
          </div>

          {user?.role === "admin" && (
            <button
              onClick={() => navigate("/admin")}
              style={{ background: "none", border: "none", cursor: "pointer", padding: 4, flexShrink: 0 }}
            >
              <Settings size={14} style={{ color: INK_30 }} />
            </button>
          )}

          <button
            onClick={async () => {
              await logout();
              navigate("/login");
            }}
            style={{ background: "none", border: "none", cursor: "pointer", padding: 4, flexShrink: 0 }}
          >
            <LogOut size={14} style={{ color: INK_30 }} />
          </button>
        </div>
      </div>
    </div>
  );
}
