import { useState, useEffect } from "react";
import { Loader2, CheckCircle2, Send, ImageIcon, X } from "lucide-react";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface SupplierSession {
  invitation_id: string;
  supplier_name: string;
  process_name: string;
}

interface PortalItem {
  invitation_item_id: string;
  process_item_id: string;
  sku: string;
  quantity: number;
  bath_type: string | null;
  tool_type: string | null;
  is_sample: boolean;
  notes: string | null;
  image_url: string | null;
}

interface ItemResponse {
  proposed_price: string;
  has_sample: boolean;
}

// Tooling labels — matches admin-side values stored in tool_type column
const TOOL_LABELS: Record<string, string> = {
  black_tool: "Black Tool",
  blue_tool: "Blue Tool",
};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const SESSION_KEY = "supplier_session";

// ---------------------------------------------------------------------------
// Helper: call an Edge Function
// ---------------------------------------------------------------------------

async function callEdgeFunction<T>(name: string, body: object): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok || json.ok === false) throw new Error(json.error ?? "Unknown error");
  return json as T;
}

// ---------------------------------------------------------------------------
// Session utilities
// ---------------------------------------------------------------------------

function getSession(): SupplierSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveSession(session: SupplierSession) {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

// ---------------------------------------------------------------------------
// SupplierPortal component
// ---------------------------------------------------------------------------

export default function SupplierPortal() {
  const [screen, setScreen] = useState<"loading" | "login" | "products" | "submitting" | "confirmed">("loading");
  const [session, setSession] = useState<SupplierSession | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [items, setItems] = useState<PortalItem[]>([]);
  const [responses, setResponses] = useState<Record<string, ItemResponse>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [loginPassword, setLoginPassword] = useState("");
  const [loginPending, setLoginPending] = useState(false);
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);

  const [zoomImg, setZoomImg] = useState<string | null>(null);

  // Order-level fields
  const [leadTimeDays, setLeadTimeDays] = useState("");
  const [observations, setObservations] = useState("");
  // Tooling prices: one price per tool type (not per item)
  const [toolingPrices, setToolingPrices] = useState<Record<string, string>>({});
  // SKU catalog descriptions
  const [catalogMap, setCatalogMap] = useState<Map<string, string>>(new Map());

  // ---------------------------------------------------------------------------
  // Load SKU catalog descriptions
  // ---------------------------------------------------------------------------

  async function loadCatalog() {
    try {
      const res = await fetch(
        `${SUPABASE_URL}/rest/v1/sg_sku_catalog?select=sku,details`,
        { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } }
      );
      if (res.ok) {
        const data: { sku: string; details: string | null }[] = await res.json();
        const map = new Map<string, string>();
        for (const row of data) {
          if (row.details) map.set(row.sku, row.details);
        }
        setCatalogMap(map);
      }
    } catch { /* silent */ }
  }

  // ---------------------------------------------------------------------------
  // Load items for a given invitation
  // ---------------------------------------------------------------------------

  async function loadItems(invitationId: string) {
    const result = await callEdgeFunction<{ items: PortalItem[] }>("supplier-data", {
      invitation_id: invitationId,
    });
    setItems(result.items);
  }

  // ---------------------------------------------------------------------------
  // Mount: check session / URL param
  // ---------------------------------------------------------------------------

  useEffect(() => {
    async function init() {
      loadCatalog();
      const existing = getSession();
      if (existing) {
        setSession(existing);
        await loadItems(existing.invitation_id);
        setScreen("products");
        return;
      }

      const params = new URLSearchParams(window.location.search);
      const pw = params.get("pw");

      if (pw) {
        try {
          const result = await callEdgeFunction<{
            ok: boolean;
            invitation_id: string;
            supplier_name: string;
            process_name: string;
          }>("supplier-auth", { password: pw });

          const newSession: SupplierSession = {
            invitation_id: result.invitation_id,
            supplier_name: result.supplier_name,
            process_name: result.process_name,
          };

          saveSession(newSession);
          setSession(newSession);
          window.history.replaceState({}, "", "/supplier");
          await loadItems(result.invitation_id);
          setScreen("products");
        } catch {
          setAuthError("Invalid or expired link. Please request a new link from the buyer.");
          setScreen("login");
        }
      } else {
        setScreen("login");
      }
    }

    init();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------------------------------------------------------------------------
  // Manual login
  // ---------------------------------------------------------------------------

  async function onLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginPending(true);
    setAuthError(null);
    try {
      const result = await callEdgeFunction<{
        ok: boolean;
        invitation_id: string;
        supplier_name: string;
        process_name: string;
      }>("supplier-auth", { password: loginPassword });

      const newSession: SupplierSession = {
        invitation_id: result.invitation_id,
        supplier_name: result.supplier_name,
        process_name: result.process_name,
      };

      saveSession(newSession);
      setSession(newSession);
      await loadItems(result.invitation_id);
      setScreen("products");
    } catch {
      setAuthError("Incorrect password. Please check the link you received.");
    } finally {
      setLoginPending(false);
    }
  }

  // ---------------------------------------------------------------------------
  // Response state management
  // ---------------------------------------------------------------------------

  function setItemResponse(processItemId: string, update: Partial<ItemResponse>) {
    setResponses((prev) => ({
      ...prev,
      [processItemId]: {
        ...(prev[processItemId] ?? {
          proposed_price: "",
          has_sample: false,
        }),
        ...update,
      },
    }));
  }

  function setToolingUnitPrice(toolType: string, value: string) {
    setToolingPrices((prev) => ({ ...prev, [toolType]: value }));
  }

  // ---------------------------------------------------------------------------
  // Validation
  // ---------------------------------------------------------------------------

  function isItemValid(processItemId: string): boolean {
    const r = responses[processItemId];
    if (!r) return false;
    const price = parseFloat(r.proposed_price);
    return price > 0;
  }

  function isOrderValid(): boolean {
    const days = parseInt(leadTimeDays, 10);
    return items.length > 0 && items.every((i) => isItemValid(i.process_item_id)) && days > 0;
  }

  // ---------------------------------------------------------------------------
  // Compute tooling totals
  // ---------------------------------------------------------------------------

  // Aggregate tooling: group by tool_type -> total qty across all items with that tool
  function getToolingGroups(): Record<string, { totalQty: number; unitPrice: string }> {
    const groups: Record<string, { totalQty: number; unitPrice: string }> = {};
    for (const item of items) {
      if (!item.tool_type) continue;
      if (!groups[item.tool_type]) {
        groups[item.tool_type] = { totalQty: 0, unitPrice: "" };
      }
      groups[item.tool_type].totalQty += item.quantity;
    }
    // Fill unit prices from toolingPrices state
    for (const [toolType, group] of Object.entries(groups)) {
      group.unitPrice = toolingPrices[toolType] ?? "";
    }
    return groups;
  }

  function getToolingTotals(): Record<string, number> {
    const groups = getToolingGroups();
    const totals: Record<string, number> = {};
    for (const [toolType, group] of Object.entries(groups)) {
      const price = parseFloat(group.unitPrice || "0");
      if (price > 0) {
        totals[toolType] = price * group.totalQty;
      }
    }
    return totals;
  }

  // ---------------------------------------------------------------------------
  // Submit
  // ---------------------------------------------------------------------------

  async function onSubmit() {
    setAttemptedSubmit(true);

    if (!isOrderValid()) return;

    setScreen("submitting");

    try {
      const responsePayload = items.map((i) => {
        const r = responses[i.process_item_id];
        const itemToolingPrices: Record<string, number> = {};
        if (i.tool_type) {
          const val = parseFloat(toolingPrices[i.tool_type] ?? "0");
          if (val > 0) itemToolingPrices[i.tool_type] = val;
        }
        return {
          process_item_id: i.process_item_id,
          proposed_price: parseFloat(r.proposed_price),
          available_qty: i.quantity, // always use the requested qty
          has_sample: r.has_sample ?? false,
          tooling_prices: Object.keys(itemToolingPrices).length > 0 ? itemToolingPrices : null,
        };
      });

      await callEdgeFunction("supplier-respond", {
        invitation_id: session!.invitation_id,
        lead_time_days: parseInt(leadTimeDays, 10),
        observations: observations || null,
        responses: responsePayload,
      });

      setScreen("confirmed");
    } catch {
      setScreen("products");
      setSubmitError("Error submitting proposal. Please check your connection and try again.");
    }
  }

  // ---------------------------------------------------------------------------
  // Derived values
  // ---------------------------------------------------------------------------

  const filledCount = items.filter((i) => isItemValid(i.process_item_id)).length;
  const orderValid = isOrderValid();
  const isSubmitting = screen === "submitting";

  // ---------------------------------------------------------------------------
  // Render: Loading
  // ---------------------------------------------------------------------------

  if (screen === "loading") {
    return (
      <div className="min-h-screen bg-[#111111] flex items-center justify-center">
        <Loader2 className="animate-spin h-6 w-6 text-white/40" />
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Render: Login
  // ---------------------------------------------------------------------------

  if (screen === "login") {
    return (
      <div className="min-h-screen bg-[#111111] flex items-center justify-center px-4">
        <div className="max-w-sm w-full bg-white/[0.04] border border-white/[0.08] rounded-xl p-8">
          <div className="text-2xl font-semibold text-white mb-6">SG</div>
          <h1 className="text-xl font-semibold text-white/85 mb-1">Supplier Portal</h1>
          <p className="text-sm text-white/40 mb-6">Enter the password provided by the buyer.</p>

          <form onSubmit={onLogin}>
            <label className="block text-xs text-white/50 mb-1">Access password</label>
            <input
              type="password"
              placeholder="•••••••••••••••••••"
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              className="bg-white/[0.06] border border-white/[0.10] rounded-lg px-3 py-2 text-sm w-full text-white placeholder-white/20 outline-none focus:border-white/30"
              disabled={loginPending}
            />
            {authError && (
              <p className="text-sm text-red-400 mt-2">{authError}</p>
            )}
            <button
              type="submit"
              disabled={loginPending}
              className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-lg py-3 w-full text-sm font-semibold mt-4 transition-colors duration-150 flex items-center justify-center gap-2"
            >
              {loginPending ? (
                <>
                  <Loader2 className="animate-spin h-4 w-4" />
                  Signing in...
                </>
              ) : (
                "Access Portal"
              )}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Render: Confirmation
  // ---------------------------------------------------------------------------

  if (screen === "confirmed") {
    return (
      <div className="min-h-screen bg-[#111111] flex items-center justify-center px-4">
        <div className="max-w-sm mx-auto text-center py-16">
          <CheckCircle2 className="h-12 w-12 text-emerald-400 mx-auto mb-6" />
          <h1 className="text-xl font-semibold text-white/85">Proposal submitted!</h1>
          <p className="text-sm text-white/50 mt-2">
            Your proposal has been registered. The buyer will be notified.
          </p>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Render: Products — proposal form
  // ---------------------------------------------------------------------------

  const toolingTotals = getToolingTotals();
  const toolingGrandTotal = Object.values(toolingTotals).reduce((a, b) => a + b, 0);

  return (
    <div className="min-h-screen bg-[#111111]">
      <div className="max-w-2xl mx-auto px-4 py-12">
        {/* Header */}
        <div className="mb-8">
          <div className="text-sm text-emerald-400 font-semibold mb-1">SG</div>
          <h1 className="text-xl font-semibold text-white/85">
            Hello, {session?.supplier_name}
          </h1>
          <p className="text-sm text-white/50 mt-1">
            Process: <span className="text-white/70">{session?.process_name}</span>
          </p>
          <p className="text-xs text-white/40 mt-2">
            Fill in the unit price (USD) for each item below.
          </p>
        </div>

        {/* Product cards */}
        <div className="flex flex-col gap-4">
          {items.length === 0 && (
            <p className="text-sm text-white/40 text-center py-8">
              No products have been assigned to this invitation.
            </p>
          )}

          {items.map((item) => {
            const resp = responses[item.process_item_id];
            const hasError = attemptedSubmit && !isItemValid(item.process_item_id);
            const cardBorder = hasError ? "border-red-500/50" : "border-white/[0.08]";

            return (
              <div
                key={item.invitation_item_id}
                className={`bg-white/[0.04] border ${cardBorder} rounded-xl p-5 transition-colors duration-150`}
              >
                {/* Product info row with image */}
                <div className="flex gap-4 mb-4">
                  {/* Product image */}
                  {item.image_url ? (
                    <img
                      src={item.image_url}
                      alt={item.sku}
                      className="w-16 h-16 rounded-lg object-cover shrink-0 bg-white/5 cursor-pointer hover:ring-1 hover:ring-white/20 transition-all"
                      onClick={() => setZoomImg(item.image_url)}
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-lg bg-white/5 flex items-center justify-center shrink-0">
                      <ImageIcon className="w-6 h-6 text-white/15" />
                    </div>
                  )}

                  <div className="flex flex-col justify-center min-w-0">
                    <span className="text-sm font-semibold text-white truncate">{item.sku}</span>
                    <div className="flex flex-wrap gap-2 mt-1.5">
                      <span className="bg-white/[0.06] text-white/60 text-xs px-2.5 py-1 rounded-md">
                        Qty: {item.quantity}
                      </span>
                    </div>
                    {catalogMap.get(item.sku) && (
                      <p className="text-[11px] text-white/50 mt-2" title={catalogMap.get(item.sku)}>
                        <span className="text-[10px] uppercase tracking-wider text-white/30 mr-1.5">Detail:</span>
                        {catalogMap.get(item.sku)}
                      </p>
                    )}
                  </div>
                </div>

                {/* Notes from buyer */}
                {item.notes && (
                  <p className="text-xs italic text-white/30 mb-4 border-l-2 border-white/10 pl-3">
                    {item.notes}
                  </p>
                )}

                {/* Supplier input fields */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Unit price */}
                  <div>
                    <label className="block text-xs text-white/50 mb-1">
                      Unit price (US$) <span className="text-red-400">*</span>
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={resp?.proposed_price ?? ""}
                      onChange={(e) =>
                        setItemResponse(item.process_item_id, { proposed_price: e.target.value })
                      }
                      disabled={isSubmitting}
                      className="bg-white/[0.06] border border-white/[0.10] rounded-lg px-3 py-2.5 text-sm w-full text-white placeholder-white/20 outline-none focus:border-emerald-500/50 transition-colors"
                    />
                  </div>

                  {/* Have sample? */}
                  <div className="flex items-end pb-1">
                    <label className="flex items-center gap-3 cursor-pointer select-none">
                      <span className="text-xs text-white/50">Have sample?</span>
                      <button
                        type="button"
                        onClick={() =>
                          setItemResponse(item.process_item_id, {
                            has_sample: !(resp?.has_sample ?? false),
                          })
                        }
                        disabled={isSubmitting}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                          resp?.has_sample
                            ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                            : "bg-white/[0.06] text-white/40 border border-white/[0.10] hover:text-white/60"
                        }`}
                      >
                        {resp?.has_sample ? "Yes" : "No"}
                      </button>
                    </label>
                  </div>
                </div>

                {/* Subtotal for this item */}
                {(() => {
                  const price = parseFloat(resp?.proposed_price || "0");
                  if (price > 0) {
                    const subtotal = price * item.quantity;
                    return (
                      <div className="flex justify-between items-center mt-3 pt-2 border-t border-white/[0.06]">
                        <span className="text-[11px] text-white/40">Subtotal</span>
                        <span className="text-sm font-semibold text-white/80">
                          US$ {subtotal.toFixed(2)}
                        </span>
                      </div>
                    );
                  }
                  return null;
                })()}

                {/* Validation error */}
                {hasError && (
                  <p className="text-xs text-red-400 mt-2">
                    Please fill in the unit price.
                  </p>
                )}
              </div>
            );
          })}
        </div>

        {/* Tooling — grouped by tool type with per-unit pricing */}
        {(() => {
          const groups = getToolingGroups();
          const toolTypes = Object.keys(groups);
          if (toolTypes.length === 0) return null;
          return (
            <div className="mt-6 bg-white/[0.04] border border-white/[0.08] rounded-xl p-5">
              <h3 className="text-sm font-semibold text-white/70 mb-4">Tooling</h3>
              <div className="space-y-4">
                {toolTypes.map((toolType) => {
                  const group = groups[toolType];
                  const unitPrice = parseFloat(group.unitPrice || "0");
                  const totalCost = unitPrice > 0 ? unitPrice * group.totalQty : 0;
                  return (
                    <div key={toolType} className="flex items-center gap-4">
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-white/70">
                          {TOOL_LABELS[toolType] || toolType}
                        </p>
                        <p className="text-[10px] text-white/40">
                          {group.totalQty.toLocaleString("pt-BR")} pcs
                        </p>
                      </div>
                      <div className="w-32">
                        <label className="block text-[10px] text-white/40 mb-1">
                          Price per unit (US$)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="0.00"
                          value={group.unitPrice}
                          onChange={(e) => setToolingUnitPrice(toolType, e.target.value)}
                          disabled={isSubmitting}
                          className="bg-white/[0.06] border border-white/[0.10] rounded-lg px-3 py-2 text-sm w-full text-white placeholder-white/20 outline-none focus:border-emerald-500/50 transition-colors"
                        />
                      </div>
                      <div className="w-24 text-right">
                        <p className="text-[10px] text-white/40">Total</p>
                        <p className="text-sm font-semibold text-white/80">
                          {totalCost > 0 ? `US$ ${totalCost.toFixed(2)}` : "—"}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
              {toolingGrandTotal > 0 && (
                <div className="border-t border-white/[0.08] mt-4 pt-3 flex justify-between items-center">
                  <span className="text-xs text-white/50">Total Tooling</span>
                  <span className="text-sm font-bold text-emerald-400">
                    US$ {toolingGrandTotal.toFixed(2)}
                  </span>
                </div>
              )}
            </div>
          );
        })()}

        {/* Order-level fields */}
        <div className="mt-6 bg-white/[0.04] border border-white/[0.08] rounded-xl p-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Delivery lead time */}
            <div>
              <label className="block text-xs text-white/50 mb-1">
                Delivery lead time (days) <span className="text-red-400">*</span>
              </label>
              <input
                type="number"
                min="1"
                placeholder="e.g. 30"
                value={leadTimeDays}
                onChange={(e) => setLeadTimeDays(e.target.value)}
                disabled={isSubmitting}
                className="bg-white/[0.06] border border-white/[0.10] rounded-lg px-3 py-2.5 text-sm w-full text-white placeholder-white/20 outline-none focus:border-emerald-500/50 transition-colors"
              />
              {attemptedSubmit && (parseInt(leadTimeDays, 10) || 0) <= 0 && (
                <p className="text-xs text-red-400 mt-1">Please enter the delivery lead time.</p>
              )}
            </div>

            {/* Observations */}
            <div className="sm:col-span-2">
              <label className="block text-xs text-white/50 mb-1">Observations</label>
              <textarea
                rows={3}
                placeholder="Payment terms, MOQ, conditions, etc."
                value={observations}
                onChange={(e) => setObservations(e.target.value)}
                disabled={isSubmitting}
                className="bg-white/[0.06] border border-white/[0.10] rounded-lg px-3 py-2.5 text-sm w-full text-white placeholder-white/20 outline-none focus:border-emerald-500/50 transition-colors resize-none"
              />
            </div>
          </div>
        </div>

        {/* Order total summary */}
        {(() => {
          const itemsTotal = items.reduce((sum, item) => {
            const price = parseFloat(responses[item.process_item_id]?.proposed_price || "0");
            return sum + price * item.quantity;
          }, 0);
          const orderTotal = itemsTotal + toolingGrandTotal;
          if (itemsTotal <= 0) return null;
          return (
            <div className="mt-6 bg-white/[0.04] border border-white/[0.08] rounded-xl p-5">
              <div className="space-y-1.5">
                <div className="flex justify-between text-sm">
                  <span className="text-white/50">Products</span>
                  <span className="text-white/80">US$ {itemsTotal.toFixed(2)}</span>
                </div>
                {toolingGrandTotal > 0 && (
                  <div className="flex justify-between text-sm">
                    <span className="text-white/50">Tooling</span>
                    <span className="text-white/80">US$ {toolingGrandTotal.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-bold pt-2 border-t border-white/[0.08]">
                  <span className="text-white/70">Order Total</span>
                  <span className="text-emerald-400">US$ {orderTotal.toFixed(2)}</span>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Submit error banner */}
        {submitError && (
          <p className="text-sm text-red-400 text-center mt-4">{submitError}</p>
        )}

        {/* Submit row */}
        <div className="mt-6">
          <p className="text-xs text-white/40 mb-2">
            {filledCount} of {items.length} item(s) filled
          </p>
          <button
            type="button"
            onClick={onSubmit}
            disabled={!orderValid || isSubmitting}
            className={`bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg py-4 px-6 text-sm font-semibold w-full transition-colors duration-150 flex items-center justify-center gap-2 ${
              !orderValid || isSubmitting ? "opacity-40 cursor-not-allowed" : ""
            }`}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="animate-spin h-4 w-4" />
                Submitting...
              </>
            ) : (
              <>
                <Send className="h-4 w-4" />
                Submit Proposal ({items.length} {items.length === 1 ? "item" : "items"})
              </>
            )}
          </button>
        </div>
      </div>

      {/* Image zoom modal */}
      {zoomImg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80" onClick={() => setZoomImg(null)}>
          <button onClick={() => setZoomImg(null)} className="absolute top-4 right-4 p-2 rounded-full bg-white/10 hover:bg-white/20 transition-colors">
            <X className="w-5 h-5 text-white" />
          </button>
          <img src={zoomImg} alt="" className="max-w-[90vw] max-h-[85vh] rounded-xl object-contain" onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </div>
  );
}
