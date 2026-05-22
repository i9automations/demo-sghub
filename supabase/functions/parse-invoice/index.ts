import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { getCorsHeaders } from "../_shared/cors.ts";

const ANTHROPIC_API = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";

const SYSTEM_PROMPT = `You are an invoice/purchase-order parser for a Brazilian e-commerce company.
Given file content (CSV text or a PDF image), extract every line item into a JSON array.

Each item MUST have:
- "sku": string — the product SKU/code/reference exactly as written in the document. Do NOT add prefixes like "SG-" unless the document itself contains that prefix.
- "quantity": number — how many units (default 1 if unclear)
- "total_cost": number — total cost for this line (unit price × quantity). Keep the original currency value as-is. Use 0 if not found.

Rules:
- Return ONLY a valid JSON object: { "items": [...] }
- No markdown fences, no explanation, no extra keys.
- Normalize SKU strings: trim whitespace, uppercase. Do NOT invent or add prefixes.
- If a line has unit price but not total, multiply by quantity.
- If a line has total but not unit price, keep total as-is.
- Ignore header rows, subtotals, tax lines, shipping lines, and summary rows.
- If you cannot find ANY items, return { "items": [] }.
- Numbers: convert to standard floats (e.g. 1.234,56 → 1234.56 or 1,234.56 → 1234.56).`;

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
    const { type, content } = await req.json();

    if (!type || !content) {
      return new Response(
        JSON.stringify({ error: "Missing 'type' and 'content' fields" }),
        { status: 400, headers: { ...cors, "Content-Type": "application/json" } }
      );
    }

    // Build the user message based on file type
    let userContent: any[];

    if (type === "pdf") {
      userContent = [
        {
          type: "document",
          source: {
            type: "base64",
            media_type: "application/pdf",
            data: content,
          },
        },
        {
          type: "text",
          text: "Extract all line items from this invoice/purchase order PDF. Return JSON only.",
        },
      ];
    } else {
      // CSV or text content
      userContent = [
        {
          type: "text",
          text: `Extract all line items from this spreadsheet/CSV data. Return JSON only.\n\n--- FILE CONTENT ---\n${content}`,
        },
      ];
    }

    const res = await fetch(ANTHROPIC_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 4096,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: userContent }],
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error("Anthropic API error:", res.status, errText);
      return new Response(
        JSON.stringify({ error: `AI API error: ${res.status}` }),
        { status: 502, headers: { ...cors, "Content-Type": "application/json" } }
      );
    }

    const body = await res.json();
    const rawText = body.content?.[0]?.text ?? "";

    // Parse the JSON from Claude's response
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      console.error("No JSON found in response:", rawText.slice(0, 500));
      return new Response(
        JSON.stringify({ error: "AI did not return valid JSON", items: [] }),
        { status: 200, headers: { ...cors, "Content-Type": "application/json" } }
      );
    }

    const parsed = JSON.parse(jsonMatch[0]);
    const items = Array.isArray(parsed.items) ? parsed.items : [];

    // Normalize items
    const normalized = items.map((item: any) => ({
      sku: String(item.sku ?? "").trim().toUpperCase(),
      quantity: Math.max(1, Math.round(Number(item.quantity) || 1)),
      total_cost: Math.max(0, Number(item.total_cost) || 0),
    })).filter((item: any) => item.sku);

    console.log(`Parsed ${normalized.length} items from ${type}`);

    return new Response(
      JSON.stringify({ items: normalized }),
      { status: 200, headers: { ...cors, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    console.error("parse-invoice error:", err);
    return new Response(
      JSON.stringify({ error: err.message ?? "Internal error" }),
      { status: 500, headers: { ...cors, "Content-Type": "application/json" } }
    );
  }
});
