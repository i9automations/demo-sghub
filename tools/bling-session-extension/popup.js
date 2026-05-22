const BLING_URL = "https://www.bling.com.br/notas.fiscais.php";
const COOKIE_URL = "https://www.bling.com.br/notas.fiscais.php";
const DEFAULT_AGENT_URL = "http://127.0.0.1:8787";

const agentUrlInput = document.querySelector("#agentUrl");
const agentTokenInput = document.querySelector("#agentToken");
const openBlingButton = document.querySelector("#openBling");
const syncSessionButton = document.querySelector("#syncSession");
const statusEl = document.querySelector("#status");

function setStatus(message, tone = "") {
  statusEl.textContent = message;
  statusEl.className = `status ${tone}`.trim();
}

function getStorage(keys) {
  return chrome.storage.local.get(keys);
}

function setStorage(values) {
  return chrome.storage.local.set(values);
}

async function fetchAgentConfig(agentUrl) {
  const response = await fetch(`${agentUrl.replace(/\/$/, "")}/config`);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok || !data.token) {
    throw new Error("Agent local nao respondeu o token.");
  }
  return data;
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

async function loadConfig() {
  const stored = await getStorage(["agentUrl", "agentToken"]);
  const agentUrl = stored.agentUrl || DEFAULT_AGENT_URL;
  let agentToken = stored.agentToken || "";
  agentUrlInput.value = agentUrl;
  agentTokenInput.value = agentToken;

  if (!agentToken) {
    try {
      const config = await fetchAgentConfig(agentUrl);
      agentToken = config.token;
      agentTokenInput.value = agentToken;
      await setStorage({ agentUrl, agentToken });
      setStatus("Agent local conectado. Use o botao do SG Hub ou Atualizar VPS aqui.", "ok");
    } catch {
      setStatus("Rode npm run bling:agent para preencher o token automaticamente.", "warn");
    }
  }
}

async function saveConfig() {
  await setStorage({
    agentUrl: agentUrlInput.value.trim() || DEFAULT_AGENT_URL,
    agentToken: agentTokenInput.value.trim(),
  });
}

async function readBlingCookie() {
  const cookies = await getCookies({ url: COOKIE_URL });
  const header = buildCookieHeader(cookies);
  if (!header.includes("=") || !/PHPSESSID=|PCSID=|bling_oauth_refresh=/.test(header)) {
    throw new Error("Nao achei sessao do Bling. Abra o Bling logado primeiro.");
  }
  return header;
}

async function syncSession() {
  const agentUrl = (agentUrlInput.value || DEFAULT_AGENT_URL).replace(/\/$/, "");
  const token = agentTokenInput.value.trim();
  if (!token) {
    throw new Error("Cole o token mostrado pelo agent local.");
  }

  await saveConfig();
  const cookie = await readBlingCookie();
  const response = await fetch(`${agentUrl}/bling-session`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-sg-agent-token": token,
    },
    body: JSON.stringify({
      cookie,
      source: "sg-hub-bling-session-extension",
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) {
    throw new Error(data.error || `Agent respondeu ${response.status}`);
  }
  return data;
}

openBlingButton.addEventListener("click", async () => {
  await chrome.tabs.create({ url: BLING_URL });
  setStatus("Bling aberto. Faca login e depois clique em Atualizar VPS.", "warn");
});

syncSessionButton.addEventListener("click", async () => {
  syncSessionButton.disabled = true;
  setStatus("Lendo cookies do Bling e atualizando VPS...", "warn");
  try {
    const result = await syncSession();
    setStatus(result.message || "Sessao atualizada.", "ok");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : String(error), "error");
  } finally {
    syncSessionButton.disabled = false;
  }
});

void loadConfig();
