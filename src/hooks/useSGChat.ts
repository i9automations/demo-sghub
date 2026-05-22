import { useState, useCallback, useRef } from "react";

// ── Types ──────────────────────────────────────────────────────

export interface SGChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface PageContext {
  page: "dashboard" | "canais" | "supply" | string;
  dateRange?: { start: string; end: string };
  activeChannel?: string;
  activeView?: string;
}

// ── Constants ──────────────────────────────────────────────────

const SG_FUNCTIONS_URL =
  import.meta.env.VITE_SUPABASE_URL?.replace(/\/$/, "") +
  "/functions/v1/sg-chat";

const SG_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || "";

const MAX_MESSAGES = 50;

// ── SSE stream parser ──────────────────────────────────────────

async function* parseSSE(
  reader: ReadableStreamDefaultReader<Uint8Array>
): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const data = line.slice(6).trim();
      if (data === "[DONE]") return;

      try {
        const parsed = JSON.parse(data);
        // Anthropic SSE: content_block_delta with text delta
        if (
          parsed.type === "content_block_delta" &&
          parsed.delta?.type === "text_delta"
        ) {
          yield parsed.delta.text;
        }
      } catch {
        // skip malformed JSON
      }
    }
  }
}

// ── Hook ───────────────────────────────────────────────────────

export function useSGChat(pageContext: PageContext) {
  const [messages, setMessages] = useState<SGChatMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const sendMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || isStreaming) return;

      // Add user message
      const userMsg: SGChatMessage = { role: "user", content: trimmed };
      const updatedMessages = [...messages, userMsg].slice(-MAX_MESSAGES);
      setMessages(updatedMessages);

      // Prepare assistant placeholder
      setMessages((prev) => [...prev, { role: "assistant", content: "" }]);
      setIsStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const res = await fetch(SG_FUNCTIONS_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${SG_ANON_KEY}`,
            apikey: SG_ANON_KEY,
          },
          body: JSON.stringify({
            messages: updatedMessages,
            pageContext,
          }),
          signal: controller.signal,
        });

        if (!res.ok) {
          const errBody = await res.text();
          throw new Error(`Erro ${res.status}: ${errBody}`);
        }

        const reader = res.body?.getReader();
        if (!reader) throw new Error("No response body");

        for await (const chunk of parseSSE(reader)) {
          setMessages((prev) => {
            const copy = [...prev];
            const last = copy[copy.length - 1];
            if (last?.role === "assistant") {
              copy[copy.length - 1] = {
                ...last,
                content: last.content + chunk,
              };
            }
            return copy;
          });
        }
      } catch (err: any) {
        if (err.name === "AbortError") return;
        // Replace the empty assistant message with error
        setMessages((prev) => {
          const copy = [...prev];
          const last = copy[copy.length - 1];
          if (last?.role === "assistant" && !last.content) {
            copy[copy.length - 1] = {
              ...last,
              content: `Erro ao processar: ${err.message}`,
            };
          }
          return copy;
        });
      } finally {
        setIsStreaming(false);
        abortRef.current = null;
      }
    },
    [messages, isStreaming, pageContext]
  );

  const stopStreaming = useCallback(() => {
    abortRef.current?.abort();
    setIsStreaming(false);
  }, []);

  const clearChat = useCallback(() => {
    abortRef.current?.abort();
    setMessages([]);
    setIsStreaming(false);
  }, []);

  return { messages, sendMessage, isStreaming, stopStreaming, clearChat };
}
