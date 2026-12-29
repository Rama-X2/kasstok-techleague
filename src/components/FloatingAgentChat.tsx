"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Bot,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Loader2,
  MessageSquare,
  Printer,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import {
  AgentRunRecord,
  GeneratedReport,
  KasStokDatabase,
  PendingApproval,
  StoreProfile,
} from "@/types/kasstok";
import {
  downloadBusinessReportCsv,
  openPrintableBusinessReport,
} from "@/lib/report-export";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  run?: AgentRunRecord;
  triggeredApprovals?: PendingApproval[];
  generatedReports?: GeneratedReport[];
}

interface FloatingAgentChatProps {
  store: StoreProfile;
  geminiConfigured: boolean;
  geminiModel: string;
  pendingApprovalsCount: number;
  onAgentResponse: (
    updatedDb: KasStokDatabase,
    run: AgentRunRecord,
    newApprovals: PendingApproval[]
  ) => void;
  onJumpToApprovals: () => void;
}

const STARTER_CHIPS = [
  "Berapa orang yang sudah melakukan order?",
  "Buatkan dokumen laporan penjualan & stok",
  "Audit stok kritis & siapkan PO aman kas",
  "Buatkan dokumen laporan pemesanan (PO)",
];

function renderChatInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={idx}
          className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-blue-700"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function ChatMarkdownBody({ content }: { content: string }) {
  const lines = content.split("\n");
  const blocks: React.ReactNode[] = [];
  let numberedBuffer: Array<{ num: string; text: string }> = [];
  let bulletBuffer: string[] = [];

  const flushNumbered = (key: string) => {
    if (numberedBuffer.length === 0) return;
    blocks.push(
      <div key={key} className="my-2.5 space-y-2">
        {numberedBuffer.map((item, idx) => (
          <div
            key={idx}
            className="flex items-start gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/90 px-3 py-2 text-[12.5px] leading-relaxed text-slate-700"
          >
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-blue-600/10 text-[11px] font-bold text-blue-700 tabular-nums">
              {item.num}
            </span>
            <span className="min-w-0 flex-1">{renderChatInline(item.text)}</span>
          </div>
        ))}
      </div>
    );
    numberedBuffer = [];
  };

  const flushBullets = (key: string) => {
    if (bulletBuffer.length === 0) return;
    blocks.push(
      <ul
        key={key}
        className="my-2 space-y-1.5 rounded-xl border border-slate-200/70 bg-slate-50/70 px-3 py-2 text-[12.5px] leading-relaxed text-slate-700"
      >
        {bulletBuffer.map((item, idx) => (
          <li key={idx} className="flex items-start gap-2">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-500" />
            <span className="min-w-0 flex-1">{renderChatInline(item)}</span>
          </li>
        ))}
      </ul>
    );
    bulletBuffer = [];
  };

  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line) {
      flushNumbered(`num-empty-${i}`);
      flushBullets(`bul-empty-${i}`);
      return;
    }

    const numMatch = line.match(/^(\d+)\.\s+(.+)$/);
    if (numMatch) {
      flushBullets(`bul-before-num-${i}`);
      numberedBuffer.push({ num: numMatch[1], text: numMatch[2].trim() });
      return;
    }

    if (
      line.startsWith("- ") ||
      line.startsWith("* ") ||
      line.startsWith("• ")
    ) {
      flushNumbered(`num-before-bul-${i}`);
      bulletBuffer.push(line.slice(2).trim());
      return;
    }

    flushNumbered(`num-before-p-${i}`);
    flushBullets(`bul-before-p-${i}`);

    if (line.startsWith("### ") || line.startsWith("## ")) {
      blocks.push(
        <div
          key={`h-${i}`}
          className="mt-3 mb-1.5 border-b border-slate-100 pb-1 text-[11px] font-bold uppercase tracking-wider text-blue-700 first:mt-0"
        >
          {line.replace(/^#{2,3}\s+/, "")}
        </div>
      );
      return;
    }

    if (line.length <= 72 && line.endsWith(":")) {
      blocks.push(
        <div
          key={`lead-${i}`}
          className="mt-2.5 mb-1 text-[12px] font-bold text-slate-900 first:mt-0"
        >
          {renderChatInline(line)}
        </div>
      );
      return;
    }

    blocks.push(
      <p
        key={`p-${i}`}
        className="my-1.5 text-[12.5px] leading-relaxed text-slate-700 first:mt-0 last:mb-0"
      >
        {renderChatInline(line)}
      </p>
    );
  });

  flushNumbered("num-end");
  flushBullets("bul-end");

  return <div className="tabular-nums">{blocks}</div>;
}

export function FloatingAgentChat({
  store,
  geminiConfigured,
  geminiModel,
  pendingApprovalsCount,
  onAgentResponse,
  onJumpToApprovals,
}: FloatingAgentChatProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [lastInteractionId, setLastInteractionId] = useState<string | undefined>(
    undefined
  );
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>(
    {}
  );
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome-msg",
      role: "assistant",
      timestamp: new Date().toISOString(),
      content:
        "Halo! Saya **KasStok AI**. Anda bisa menanyakan jumlah pembeli/order, kondisi kas, stok gudang, atau meminta saya menyusun **Dokumen Laporan PDF & CSV** (penjualan, stok, pemesanan PO) serta draf pengadaan.\n\nSeluruh aksi penting tetap berhenti di Gerbang Persetujuan (HITL) sebelum dijalankan.",
    },
  ]);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isOpen, isSending]);

  const sendMessage = async (textOverride?: string) => {
    const prompt = (textOverride ?? input).trim();
    if (!prompt || isSending) return;

    const userMsg: ChatMessage = {
      id: `USR-${Date.now()}`,
      role: "user",
      content: prompt,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsSending(true);

    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          previousInteractionId: lastInteractionId,
        }),
      });
      const rawText = await res.text();
      let data: {
        error?: string;
        run?: AgentRunRecord;
        newApprovals?: PendingApproval[];
        generatedReports?: GeneratedReport[];
        db?: KasStokDatabase;
      };
      try {
        data = JSON.parse(rawText);
      } catch {
        throw new Error(
          res.status === 504
            ? "Server membutuhkan waktu terlalu lama merespons (HTTP 504). Silakan kirim ulang pesan Anda."
            : `Respons server tidak valid (HTTP ${res.status}). Silakan coba lagi.`
        );
      }
      if (!res.ok || !data.run || !data.db) {
        throw new Error(data.error || "Gagal menghubungi agen AI.");
      }

      const run = data.run;
      const newApprovals = data.newApprovals || [];
      const generatedReports = data.generatedReports || [];
      if (run.interactionId) {
        setLastInteractionId(run.interactionId);
      }
      onAgentResponse(data.db, run, newApprovals);

      setMessages((prev) => [
        ...prev,
        {
          id: `AI-${Date.now()}`,
          role: "assistant",
          content: run.finalReply,
          timestamp: run.createdAt,
          run,
          triggeredApprovals: newApprovals,
          generatedReports,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `ERR-${Date.now()}`,
          role: "assistant",
          content: `Terjadi kendala saat menghubungi agen: ${
            err instanceof Error ? err.message : "Silakan coba lagi."
          }`,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const resetChat = () => {
    setLastInteractionId(undefined);
    setMessages([
      {
        id: `welcome-${Date.now()}`,
        role: "assistant",
        timestamp: new Date().toISOString(),
        content:
          "Sesi percakapan baru dimulai. Silakan tanyakan jumlah order, kondisi kas, stok gudang, atau minta saya membuatkan dokumen laporan PDF & CSV.",
      },
    ]);
  };

  return (
    <>
      {/* Floating Trigger Button (Bottom-Right) */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label="Buka Asisten KasStok AI"
          className="fixed right-4 bottom-4 z-40 flex items-center gap-2.5 rounded-full bg-blue-600 px-4 py-3 text-xs font-bold text-white shadow-lg shadow-blue-900/25 ring-2 ring-white/80 transition hover:bg-blue-700 active:scale-95 sm:right-6 sm:bottom-6"
        >
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-300 opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
          </span>
          <MessageSquare className="h-4 w-4" />
          <span>Tanya KasStok AI</span>
          {pendingApprovalsCount > 0 && (
            <span className="rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-950 tabular-nums">
              {pendingApprovalsCount}
            </span>
          )}
        </button>
      )}

      {/* Floating Chat Popup Window */}
      {isOpen && (
        <div className="fixed inset-x-2.5 bottom-2.5 z-50 flex h-[80vh] max-h-[630px] flex-col overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-2xl shadow-slate-900/25 sm:inset-x-auto sm:right-6 sm:bottom-6 sm:h-[610px] sm:w-[440px]">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-4 py-3.5 text-white">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-600 shadow-xs">
                <Bot className="h-4 w-4 text-white" />
              </div>
              <div>
                <div className="flex items-center gap-2 text-xs font-bold">
                  <span>KasStok AI</span>
                  <span className="rounded-md bg-blue-500/25 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-blue-200">
                    {geminiConfigured ? geminiModel : "Mode Lokal"}
                  </span>
                </div>
                <p className="mt-0.5 text-[10.5px] text-slate-300">
                  12 Tools Database, Order, Laporan PDF &amp; HITL
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={resetChat}
                title="Mulai percakapan baru"
                className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Tutup popup chat"
                className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Messages Body */}
          <div className="flex-1 space-y-4 overflow-y-auto bg-slate-100/80 p-4">
            {messages.map((msg) => {
              const toolCalls =
                msg.run?.steps.filter((s) => s.type === "TOOL_CALL") ?? [];
              const traceOpen = Boolean(expandedTraces[msg.id]);
              const timeStr = new Date(msg.timestamp).toLocaleTimeString(
                "id-ID",
                { hour: "2-digit", minute: "2-digit" }
              );

              if (msg.role === "user") {
                return (
                  <div key={msg.id} className="flex flex-col items-end">
                    <div className="mb-1 px-1 text-[10px] font-medium text-slate-400">
                      Anda &bull; {timeStr}
                    </div>
                    <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-blue-600 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-white shadow-xs">
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                    </div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="flex flex-col items-start">
                  <div className="mb-1.5 flex items-center gap-1.5 px-0.5 text-[10.5px] font-semibold text-slate-500">
                    <span className="flex h-4 w-4 items-center justify-center rounded-md bg-blue-100 text-blue-700">
                      <Bot className="h-2.5 w-2.5" />
                    </span>
                    <span>KasStok AI</span>
                    <span className="font-normal text-slate-400">
                      &bull; {timeStr}
                    </span>
                  </div>

                  <div className="w-full rounded-2xl rounded-tl-sm border border-slate-200 bg-white px-4 py-3.5 shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
                    <ChatMarkdownBody content={msg.content} />

                    {/* Embedded Downloadable Report Documents (PDF & CSV) */}
                    {msg.generatedReports && msg.generatedReports.length > 0 && (
                      <div className="mt-3 space-y-2 border-t border-slate-100 pt-2.5">
                        {msg.generatedReports.map((rep) => (
                          <div
                            key={rep.id}
                            className="rounded-xl border border-blue-200 bg-blue-50/70 p-2.5"
                          >
                            <div className="flex items-start gap-2">
                              <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
                                <FileText className="h-3.5 w-3.5" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="text-[11.5px] font-bold leading-snug text-slate-900">
                                  {rep.title}
                                </div>
                                <div className="mt-0.5 text-[10.5px] text-slate-600">
                                  {rep.rows.length} baris &bull; Siap cetak PDF
                                  &amp; CSV
                                </div>
                              </div>
                            </div>
                            <div className="mt-2 grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  openPrintableBusinessReport(rep, store)
                                }
                                className="inline-flex items-center justify-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-blue-700"
                              >
                                <Printer className="h-3 w-3" />
                                Cetak PDF
                              </button>
                              <button
                                type="button"
                                onClick={() => downloadBusinessReportCsv(rep)}
                                className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50"
                              >
                                <Download className="h-3 w-3" />
                                Unduh CSV
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Collapsible Tool Calling Execution Badge */}
                    {toolCalls.length > 0 && (
                      <div className="mt-3 border-t border-slate-100 pt-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTraces((prev) => ({
                              ...prev,
                              [msg.id]: !prev[msg.id],
                            }))
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 transition hover:bg-blue-100"
                        >
                          <Wrench className="h-3 w-3" />
                          <span>
                            {toolCalls.length} Tool Database Dieksekusi
                          </span>
                          {traceOpen ? (
                            <ChevronDown className="h-3 w-3" />
                          ) : (
                            <ChevronRight className="h-3 w-3" />
                          )}
                        </button>

                        {traceOpen && (
                          <div className="mt-2 space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-2.5 font-mono text-[10.5px] text-slate-600">
                            {toolCalls.map((tc) => (
                              <div
                                key={tc.id}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="truncate font-semibold text-slate-800">
                                  {tc.toolName}()
                                </span>
                                <span
                                  className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-bold ${
                                    tc.toolCategory === "CRITICAL_WRITE"
                                      ? "bg-amber-100 text-amber-800"
                                      : "bg-blue-100 text-blue-800"
                                  }`}
                                >
                                  {tc.toolCategory === "CRITICAL_WRITE"
                                    ? "HITL"
                                    : "DB"}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Embedded HITL Approval Jump Card */}
                    {msg.triggeredApprovals &&
                      msg.triggeredApprovals.length > 0 && (
                        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/90 p-3">
                          <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-900">
                            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                            <span>
                              {msg.triggeredApprovals.length} Aksi Menunggu
                              Otorisasi (HITL)
                            </span>
                          </div>
                          <p className="mt-1 text-[11.5px] leading-snug text-amber-900/90">
                            {msg.triggeredApprovals[0].title}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              onJumpToApprovals();
                              setIsOpen(false);
                            }}
                            className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2 text-[11.5px] font-bold text-white transition hover:bg-amber-700"
                          >
                            <span>Tinjau &amp; Setujui di Gerbang HITL</span>
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                  </div>
                </div>
              );
            })}

            {isSending && (
              <div className="flex flex-col items-start">
                <div className="flex items-center gap-2.5 rounded-2xl rounded-tl-sm border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 shadow-xs">
                  <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                  <span>Agen sedang memanggil database &amp; tools...</span>
                </div>
              </div>
            )}

            {/* Quick Starter Chips */}
            {messages.length <= 2 && !isSending && (
              <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
                <div className="mb-2 flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wide text-slate-400">
                  <Sparkles className="h-3 w-3 text-blue-500" />
                  <span>Coba Tanya atau Perintahkan</span>
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  {STARTER_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => sendMessage(chip)}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-[11.5px] font-medium text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800"
                    >
                      <span>{chip}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div ref={scrollEndRef} />
          </div>

          {/* Input Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="border-t border-slate-200 bg-white p-3"
          >
            <div className="flex items-end gap-2">
              <textarea
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    sendMessage();
                  }
                }}
                placeholder="Tanya order, stok, PO, atau minta dokumen laporan..."
                className="max-h-24 flex-1 resize-none rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={isSending || !input.trim()}
                aria-label="Kirim pesan ke KasStok AI"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-40"
              >
                {isSending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
