import { useState, useRef, useEffect, type KeyboardEvent } from "react";
import { useLocation } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { MessageSquareText, X, Trash2, Send, Square, Sparkles } from "lucide-react";
import { useSGChat, type PageContext } from "@/hooks/useSGChat";

// ── Markdown-lite renderer ─────────────────────────────────────
// Handles **bold**, `code`, tables, and line breaks — no dependency needed

function renderMarkdown(text: string) {
  const lines = text.split("\n");
  const elements: React.ReactNode[] = [];
  let tableRows: string[][] = [];
  let inTable = false;

  function flushTable(key: string) {
    if (tableRows.length === 0) return;
    const header = tableRows[0];
    const body = tableRows.slice(2); // skip separator row
    elements.push(
      <div key={key} className="overflow-x-auto my-2">
        <table className="text-xs border-collapse w-full">
          <thead>
            <tr>
              {header.map((cell, i) => (
                <th
                  key={i}
                  className="border border-white/10 px-2 py-1 text-left font-semibold text-white/70 bg-white/5"
                >
                  {cell.trim()}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((row, ri) => (
              <tr key={ri}>
                {row.map((cell, ci) => (
                  <td
                    key={ci}
                    className="border border-white/10 px-2 py-1 text-white/60"
                  >
                    {cell.trim()}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
    tableRows = [];
    inTable = false;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isTableLine = line.trim().startsWith("|") && line.trim().endsWith("|");

    if (isTableLine) {
      inTable = true;
      const cells = line
        .split("|")
        .slice(1, -1);
      // Skip separator rows (|---|---|)
      if (cells.every((c) => /^[\s-:]+$/.test(c))) {
        tableRows.push(cells);
        continue;
      }
      tableRows.push(cells);
      continue;
    }

    if (inTable) flushTable(`table-${i}`);

    // Headings
    if (line.startsWith("### ")) {
      elements.push(
        <p key={i} className="font-semibold text-white/80 mt-3 mb-1 text-xs">
          {line.slice(4)}
        </p>
      );
      continue;
    }
    if (line.startsWith("## ")) {
      elements.push(
        <p key={i} className="font-bold text-white/90 mt-3 mb-1 text-sm">
          {line.slice(3)}
        </p>
      );
      continue;
    }

    // Empty line
    if (!line.trim()) {
      elements.push(<br key={i} />);
      continue;
    }

    // Inline formatting
    elements.push(
      <p key={i} className="text-xs text-white/70 leading-relaxed">
        {line.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, j) => {
          if (part.startsWith("**") && part.endsWith("**"))
            return (
              <strong key={j} className="font-semibold text-white/90">
                {part.slice(2, -2)}
              </strong>
            );
          if (part.startsWith("`") && part.endsWith("`"))
            return (
              <code
                key={j}
                className="px-1 py-0.5 rounded bg-white/10 text-[11px] font-mono text-white/80"
              >
                {part.slice(1, -1)}
              </code>
            );
          return part;
        })}
      </p>
    );
  }

  if (inTable) flushTable("table-end");

  return elements;
}

// ── Derive page context from route ─────────────────────────────

function usePageContext(): PageContext {
  const location = useLocation();
  const path = location.pathname;

  if (path.includes("/canais")) return { page: "canais" };
  if (path.includes("/supply")) return { page: "supply" };
  return { page: "dashboard" };
}

// ── Component ──────────────────────────────────────────────────

export default function SGChatPanel() {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const pageContext = usePageContext();
  const { messages, sendMessage, isStreaming, stopStreaming, clearChat } =
    useSGChat(pageContext);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  // Focus input when panel opens
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 200);
    }
  }, [isOpen]);

  function handleSend() {
    if (!input.trim() || isStreaming) return;
    sendMessage(input);
    setInput("");
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  return (
    <>
      {/* Floating button */}
      <AnimatePresence>
        {!isOpen && (
          <motion.button
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0, opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={() => setIsOpen(true)}
            className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-full px-4 py-3
                       bg-gradient-to-r from-purple-600/90 to-blue-600/90 text-white shadow-lg shadow-purple-900/30
                       hover:shadow-purple-800/40 hover:brightness-110 transition-all
                       lg:bottom-6 lg:right-6 bottom-20 right-4"
            title="Consultor IA"
          >
            <Sparkles className="h-4 w-4" />
            <span className="text-xs font-semibold hidden sm:inline">
              Consultor IA
            </span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* Chat drawer */}
      <AnimatePresence>
        {isOpen && (
          <>
            {/* Backdrop on mobile */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-40 bg-black/40 lg:hidden"
              onClick={() => setIsOpen(false)}
            />

            {/* Panel */}
            <motion.div
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="fixed top-0 right-0 z-50 h-full w-full sm:w-[420px] flex flex-col
                         bg-[#0d0d0d] border-l border-white/10 shadow-2xl"
            >
              {/* Header */}
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 shrink-0">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 rounded-lg bg-gradient-to-br from-purple-500/20 to-blue-500/20">
                    <MessageSquareText className="h-4 w-4 text-purple-400" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-white/90">
                      Consultor IA
                    </h2>
                    <p className="text-[10px] text-white/40">
                      Saint-Germain · Dados em tempo real
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {messages.length > 0 && (
                    <button
                      onClick={clearChat}
                      className="p-1.5 rounded-lg hover:bg-white/5 text-white/40 hover:text-white/60 transition-colors"
                      title="Limpar conversa"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    onClick={() => setIsOpen(false)}
                    className="p-1.5 rounded-lg hover:bg-white/5 text-white/40 hover:text-white/60 transition-colors"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Messages area */}
              <div
                ref={scrollRef}
                className="flex-1 overflow-y-auto sg-scroll px-4 py-4 space-y-4"
              >
                {messages.length === 0 && (
                  <div className="flex flex-col items-center justify-center h-full text-center px-6 gap-4">
                    <div className="p-3 rounded-2xl bg-gradient-to-br from-purple-500/10 to-blue-500/10">
                      <Sparkles className="h-8 w-8 text-purple-400/60" />
                    </div>
                    <div>
                      <p className="text-sm font-medium text-white/60 mb-1">
                        Consultor de Dados
                      </p>
                      <p className="text-xs text-white/35 leading-relaxed">
                        Pergunte sobre vendas, estoque, CMV, sazonalidade,
                        investimento em ads ou qualquer metrica do SG Hub.
                      </p>
                    </div>
                    <div className="space-y-2 w-full max-w-[280px]">
                      {[
                        "Quais SKUs estao sem CMV?",
                        "Compare os canais este mes",
                        "Qual SKU mais vendeu?",
                      ].map((suggestion) => (
                        <button
                          key={suggestion}
                          onClick={() => {
                            setInput(suggestion);
                            setTimeout(() => inputRef.current?.focus(), 50);
                          }}
                          className="w-full text-left text-xs px-3 py-2 rounded-lg border border-white/8
                                     text-white/50 hover:text-white/70 hover:bg-white/5 hover:border-white/15
                                     transition-all"
                        >
                          {suggestion}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((msg, i) => (
                  <div
                    key={i}
                    className={`flex ${
                      msg.role === "user" ? "justify-end" : "justify-start"
                    }`}
                  >
                    <div
                      className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 ${
                        msg.role === "user"
                          ? "bg-purple-600/20 text-white/85 rounded-br-md"
                          : "bg-white/5 text-white/70 rounded-bl-md"
                      }`}
                    >
                      {msg.role === "user" ? (
                        <p className="text-xs leading-relaxed whitespace-pre-wrap">
                          {msg.content}
                        </p>
                      ) : msg.content ? (
                        <div className="space-y-0.5">
                          {renderMarkdown(msg.content)}
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 py-1">
                          <span className="h-1.5 w-1.5 rounded-full bg-purple-400/60 animate-pulse" />
                          <span
                            className="h-1.5 w-1.5 rounded-full bg-purple-400/40 animate-pulse"
                            style={{ animationDelay: "0.2s" }}
                          />
                          <span
                            className="h-1.5 w-1.5 rounded-full bg-purple-400/20 animate-pulse"
                            style={{ animationDelay: "0.4s" }}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Input area */}
              <div className="shrink-0 border-t border-white/10 px-4 py-3">
                <div className="flex items-end gap-2">
                  <textarea
                    ref={inputRef}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder="Pergunte sobre seus dados..."
                    rows={1}
                    className="flex-1 resize-none bg-white/5 border border-white/10 rounded-xl px-3 py-2.5
                               text-xs text-white/80 placeholder-white/30
                               focus:outline-none focus:border-purple-500/40 focus:ring-1 focus:ring-purple-500/20
                               transition-colors max-h-[100px]"
                    onInput={(e) => {
                      const el = e.currentTarget;
                      el.style.height = "auto";
                      el.style.height = Math.min(el.scrollHeight, 100) + "px";
                    }}
                  />
                  {isStreaming ? (
                    <button
                      onClick={stopStreaming}
                      className="shrink-0 p-2.5 rounded-xl bg-red-500/20 text-red-400
                                 hover:bg-red-500/30 transition-colors"
                      title="Parar"
                    >
                      <Square className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <button
                      onClick={handleSend}
                      disabled={!input.trim()}
                      className="shrink-0 p-2.5 rounded-xl bg-purple-600/20 text-purple-400
                                 hover:bg-purple-600/30 transition-colors
                                 disabled:opacity-30 disabled:cursor-not-allowed"
                      title="Enviar"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
