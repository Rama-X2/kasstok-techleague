"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Bot,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  FileText,
  History,
  Loader2,
  Plus,
  Printer,
  Send,
  ShieldAlert,
  Wrench,
  X,
} from "lucide-react";
import {
  AgentIntent,
  AgentRunRecord,
  GeneratedReport,
  PendingApproval,
  StoreProfile,
} from "@/types/kasstok";
import {
  downloadBusinessReportOffice,
  openPrintableBusinessReport,
} from "@/lib/report-export";
import { formatJakartaTime } from "@/lib/validation";

function describeChatApprovalStatus(status: PendingApproval["status"]): {
  label: string;
  cls: string;
} {
  switch (status) {
    case "PENDING":
      return {
        label: "Menunggu persetujuan",
        cls: "border-amber-300 bg-amber-50 text-[#92400E]",
      };
    case "APPROVED":
      return {
        label: "Disetujui",
        cls: "border-emerald-300 bg-emerald-50 text-[#047857]",
      };
    case "EDITED_AND_APPROVED":
      return {
        label: "Disetujui dengan edit",
        cls: "border-emerald-300 bg-emerald-50 text-[#047857]",
      };
    case "SUPERSEDED":
      return {
        label: "Digantikan revisi",
        cls: "border-blue-200 bg-[#EFF6FF] text-[#1D4ED8]",
      };
    case "REJECTED":
      return {
        label: "Ditolak",
        cls: "border-rose-300 bg-rose-50 text-[#B91C1C]",
      };
    case "STALE":
      return {
        label: "Kedaluwarsa",
        cls: "border-slate-300 bg-slate-100 text-[#475569]",
      };
    case "CANCELLED":
      return {
        label: "Dibatalkan",
        cls: "border-slate-300 bg-slate-100 text-[#475569]",
      };
  }
}

interface LocalChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  run?: AgentRunRecord;
  triggeredApprovals?: PendingApproval[];
  generatedReports?: GeneratedReport[];
}

interface FloatingAgentChatProps {
  isOpen: boolean;
  onClose: () => void;
  returnFocusRef?: React.RefObject<HTMLButtonElement | null>;
  store: StoreProfile;
  agentRuns: AgentRunRecord[];
  pendingApprovals: PendingApproval[];
  generatedReports: GeneratedReport[];
  activeRunId?: string | null;
  geminiConfigured: boolean;
  geminiModel: string;
  isBusy: boolean;
  sessionGeneration: number;
  onSelectRun: (run: AgentRunRecord) => void;
  onSendPrompt: (
    prompt: string,
    options?: { intent?: AgentIntent; startNewThread?: boolean }
  ) => Promise<{ ok: boolean; error?: string }>;
  onJumpToApprovals: () => void;
}

const STARTER_CHIPS: Array<{ label: string; intent: AgentIntent }> = [
  { label: "Berapa orang yang sudah melakukan order?", intent: "CUSTOMERS" },
  {
    label: "Buatkan dokumen laporan penjualan dan stok (PDF/Excel/Word)",
    intent: "REPORT",
  },
  { label: "Audit stok menipis & siapkan PO aman kas", intent: "RESTOCK" },
  { label: "Cairkan stok mengendap dengan promo aman HPP", intent: "DISCOUNT" },
];

function summarizePromptForChat(prompt: string): string {
  if (prompt.includes("```csv")) {
    const firstLine =
      prompt.split("\n")[0]?.trim() || "Analisis berkas rekap harian";
    return `${firstLine.replace(/:$/, "")} [Data rekap terlampir]`;
  }
  return prompt;
}

function renderChatInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={idx} className="font-semibold text-[#0F172A]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={idx}
          className="rounded-md bg-[#F4F7FB] px-1.5 py-0.5 font-mono text-xs font-medium text-[#1D4ED8]"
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
      <div key={key} className="my-2 space-y-1.5">
        {numberedBuffer.map((item, idx) => (
          <div
            key={idx}
            className="flex items-start gap-2 rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] px-3 py-2 text-xs leading-relaxed text-[#0F172A]"
          >
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#EFF6FF] text-xs font-bold text-[#1D4ED8] tabular-nums">
              {item.num}
            </span>
            <span className="min-w-0 flex-1 break-words">
              {renderChatInline(item.text)}
            </span>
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
        className="my-2 space-y-1.5 rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] px-3 py-2 text-xs leading-relaxed text-[#0F172A]"
      >
        {bulletBuffer.map((item, idx) => (
          <li key={idx} className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#1D4ED8]" />
            <span className="min-w-0 flex-1 break-words">
              {renderChatInline(item)}
            </span>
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
          className="mt-3 mb-1 border-b border-[#E2E8F0] pb-1 text-xs font-bold text-[#1D4ED8] first:mt-0"
        >
          {line.replace(/^#{2,3}\s+/, "")}
        </div>
      );
      return;
    }

    blocks.push(
      <p
        key={`p-${i}`}
        className="my-1.5 break-words text-sm leading-relaxed text-[#0F172A] first:mt-0 last:mb-0"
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
  isOpen,
  onClose,
  returnFocusRef,
  store,
  agentRuns,
  pendingApprovals,
  generatedReports,
  activeRunId,
  geminiConfigured,
  geminiModel,
  isBusy,
  sessionGeneration,
  onSelectRun,
  onSendPrompt,
  onJumpToApprovals,
}: FloatingAgentChatProps) {
  const [showHistoryDrawer, setShowHistoryDrawer] = useState(false);
  const [showModelDetail, setShowModelDetail] = useState(false);
  const [input, setInput] = useState("");
  const [optimisticUserPrompt, setOptimisticUserPrompt] = useState<
    string | null
  >(null);
  const [errorTurn, setErrorTurn] = useState<LocalChatTurn | null>(null);
  const [freshThreadSinceMs, setFreshThreadSinceMs] = useState<number>(0);
  const [nextIsFreshThread, setNextIsFreshThread] = useState(false);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>(
    {}
  );
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [popupNotice, setPopupNotice] = useState<{
    message: string;
    report: GeneratedReport;
  } | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);

  // Reset local chat state cleanly whenever session resets
  useEffect(() => {
    setFreshThreadSinceMs(0);
    setNextIsFreshThread(false);
    setOptimisticUserPrompt(null);
    setErrorTurn(null);
    setInput("");
    setShowHistoryDrawer(false);
    setPopupNotice(null);
  }, [sessionGeneration]);

  useEffect(() => {
    if (agentRuns.length === 0) {
      setFreshThreadSinceMs(0);
      setErrorTurn(null);
    }
  }, [agentRuns.length]);

  // Focus management: focus input on open, trap Tab inside dialog, Escape to close, restore focus to trigger on close
  useEffect(() => {
    if (isOpen) {
      wasOpenRef.current = true;
      setTimeout(() => {
        inputRef.current?.focus();
      }, 30);

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
          return;
        }
        if (e.key === "Tab" && dialogRef.current) {
          const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          );
          if (focusables.length === 0) return;
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      };

      document.addEventListener("keydown", handleKeyDown);
      return () => document.removeEventListener("keydown", handleKeyDown);
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      returnFocusRef?.current?.focus();
    }
  }, [isOpen, onClose, returnFocusRef]);

  const handleChatOfficeExport = async (
    rep: GeneratedReport,
    format: "xlsx" | "docx"
  ) => {
    const key = `${rep.id}-${format}`;
    setExportingKey(key);
    try {
      await downloadBusinessReportOffice(rep, format);
    } catch (err) {
      setErrorTurn({
        id: `ERR-EXP-${Date.now()}`,
        role: "assistant",
        content:
          err instanceof Error
            ? err.message
            : `Gagal mengunduh berkas ${format.toUpperCase()}.`,
        timestamp: new Date().toISOString(),
      });
    } finally {
      setExportingKey(null);
    }
  };

  const handlePrintFromChat = (rep: GeneratedReport) => {
    setPopupNotice(null);
    const out = openPrintableBusinessReport(rep, store);
    if (!out.opened) {
      setPopupNotice({
        message:
          out.reason ||
          "Pop-up cetak diblokir peramban. Izinkan pop-up lalu klik coba lagi.",
        report: rep,
      });
    }
  };

  const syncedMessages: LocalChatTurn[] = useMemo(() => {
    const welcome: LocalChatTurn = {
      id: "welcome-msg",
      role: "assistant",
      timestamp:
        agentRuns[agentRuns.length - 1]?.createdAt || new Date().toISOString(),
      content: nextIsFreshThread
        ? "Percakapan baru siap dimulai. Riwayat sesi lama tetap tersimpan dan dapat dibuka kembali dari tombol **Riwayat**."
        : "Halo! Saya **KasStok AI**. Percakapan ini tersinkron penuh dengan layar utama melalui satu pengendali permintaan.\n\nTanyakan jumlah pesanan, kondisi kas, stok menipis, atau minta dokumen laporan PDF, Excel (.xlsx), dan Word (.docx).",
    };

    const visibleRuns = [...agentRuns]
      .reverse()
      .filter((r) => {
        if (!freshThreadSinceMs) return true;
        return new Date(r.createdAt).getTime() >= freshThreadSinceMs;
      });

    const turns: LocalChatTurn[] = [welcome];
    for (const run of visibleRuns) {
      turns.push({
        id: `USR-${run.id}`,
        role: "user",
        content: summarizePromptForChat(run.userPrompt),
        timestamp: run.createdAt,
        run,
      });

      const runApprovals = (run.triggeredApprovalIds ?? [])
        .map((id) => pendingApprovals.find((a) => a.id === id))
        .filter((a): a is PendingApproval => Boolean(a));
      const runReports = generatedReports.filter((rep) =>
        run.generatedReportIds?.includes(rep.id)
      );

      turns.push({
        id: `AI-${run.id}`,
        role: "assistant",
        content: run.finalReply,
        timestamp: run.createdAt,
        run,
        triggeredApprovals: runApprovals,
        generatedReports: runReports,
      });
    }

    if (optimisticUserPrompt) {
      turns.push({
        id: "USR-PENDING",
        role: "user",
        content: optimisticUserPrompt,
        timestamp: new Date().toISOString(),
      });
    }

    if (errorTurn) {
      turns.push(errorTurn);
    }

    return turns;
  }, [
    agentRuns,
    pendingApprovals,
    generatedReports,
    freshThreadSinceMs,
    nextIsFreshThread,
    optimisticUserPrompt,
    errorTurn,
  ]);

  useEffect(() => {
    if (isOpen && !showHistoryDrawer) {
      scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [syncedMessages.length, isOpen, isBusy, showHistoryDrawer]);

  const sendMessage = async (
    textOverride?: string,
    intentOverride?: AgentIntent
  ) => {
    const prompt = (textOverride ?? input).trim();
    if (!prompt || isBusy) return;

    setShowHistoryDrawer(false);
    setErrorTurn(null);
    setOptimisticUserPrompt(prompt);
    setInput("");

    const startFresh = nextIsFreshThread;
    setNextIsFreshThread(false);

    const res = await onSendPrompt(prompt, {
      intent: intentOverride,
      startNewThread: startFresh,
    });

    setOptimisticUserPrompt(null);
    if (!res.ok && res.error) {
      setInput(prompt); // Preserve user prompt on failure
      setErrorTurn({
        id: `ERR-${Date.now()}`,
        role: "assistant",
        content: `Kendala saat menghubungi agen: ${res.error}`,
        timestamp: new Date().toISOString(),
      });
    }
  };

  const handleStartFreshThread = () => {
    setFreshThreadSinceMs(Date.now());
    setNextIsFreshThread(true);
    setErrorTurn(null);
    setShowHistoryDrawer(false);
  };

  const handleJumpToHistoryRun = (run: AgentRunRecord) => {
    setFreshThreadSinceMs(0);
    setNextIsFreshThread(false);
    setShowHistoryDrawer(false);
    onSelectRun(run);
    setTimeout(() => {
      document
        .getElementById(`chat-run-${run.id}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 80);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-end bg-slate-950/35 p-2 sm:p-5">
      <div
        className="fixed inset-0"
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="kasstok-chat-title"
        className="relative z-10 flex h-[min(86dvh,640px)] w-full max-w-[445px] flex-col overflow-hidden rounded-2xl border border-[#D7E0EB] bg-white pb-[env(safe-area-inset-bottom)] shadow-xl"
      >
        {/* Clean Header: Never truncates "KasStok AI" on 390px */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-[#0F172A] px-3.5 py-3 text-white">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#1D4ED8]">
              <Bot className="h-4 w-4 text-white" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="kasstok-chat-title"
                className="whitespace-nowrap text-sm font-bold leading-tight text-white"
              >
                KasStok AI
              </h2>
              <button
                type="button"
                onClick={() => setShowModelDetail((v) => !v)}
                className="mt-0.5 text-left text-xs text-slate-300 underline decoration-slate-500 underline-offset-2 hover:text-white"
              >
                {showModelDetail ? "Sembunyikan info mesin" : "Info mesin & sinkron"}
              </button>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setShowHistoryDrawer((v) => !v)}
              aria-pressed={showHistoryDrawer}
              className={`inline-flex min-h-[38px] items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                showHistoryDrawer
                  ? "bg-[#1D4ED8] text-white"
                  : "bg-slate-800 text-slate-200 hover:bg-slate-700"
              }`}
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Riwayat</span>
              {agentRuns.length > 0 && (
                <span className="rounded bg-white/15 px-1 font-mono text-xs tabular-nums">
                  {agentRuns.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={handleStartFreshThread}
              aria-label="Mulai percakapan baru"
              title="Mulai percakapan baru"
              className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup panel chat KasStok AI"
              className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Optional Technical Model Details (keeps header crisp at 390px) */}
        {showModelDetail && (
          <div className="border-b border-[#D7E0EB] bg-[#F8FAFC] px-3.5 py-2 text-xs text-[#475569]">
            <div>
              Mesin terkonfigurasi:{" "}
              <span className="font-mono font-semibold text-[#0F172A]">
                {geminiConfigured ? geminiModel : "Mesin Lokal Deterministik"}
              </span>
            </div>
            <div>
              Sinkron penuh dengan layar utama, 12 <em>tool</em>, dan Gerbang
              Persetujuan HITL.
            </div>
          </div>
        )}

        {agentRuns.length > 0 && !showHistoryDrawer && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D7E0EB] bg-[#EFF6FF] px-3.5 py-2 text-xs text-[#0F172A]">
            <span>
              {freshThreadSinceMs > 0
                ? "Percakapan baru aktif (riwayat lama terpisah)."
                : `Tersinkron dengan ${agentRuns.length} riwayat sesi.`}
            </span>
            {freshThreadSinceMs > 0 && (
              <button
                type="button"
                onClick={() => {
                  setFreshThreadSinceMs(0);
                  setNextIsFreshThread(false);
                }}
                className="font-bold text-[#1D4ED8] hover:underline"
              >
                Tampilkan semua
              </button>
            )}
          </div>
        )}

        {popupNotice && (
          <div
            role="alert"
            className="border-b border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-[#92400E]"
          >
            <p>{popupNotice.message}</p>
            <div className="mt-1.5 flex gap-2">
              <button
                type="button"
                onClick={() => handlePrintFromChat(popupNotice.report)}
                className="rounded-lg bg-[#1D4ED8] px-2.5 py-1 font-bold text-white"
              >
                Coba Buka Cetak Lagi
              </button>
              <button
                type="button"
                onClick={() => setPopupNotice(null)}
                className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 font-semibold text-[#92400E]"
              >
                Tutup
              </button>
            </div>
          </div>
        )}

        {showHistoryDrawer ? (
          <div className="flex-1 overflow-y-auto bg-[#F4F7FB] p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="text-xs font-bold text-[#475569]">
                Riwayat sesi agen ({agentRuns.length})
              </div>
              <button
                type="button"
                onClick={handleStartFreshThread}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#1D4ED8] px-3 py-1 text-xs font-bold text-white hover:bg-[#1E40AF]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Chat baru</span>
              </button>
            </div>

            {agentRuns.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#D7E0EB] bg-white px-4 py-8 text-center text-xs text-[#475569]">
                Belum ada riwayat percakapan pada sesi ini.
              </div>
            ) : (
              <div className="space-y-2">
                {agentRuns.map((run, idx) => {
                  const toolCount = run.steps.filter(
                    (s) => s.type === "TOOL_CALL"
                  ).length;
                  const repCount = run.generatedReportIds?.length ?? 0;
                  const aprCount = run.triggeredApprovalIds?.length ?? 0;
                  const isSelected = activeRunId === run.id;

                  return (
                    <button
                      key={run.id}
                      type="button"
                      onClick={() => handleJumpToHistoryRun(run)}
                      className={`w-full rounded-xl border p-3 text-left ${
                        isSelected
                          ? "border-[#1D4ED8] bg-[#EFF6FF]"
                          : "border-[#D7E0EB] bg-white hover:border-blue-300"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-bold text-[#1D4ED8]">
                          Sesi #{agentRuns.length - idx}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono text-[#475569]">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {formatJakartaTime(run.createdAt)}
                        </span>
                      </div>
                      <div className="mt-1 line-clamp-2 text-xs font-semibold text-[#0F172A]">
                        {summarizePromptForChat(run.userPrompt)}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="rounded bg-[#F4F7FB] px-2 py-0.5 font-medium text-[#475569]">
                          {toolCount} tool
                        </span>
                        {repCount > 0 && (
                          <span className="rounded bg-[#EFF6FF] px-2 py-0.5 font-semibold text-[#1D4ED8]">
                            {repCount} dokumen
                          </span>
                        )}
                        {aprCount > 0 && (
                          <span className="rounded bg-amber-50 px-2 py-0.5 font-semibold text-[#92400E]">
                            {aprCount} draf HITL
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 space-y-4 overflow-y-auto bg-[#F4F7FB] p-3.5">
            {syncedMessages.map((msg) => {
              const toolCalls =
                msg.run?.steps.filter((s) => s.type === "TOOL_CALL") ?? [];
              const traceOpen = Boolean(expandedTraces[msg.id]);
              const timeStr = formatJakartaTime(msg.timestamp);

              if (msg.role === "user") {
                return (
                  <div
                    key={msg.id}
                    id={msg.run ? `chat-run-${msg.run.id}` : undefined}
                    className="flex flex-col items-end"
                  >
                    <div className="mb-1 px-1 text-xs text-[#475569]">
                      Anda &bull; {timeStr}
                    </div>
                    <div className="max-w-[88%] rounded-2xl rounded-tr-sm bg-[#1D4ED8] px-3.5 py-2.5 text-sm leading-relaxed text-white">
                      <p className="whitespace-pre-wrap break-words">
                        {msg.content}
                      </p>
                    </div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="flex flex-col items-start">
                  <div className="mb-1 flex w-full items-center justify-between gap-2 px-0.5 text-xs font-semibold text-[#475569]">
                    <span>KasStok AI &bull; {timeStr}</span>
                    {msg.run && (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectRun(msg.run!);
                          onClose();
                        }}
                        className="font-semibold text-[#1D4ED8] hover:underline"
                      >
                        Lihat jejak utama
                      </button>
                    )}
                  </div>

                  <div className="w-full rounded-2xl rounded-tl-sm border border-[#D7E0EB] bg-white px-3.5 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.05)]">
                    {msg.triggeredApprovals &&
                      msg.triggeredApprovals.some(
                        (a) => a.status !== "PENDING"
                      ) && (
                        <div className="mb-2 border-b border-[#E2E8F0] pb-1 text-[11px] font-semibold text-[#475569]">
                          Saat analisis (lihat Kondisi terkini di bawah)
                        </div>
                      )}
                    <ChatMarkdownBody content={msg.content} />

                    {msg.generatedReports &&
                      msg.generatedReports.length > 0 && (
                        <div className="mt-3 space-y-2 border-t border-[#E2E8F0] pt-2.5">
                          {msg.generatedReports.map((rep) => (
                            <div
                              key={rep.id}
                              className="rounded-xl border border-blue-200 bg-[#EFF6FF] p-2.5"
                            >
                              <div className="text-xs font-bold text-[#0F172A]">
                                {rep.title}
                              </div>
                              <div className="mt-0.5 text-xs text-[#475569]">
                                {rep.rows.length} baris &bull; PDF, Excel &amp;
                                Word
                              </div>
                              <div className="mt-2 grid grid-cols-3 gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handlePrintFromChat(rep)}
                                  className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg bg-[#1D4ED8] px-2 py-1.5 text-xs font-bold text-white hover:bg-[#1E40AF]"
                                >
                                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>PDF</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={exportingKey !== null}
                                  onClick={() =>
                                    handleChatOfficeExport(rep, "xlsx")
                                  }
                                  className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1.5 text-xs font-bold text-[#047857] hover:bg-emerald-100 disabled:opacity-50"
                                >
                                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>
                                    {exportingKey === `${rep.id}-xlsx`
                                      ? "..."
                                      : "Excel"}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={exportingKey !== null}
                                  onClick={() =>
                                    handleChatOfficeExport(rep, "docx")
                                  }
                                  className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-blue-200 bg-white px-2 py-1.5 text-xs font-bold text-[#1D4ED8] hover:bg-blue-50 disabled:opacity-50"
                                >
                                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>
                                    {exportingKey === `${rep.id}-docx`
                                      ? "..."
                                      : "Word"}
                                  </span>
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                    {toolCalls.length > 0 && (
                      <div className="mt-3 border-t border-[#E2E8F0] pt-2.5">
                        <button
                          type="button"
                          aria-expanded={traceOpen}
                          onClick={() =>
                            setExpandedTraces((prev) => ({
                              ...prev,
                              [msg.id]: !prev[msg.id],
                            }))
                          }
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#EFF6FF] px-2.5 py-1 text-xs font-semibold text-[#1D4ED8] hover:bg-blue-100"
                        >
                          <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{toolCalls.length} tool dieksekusi</span>
                          {traceOpen ? (
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>

                        {traceOpen && (
                          <div className="mt-2 space-y-1.5 rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] p-2.5 font-mono text-xs text-[#475569]">
                            {toolCalls.map((tc) => (
                              <div
                                key={tc.id}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="truncate font-semibold text-[#0F172A]">
                                  {tc.toolName}()
                                </span>
                                <span
                                  className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-bold ${
                                    tc.toolCategory === "CRITICAL_WRITE"
                                      ? "bg-amber-100 text-[#92400E]"
                                      : "bg-[#EFF6FF] text-[#1D4ED8]"
                                  }`}
                                >
                                  {tc.toolCategory === "CRITICAL_WRITE"
                                    ? "HITL"
                                    : tc.origin || "DB"}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {msg.triggeredApprovals &&
                      msg.triggeredApprovals.length > 0 && (() => {
                        const pendingInMsg = msg.triggeredApprovals.filter(
                          (a) => a.status === "PENDING"
                        );
                        return (
                          <div className="mt-3 space-y-2 rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] p-3">
                            <div className="flex items-center gap-1.5 text-xs font-bold text-[#0F172A]">
                              <ShieldAlert
                                className={`h-4 w-4 shrink-0 ${
                                  pendingInMsg.length > 0
                                    ? "text-[#92400E]"
                                    : "text-[#047857]"
                                }`}
                                aria-hidden="true"
                              />
                              <span>
                                Kondisi terkini ({msg.triggeredApprovals.length}{" "}
                                draf)
                              </span>
                            </div>
                            <div className="space-y-1.5">
                              {msg.triggeredApprovals.map((apr) => {
                                const st = describeChatApprovalStatus(
                                  apr.status
                                );
                                return (
                                  <div
                                    key={apr.id}
                                    className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                                      <span className="font-mono font-semibold text-[#1D4ED8]">
                                        {apr.id}
                                      </span>
                                      <span
                                        className={`rounded-md border px-1.5 py-0.5 text-[11px] font-bold ${st.cls}`}
                                      >
                                        {st.label}
                                      </span>
                                    </div>
                                    <div className="mt-0.5 text-[#0F172A]">
                                      {apr.title}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                            {pendingInMsg.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  onJumpToApprovals();
                                  onClose();
                                }}
                                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#1D4ED8] px-3 py-2 text-xs font-bold text-white hover:bg-[#1E40AF]"
                              >
                                <span>
                                  Tinjau {pendingInMsg.length} draf menunggu
                                </span>
                                <ArrowUpRight
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                              </button>
                            )}
                          </div>
                        );
                      })()}
                  </div>
                </div>
              );
            })}

            {isBusy && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-2.5 rounded-2xl border border-[#D7E0EB] bg-white px-4 py-3 text-xs text-[#0F172A]"
              >
                <Loader2
                  className="h-4 w-4 animate-spin text-[#1D4ED8]"
                  aria-hidden="true"
                />
                <span>Memproses permintaan di server...</span>
              </div>
            )}

            <div ref={scrollEndRef} />
          </div>
        )}

        {/* Quick Starter Chips & Composer */}
        {!showHistoryDrawer && (
          <div className="border-t border-[#D7E0EB] bg-white p-3">
            <div className="mb-2 flex flex-wrap gap-1.5">
              {STARTER_CHIPS.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  disabled={isBusy}
                  onClick={() => void sendMessage(chip.label, chip.intent)}
                  className="rounded-lg border border-[#D7E0EB] bg-[#F8FAFC] px-2.5 py-1.5 text-left text-xs font-medium text-[#0F172A] hover:border-[#1D4ED8] hover:bg-[#EFF6FF] disabled:opacity-50"
                >
                  {chip.label}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage();
              }}
              className="flex items-center gap-2"
            >
              <label htmlFor="floating-chat-input" className="sr-only">
                Ketik instruksi atau pertanyaan untuk KasStok AI
              </label>
              <input
                id="floating-chat-input"
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Tanya pesanan, kas, stok, atau minta laporan..."
                className="min-h-[44px] flex-1 rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#475569]/70 focus:bg-white"
              />
              <button
                type="submit"
                disabled={isBusy || !input.trim()}
                aria-label="Kirim pesan ke KasStok AI"
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-[#1D4ED8] px-3.5 text-white hover:bg-[#1E40AF] disabled:opacity-50"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
