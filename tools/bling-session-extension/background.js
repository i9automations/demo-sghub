const BLING_URL = "https://www.bling.com.br/notas.fiscais.php";
const COOKIE_URL = "https://www.bling.com.br/notas.fiscais.php";
const DEFAULT_AGENT_URL = "http://127.0.0.1:8787";

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getStorage(keys) {
  return chrome.storage.local.get(keys);
}

function setStorage(values) {
  return chrome.storage.local.set(values);
}

function getCookies(details) {
  return chrome.cookies.getAll(details);
}

function buildCookieHeader(cookies) {
  const byName = new Map();
  for (const cookie of cookies) {
    if (!cookie.name || cookie.value === undefined) continue;
    byName.set(cookie.name, cookie.value);
  }
  return [...byName.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

async function resolveAgentConfig() {
  const stored = await getStorage(["agentUrl", "agentToken"]);
  const agentUrl = (stored.agentUrl || DEFAULT_AGENT_URL).replace(/\/$/, "");
  let token = String(stored.agentToken || "").trim();

  if (!token) {
    const response = await fetch(`${agentUrl}/config`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok || !data.token) {
      throw new Error("Agent local nao respondeu o token. Rode npm run bling:agent.");
    }
    token = String(data.token).trim();
    await setStorage({ agentUrl, agentToken: token });
  }

  return { agentUrl, token };
}

async function openBlingTab() {
  const tabs = await chrome.tabs.query({ url: "https://www.bling.com.br/*" });
  const existingTab = tabs.find((tab) => tab.url?.includes("www.bling.com.br"));
  if (existingTab?.id) {
    await chrome.tabs.update(existingTab.id, { active: true, url: BLING_URL });
    if (existingTab.windowId) await chrome.windows.update(existingTab.windowId, { focused: true });
    return;
  }
  await chrome.tabs.create({ url: BLING_URL, active: true });
}

async function readBlingCookie() {
  const cookies = await getCookies({ url: COOKIE_URL });
  const header = buildCookieHeader(cookies);
  if (!header.includes("=") || !/PHPSESSID=|PCSID=|bling_oauth_refresh=/.test(header)) {
    throw new Error("Nao achei sessao do Bling. Faca login no Bling e clique no botao de novo.");
  }
  return header;
}

async function syncSession() {
  const { agentUrl, token } = await resolveAgentConfig();
  const cookie = await readBlingCookie();
  const response = await fetch(`${agentUrl}/bling-session`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-sg-agent-token": token,
    },
    body: JSON.stringify({
      cookie,
      source: "sg-hub-button",
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) {
    throw new Error(data.error || `Agent respondeu ${response.status}`);
  }
  return data;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "SG_HUB_BLING_SESSION_SYNC") return false;

  (async () => {
    if (message.openBling) {
      await openBlingTab();
      await delay(700);
    }
    const result = await syncSession();
    sendResponse({
      ok: true,
      message: result.message || "Sessao Bling atualizada na VPS.",
      output: result.output || "",
      warnings: result.warnings || "",
    });
  })().catch((error) => {
    sendResponse({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  });

  return true;
});
