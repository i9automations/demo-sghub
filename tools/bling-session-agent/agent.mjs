import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";

const HOST = process.env.BLING_SESSION_AGENT_HOST || "127.0.0.1";
const PORT = Number(process.env.BLING_SESSION_AGENT_PORT || 8787);
const REMOTE_HOST = process.env.BLING_SESSION_REMOTE_HOST || "root@187.77.236.157";
const REMOTE_DIR = process.env.BLING_SESSION_REMOTE_DIR || "/opt/sg-sync";
const TOKEN_PATH = path.resolve(process.cwd(), ".bling-session-agent-token");
const MAX_BODY_BYTES = 1024 * 1024;

function loadOrCreateToken() {
  if (process.env.BLING_SESSION_AGENT_TOKEN) {
    return process.env.BLING_SESSION_AGENT_TOKEN.trim();
  }

  if (fs.existsSync(TOKEN_PATH)) {
    return fs.readFileSync(TOKEN_PATH, "utf8").trim();
  }

  const token = crypto.randomBytes(24).toString("base64url");
  fs.writeFileSync(TOKEN_PATH, `${token}\n`, { mode: 0o600 });
  return token;
}

const TOKEN = loadOrCreateToken();

function allowedOrigin(origin = "") {
  return (
    origin.startsWith("chrome-extension://") ||
    origin === "http://127.0.0.1:5173" ||
    origin === "http://localhost:5173"
  );
}

function setCors(req, res) {
  const origin = req.headers.origin || "";
  if (allowedOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Headers", "content-type,x-sg-agent-token");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
}

function sendJson(req, res, status, body) {
  setCors(req, res);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let body = "";

    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      size += Buffer.byteLength(chunk);
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Payload muito grande"));
        req.destroy();
        return;
      }
      body += chunk;
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error("JSON invalido"));
      }
    });
    req.on("error", reject);
  });
}

function authOk(req) {
  const header = String(req.headers["x-sg-agent-token"] || "");
  const left = Buffer.from(header);
  const right = Buffer.from(TOKEN);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function validateCookie(cookie) {
  const text = String(cookie || "").trim();
  if (!text.includes("=") || !text.includes(";")) {
    throw new Error("Cookie do Bling invalido");
  }
  if (!/PHPSESSID=|PCSID=|bling_oauth_refresh=/.test(text)) {
    throw new Error("Cookie nao parece ser do Bling logado");
  }
  return text;
}

function runRemoteUpdate(cookie) {
  return new Promise((resolve, reject) => {
    const remoteCommand = [
      `cd ${REMOTE_DIR}`,
      "npx tsx src/runner.ts bling-web-session --from-stdin=true --retry-failed=true",
    ].join(" && ");
    const child = spawn("ssh", [REMOTE_HOST, remoteCommand], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      reject(new Error(`SSH saiu com codigo ${code}: ${stderr || stdout}`));
    });
    child.stdin.end(cookie);
  });
}

function compactOutput(value) {
  return String(value || "")
    .replace(/BLING_WEB_COOKIE=.*/g, "BLING_WEB_COOKIE=<hidden>")
    .split(/\r?\n/)
    .filter(Boolean)
    .slice(-18)
    .join("\n");
}

const server = http.createServer(async (req, res) => {
  try {
    setCors(req, res);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.url === "/health" && req.method === "GET") {
      sendJson(req, res, 200, { ok: true, service: "sg-bling-session-agent" });
      return;
    }

    if (req.url === "/config" && req.method === "GET") {
      sendJson(req, res, 200, {
        ok: true,
        agentUrl: `http://${HOST}:${PORT}`,
        token: TOKEN,
      });
      return;
    }

    if (req.url !== "/bling-session" || req.method !== "POST") {
      sendJson(req, res, 404, { ok: false, error: "not_found" });
      return;
    }

    if (!authOk(req)) {
      sendJson(req, res, 401, { ok: false, error: "token_invalido" });
      return;
    }

    const body = await readJson(req);
    const cookie = validateCookie(body.cookie);
    console.log(`[bling-session] cookie recebido (${cookie.length} chars), atualizando VPS...`);
    const result = await runRemoteUpdate(cookie);
    sendJson(req, res, 200, {
      ok: true,
      message: "Sessao Bling atualizada na VPS",
      output: compactOutput(result.stdout),
      warnings: compactOutput(result.stderr),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[bling-session] ${message}`);
    sendJson(req, res, 500, { ok: false, error: message });
  }
});

server.listen(PORT, HOST, () => {
  console.log("SG Bling Session Agent");
  console.log(`URL: http://${HOST}:${PORT}`);
  console.log(`Token: ${TOKEN}`);
  console.log("");
  console.log("Cole esse token na extensao Chrome SG Hub Bling Session.");
});
