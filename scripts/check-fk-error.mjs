import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
const env = Object.fromEntries(readFileSync(".env","utf8").split(/\r?\n/).filter(l=>l && !l.startsWith("#") && l.includes("=")).map(l=>{const i=l.indexOf("="); return [l.slice(0,i).trim(), l.slice(i+1).trim().replace(/^['"]|['"]$/g,"")];}));
const sb = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY);

const caseKey = "ml:2000016268372740:cancelled";

const { data: view } = await sb.from("fiscal_cancellation_audited_orders")
  .select("case_key, decision_status, event_at, return_invoice_id, return_invoice_status, marketplace, original_invoice_number")
  .eq("case_key", caseKey).maybeSingle();
console.log("=== view row ===");
console.log(view);

const { data: audit } = await sb.from("fiscal_cancellation_audits")
  .select("case_key, decision_status, return_invoice_id, last_checked_at")
  .eq("case_key", caseKey).maybeSingle();
console.log("\n=== audit row ===");
console.log(audit ?? "(absent)");

const { data: requests } = await sb.from("fiscal_action_requests")
  .select("id, action, status, error_message, created_at")
  .eq("case_key", caseKey)
  .order("created_at", { ascending: false }).limit(5);
console.log("\n=== requests ===");
console.log(requests);
