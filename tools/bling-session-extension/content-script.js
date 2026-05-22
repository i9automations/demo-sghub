const PAGE_REQUEST = "SG_HUB_BLING_SESSION_SYNC_REQUEST";
const PAGE_RESPONSE = "SG_HUB_BLING_SESSION_SYNC_RESPONSE";

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  const message = event.data;
  if (message?.type !== PAGE_REQUEST || !message.requestId) return;

  chrome.runtime.sendMessage(
    {
      type: "SG_HUB_BLING_SESSION_SYNC",
      openBling: message.openBling !== false,
    },
    (response) => {
      const error = chrome.runtime.lastError;
      window.postMessage(
        {
          type: PAGE_RESPONSE,
          requestId: message.requestId,
          ok: !error && Boolean(response?.ok),
          message: response?.message || "",
          error: error?.message || response?.error || "",
        },
        window.location.origin,
      );
    },
  );
});

window.postMessage({ type: "SG_HUB_BLING_SESSION_BRIDGE_READY" }, window.location.origin);
