/**
 * ────────────────────────────────────────────────────────────────────────
 *  DEMO SEED — 100% fake data (no real Supabase / no network).
 *  Single source of truth for the in-memory mock client.
 *  Theme: "Saint-Germain" semijoias (jewelry). All numbers are fictional.
 * ────────────────────────────────────────────────────────────────────────
 */

/* ── Deterministic PRNG (stable across reloads) ───────────────────────── */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20260522);
const rint = (min: number, max: number) => Math.floor(rnd() * (max - min + 1)) + min;
const rfloat = (min: number, max: number) => rnd() * (max - min) + min;
const pick = <T,>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];
const round2 = (n: number) => Math.round(n * 100) / 100;

/* ── ID generation ────────────────────────────────────────────────────── */
let _counter = 1;
export function uid(prefix = "id"): string {
  return `${prefix}-${(_counter++).toString(36).padStart(6, "0")}`;
}

/* ── Date helpers (relative to "now" so any picked range has data) ─────── */
const NOW = new Date();
export function iso(daysAgo: number, hour = 12): string {
  const d = new Date(NOW);
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, rint(0, 59), rint(0, 59), 0);
  return d.toISOString();
}
export function ymd(daysAgo: number): string {
  const d = new Date(NOW);
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}
function monthKey(monthsAgo: number): string {
  const d = new Date(NOW.getFullYear(), NOW.getMonth() - monthsAgo, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/* ── Brazilian states for the sales map ───────────────────────────────── */
const UF = ["SP", "RJ", "MG", "RS", "PR", "SC", "BA", "PE", "CE", "GO", "DF", "ES", "PA", "AM"];

/* ════════════════════════════════════════════════════════════════════════
 *  SKU UNIVERSE — drives stock, sales, hierarchy, kits, demand, quotes, POs
 * ════════════════════════════════════════════════════════════════════════ */
type RawSku = {
  sku: string; name: string; categoria: string; subcategoria: string;
  banho: string; price: number; cost: number; pop: number;
  ml: number; bling: number; parent?: string;
};

const BANHOS = ["Ouro 18k", "Ródio Branco", "Ouro Rosé"];

// [sku, name, categoria, subcategoria, banho, price, cost, pop(0-1), mlStock, blingStock]
const RAW: [string, string, string, string, string, number, number, number, number, number][] = [
  ["AN-SOL-OURO",   "Anel Solitário Cravejado",        "Anéis",        "Solitários",    "Ouro 18k",      189.9,  62, 0.95, 14, 38],
  ["AN-APA-OURO",   "Anel Aparador Zircônia",          "Anéis",        "Aparadores",    "Ouro 18k",      149.9,  48, 0.78, 0,  9],
  ["AN-FALG-RODIO", "Anel Falange Liso",               "Anéis",        "Falange",       "Ródio Branco",   59.9,  17, 0.62, 22, 41],
  ["AN-CHU-ROSE",   "Anel Chuveiro Cristais",          "Anéis",        "Chuveiro",      "Ouro Rosé",     219.9,  74, 0.55, 6,  3],
  ["CL-PTL-OURO",   "Colar Ponto de Luz",              "Colares",      "Ponto de Luz",  "Ouro 18k",      129.9,  41, 0.92, 31, 52],
  ["CL-CHK-OURO",   "Choker Veneziana",                "Colares",      "Chokers",       "Ouro 18k",      159.9,  53, 0.85, 18, 27],
  ["CL-GUR-RODIO",  "Gargantilha Riviera",             "Colares",      "Gargantilhas",  "Ródio Branco",  279.9,  96, 0.48, 4,  0],
  ["CL-CRU-OURO",   "Colar Crucifixo Cravejado",       "Colares",      "Religiosos",    "Ouro 18k",      139.9,  44, 0.70, 12, 19],
  ["BR-ARG-OURO",   "Brinco Argola Média",             "Brincos",      "Argolas",       "Ouro 18k",       89.9,  26, 0.97, 44, 63],
  ["BR-EARC-RODIO", "Ear Cuff Cravejado",              "Brincos",      "Ear Cuffs",     "Ródio Branco",   69.9,  19, 0.81, 27, 35],
  ["BR-PER-OURO",   "Brinco Pérola Gota",              "Brincos",      "Pérolas",       "Ouro 18k",       99.9,  31, 0.74, 9,  14],
  ["BR-EST-ROSE",   "Brinco Ponto de Luz Estrela",     "Brincos",      "Pontos de Luz", "Ouro Rosé",      54.9,  15, 0.88, 0,  6],
  ["PUL-VEN-OURO",  "Pulseira Veneziana",              "Pulseiras",    "Correntes",     "Ouro 18k",      119.9,  37, 0.90, 21, 33],
  ["PUL-RIV-RODIO", "Pulseira Riviera Cristais",       "Pulseiras",    "Riviera",       "Ródio Branco",  189.9,  64, 0.66, 7,  11],
  ["PUL-BERL-OURO", "Pulseira Berloque",               "Pulseiras",    "Berloques",     "Ouro 18k",      139.9,  43, 0.59, 15, 22],
  ["TOR-ELO-OURO",  "Tornozeleira Elo Português",      "Tornozeleiras","Correntes",     "Ouro 18k",       79.9,  22, 0.71, 19, 28],
  ["TOR-PINGO-ROSE","Tornozeleira Pingentes",          "Tornozeleiras","Pingentes",     "Ouro Rosé",      84.9,  24, 0.52, 3,  5],
  ["PIE-NOS-RODIO", "Piercing Nostril Zircônia",       "Piercings",    "Nostril",       "Ródio Branco",   39.9,  11, 0.83, 33, 47],
  ["PIE-TRA-OURO",  "Piercing Tragus Cravejado",       "Piercings",    "Tragus",        "Ouro 18k",       44.9,  13, 0.64, 16, 20],
  ["CJ-PTL-OURO",   "Conjunto Ponto de Luz",           "Conjuntos",    "Ponto de Luz",  "Ouro 18k",      199.9,  68, 0.86, 11, 17],
  ["CJ-PER-RODIO",  "Conjunto Pérola Clássico",        "Conjuntos",    "Pérolas",       "Ródio Branco",  229.9,  79, 0.61, 5,  8],
  ["CJ-ARG-ROSE",   "Conjunto Argola + Colar",         "Conjuntos",    "Argolas",       "Ouro Rosé",     179.9,  58, 0.57, 0,  4],
  ["AN-INF-OURO",   "Anel Infantil Coração",           "Anéis",        "Infantil",      "Ouro 18k",       49.9,  14, 0.46, 8,  13],
  ["CL-MAND-OURO",  "Colar Mandala Vazada",            "Colares",      "Mandalas",      "Ouro 18k",      169.9,  56, 0.69, 13, 18],
  ["BR-ARG-GG",     "Brinco Argola Grande GG",         "Brincos",      "Argolas",       "Ouro 18k",      109.9,  34, 0.73, 24, 30],
  ["PUL-CART-OURO", "Pulseira Cartier",                "Pulseiras",    "Correntes",     "Ouro 18k",      129.9,  40, 0.67, 10, 16],
  ["AN-SOL-RODIO",  "Anel Solitário Ródio",            "Anéis",        "Solitários",    "Ródio Branco",  189.9,  62, 0.63, 9,  12],
  ["CL-PTL-RODIO",  "Colar Ponto de Luz Ródio",        "Colares",      "Ponto de Luz",  "Ródio Branco",  129.9,  41, 0.60, 14, 21],
  ["BR-ARG-ROSE",   "Brinco Argola Média Rosé",        "Brincos",      "Argolas",       "Ouro Rosé",      89.9,  26, 0.58, 6,  10],
  ["KIT-PRES-MAE",  "Kit Presente Dia das Mães",       "Conjuntos",    "Kits",          "Ouro 18k",      299.9, 110, 0.50, 0,  7],
];

export const SKUS: RawSku[] = RAW.map((r) => ({
  sku: r[0], name: r[1], categoria: r[2], subcategoria: r[3], banho: r[4],
  price: r[5], cost: r[6], pop: r[7], ml: r[8], bling: r[9],
}));

export const SKU_BY_CODE = new Map(SKUS.map((s) => [s.sku, s]));
export const CHANNELS = ["site", "atacado", "ml", "shopee", "tiktok"] as const;

/* per-channel affinity weighting (some SKUs sell better per channel) */
export const CHANNEL_AFFINITY: Record<string, number> = {
  site: 1.0, atacado: 0.55, ml: 0.85, shopee: 0.5, tiktok: 0.7,
};

/*
 * Stock levels are derived from a target coverage (days of stock) per SKU so
 * the Supply view shows a realistic spread across the status bands:
 * RUPTURA ≤0d · CRITICO <30d · BAIXO <90d · OK 90–180d · SAUDAVEL ≥180d.
 * approxDaily ≈ pop × factor matches the volume produced by makeSalesSummary.
 */
const COVERAGE_TARGET_DAYS = [
  220, 130, 0, 60, 18,    200, 110, 45, 130, 240,
  95, 30, 0, 150, 55,     20, 8, 190, 70, 160,
  100, 40, 0, 210, 150,   25, 175, 85, 35, 120,
];
const AVG_DAILY_FACTOR = 13;
for (let i = 0; i < SKUS.length; i++) {
  const s = SKUS[i];
  const targetDays = COVERAGE_TARGET_DAYS[i % COVERAGE_TARGET_DAYS.length];
  const total = Math.round(s.pop * AVG_DAILY_FACTOR * targetDays);
  s.ml = Math.round(total * 0.4);
  s.bling = total - s.ml;
}

/* ════════════════════════════════════════════════════════════════════════
 *  THE IN-MEMORY DATABASE
 * ════════════════════════════════════════════════════════════════════════ */
export const db: Record<string, any[]> = {};

/* ── profiles (filled at login) ───────────────────────────────────────── */
db.profiles = [];

/* ── Stock tables ─────────────────────────────────────────────────────── */
db.mercadolivre_stock_full = SKUS.filter((s) => s.ml > 0).map((s) => ({
  id: uid("mlstock"),
  item_id: `MLB${rint(1000000000, 9999999999)}`,
  variation_id: 0,
  sku: s.sku,
  title: s.name,
  available_quantity: s.ml,
  updated_at: iso(rint(0, 3)),
}));

db.bling_stock = SKUS.map((s) => ({
  sku: s.sku,
  product_name: s.name,
  quantity: s.bling,
  updated_at: iso(rint(0, 2)),
}));

/* ── SKU status / catalog / categories / hierarchy / kits ─────────────── */
db.sg_sku_status = SKUS.map((s) => ({
  sku: s.sku,
  is_active: s.sku !== "TOR-PINGO-ROSE", // one deactivated for realism
  deactivated_at: s.sku === "TOR-PINGO-ROSE" ? iso(40) : null,
  reason: s.sku === "TOR-PINGO-ROSE" ? "Descontinuado" : null,
  stock_type: "physical",
  updated_at: iso(rint(0, 30)),
}));

db.sg_sku_catalog = SKUS.map((s) => ({
  sku: s.sku,
  details: `${s.name} — Banho ${s.banho}. Categoria ${s.categoria} / ${s.subcategoria}.`,
  updated_at: iso(rint(0, 60)),
}));

db.sg_sku_categories = SKUS.map((s) => ({
  sku: s.sku,
  categoria: s.categoria,
  subcategoria: s.subcategoria,
}));

// Hierarchy. The Supply stock view only renders SKUs marked as "parents"
// (a self-row where child_sku === parent_sku). So every non-variant SKU is its
// own parent, and three groups collapse a banho-variant under a parent.
const GROUP_CHILDREN: Record<string, string[]> = {
  "AN-SOL-OURO": ["AN-SOL-RODIO"],
  "CL-PTL-OURO": ["CL-PTL-RODIO"],
  "BR-ARG-OURO": ["BR-ARG-ROSE"],
};
const GROUP_NAMES: Record<string, string> = {
  "AN-SOL-OURO": "Anel Solitário (todos os banhos)",
  "CL-PTL-OURO": "Colar Ponto de Luz (todos os banhos)",
  "BR-ARG-OURO": "Brinco Argola (todos os banhos)",
};
const CHILD_SKUS = new Set(Object.values(GROUP_CHILDREN).flat());

db.sg_sku_hierarchy = [];
// 1. Every non-variant SKU is its own parent (self-row).
for (const s of SKUS) {
  if (CHILD_SKUS.has(s.sku)) continue;
  db.sg_sku_hierarchy.push({
    id: uid("hier"),
    parent_sku: s.sku,
    parent_name: GROUP_NAMES[s.sku] ?? s.name,
    child_sku: s.sku,
    created_at: iso(80),
    updated_at: iso(rint(0, 40)),
  });
}
// 2. Attach the banho-variants as children of their group parent.
for (const [parent, children] of Object.entries(GROUP_CHILDREN)) {
  for (const child of children) {
    db.sg_sku_hierarchy.push({
      id: uid("hier"),
      parent_sku: parent,
      parent_name: GROUP_NAMES[parent],
      child_sku: child,
      created_at: iso(80),
      updated_at: iso(rint(0, 40)),
    });
  }
}

// Kits
const kitId = uid("kit");
db.sg_sku_kits = [{
  id: kitId,
  kit_sku: "KIT-PRES-MAE",
  kit_name: "Kit Presente Dia das Mães",
  is_active: true,
  created_at: iso(70),
  updated_at: iso(10),
}];
db.sg_kit_components = [
  { id: uid("kitc"), kit_id: kitId, parent_sku: "CL-PTL-OURO", quantity: 1, created_at: iso(70) },
  { id: uid("kitc"), kit_id: kitId, parent_sku: "BR-EST-ROSE", quantity: 1, created_at: iso(70) },
  { id: uid("kitc"), kit_id: kitId, parent_sku: "AN-FALG-RODIO", quantity: 1, created_at: iso(70) },
];

/* ── Monthly demand history (12 months, seasonal) ─────────────────────── */
db.sg_sku_monthly_demand = [];
for (const s of SKUS) {
  for (let m = 0; m < 12; m++) {
    // seasonal bump near months 0-1 (recent) and a mid-year dip
    const seasonal = 1 + 0.35 * Math.sin((m / 12) * Math.PI * 2);
    const base = s.pop * 60 * seasonal;
    const units = Math.max(0, Math.round(base * rfloat(0.7, 1.3)));
    db.sg_sku_monthly_demand.push({
      sku: s.sku,
      month_key: monthKey(m),
      total_units: units,
      avg_daily: round2(units / 30),
    });
  }
}

/* ── Demand targets / overrides / snapshots ───────────────────────────── */
const SUBCATS = Array.from(new Set(SKUS.map((s) => s.subcategoria)));
const curPeriodStart = monthKey(0);
const curPeriodEnd = monthKey(-5); // 6-month forward horizon
db.sg_demand_targets = SUBCATS.slice(0, 8).map((sub) => ({
  id: uid("dtgt"),
  subcategoria: sub,
  revenue_target: rint(15000, 80000),
  period_start: curPeriodStart,
  period_end: curPeriodEnd,
  created_at: iso(15),
  updated_at: iso(5),
}));
db.sg_demand_overrides = [];
db.sg_demand_snapshots = [];

/* ════════════════════════════════════════════════════════════════════════
 *  SUPPLIERS + QUOTE FLOW (the interactive heart of Supply)
 * ════════════════════════════════════════════════════════════════════════ */
const SUPPLIER_DEFS = [
  ["Ourivesaria Paulista Ltda", "Carlos Menezes", "comercial@ourivesariapaulista.com.br", "(11) 3255-1020"],
  ["Banhos & Cia Acabamentos", "Renata Lopes", "vendas@banhosecia.com.br", "(11) 4002-8922"],
  ["Fundição São José", "Antônio Ribeiro", "contato@fundicaosaojose.com.br", "(11) 2871-4455"],
  ["Prata Nobre Indústria", "Juliana Castro", "comercial@pratanobre.com.br", "(11) 3661-7788"],
  ["Acabamentos Premium SP", "Marcos Tavares", "premium@acabamentossp.com.br", "(11) 5511-3344"],
  ["MetalArt Joias", "Fernanda Dias", "fernanda@metalart.com.br", "(11) 9 8123-4567"],
];
db.sg_suppliers = SUPPLIER_DEFS.map(([name, contact, email, phone], i) => ({
  id: uid("sup"),
  name,
  contact_name: contact,
  email,
  phone,
  notes: i === 2 ? "Especialista em fundição de peças sob molde." : null,
  is_active: i !== 5, // one inactive
  created_at: iso(120 - i * 5),
  updated_at: iso(rint(0, 30)),
}));
const SUP = db.sg_suppliers;

db.sg_quote_processes = [];
db.sg_quote_process_items = [];
db.sg_quote_invitations = [];
db.sg_quote_invitation_items = [];
db.sg_quote_responses = [];
db.sg_quote_allocations = [];
db.sg_quote_payments = [];
db.sg_purchase_orders = [];
db.sg_purchase_order_items = [];

const PO_STATUSES = ["pending", "em_producao", "em_transito", "aguardando_custo", "entregue"];

function buildQuoteProcess(opts: {
  name: string;
  status: "open" | "quoting" | "finalized";
  skus: string[];
  inviteSuppliers: number; // how many suppliers invited
  withResponses: boolean;
  withAllocations: boolean;
  daysAgo: number;
}) {
  const proc = {
    id: uid("proc"),
    name: opts.name,
    status: opts.status,
    notes: null,
    created_at: iso(opts.daysAgo),
    updated_at: iso(Math.max(0, opts.daysAgo - 5)),
  };
  db.sg_quote_processes.push(proc);

  // items
  const items = opts.skus.map((sku) => {
    const s = SKU_BY_CODE.get(sku)!;
    const item = {
      id: uid("pitem"),
      process_id: proc.id,
      sku,
      quantity: rint(50, 400),
      bath_type: s.banho,
      tool_type: rnd() > 0.6 ? pick(["Molde A", "Molde B", "Ferramenta nova"]) : null,
      is_sample: rnd() > 0.85,
      notes: null,
      image_url: null,
      created_at: proc.created_at,
    };
    db.sg_quote_process_items.push(item);
    return item;
  });

  if (opts.inviteSuppliers <= 0) return { proc, items };

  // invitations (use active suppliers)
  const activeSuppliers = SUP.filter((s) => s.is_active);
  const invitedSuppliers = activeSuppliers.slice(0, opts.inviteSuppliers);
  for (const sup of invitedSuppliers) {
    const inv = {
      id: uid("inv"),
      process_id: proc.id,
      supplier_id: sup.id,
      access_password: "demo$2b$10$" + uid("hash"),
      created_at: iso(Math.max(0, opts.daysAgo - 2)),
    };
    db.sg_quote_invitations.push(inv);

    for (const item of items) {
      db.sg_quote_invitation_items.push({
        id: uid("invit"),
        invitation_id: inv.id,
        process_item_id: item.id,
      });

      if (opts.withResponses && rnd() > 0.12) {
        const base = SKU_BY_CODE.get(item.sku)!.cost;
        const proposed = round2(base * rfloat(0.92, 1.28));
        const status = rnd() > 0.1 ? (rnd() > 0.5 ? "accepted" : "counter_proposal") : "rejected";
        db.sg_quote_responses.push({
          id: uid("resp"),
          invitation_id: inv.id,
          process_item_id: item.id,
          status,
          proposed_price: status === "rejected" ? null : proposed,
          available_qty: status === "rejected" ? null : item.quantity,
          lead_time_days: rint(15, 60),
          observations: rnd() > 0.7 ? "Prazo pode reduzir para pedidos acima de 200un." : null,
          has_sample: rnd() > 0.5,
          tooling_prices: item.tool_type ? { [item.tool_type]: round2(rfloat(200, 900)) } : null,
          responded_at: iso(Math.max(0, opts.daysAgo - 4)),
        });
      }
    }
  }

  // allocations (pick the min-price supplier per item)
  if (opts.withAllocations) {
    for (const item of items) {
      const responses = db.sg_quote_responses.filter(
        (r) => r.process_item_id === item.id && r.status !== "rejected" && r.proposed_price != null,
      );
      if (responses.length === 0) continue;
      responses.sort((a, b) => a.proposed_price - b.proposed_price);
      const best = responses[0];
      const confirmed = opts.status === "finalized";

      let purchaseOrderId: string | null = null;
      if (confirmed) {
        // create a purchase order from this allocation
        const sup = SUP.find((s) => s.id === db.sg_quote_invitations.find((iv) => iv.id === best.invitation_id)!.supplier_id)!;
        const po = makePurchaseOrder({
          name: `${proc.name} — ${sup.name}`,
          status: pick(["em_producao", "em_transito", "aguardando_custo"]),
          items: [{ sku: item.sku, quantity: item.quantity, total_cost: round2(best.proposed_price * item.quantity) }],
          notes: `Gerado via QuoteFlow (alocação ${best.id})`,
          daysAgo: Math.max(0, opts.daysAgo - 8),
        });
        purchaseOrderId = po.id;
      }

      const alloc = {
        id: uid("alloc"),
        process_id: proc.id,
        process_item_id: item.id,
        supplier_id: db.sg_quote_invitations.find((iv) => iv.id === best.invitation_id)!.supplier_id,
        allocated_quantity: item.quantity,
        final_price: best.proposed_price,
        status: confirmed ? "confirmed" : "allocated",
        purchase_order_id: purchaseOrderId,
        created_at: iso(Math.max(0, opts.daysAgo - 6)),
      };
      db.sg_quote_allocations.push(alloc);

      // payment schedule for confirmed allocations
      if (confirmed) {
        const total = round2(best.proposed_price * item.quantity);
        const installments = rint(2, 3);
        for (let p = 0; p < installments; p++) {
          const paid = p === 0;
          db.sg_quote_payments.push({
            id: uid("pay"),
            allocation_id: alloc.id,
            amount: round2(total / installments),
            due_date: ymd(-(p * 30)), // future-ish due dates
            status: paid ? "paid" : "pending",
            paid_at: paid ? iso(5) : null,
            notes: p === 0 ? "Entrada" : `Parcela ${p + 1}/${installments}`,
            created_at: iso(Math.max(0, opts.daysAgo - 6)),
          });
        }
      }
    }
  }

  return { proc, items };
}

function makePurchaseOrder(opts: {
  name: string;
  status: string;
  items: { sku: string; quantity: number; total_cost: number }[];
  notes: string | null;
  daysAgo: number;
}) {
  const shipped = ["em_transito", "aguardando_custo", "entregue"].includes(opts.status);
  const delivered = ["aguardando_custo", "entregue"].includes(opts.status);
  const po = {
    id: uid("po"),
    name: opts.name,
    expected_at: ymd(-rint(5, 45)),
    shipped_at: shipped ? ymd(rint(5, 20)) : null,
    delivered_at: delivered ? ymd(rint(0, 8)) : null,
    notes: opts.notes,
    status: opts.status,
    created_at: iso(opts.daysAgo),
    updated_at: iso(Math.max(0, opts.daysAgo - 3)),
  };
  db.sg_purchase_orders.push(po);
  for (const it of opts.items) {
    db.sg_purchase_order_items.push({
      id: uid("poitem"),
      order_id: po.id,
      sku: it.sku,
      quantity: it.quantity,
      total_cost: it.total_cost,
      created_at: po.created_at,
    });
  }
  return po;
}

// Three processes covering the full lifecycle
buildQuoteProcess({
  name: "Coleção Verão 2026", status: "finalized",
  skus: ["AN-SOL-OURO", "CL-PTL-OURO", "BR-ARG-OURO", "PUL-VEN-OURO"],
  inviteSuppliers: 4, withResponses: true, withAllocations: true, daysAgo: 45,
});
buildQuoteProcess({
  name: "Reposição Anéis Q2", status: "quoting",
  skus: ["AN-APA-OURO", "AN-CHU-ROSE", "AN-FALG-RODIO"],
  inviteSuppliers: 3, withResponses: true, withAllocations: true, daysAgo: 18,
});
buildQuoteProcess({
  name: "Lançamento Chokers & Gargantilhas", status: "open",
  skus: ["CL-CHK-OURO", "CL-GUR-RODIO", "CL-MAND-OURO"],
  inviteSuppliers: 0, withResponses: false, withAllocations: false, daysAgo: 4,
});

// A few standalone purchase orders (not from quote flow) for variety
makePurchaseOrder({
  name: "Pedido Rotina — Brincos", status: "entregue",
  items: [
    { sku: "BR-ARG-OURO", quantity: 300, total_cost: 7800 },
    { sku: "BR-EARC-RODIO", quantity: 200, total_cost: 3800 },
  ],
  notes: "Reposição mensal", daysAgo: 30,
});
makePurchaseOrder({
  name: "Pedido Urgente — Ruptura", status: "em_transito",
  items: [{ sku: "CL-GUR-RODIO", quantity: 150, total_cost: 14400 }],
  notes: "Cobrir ruptura de estoque", daysAgo: 9,
});
makePurchaseOrder({
  name: "Pedido Pré-Natal", status: "pending",
  items: [
    { sku: "CJ-PTL-OURO", quantity: 120, total_cost: 8160 },
    { sku: "KIT-PRES-MAE", quantity: 80, total_cost: 8800 },
  ],
  notes: null, daysAgo: 2,
});
// Carga inicial entregue — dá custo médio conhecido a todos os SKUs (Total em Estoque)
makePurchaseOrder({
  name: "Estoque Inicial 2026", status: "entregue",
  items: SKUS.map((s) => {
    const qty = Math.max(50, s.ml + s.bling);
    return { sku: s.sku, quantity: qty, total_cost: round2(qty * s.cost) };
  }),
  notes: "Carga inicial de estoque (histórico de custo)", daysAgo: 200,
});

/* ════════════════════════════════════════════════════════════════════════
 *  ORDER TABLES (recent lists + sales map by state)
 * ════════════════════════════════════════════════════════════════════════ */
function topSkus(channel: string, n: number): RawSku[] {
  return [...SKUS]
    .map((s) => ({ s, w: s.pop * (CHANNEL_AFFINITY[channel] ?? 1) * rfloat(0.6, 1.4) }))
    .sort((a, b) => b.w - a.w)
    .slice(0, n)
    .map((x) => x.s);
}

// Mercado Livre
db.mercadolivre_orders = [];
for (let i = 0; i < 120; i++) {
  const total = round2(rfloat(70, 600));
  db.mercadolivre_orders.push({
    id: rint(2000000000, 2999999999),
    status: rnd() > 0.06 ? "paid" : "cancelled",
    date_created: iso(rint(0, 60)),
    total_amount: total,
    paid_amount: total,
    coupon_amount: rnd() > 0.7 ? round2(total * 0.1) : 0,
    seller_shipping_cost: round2(rfloat(0, 25)),
    shipping_state: pick(UF),
    buyer: { nickname: "COMPRADOR" + rint(100, 999) },
  });
}

// Nuvemshop (site + atacado)
db.nuvemshop_orders = [];
for (let i = 0; i < 140; i++) {
  const store = rnd() > 0.35 ? "1116055" : "4766214";
  const total = round2(store === "4766214" ? rfloat(400, 2500) : rfloat(90, 700));
  const paid = rnd() > 0.05;
  db.nuvemshop_orders.push({
    id: rint(30000000, 39999999),
    payment_status: paid ? "paid" : "pending",
    status: paid ? "open" : "cancelled",
    nuvemshop_created_at: iso(rint(0, 60)),
    paid_at: paid ? iso(rint(0, 60)) : null,
    cancelled_at: null,
    total,
    subtotal: round2(total * 0.92),
    total_amount: total,
    store_id: store,
    shipping_state: pick(UF),
    payment_gateway: pick(["pix", "credit_card", "boleto"]),
    utm_source: pick(["instagram", "google", "direct", "whatsapp"]),
  });
}

// Shopee
db.shopee_orders = [];
const SHOPEE_OK = ["PROCESSED", "SHIPPED", "READY_TO_SHIP", "TO_CONFIRM_RECEIVE", "COMPLETED"];
for (let i = 0; i < 90; i++) {
  const total = round2(rfloat(50, 350));
  db.shopee_orders.push({
    id: uid("shp"),
    order_sn: "2604" + rint(100000000, 999999999),
    order_status: rnd() > 0.08 ? pick(SHOPEE_OK) : "CANCELLED",
    create_time: iso(rint(0, 60)),
    pay_time: iso(rint(0, 60)),
    update_time: iso(rint(0, 10)),
    total_amount: total,
    actual_shipping_fee: round2(rfloat(0, 20)),
    buyer_username: "shopee_user" + rint(100, 999),
    shipping_state: pick(UF),
    items: [],
  });
}

// TikTok
db.tiktok_orders = [];
const TIKTOK_OK = ["COMPLETED", "DELIVERED", "IN_TRANSIT", "AWAITING_SHIPMENT"];
for (let i = 0; i < 80; i++) {
  const sub = round2(rfloat(45, 320));
  const cancelled = rnd() < 0.07;
  db.tiktok_orders.push({
    id: "5769" + rint(10000000, 99999999),
    status: cancelled ? "CANCELLED" : pick(TIKTOK_OK),
    create_time: iso(rint(0, 60)),
    paid_time: cancelled ? null : iso(rint(0, 60)),
    sub_total: sub,
    total_amount: round2(sub + rfloat(8, 22)),
    original_total_product_price: round2(sub * 1.1),
    seller_discount: round2(sub * 0.05),
    platform_discount: round2(sub * 0.03),
    order_type: rnd() > 0.97 ? "SELLER_FUND_FREE_SAMPLE" : null,
    recipient_state: pick(UF),
  });
}

/* ════════════════════════════════════════════════════════════════════════
 *  ADS TABLES (daily rows across ~120d so any range has data)
 * ════════════════════════════════════════════════════════════════════════ */
const ATACADO_META = "act_1322536366323939";
const SITE_META = "act_9988776655443322";

// Mercado Livre ads — sentinel campaign "_total_" with two ad types
db.mercadolivre_ads_daily = [];
for (let d = 0; d < 120; d++) {
  for (const adType of ["product_ads", "brand_ads"]) {
    const cost = round2((adType === "product_ads" ? rfloat(250, 600) : rfloat(60, 180)));
    const clicks = rint(80, 400);
    db.mercadolivre_ads_daily.push({
      campaign_id: "_total_",
      ad_type: adType,
      date: ymd(d),
      cost,
      clicks,
      impressions: clicks * rint(20, 60),
      total_amount: round2(cost * rfloat(3, 7)),
    });
  }
}

// Meta campaigns / ads / creatives + daily insights
db.meta_campaigns = [];
db.meta_ads = [];
db.meta_creatives = [];
db.meta_creative_sku = [];
db.meta_daily_insights = [];
const META_CATS = ["Anéis", "Colares", "Brincos", "Pulseiras", "Conjuntos"];
const metaAccounts = [SITE_META, ATACADO_META];
let metaCreativeIdx = 0;
for (const acct of metaAccounts) {
  for (let c = 0; c < 4; c++) {
    const campId = uid("metacamp");
    const cat = META_CATS[c % META_CATS.length];
    db.meta_campaigns.push({
      id: campId, account_id: acct,
      name: `${acct === ATACADO_META ? "Atacado" : "Site"} — ${cat} ${c + 1}`,
      status: "ACTIVE", effective_status: "ACTIVE",
      objective: "OUTCOME_SALES", daily_budget: rint(50, 300),
      lifetime_budget: null, created_time: iso(150), product_category: cat,
    });
    for (let a = 0; a < 2; a++) {
      const creativeId = uid("metacrea");
      db.meta_creatives.push({
        id: creativeId, account_id: acct, name: `Criativo ${cat} ${a + 1}`,
        title: `${cat} Saint-Germain`, body: "Semijoias com garantia.",
        call_to_action_type: "SHOP_NOW", link_url: "https://demo.saint-germain.com",
        image_url: null, video_id: null, video_url: null, thumbnail_url: null,
        product_category: cat,
      });
      const adId = uid("metaad");
      db.meta_ads.push({ id: adId, adset_id: uid("metaadset"), campaign_id: campId, account_id: acct, name: `Ad ${cat} ${a + 1}`, status: "ACTIVE", effective_status: "ACTIVE", creative_id: creativeId });
      const linkedSku = SKUS.filter((s) => s.categoria === cat)[0];
      if (linkedSku) {
        db.meta_creative_sku.push({ id: metaCreativeIdx++, creative_id: creativeId, sku: linkedSku.sku, weight: 1, notes: null });
      }
      for (let day = 0; day < 120; day++) {
        const spend = round2(rfloat(15, 90));
        const clicks = rint(20, 150);
        const purchases = rint(0, 8);
        db.meta_daily_insights.push({
          date_start: ymd(day), ad_id: adId, adset_id: db.meta_ads[db.meta_ads.length - 1].adset_id,
          campaign_id: campId, account_id: acct, spend, impressions: clicks * rint(25, 70),
          clicks, reach: clicks * rint(15, 40), cpc: round2(spend / Math.max(1, clicks)),
          cpm: round2(rfloat(8, 22)), ctr: round2(rfloat(0.8, 3.2)), purchases,
          purchase_value: round2(purchases * rfloat(90, 260)),
          purchase_roas: round2(rfloat(1.5, 5)),
        });
      }
    }
  }
}

// Google Ads
db.google_ads_campaigns = [];
db.google_ads_asset_groups = [];
db.google_ads_ag_category_weights = [];
db.google_ads_daily = [];
db.google_ads_asset_group_daily = [];
const G_TYPES = ["SEARCH", "SHOPPING", "PERFORMANCE_MAX"];
for (let c = 0; c < 3; c++) {
  const campId = uid("gcamp");
  const type = G_TYPES[c];
  const cat = META_CATS[c % META_CATS.length];
  db.google_ads_campaigns.push({
    id: campId, name: `Google ${type} — ${cat}`, status: "ENABLED",
    advertising_channel_type: type, bidding_strategy_type: "MAXIMIZE_CONVERSIONS",
    budget: rint(40, 200), product_category: cat, created_at: iso(150), updated_at: iso(5),
  });
  let agId: string | null = null;
  if (type === "PERFORMANCE_MAX") {
    agId = uid("gag");
    db.google_ads_asset_groups.push({ id: agId, campaign_id: campId, name: `Grupo ${cat}`, status: "ENABLED" });
    db.google_ads_ag_category_weights.push({ asset_group_id: agId, subcategoria: cat, product_count: rint(5, 20) });
  }
  for (let day = 0; day < 120; day++) {
    const cost = round2(rfloat(30, 160));
    const clicks = rint(15, 120);
    const conv = rint(0, 6);
    db.google_ads_daily.push({
      id: uid("gday"), campaign_id: campId, date: ymd(day), cost,
      impressions: clicks * rint(30, 80), clicks, conversions: conv,
      conversions_value: round2(conv * rfloat(100, 280)),
      ctr: round2(rfloat(1, 4)), cpc: round2(cost / Math.max(1, clicks)),
      cpm: round2(rfloat(6, 18)), created_at: iso(day), updated_at: iso(day),
    });
    if (agId) {
      db.google_ads_asset_group_daily.push({
        asset_group_id: agId, campaign_id: campId, date: ymd(day), cost,
        impressions: clicks * rint(30, 80), clicks, conversions: conv,
        conversions_value: round2(conv * rfloat(100, 280)),
      });
    }
  }
}

/* ════════════════════════════════════════════════════════════════════════
 *  FISCAL CANCELLATION RADAR + SEFAZ INBOUND NFs
 * ════════════════════════════════════════════════════════════════════════ */
const MARKETPLACES = [
  { mk: "mercadolivre", label: "Mercado Livre" },
  { mk: "nuvemshop", label: "Nuvemshop" },
  { mk: "shopee", label: "Shopee" },
  { mk: "tiktok", label: "TikTok Shop" },
];
const DECISION_STATUSES = [
  "pending_emission", "emitted", "resolved_no_action", "needs_manual_review",
  "queued", "processing", "error",
];
db.fiscal_cancellation_audited_orders = [];
for (let i = 0; i < 48; i++) {
  const m = pick(MARKETPLACES);
  const decision = pick(DECISION_STATUSES);
  const amount = round2(rfloat(60, 800));
  const hasReturn = ["emitted", "resolved_no_action"].includes(decision);
  const eventAt = iso(rint(0, 40));
  db.fiscal_cancellation_audited_orders.push({
    case_key: uid("case"),
    marketplace: m.mk,
    marketplace_label: m.label,
    marketplace_order_id: rint(100000000, 999999999).toString(),
    marketplace_store_id: null,
    marketplace_store_label: null,
    marketplace_status: "cancelled",
    marketplace_substatus: null,
    return_status: hasReturn ? "completed" : null,
    return_type: hasReturn ? "refund" : null,
    return_reason: pick(["Arrependimento", "Produto com defeito", "Endereço incorreto", "Não retirado"]),
    case_type: "cancellation",
    order_created_at: iso(rint(40, 70)),
    paid_at: iso(rint(40, 70)),
    event_at: eventAt,
    amount,
    customer_name: pick(["Maria Silva", "João Souza", "Ana Costa", "Pedro Lima", "Carla Mendes"]),
    fulfillment_type: pick(["full", "seller", "flex"]),
    shipping_type: pick(["Com envio", "Sem envio"]),
    shipping_carrier: null,
    is_full: m.mk === "mercadolivre" && rnd() > 0.5,
    is_store_fulfilled: rnd() > 0.5,
    is_paid: true,
    marketplace_context: {},
    data_quality_flags: [],
    requires_bling_audit: rnd() > 0.5,
    fiscal_pre_status: "eligible",
    recommended_action: decision === "pending_emission" ? "emit_return_invoice" : "none",
    hours_from_payment_to_event: rint(2, 200),
    within_24h_from_payment: rnd() > 0.6,
    decision_status: decision,
    bling_lookup_status: "found",
    needs_manual_review: decision === "needs_manual_review",
    original_invoice_id: uid("nfe"),
    original_invoice_number: rint(10000, 99999).toString(),
    original_invoice_series: "1",
    original_invoice_key: rint(10000000, 99999999).toString().padStart(44, "0"),
    original_invoice_status: "authorized",
    original_invoice_issued_at: iso(rint(40, 70)),
    original_invoice_amount: amount,
    original_invoice_can_cancel: false,
    return_invoice_id: hasReturn ? uid("nfe") : null,
    return_invoice_number: hasReturn ? rint(10000, 99999).toString() : null,
    return_invoice_series: hasReturn ? "1" : null,
    return_invoice_key: hasReturn ? rint(10000000, 99999999).toString().padStart(44, "0") : null,
    return_invoice_status: hasReturn ? "authorized" : null,
    return_invoice_issued_at: hasReturn ? eventAt : null,
    return_invoice_amount: hasReturn ? amount : null,
    last_checked_at: iso(rint(0, 5)),
    last_error: decision === "error" ? "Falha ao consultar Bling (timeout)" : null,
    last_emit_error: null,
    fiscal_action_request_id: ["queued", "processing"].includes(decision) ? uid("far") : null,
    fiscal_action_request_action: ["queued", "processing"].includes(decision) ? "emit_return_invoice" : null,
    fiscal_action_request_status: ["queued", "processing"].includes(decision) ? decision : null,
    fiscal_action_request_error: null,
    fiscal_action_requested_at: ["queued", "processing"].includes(decision) ? iso(1) : null,
    fiscal_action_processed_at: null,
    has_return_invoice: hasReturn,
    has_active_return_invoice: hasReturn,
  });
}
db.fiscal_action_requests = [];

// SEFAZ inbound NFs
const SG_CNPJ = "12345678000199";
const SUPPLIER_CNPJS = SUPPLIER_DEFS.map((_, i) => `${(40772534 + i).toString()}000150`);
db.sefaz_dfe_documents = [];
for (let i = 0; i < 36; i++) {
  const issuedDays = rint(0, 90);
  const status = pick(["authorized", "authorized", "authorized", "cancelled", "denied"]);
  db.sefaz_dfe_documents.push({
    access_key: rint(10000000, 99999999).toString().padStart(44, (i % 10).toString()),
    cnpj: "40772534000150",
    document_type: pick(["nfe", "nfe", "cte"]),
    status,
    status_code: status === "authorized" ? "100" : status === "cancelled" ? "101" : "110",
    status_reason: status === "authorized" ? "Autorizado o uso da NF-e" : "Cancelamento homologado",
    operation_type: "entrada",
    issuer_cnpj: pick(SUPPLIER_CNPJS),
    issuer_name: pick(SUPPLIER_DEFS.map((s) => s[0])),
    recipient_cnpj: SG_CNPJ,
    recipient_name: "Saint-Germain Semijoias Ltda",
    invoice_number: rint(1000, 99999).toString(),
    invoice_series: "1",
    issued_at: iso(issuedDays),
    total_amount: round2(rfloat(500, 18000)),
    received_at: iso(Math.max(0, issuedDays - 1)),
    updated_at: iso(rint(0, 5)),
  });
}
db.sefaz_dfe_sync_state = [{
  cnpj: "40772534000150",
  last_nsu: rint(100000, 200000),
  max_nsu: rint(200000, 210000),
  last_synced_at: iso(0, 8),
  last_status_reason: "Sincronização concluída",
  last_error: null,
}];

/* ════════════════════════════════════════════════════════════════════════
 *  ML FINANCE / BILLING / SETTLEMENT (modest — keeps Financeiro sub-view alive)
 * ════════════════════════════════════════════════════════════════════════ */
db.ml_finance_consolidated_orders = [];
db.ml_order_finance_summary = [];
db.ml_order_settlement_links = [];
db.ml_billing_invoice_summary = [];
db.mercadolivre_billing_summary_items = [];
db.mercadolivre_billing_period_payments = [];

for (let i = 0; i < 60; i++) {
  const paid = round2(rfloat(80, 600));
  const charges = round2(paid * rfloat(0.12, 0.2));
  db.ml_finance_consolidated_orders.push({
    order_id: rint(2000000000, 2999999999).toString(),
    date_created: iso(rint(0, 30)),
    paid_amount: paid,
    seller_shipping_cost: round2(rfloat(0, 25)),
    legacy_sale_fee_amount: round2(paid * 0.14),
    payment_ids: [uid("paymt")],
    transaction_amount: paid,
    total_paid_amount: paid,
    payment_net_received_amount: round2(paid - charges),
    money_release_date: iso(-rint(1, 14)),
    money_release_status: "pending",
    sale_fee_net: round2(paid * 0.12),
    ml_fee_effective: round2(paid * 0.1),
    mp_fee_effective: round2(paid * 0.02),
    financing_fee_effective: round2(paid * 0.01),
    shipping_fee_effective: round2(rfloat(0, 25)),
    taxes_effective: 0,
    charges_total_effective: charges,
    settlement_net_amount: round2(paid - charges),
    settlement_fee_amount: charges,
    settlement_coupon_amount: 0,
    settlement_source_ids: [uid("setl")],
    settlement_movement_count: 1,
    finance_status: rnd() > 0.4 ? "settled" : "pending",
    coverage_source: "settlement",
    expected_shipping_amount: round2(rfloat(0, 25)),
    expected_fee_floor_amount: round2(paid * 0.1),
  });
}

/* ── done ─────────────────────────────────────────────────────────────── */
export const TABLE_NAMES = Object.keys(db);
