import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders } from "../_shared/cors.ts";

// ── Config ──────────────────────────────────────────────────────

const ANTHROPIC_API = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const MODEL_SQL = "claude-haiku-4-5-20251001"; // fast + cheap for SQL
// Try multiple answer model IDs (fallback chain)
const ANSWER_MODELS = [
  "claude-sonnet-4-6-20260218",
  "claude-sonnet-4-5-20250929",
  "claude-sonnet-4-20250514",
  "claude-3-5-sonnet-20241022",
  "claude-haiku-4-5-20251001", // fallback to Haiku if no Sonnet available
];

const MAX_SQL_ROWS = 200; // limit rows returned to keep context small
const MAX_SQL_RETRIES = 1; // retry once on SQL error

// ── Schema cache ─────────────────────────────────────────────────
let cachedSchema: string | null = null;
let schemaCachedAt = 0;
const SCHEMA_TTL_MS = 10 * 60 * 1000; // 10 minutes

const BUSINESS_RULES = `
IMPORTANT RULES:
- Line items tables do NOT have date columns. Date columns are ONLY on order tables.
- To filter by date AND SKU, you MUST JOIN orders with line_items:
  * mercadolivre: mercadolivre_orders mo JOIN mercadolivre_order_items moi ON mo.id = moi.order_id — date: mo.date_created, sku: moi.sku
  * nuvemshop: nuvemshop_orders no2 JOIN nuvemshop_order_items noi ON no2.id = noi.order_id — date: no2.nuvemshop_created_at, sku: noi.sku
  * shopee: shopee_orders so JOIN shopee_order_line_items soli ON so.order_sn = soli.order_sn — date: so.create_time, sku: soli.item_sku
  * tiktok: tiktok_orders t JOIN tiktok_order_line_items tli ON t.id = tli.order_id — date: t.paid_time, sku: tli.seller_sku
- When user asks about SKU prefix (e.g. "M-"), use ILIKE 'M-%' on the SKU column of line_items
- For multi-channel SKU queries, use UNION ALL across all channels — each SELECT must include its own JOIN and date filter
- Nuvemshop: filter by nuvemshop_created_at (NOT paid_at) for date ranges
- ML orders: status != 'cancelled' for active orders; revenue = paid_amount
- Shopee: order_status = 'COMPLETED' for completed orders
- TikTok: use paid_time for date filtering; total_amount for revenue
- Gross = Net + Cancelled revenue; Net = active orders revenue only
- ML stock: use MAX(available_quantity) per variation_id, not SUM
- Always use COALESCE for nullable numerics
- Meta Ads: ALWAYS JOIN meta_daily_insights with meta_ad_accounts ON account_id = id to differentiate ad accounts by name. When asked about a specific account (e.g. "Relógios"), filter by meta_ad_accounts.name ILIKE '%Relógios%'
- Google Ads: JOIN google_ads_daily with google_ads_campaigns ON campaign_id = id to get campaign names
- Nuvemshop stores: JOIN nuvemshop_orders with ns_stores ON store_id to get store label
- Limit results to ${MAX_SQL_ROWS} rows max
- Return ONLY valid SQL, no markdown, no explanation, no semicolons at the end
- If user asks about "CMV" or "custo", there's no cost table — say so in a comment
- For current month: use date_trunc('month', now()) as start
`;

async function getDbSchema(): Promise<string> {
  const now = Date.now();
  if (cachedSchema && now - schemaCachedAt < SCHEMA_TTL_MS) {
    return cachedSchema;
  }

  const sb = getSupabase();
  const { data, error } = await sb.rpc("get_db_schema");

  if (error) {
    console.error("Failed to fetch dynamic schema:", error.message);
    // Return cached if available, otherwise throw
    if (cachedSchema) return cachedSchema;
    throw new Error("Cannot fetch database schema: " + error.message);
  }

  cachedSchema = data as string;
  schemaCachedAt = now;
  console.log(`Schema refreshed: ${cachedSchema.length} chars`);
  return cachedSchema;
}

// ── Helpers ──────────────────────────────────────────────────────

function getSupabase() {
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);
}

async function callAnthropic(
  model: string,
  system: string,
  messages: { role: string; content: string }[],
  stream: boolean = false,
  maxTokens: number = 4096
): Promise<Response> {
  return fetch(ANTHROPIC_API, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      system,
      messages,
      stream,
    }),
  });
}

// ── Step 1: Haiku generates SQL ─────────────────────────────────

function cleanSQL(raw: string): string {
  let sql = raw.trim();
  sql = sql.replace(/^```(?:sql)?\s*\n?/i, "").replace(/\n?```\s*$/i, "").trim();
  sql = sql.replace(/;\s*$/, "").trim();
  return sql;
}

async function generateSQL(
  userQuestion: string,
  conversationHistory: { role: string; content: string }[],
  dbSchema: string
): Promise<{ sql: string | null; directAnswer: boolean }> {
  const system = `${dbSchema}

${BUSINESS_RULES}

You are a SQL generator for a Brazilian e-commerce analytics dashboard.
Given the user's question (in Portuguese), generate a PostgreSQL query to fetch the relevant data.

If the question does NOT require data (e.g. greetings, general questions about business concepts),
respond with exactly: NO_SQL_NEEDED

If you need multiple queries, separate them with ---QUERY_SEPARATOR---

Return ONLY the raw SQL or NO_SQL_NEEDED. No markdown fences, no explanations.`;

  const recentContext = conversationHistory.slice(-4);
  const messages = [
    ...recentContext,
    { role: "user", content: userQuestion },
  ];

  const res = await callAnthropic(MODEL_SQL, system, messages, false, 2048);

  if (!res.ok) {
    const err = await res.text();
    console.error("Haiku SQL error:", err);
    throw new Error(`Haiku error ${res.status}: ${err}`);
  }

  const body = await res.json();
  const sqlText = cleanSQL(body.content?.[0]?.text ?? "");

  if (sqlText === "NO_SQL_NEEDED" || !sqlText) {
    return { sql: null, directAnswer: true };
  }

  return { sql: sqlText, directAnswer: false };
}

// ── Step 1b: Retry SQL on error ──────────────────────────────────

async function retrySQLGeneration(
  originalSQL: string,
  errorMessage: string,
  userQuestion: string,
  dbSchema: string
): Promise<string | null> {
  const system = `${dbSchema}

${BUSINESS_RULES}

You are a SQL error fixer. The previous SQL query failed with an error.
Fix the query and return ONLY the corrected SQL. No markdown, no explanation.`;

  const messages = [
    {
      role: "user",
      content: `Original question: ${userQuestion}\n\nFailed SQL:\n${originalSQL}\n\nError: ${errorMessage}\n\nFix the SQL query.`,
    },
  ];

  const res = await callAnthropic(MODEL_SQL, system, messages, false, 2048);
  if (!res.ok) return null;

  const body = await res.json();
  const fixed = cleanSQL(body.content?.[0]?.text ?? "");
  return fixed || null;
}

// ── Step 2: Execute SQL (with retry) ─────────────────────────────

async function executeSingleQuery(
  sb: ReturnType<typeof createClient>,
  sql: string
): Promise<{ data: any[]; error: string | null }> {
  try {
    const { data, error } = await sb.rpc("execute_raw_sql", {
      query_text: sql,
    });

    if (error) {
      return { data: [], error: error.message };
    }

    const rows = Array.isArray(data) ? data : [];
    return { data: rows, error: null };
  } catch (e: any) {
    return { data: [], error: e.message };
  }
}

async function executeQueries(
  sqlText: string,
  userQuestion: string,
  dbSchema: string
): Promise<{ data: any[]; error: string | null; sql: string }[]> {
  const sb = getSupabase();
  const queries = sqlText
    .split("---QUERY_SEPARATOR---")
    .map((q) => q.trim())
    .filter(Boolean);

  const results: { data: any[]; error: string | null; sql: string }[] = [];

  for (const sql of queries) {
    let result = await executeSingleQuery(sb, sql);

    // Retry on error: ask Haiku to fix the SQL
    if (result.error) {
      console.error("SQL failed, retrying:", result.error, "SQL:", sql.slice(0, 200));
      const fixedSQL = await retrySQLGeneration(sql, result.error, userQuestion, dbSchema);

      if (fixedSQL) {
        console.log("Retrying with fixed SQL:", fixedSQL.slice(0, 200));
        result = await executeSingleQuery(sb, fixedSQL);

        if (!result.error) {
          console.log(`Retry OK: ${result.data.length} rows`);
          results.push({ ...result, sql: fixedSQL });
          continue;
        }
      }

      // Both attempts failed
      results.push({ data: [], error: `${result.error} | SQL: ${sql.slice(0, 200)}`, sql });
    } else {
      console.log(`SQL OK: ${result.data.length} rows`);
      results.push({ ...result, sql });
    }
  }

  return results;
}

// ── Step 3: Sonnet interprets + streams answer ──────────────────

function buildAnswerSystem(pageContext: any): string {
  return `Você é o Consultor IA da Saint-Germain, um assistente de dados em tempo real para e-commerce.
Você responde SEMPRE em português brasileiro.

Contexto atual do usuário:
- Página: ${pageContext?.page ?? "dashboard"}
${pageContext?.dateRange ? `- Período: ${pageContext.dateRange.start} a ${pageContext.dateRange.end}` : ""}
${pageContext?.activeChannel ? `- Canal ativo: ${pageContext.activeChannel}` : ""}

Diretrizes:
- Seja direto e objetivo. Use bullet points e tabelas markdown quando útil.
- Formate números brasileiros: R$ 1.234,56 e use separador de milhares com ponto.
- Quando mostrar rankings, use tabelas markdown.
- Se os dados retornados estiverem vazios ou com erro, explique isso de forma clara.
- Nunca invente dados. Se não há dados suficientes, diga isso.
- Pode sugerir perguntas de follow-up relevantes.
- Se o usuário perguntar algo que não precisa de dados (saudação, conceito), responda naturalmente.
- Canais disponíveis: Mercado Livre (ML), Nuvemshop (NS), Shopee, TikTok.
- "CMV" ou "custo" não possuem tabela dedicada — informe o usuário.`;
}

// ── Main Handler ────────────────────────────────────────────────

serve(async (req: Request) => {
  const cors = getCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }

  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: cors });
  }

  if (!ANTHROPIC_KEY) {
    return new Response(
      JSON.stringify({ error: "ANTHROPIC_API_KEY not configured" }),
      { status: 500, headers: { ...cors, "Content-Type": "application/json" } }
    );
  }

  try {
    const { messages, pageContext, debug } = await req.json();
    const lastUserMsg =
      messages?.filter((m: any) => m.role === "user").pop()?.content ?? "";

    if (!lastUserMsg) {
      return new Response(
        JSON.stringify({ error: "No message provided" }),
        { status: 400, headers: { ...cors, "Content-Type": "application/json" } }
      );
    }

    // ── Fetch dynamic schema ──
    const dbSchema = await getDbSchema();

    // ── Step 1: Haiku decides if we need SQL ──
    const conversationHistory = (messages ?? [])
      .slice(-6)
      .map((m: any) => ({ role: m.role, content: m.content }));

    const { sql, directAnswer } = await generateSQL(
      lastUserMsg,
      conversationHistory.slice(0, -1),
      dbSchema
    );

    // Debug mode: return raw SQL and execution results
    if (debug) {
      let debugResults = null;
      if (!directAnswer && sql) {
        debugResults = await executeQueries(sql, lastUserMsg, dbSchema);
      }
      return new Response(
        JSON.stringify({ sql, directAnswer, results: debugResults, schemaChars: dbSchema.length }, null, 2),
        { headers: { ...cors, "Content-Type": "application/json" } }
      );
    }

    // ── Step 2: Execute SQL if needed (with auto-retry) ──
    let dataContext = "";

    if (!directAnswer && sql) {
      const results = await executeQueries(sql, lastUserMsg, dbSchema);

      for (let i = 0; i < results.length; i++) {
        const r = results[i];
        if (r.error) {
          dataContext += `\n[Query ${i + 1} ERROR]: ${r.error}\n`;
        } else if (r.data.length === 0) {
          dataContext += `\n[Query ${i + 1}]: Nenhum resultado encontrado.\n`;
        } else {
          dataContext += `\n[Query ${i + 1} — ${r.data.length} rows]:\n${JSON.stringify(r.data, null, 2)}\n`;
        }
      }

      console.log("Generated SQL:", sql);
    }

    // ── Step 3: Sonnet streams the final answer ──
    const answerSystem = buildAnswerSystem(pageContext);

    const answerMessages = [
      ...conversationHistory.slice(0, -1),
    ];

    if (dataContext) {
      // Inject data context as a system-like user message before the final question
      answerMessages.push({
        role: "user",
        content: lastUserMsg,
      });
      answerMessages.push({
        role: "assistant",
        content: `Vou analisar os dados do banco. Executei as seguintes consultas:\n\n\`\`\`sql\n${sql}\n\`\`\`\n\nResultados:\n${dataContext}`,
      });
      answerMessages.push({
        role: "user",
        content:
          "Com base nesses dados, responda minha pergunta original de forma clara e objetiva. Não mostre o SQL, apenas interprete os resultados.",
      });
    } else {
      answerMessages.push({
        role: "user",
        content: lastUserMsg,
      });
    }

    // Try Sonnet models with fallback
    let streamRes: Response | null = null;
    let lastErr = "";
    for (const model of ANSWER_MODELS) {
      const res = await callAnthropic(model, answerSystem, answerMessages, true);
      if (res.ok) {
        streamRes = res;
        console.log("Using model:", model);
        break;
      }
      lastErr = await res.text();
      console.error(`Model ${model} failed:`, lastErr);
    }

    if (!streamRes) {
      throw new Error(`All Sonnet models failed. Last error: ${lastErr}`);
    }

    // Forward the SSE stream directly to the client
    return new Response(streamRes.body, {
      headers: {
        ...cors,
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (err: any) {
    console.error("sg-chat error:", err);
    return new Response(
      JSON.stringify({ error: err.message ?? "Internal error" }),
      { status: 500, headers: { ...cors, "Content-Type": "application/json" } }
    );
  }
});
