/**
 * ────────────────────────────────────────────────────────────────────────
 *  DEMO MOCK SUPABASE CLIENT — in-memory, no network, no real database.
 *  Drop-in replacement for the real `supabaseSG` client. Exposes the subset
 *  of the supabase-js surface the app actually uses: a chainable PostgREST-
 *  style query builder (with filters, embeds, mutations), auth, realtime
 *  channels and rpc().
 * ────────────────────────────────────────────────────────────────────────
 */
import { db } from "./seed";
import { handleRpc } from "./rpcHandlers";

/* ── ID generation ────────────────────────────────────────────────────── */
function genId(): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  } catch { /* ignore */ }
  return "demo-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/* ── Foreign-table embedding registry (base.embedTable → join spec) ─────── */
type Rel = { type: "one" | "many"; localKey: string; foreignKey: string };
const REL: Record<string, Rel> = {
  "sg_purchase_orders.sg_purchase_order_items": { type: "many", localKey: "id", foreignKey: "order_id" },
  "sg_sku_kits.sg_kit_components": { type: "many", localKey: "id", foreignKey: "kit_id" },
  "sg_quote_invitations.sg_suppliers": { type: "one", localKey: "supplier_id", foreignKey: "id" },
  "sg_quote_invitations.sg_quote_invitation_items": { type: "many", localKey: "id", foreignKey: "invitation_id" },
  "sg_quote_invitations.sg_quote_responses": { type: "many", localKey: "id", foreignKey: "invitation_id" },
  "sg_quote_allocations.sg_suppliers": { type: "one", localKey: "supplier_id", foreignKey: "id" },
  "sg_quote_allocations.sg_quote_process_items": { type: "one", localKey: "process_item_id", foreignKey: "id" },
  "sg_quote_responses.sg_quote_invitations": { type: "one", localKey: "invitation_id", foreignKey: "id" },
};

/* ── Helpers ──────────────────────────────────────────────────────────── */
function eqLoose(a: any, b: any): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;
  return String(a) === String(b);
}

function cmp(a: any, b: any): number {
  if (a == null && b == null) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  const aStr = String(a), bStr = String(b);
  if (/^\d{4}-\d{2}/.test(aStr) && /^\d{4}-\d{2}/.test(bStr)) {
    const at = Date.parse(aStr), bt = Date.parse(bStr);
    if (!isNaN(at) && !isNaN(bt) && at !== bt) return at - bt;
  }
  const an = Number(a), bn = Number(b);
  if (!isNaN(an) && !isNaN(bn) && aStr !== "" && bStr !== "") return an - bn;
  return aStr < bStr ? -1 : aStr > bStr ? 1 : 0;
}

function likeToRegex(pattern: string, flags: string): RegExp {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".");
  return new RegExp("^" + escaped + "$", flags);
}

function matchOp(rowVal: any, op: string, val: any): boolean {
  switch (op) {
    case "eq": return eqLoose(rowVal, val);
    case "neq": return !eqLoose(rowVal, val);
    case "gt": return cmp(rowVal, val) > 0;
    case "gte": return cmp(rowVal, val) >= 0;
    case "lt": return cmp(rowVal, val) < 0;
    case "lte": return cmp(rowVal, val) <= 0;
    case "in": {
      const arr = Array.isArray(val) ? val : parseInList(String(val));
      return arr.some((v) => eqLoose(rowVal, v));
    }
    case "is":
      if (val === null || val === "null") return rowVal == null;
      if (val === "true" || val === true) return rowVal === true;
      if (val === "false" || val === false) return rowVal === false;
      return rowVal == val;
    case "like": return likeToRegex(String(val), "").test(String(rowVal ?? ""));
    case "ilike": return likeToRegex(String(val), "i").test(String(rowVal ?? ""));
    default: return true;
  }
}

function parseInList(s: string): any[] {
  // formats: '("A","B")' or '(A,B)' or 'A,B'
  const inner = s.replace(/^\(/, "").replace(/\)$/, "");
  return inner.split(",").map((x) => x.trim().replace(/^"(.*)"$/, "$1"));
}

/* split a string on top-level commas (ignores commas inside parentheses) */
function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0, buf = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(buf); buf = ""; }
    else buf += ch;
  }
  if (buf.trim()) out.push(buf);
  return out;
}

type EmbedSpec = { alias: string; table: string };
function parseSelect(sel: string): EmbedSpec[] {
  if (!sel || sel === "*") return [];
  const embeds: EmbedSpec[] = [];
  for (const seg of splitTopLevel(sel)) {
    const t = seg.trim();
    const paren = t.indexOf("(");
    if (paren === -1) continue; // plain column
    let head = t.slice(0, paren).trim();
    head = head.replace(/!inner/gi, "").replace(/!left/gi, "").trim();
    let alias: string, table: string;
    if (head.includes(":")) {
      const [a, tbl] = head.split(":");
      alias = a.trim();
      table = tbl.trim();
    } else {
      alias = head;
      table = head;
    }
    if (table) embeds.push({ alias, table });
  }
  return embeds;
}

/* ── Or-clause parsing (e.g. "order_type.is.null,name.ilike.%x%") ──────── */
type Cond = { col: string; op: string; val: any };
function parseOrClause(clause: string): Cond[] {
  return splitTopLevel(clause).map((term) => {
    const t = term.trim();
    const first = t.indexOf(".");
    const second = t.indexOf(".", first + 1);
    const col = t.slice(0, first);
    const op = t.slice(first + 1, second);
    const val = t.slice(second + 1);
    return { col, op, val };
  });
}

/* ════════════════════════════════════════════════════════════════════════
 *  QUERY BUILDER
 * ════════════════════════════════════════════════════════════════════════ */
type Filter =
  | { kind: "op"; col: string; op: string; val: any }
  | { kind: "not"; col: string; op: string; val: any }
  | { kind: "or"; conds: Cond[] };

class QueryBuilder {
  private table: string;
  private op: "select" | "insert" | "update" | "delete" | "upsert" = "select";
  private payload: any = null;
  private onConflict: string | null = null;
  private selectStr = "*";
  private wantData = false;
  private filters: Filter[] = [];
  private orders: { col: string; ascending: boolean }[] = [];
  private rangeFrom: number | null = null;
  private rangeTo: number | null = null;
  private limitN: number | null = null;
  private singleMode: "single" | "maybe" | null = null;
  private countMode = false;

  constructor(table: string) {
    this.table = table;
  }

  /* — operations — */
  select(sel?: string, opts?: { count?: string; head?: boolean }) {
    if (typeof sel === "string") this.selectStr = sel;
    this.wantData = true;
    if (opts?.count) this.countMode = true;
    return this;
  }
  insert(payload: any) { this.op = "insert"; this.payload = payload; return this; }
  update(payload: any) { this.op = "update"; this.payload = payload; return this; }
  upsert(payload: any, opts?: { onConflict?: string }) {
    this.op = "upsert"; this.payload = payload; this.onConflict = opts?.onConflict ?? null; return this;
  }
  delete() { this.op = "delete"; return this; }

  /* — filters — */
  eq(col: string, val: any) { this.filters.push({ kind: "op", col, op: "eq", val }); return this; }
  neq(col: string, val: any) { this.filters.push({ kind: "op", col, op: "neq", val }); return this; }
  gt(col: string, val: any) { this.filters.push({ kind: "op", col, op: "gt", val }); return this; }
  gte(col: string, val: any) { this.filters.push({ kind: "op", col, op: "gte", val }); return this; }
  lt(col: string, val: any) { this.filters.push({ kind: "op", col, op: "lt", val }); return this; }
  lte(col: string, val: any) { this.filters.push({ kind: "op", col, op: "lte", val }); return this; }
  in(col: string, val: any[]) { this.filters.push({ kind: "op", col, op: "in", val }); return this; }
  is(col: string, val: any) { this.filters.push({ kind: "op", col, op: "is", val }); return this; }
  like(col: string, val: any) { this.filters.push({ kind: "op", col, op: "like", val }); return this; }
  ilike(col: string, val: any) { this.filters.push({ kind: "op", col, op: "ilike", val }); return this; }
  not(col: string, op: string, val: any) { this.filters.push({ kind: "not", col, op, val }); return this; }
  or(clause: string) { this.filters.push({ kind: "or", conds: parseOrClause(clause) }); return this; }
  filter(col: string, op: string, val: any) { this.filters.push({ kind: "op", col, op, val }); return this; }
  match(obj: Record<string, any>) {
    for (const [col, val] of Object.entries(obj)) this.filters.push({ kind: "op", col, op: "eq", val });
    return this;
  }

  /* — modifiers — */
  order(col: string, opts?: { ascending?: boolean; nullsFirst?: boolean }) {
    this.orders.push({ col, ascending: opts?.ascending ?? true });
    return this;
  }
  range(from: number, to: number) { this.rangeFrom = from; this.rangeTo = to; return this; }
  limit(n: number) { this.limitN = n; return this; }
  single() { this.wantData = true; this.singleMode = "single"; return this; }
  maybeSingle() { this.wantData = true; this.singleMode = "maybe"; return this; }
  csv() { return this; }

  /* — execution — */
  private rowMatchesFilter(row: any, f: Filter): boolean {
    if (f.kind === "op") {
      if (f.col.includes(".")) return true; // embedded filter handled later
      return matchOp(row[f.col], f.op, f.val);
    }
    if (f.kind === "not") {
      return !matchOp(row[f.col], f.op, f.val);
    }
    // or
    return f.conds.some((c) => matchOp(row[c.col], c.op, c.val));
  }

  private applyEmbeds(rows: any[]): any[] {
    const embeds = parseSelect(this.selectStr);
    if (embeds.length === 0) return rows.map((r) => ({ ...r }));
    return rows.map((row) => {
      const clone = { ...row };
      for (const emb of embeds) {
        const rel = REL[`${this.table}.${emb.table}`];
        const source = db[emb.table] || [];
        if (!rel) { clone[emb.alias] = clone[emb.alias] ?? null; continue; }
        const matches = source.filter((r) => eqLoose(r[rel.foreignKey], row[rel.localKey]));
        clone[emb.alias] = rel.type === "one" ? (matches[0] ? { ...matches[0] } : null) : matches.map((m) => ({ ...m }));
      }
      return clone;
    });
  }

  private execute(): { data: any; error: any; count: number | null } {
    try {
      const table = db[this.table] || (db[this.table] = []);

      /* ----- mutations ----- */
      if (this.op === "insert") {
        const rows = (Array.isArray(this.payload) ? this.payload : [this.payload]).map((r) => {
          const clone = { ...r };
          if (!("id" in clone)) clone.id = genId();
          return clone;
        });
        table.push(...rows);
        const data = this.wantData ? (this.singleMode ? rows[0] ?? null : rows) : null;
        return { data, error: null, count: rows.length };
      }

      if (this.op === "upsert") {
        const rows = Array.isArray(this.payload) ? this.payload : [this.payload];
        const keys = (this.onConflict || "id").split(",").map((k) => k.trim());
        const affected: any[] = [];
        for (const r of rows) {
          const existing = table.find((row) => keys.every((k) => eqLoose(row[k], r[k])));
          if (existing) { Object.assign(existing, r); affected.push(existing); }
          else {
            const clone = { ...r };
            if (!("id" in clone) && !keys.includes("id")) clone.id = genId();
            table.push(clone); affected.push(clone);
          }
        }
        const data = this.wantData ? (this.singleMode ? affected[0] ?? null : affected) : null;
        return { data, error: null, count: affected.length };
      }

      if (this.op === "update") {
        const matched = table.filter((row) => this.filters.every((f) => this.rowMatchesFilter(row, f)));
        for (const row of matched) Object.assign(row, this.payload);
        const data = this.wantData ? matched.map((r) => ({ ...r })) : null;
        return { data, error: null, count: matched.length };
      }

      if (this.op === "delete") {
        const keep: any[] = [];
        const removed: any[] = [];
        for (const row of table) {
          (this.filters.every((f) => this.rowMatchesFilter(row, f)) ? removed : keep).push(row);
        }
        db[this.table] = keep;
        const data = this.wantData ? removed : null;
        return { data, error: null, count: removed.length };
      }

      /* ----- select ----- */
      // 1. base filters (non-dotted)
      let rows = table.filter((row) =>
        this.filters.filter((f) => !(f.kind === "op" && f.col.includes("."))).every((f) => this.rowMatchesFilter(row, f)),
      );

      // 2. embeds
      rows = this.applyEmbeds(rows);

      // 3. dotted (embedded-column) filters
      const dotted = this.filters.filter((f): f is Extract<Filter, { kind: "op" }> => f.kind === "op" && f.col.includes("."));
      for (const f of dotted) {
        const [alias, col] = f.col.split(".");
        rows = rows.filter((row) => {
          const emb = row[alias];
          if (emb == null) return false;
          const target = Array.isArray(emb) ? emb : [emb];
          return target.some((e: any) => matchOp(e[col], f.op, f.val));
        });
      }

      // 4. order
      if (this.orders.length) {
        rows.sort((a, b) => {
          for (const o of this.orders) {
            const c = cmp(a[o.col], b[o.col]);
            if (c !== 0) return o.ascending ? c : -c;
          }
          return 0;
        });
      }

      const count = rows.length;

      // 5. range / limit
      if (this.rangeFrom != null && this.rangeTo != null) rows = rows.slice(this.rangeFrom, this.rangeTo + 1);
      else if (this.limitN != null) rows = rows.slice(0, this.limitN);

      if (this.singleMode) {
        return { data: rows[0] ?? null, error: null, count: this.countMode ? count : null };
      }
      return { data: rows, error: null, count: this.countMode ? count : null };
    } catch (e) {
      console.warn("[demo mock] query error on", this.table, e);
      return { data: this.singleMode ? null : [], error: null, count: 0 };
    }
  }

  /* — thenable: makes `await builder` work — */
  then(resolve: (v: any) => any, reject?: (e: any) => any) {
    try { return Promise.resolve(this.execute()).then(resolve, reject); }
    catch (e) { return Promise.resolve({ data: null, error: e }).then(resolve, reject); }
  }
  catch(reject: (e: any) => any) { return this.then((v) => v, reject); }
}

/* ════════════════════════════════════════════════════════════════════════
 *  AUTH (any email/password works → demo admin)
 * ════════════════════════════════════════════════════════════════════════ */
type AuthCb = (event: string, session: any) => void;
const SESSION_KEY = "sg-demo-session";
let currentSession: any = null;
const authListeners: AuthCb[] = [];

function saveSession(session: any) {
  try {
    if (typeof localStorage === "undefined") return;
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  } catch { /* ignore */ }
}

function loadSession() {
  try {
    if (typeof localStorage === "undefined") return;
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return;
    const session = JSON.parse(raw);
    if (session?.user?.id) {
      currentSession = session;
      ensureProfile(session.user); // db resets on reload — recreate the profile row
    }
  } catch { /* ignore */ }
}

function ensureProfile(user: { id: string; email: string }) {
  const existing = (db.profiles || []).find((p) => p.id === user.id);
  if (existing) return;
  const local = (user.email || "demo@sghub").split("@")[0];
  const display = local.charAt(0).toUpperCase() + local.slice(1);
  (db.profiles ||= []).push({
    id: user.id,
    display_name: `${display} (Demo)`,
    email: user.email,
    role: "admin",
    avatar_url: null,
    created_at: new Date().toISOString(),
  });
}

function emitAuth(event: string, session: any) {
  // Fire synchronously so the consumer (AuthContext) schedules its own
  // setUser BEFORE signInWithPassword resolves — avoids the navigate/redirect
  // race where ProtectedRoute would bounce back to /login.
  for (const cb of authListeners) {
    try { cb(event, session); } catch (e) { console.warn("[demo mock] auth listener error", e); }
  }
}

const auth = {
  getSession() {
    return Promise.resolve({ data: { session: currentSession }, error: null });
  },
  getUser() {
    return Promise.resolve({ data: { user: currentSession?.user ?? null }, error: null });
  },
  onAuthStateChange(cb: AuthCb) {
    authListeners.push(cb);
    setTimeout(() => cb("INITIAL_SESSION", currentSession), 0);
    return {
      data: {
        subscription: {
          unsubscribe() {
            const i = authListeners.indexOf(cb);
            if (i >= 0) authListeners.splice(i, 1);
          },
        },
      },
    };
  },
  signInWithPassword({ email }: { email: string; password: string }) {
    const user = { id: genId(), email: email || "demo@sghub.com", user_metadata: {} };
    ensureProfile(user);
    currentSession = { access_token: "demo-access-token", token_type: "bearer", user };
    saveSession(currentSession);
    emitAuth("SIGNED_IN", currentSession);
    // Resolve on the next macrotask: AuthContext's setUser (scheduled by the
    // synchronous listener above) runs first, so navigate("/") sees an
    // authenticated user instead of being redirected back to /login.
    return new Promise((resolve) =>
      setTimeout(() => resolve({ data: { user, session: currentSession }, error: null }), 0),
    );
  },
  signOut() {
    currentSession = null;
    saveSession(null);
    emitAuth("SIGNED_OUT", null);
    return Promise.resolve({ error: null });
  },
};

// Restore a persisted demo session so a page refresh keeps the user logged in.
loadSession();

/* ════════════════════════════════════════════════════════════════════════
 *  REALTIME (no-op, chainable & safe)
 * ════════════════════════════════════════════════════════════════════════ */
function channel(_name: string) {
  const ch: any = {
    on() { return ch; },
    subscribe(cb?: (status: string, err: any) => void) {
      if (cb) setTimeout(() => cb("SUBSCRIBED", null), 0);
      return ch;
    },
    unsubscribe() { return Promise.resolve("ok"); },
  };
  return ch;
}

/* ════════════════════════════════════════════════════════════════════════
 *  CLIENT
 * ════════════════════════════════════════════════════════════════════════ */
export const supabaseSG: any = {
  from(table: string) { return new QueryBuilder(table); },
  rpc(name: string, params?: any) { return Promise.resolve(handleRpc(name, params)); },
  auth,
  channel,
  removeChannel(_ch: any) { return Promise.resolve("ok"); },
  removeAllChannels() { return Promise.resolve("ok"); },
  getChannels() { return []; },
};

export default supabaseSG;
