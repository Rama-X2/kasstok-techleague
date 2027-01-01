"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  Database,
  Download,
  FileText,
  GitBranch,
  Layers,
  Loader2,
  Printer,
  ShieldAlert,
  Terminal,
} from "lucide-react";
import {
  AgentExecutionStep,
  AgentRunRecord,
  GeneratedReport,
  StoreProfile,
} from "@/types/kasstok";
import {
  downloadBusinessReportCsv,
  downloadBusinessReportOffice,
  openPrintableBusinessReport,
} from "@/lib/report-export";
import { formatRp } from "@/lib/pdf-po";

interface ExecutionTracePanelProps {
  latestRun: AgentRunRecord | null;
  isLoading: boolean;
  lastErrorMessage?: string | null;
  generatedReports?: GeneratedReport[];
  store?: StoreProfile;
  onRetryLastPrompt?: () => void;
}

function renderInlineFormatting(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
  return tokens.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={idx} className="font-semibold text-[#0F172A]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={idx} className="italic text-[#475569]">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={idx}
          className="rounded-md bg-[#F4F7FB] px-1.5 py-0.5 font-mono text-xs text-[#1D4ED8]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FormattedAgentReport({ content }: { content: string }) {
  const lines = content.split("\n");
  const blocks: React.ReactNode[] = [];
  let bulletBuffer: string[] = [];

  const flushBullets = (keyPrefix: string) => {
    if (bulletBuffer.length === 0) return;
    blocks.push(
      <ul
        key={`${keyPrefix}-ul`}
        className="my-2.5 space-y-1.5 border-l-2 border-blue-200 pl-3.5 text-sm leading-relaxed text-[#0F172A]"
      >
        {bulletBuffer.map((item, idx) => (
          <li key={idx} className="break-words">
            {renderInlineFormatting(item)}
          </li>
        ))}
      </ul>
    );
    bulletBuffer = [];
  };

  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line) {
      flushBullets(`empty-${index}`);
      return;
    }

    if (line.startsWith("### ") || line.startsWith("## ")) {
      flushBullets(`h-${index}`);
      const cleanHeading = line.replace(/^#{2,3}\s+/, "");
      blocks.push(
        <h4
          key={`h-${index}`}
          className="mt-4 mb-1.5 text-sm font-bold text-[#1D4ED8]"
        >
          {cleanHeading}
        </h4>
      );
      return;
    }

    const numSectionMatch = line.match(/^(\d+)\.\s+(.+)$/);
    if (numSectionMatch) {
      flushBullets(`num-${index}`);
      blocks.push(
        <div
          key={`num-${index}`}
          className="mt-3 mb-1.5 flex items-start gap-2 text-sm font-bold text-[#0F172A]"
        >
          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#EFF6FF] text-xs font-bold text-[#1D4ED8] tabular-nums">
            {numSectionMatch[1]}
          </span>
          <span className="min-w-0 break-words leading-snug">
            {renderInlineFormatting(numSectionMatch[2])}
          </span>
        </div>
      );
      return;
    }

    if (
      line.startsWith("- ") ||
      line.startsWith("* ") ||
      line.startsWith("• ")
    ) {
      bulletBuffer.push(line.slice(2).trim());
      return;
    }

    flushBullets(`p-${index}`);
    const isHitlCallout = line.includes("Menunggu Otorisasi Manusia");

    if (isHitlCallout) {
      blocks.push(
        <div
          key={`callout-${index}`}
          className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs leading-relaxed text-[#92400E]"
        >
          {renderInlineFormatting(line)}
        </div>
      );
      return;
    }

    blocks.push(
      <p
        key={`p-${index}`}
        className="my-1.5 break-words text-sm leading-relaxed text-[#0F172A]"
      >
        {renderInlineFormatting(line)}
      </p>
    );
  });

  flushBullets("end");
  return <div className="tabular-nums">{blocks}</div>;
}

function formatDurationMs(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms)) return "Tidak tercatat";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2).replace(".", ",")} dtk`;
}

function formatOriginLabel(origin?: AgentExecutionStep["origin"]): {
  label: string;
  cls: string;
} | null {
  switch (origin) {
    case "GEMINI":
      return {
        label: "Gemini",
        cls: "bg-[#EFF6FF] text-[#1D4ED8] border-blue-200",
      };
    case "LOCAL":
      return {
        label: "Lokal",
        cls: "bg-[#F4F7FB] text-[#475569] border-[#D7E0EB]",
      };
    case "HYBRID":
      return {
        label: "Gabungan",
        cls: "bg-indigo-50 text-indigo-800 border-indigo-200",
      };
    case "SYSTEM":
      return {
        label: "Sistem",
        cls: "bg-amber-50 text-[#92400E] border-amber-300",
      };
    default:
      return null;
  }
}

interface RecordedEvidenceItem {
  label: string;
  value: string;
}

function extractRecordedNumericEvidence(
  run: AgentRunRecord
): RecordedEvidenceItem[] {
  const items: RecordedEvidenceItem[] = [];
  const toolCalls = run.steps.filter((s) => s.type === "TOOL_CALL");
  const uniqueTools = Array.from(
    new Set(toolCalls.map((s) => s.toolName).filter(Boolean))
  );

  items.push({
    label: "Data & tool dibaca",
    value:
      uniqueTools.length > 0
        ? `${uniqueTools.length} tool (${uniqueTools.slice(0, 4).join(", ")}${uniqueTools.length > 4 ? ", ..." : ""})`
        : "Tidak ada pemanggilan tool",
  });

  // Extract cashflow facts if get_cashflow_summary ran
  const cashStep = run.steps.find(
    (s) => s.type === "TOOL_RESULT" && s.toolName === "get_cashflow_summary"
  );
  if (cashStep?.payload && typeof cashStep.payload === "object") {
    const p = cashStep.payload as Record<string, unknown>;
    const bal = Number(p.cashBalanceRp);
    const room = Number(p.spendableRoomRp ?? p.availableToSpendSafelyRp);
    const res = Number(p.minSafeCashReserveRp);
    if (Number.isFinite(bal) && Number.isFinite(room)) {
      items.push({
        label: "Batas aman kas",
        value: `Saldo ${formatRp(bal)}, cadangan ${formatRp(Number.isFinite(res) ? res : 0)}, ruang belanja ${formatRp(room)}`,
      });
    }
  }

  // Extract simulation facts (selected vs excluded alternatives)
  const simStep = run.steps.find(
    (s) => s.type === "TOOL_RESULT" && s.toolName === "simulate_restock_plan"
  );
  if (simStep?.payload && typeof simStep.payload === "object") {
    const p = simStep.payload as Record<string, unknown>;
    const feasible = Boolean(p.feasible);
    const maxBudget = Number(p.maxBudgetRp);
    const allocated = Number(p.allocatedRp);
    const excluded = Array.isArray(p.excludedReasons)
      ? (p.excludedReasons as string[])
      : [];
    if (!feasible) {
      const shortfall = Number(p.shortfallRp || 0);
      items.push({
        label: "Hasil simulasi",
        value: `Tidak ada rencana layak pada plafon ${formatRp(Number.isFinite(maxBudget) ? maxBudget : 0)}${shortfall > 0 ? ` (kekurangan minimum ${formatRp(shortfall)})` : ""}.`,
      });
    } else if (Number.isFinite(allocated)) {
      items.push({
        label: "Alokasi terhitung",
        value: `Terpakai ${formatRp(allocated)} dari plafon ${formatRp(Number.isFinite(maxBudget) ? maxBudget : allocated)}${excluded.length > 0 ? `; ${excluded.length} alternatif dieliminasi saringan MOQ/plafon` : ""}`,
      });
    }
  }

  // Extract orders summary if ran
  const ordStep = run.steps.find(
    (s) =>
      s.type === "TOOL_RESULT" && s.toolName === "get_customer_orders_summary"
  );
  if (ordStep?.payload && typeof ordStep.payload === "object") {
    const p = ordStep.payload as Record<string, unknown>;
    const orders = Number(p.totalOrdersCount);
    const buyers = Number(p.uniqueBuyersCount);
    const rev = Number(p.totalRevenueRp);
    if (Number.isFinite(orders) && Number.isFinite(buyers)) {
      items.push({
        label: "Fakta pesanan sintetis",
        value: `${orders} pesanan dari ${buyers} kode pembeli sintetis (${formatRp(Number.isFinite(rev) ? rev : 0)})`,
      });
    }
  }

  // Decision & output fact
  const approvalCount = run.triggeredApprovalIds?.length ?? 0;
  const reportCount = run.generatedReportIds?.length ?? 0;
  items.push({
    label: "Keputusan & keluaran",
    value:
      approvalCount > 0
        ? `${approvalCount} draf ditahan di Gerbang Persetujuan (HITL); belum ada transaksi dieksekusi`
        : reportCount > 0
          ? `${reportCount} dokumen laporan disusun dari basis data sesi`
          : run.status === "PARTIAL"
            ? "Belum menghasilkan draf siap eksekusi (lihat tindakan pemulihan)"
            : "Pembacaan selesai tanpa perubahan saldo atau stok",
  });

  return items.slice(0, 5);
}

function classifyRunOutcomeState(run: AgentRunRecord): {
  label: string;
  toneClass: string;
  kind: "hitl" | "infeasible" | "fallback" | "partial" | "done";
} {
  const simStep = run.steps.find(
    (s) => s.type === "TOOL_RESULT" && s.toolName === "simulate_restock_plan"
  );
  const simInfeasible =
    simStep?.payload &&
    typeof simStep.payload === "object" &&
    (simStep.payload as { feasible?: boolean }).feasible === false;

  if (run.triggeredApprovalIds && run.triggeredApprovalIds.length > 0) {
    return {
      label: "Menunggu persetujuan",
      toneClass: "border-amber-300 bg-amber-50 text-[#92400E]",
      kind: "hitl",
    };
  }
  if (simInfeasible) {
    return {
      label: "Tidak ada rencana layak",
      toneClass: "border-rose-300 bg-rose-50 text-[#B91C1C]",
      kind: "infeasible",
    };
  }
  if (run.status === "FALLBACK_COMPLETED" || run.actualExecutionMode === "HYBRID_GEMINI_LOCAL") {
    return {
      label: "Fallback lokal terkontrol",
      toneClass: "border-indigo-200 bg-indigo-50 text-indigo-800",
      kind: "fallback",
    };
  }
  if (run.status === "PARTIAL") {
    return {
      label: "Parsial - perlu tinjauan",
      toneClass: "border-amber-300 bg-amber-50 text-[#92400E]",
      kind: "partial",
    };
  }
  return {
    label: "Selesai",
    toneClass: "border-emerald-300 bg-emerald-50 text-[#047857]",
    kind: "done",
  };
}

export function ExecutionTracePanel({
  latestRun,
  isLoading,
  lastErrorMessage,
  generatedReports = [],
  store,
  onRetryLastPrompt,
}: ExecutionTracePanelProps) {
  const [traceDrawerOpen, setTraceDrawerOpen] = useState(false);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>(
    {}
  );
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [printBlockedInfo, setPrintBlockedInfo] = useState<{
    message: string;
    report: GeneratedReport;
  } | null>(null);

  useEffect(() => {
    if (!isLoading) {
      setElapsedMs(0);
      return;
    }
    const started = Date.now();
    const id = setInterval(() => {
      setElapsedMs(Date.now() - started);
    }, 100);
    return () => clearInterval(id);
  }, [isLoading]);

  const evidenceFacts = useMemo(
    () => (latestRun ? extractRecordedNumericEvidence(latestRun) : []),
    [latestRun]
  );

  const handleOfficeDownload = async (
    rep: GeneratedReport,
    format: "xlsx" | "docx"
  ) => {
    const key = `${rep.id}-${format}`;
    setExportingKey(key);
    try {
      await downloadBusinessReportOffice(rep, format);
    } catch (err) {
      setPrintBlockedInfo({
        message:
          err instanceof Error
            ? err.message
            : `Gagal mengunduh file ${format.toUpperCase()}.`,
        report: rep,
      });
    } finally {
      setExportingKey(null);
    }
  };

  const handleOpenReportPrint = (rep: GeneratedReport) => {
    if (!store) return;
    setPrintBlockedInfo(null);
    const outcome = openPrintableBusinessReport(rep, store);
    if (!outcome.opened) {
      setPrintBlockedInfo({
        message:
          outcome.reason ||
          "Pop-up pratinjau cetak diblokir peramban. Izinkan pop-up lalu coba lagi.",
        report: rep,
      });
    }
  };

  const toggleStep = (id: string) => {
    setExpandedSteps((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Active awaiting state (NO fake progress steps!)
  if (isLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="ks-card p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1D4ED8] text-white">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#0F172A]">
                Memproses permintaan ke server...
              </h3>
              <p className="mt-0.5 text-sm text-[#475569]">
                Menunggu respons terverifikasi dari basis data sesi dan mesin
                eksekusi (batas waktu server 18 detik). Belum ada transaksi yang
                berubah.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#D7E0EB] bg-[#F4F7FB] px-2.5 py-1 font-mono text-xs font-semibold text-[#0F172A] tabular-nums">
            <Clock className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
            <span>{(elapsedMs / 1000).toFixed(1).replace(".", ",")} dtk</span>
          </span>
        </div>
      </div>
    );
  }

  // Error state when no run exists yet
  if (!latestRun && lastErrorMessage) {
    return (
      <div
        role="alert"
        className="ks-card border-l-4 border-l-[#B91C1C] p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-[#B91C1C]"
              aria-hidden="true"
            />
            <div>
              <h3 className="text-base font-bold text-[#0F172A]">
                Permintaan belum berhasil diproses
              </h3>
              <p className="mt-1 text-sm text-[#B91C1C]">{lastErrorMessage}</p>
            </div>
          </div>
          {onRetryLastPrompt && (
            <button
              type="button"
              onClick={onRetryLastPrompt}
              className="min-h-[40px] rounded-xl bg-[#1D4ED8] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#1E40AF]"
            >
              Coba jalankan ulang
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!latestRun) {
    return (
      <div className="rounded-[15px] border border-dashed border-[#D7E0EB] bg-white px-5 py-7 text-center">
        <Layers className="mx-auto mb-2 h-6 w-6 text-[#475569]" aria-hidden="true" />
        <h3 className="text-sm font-bold text-[#0F172A]">
          Jejak eksekusi siap mencatat hasil
        </h3>
        <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[#475569]">
          Klik <strong>Tinjau rencana stok</strong> atau pilih skenario lain di
          atas untuk melihat ringkasan fakta terhitung, alternatif yang
          disaring, dan rincian pemanggilan <em>tool</em>.
        </p>
      </div>
    );
  }

  const runReports =
    latestRun.generatedReportIds && latestRun.generatedReportIds.length > 0
      ? generatedReports.filter((r) =>
          latestRun.generatedReportIds?.includes(r.id)
        )
      : [];

  const executionModeLabel =
    latestRun.actualExecutionMode === "LIVE_GEMINI"
      ? `Live Google Gemini (${latestRun.modelName})`
      : latestRun.actualExecutionMode === "HYBRID_GEMINI_LOCAL"
        ? `Gabungan Gemini + Lokal (${latestRun.modelName})`
        : "Mesin Lokal Deterministik";

  const outcomeBadge = classifyRunOutcomeState(latestRun);
  const toolStepsCount = latestRun.steps.filter(
    (s) => s.type === "TOOL_CALL"
  ).length;

  const renderStepNodeStyle = (step: AgentExecutionStep) => {
    switch (step.type) {
      case "PLANNING":
        return {
          dot: "bg-[#1D4ED8] text-white border-[#1D4ED8]",
          icon: <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />,
          tag: "Rencana",
          tagClass: "bg-[#EFF6FF] text-[#1D4ED8] border-blue-200",
        };
      case "THOUGHT":
        return {
          dot: "bg-[#0F172A] text-white border-[#0F172A]",
          icon: <Layers className="h-3.5 w-3.5" aria-hidden="true" />,
          tag: "Dasar keputusan",
          tagClass: "bg-[#F4F7FB] text-[#0F172A] border-[#D7E0EB]",
        };
      case "TOOL_CALL":
        return {
          dot: "bg-white text-[#1D4ED8] border-blue-300",
          icon: <Terminal className="h-3.5 w-3.5" aria-hidden="true" />,
          tag:
            step.toolCategory === "CRITICAL_WRITE"
              ? "Aksi kritis"
              : step.toolCategory === "SAFE_COMPUTE"
                ? "Kalkulasi"
                : "Kueri data",
          tagClass:
            step.toolCategory === "CRITICAL_WRITE"
              ? "bg-rose-50 text-[#B91C1C] border-rose-200"
              : "bg-[#F4F7FB] text-[#475569] border-[#D7E0EB]",
        };
      case "TOOL_RESULT":
        return {
          dot: "bg-[#F4F7FB] text-[#475569] border-[#D7E0EB]",
          icon: <Database className="h-3.5 w-3.5" aria-hidden="true" />,
          tag: "Data diterima",
          tagClass: "bg-[#F4F7FB] text-[#475569] border-[#D7E0EB]",
        };
      case "HITL_GATE":
        return {
          dot: "bg-amber-600 text-white border-amber-600",
          icon: <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />,
          tag: "Ditahan HITL",
          tagClass: "bg-amber-50 text-[#92400E] border-amber-300",
        };
      case "FINAL_ANSWER":
        return {
          dot: "bg-[#047857] text-white border-[#047857]",
          icon: <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />,
          tag: "Selesai",
          tagClass: "bg-emerald-50 text-[#047857] border-emerald-200",
        };
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. Primary Summary & Numeric Recorded Facts */}
      <section
        aria-label="Ringkasan hasil dan dasar keputusan"
        className="ks-card overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D7E0EB] bg-[#F8FAFC] px-4 py-3.5">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-[#0F172A]">
              Ringkasan Hasil &amp; Dasar Keputusan
            </h3>
            <p className="mt-0.5 text-xs text-[#475569]">
              Mode aktual:{" "}
              <span className="font-mono font-semibold text-[#0F172A]">
                {executionModeLabel}
              </span>
              {latestRun.durationMs !== undefined && (
                <>
                  {" "}
                  &bull; Durasi terukur:{" "}
                  <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                    {formatDurationMs(latestRun.durationMs)}
                  </span>
                </>
              )}
              {latestRun.modelDurationMs !== undefined &&
                latestRun.modelDurationMs > 0 && (
                  <>
                    {" "}
                    (model{" "}
                    <span className="font-mono tabular-nums">
                      {formatDurationMs(latestRun.modelDurationMs)}
                    </span>
                    )
                  </>
                )}
            </p>
          </div>
          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold ${outcomeBadge.toneClass}`}
          >
            {outcomeBadge.kind === "infeasible" ? (
              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
            ) : outcomeBadge.kind === "hitl" || outcomeBadge.kind === "partial" ? (
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{outcomeBadge.label}</span>
          </span>
        </div>

        <div className="space-y-4 p-4 sm:p-5">
          {/* 3-5 Recorded Numeric Evidence Facts */}
          <div className="rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] p-3.5">
            <div className="text-xs font-bold text-[#0F172A]">
              Fakta terhitung dari jejak eksekusi
            </div>
            <dl className="mt-2 space-y-1.5 text-xs tabular-nums">
              {evidenceFacts.map((fact) => (
                <div
                  key={fact.label}
                  className="flex flex-col gap-0.5 sm:flex-row sm:gap-2"
                >
                  <dt className="shrink-0 font-semibold text-[#475569] sm:w-40">
                    {fact.label}:
                  </dt>
                  <dd className="min-w-0 break-words font-medium text-[#0F172A]">
                    {fact.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          {latestRun.status === "PARTIAL" && latestRun.recoveryHint && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-[#92400E]">
              <strong>Tindakan pemulihan:</strong> {latestRun.recoveryHint}
            </div>
          )}

          <FormattedAgentReport content={latestRun.finalReply} />

          {printBlockedInfo && (
            <div
              role="alert"
              className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-[#92400E]"
            >
              <p>{printBlockedInfo.message}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenReportPrint(printBlockedInfo.report)}
                  className="min-h-[36px] rounded-lg bg-[#1D4ED8] px-3 py-1.5 font-bold text-white hover:bg-[#1E40AF]"
                >
                  Coba Buka Pratinjau Cetak Lagi
                </button>
                <button
                  type="button"
                  onClick={() => setPrintBlockedInfo(null)}
                  className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 font-semibold text-[#92400E]"
                >
                  Tutup
                </button>
              </div>
            </div>
          )}

          {/* Embedded Generated Report Document Cards */}
          {runReports.length > 0 && store && (
            <div className="space-y-3 border-t border-[#D7E0EB] pt-4">
              <div className="text-xs font-bold text-[#1D4ED8]">
                Dokumen laporan resmi siap unduh ({runReports.length} berkas)
              </div>
              {runReports.map((rep) => (
                <div
                  key={rep.id}
                  className="rounded-xl border border-blue-200 bg-[#EFF6FF]/60 p-3.5"
                >
                  <div className="flex items-start gap-2.5">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#1D4ED8] text-white">
                      <FileText className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-[#0F172A]">
                        {rep.title}
                      </div>
                      <div className="mt-0.5 text-xs text-[#475569]">
                        {rep.rows.length} baris data &bull; ID{" "}
                        <span className="font-mono">{rep.id}</span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {rep.summaryMetrics.map((m) => (
                      <div
                        key={m.label}
                        className="rounded-lg border border-blue-100 bg-white px-2.5 py-2 tabular-nums"
                      >
                        <div className="text-xs font-medium text-[#475569]">
                          {m.label}
                        </div>
                        <div className="mt-0.5 text-sm font-bold text-[#0F172A]">
                          {m.value}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenReportPrint(rep)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#1D4ED8] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#1E40AF]"
                    >
                      <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Buka / Cetak PDF</span>
                    </button>
                    <button
                      type="button"
                      disabled={exportingKey !== null}
                      onClick={() => handleOfficeDownload(rep, "xlsx")}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-[#047857] hover:bg-emerald-100 disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {exportingKey === `${rep.id}-xlsx`
                          ? "Menyusun..."
                          : "Excel (.xlsx)"}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={exportingKey !== null}
                      onClick={() => handleOfficeDownload(rep, "docx")}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-blue-200 bg-white px-3 py-2 text-xs font-bold text-[#1D4ED8] hover:bg-[#EFF6FF] disabled:opacity-50"
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {exportingKey === `${rep.id}-docx`
                          ? "Menyusun..."
                          : "Word (.docx)"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadBusinessReportCsv(rep)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#D7E0EB] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F4F7FB]"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>CSV</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 2. Keyboard-Accessible Disclosure for Detailed Tool Steps & Filtered JSON */}
      <section aria-label="Rincian jejak eksekusi" className="ks-card overflow-hidden">
        <button
          type="button"
          aria-expanded={traceDrawerOpen}
          onClick={() => setTraceDrawerOpen((v) => !v)}
          className="flex min-h-[52px] w-full flex-wrap items-center justify-between gap-2 bg-[#F8FAFC] px-4 py-3 text-left hover:bg-slate-100/70"
        >
          <div className="min-w-0">
            <div className="text-sm font-bold text-[#0F172A]">
              Jejak eksekusi ({latestRun.steps.length} tahap, {toolStepsCount}{" "}
              pemanggilan tool)
            </div>
            <p className="mt-0.5 text-xs text-[#475569]">
              Buka rincian argumen, hasil JSON tersaring, dan stempel waktu
              terukur per langkah.
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#D7E0EB] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F172A]">
            <span>{traceDrawerOpen ? "Tutup rincian" : "Buka rincian"}</span>
            {traceDrawerOpen ? (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            )}
          </span>
        </button>

        {traceDrawerOpen && (
          <div className="border-t border-[#D7E0EB] p-4 sm:p-5">
            <div className="relative ml-3 space-y-3 border-l-2 border-[#D7E0EB] pl-5">
              {latestRun.steps.map((step) => {
                const hasPayload = step.payload !== undefined;
                const isOpen = Boolean(expandedSteps[step.id]);
                const visual = renderStepNodeStyle(step);
                const originBadge = formatOriginLabel(step.origin);

                return (
                  <div key={step.id} className="relative">
                    <span
                      className={`absolute -left-[32px] top-2.5 flex h-6 w-6 items-center justify-center rounded-full border ${visual.dot}`}
                    >
                      {visual.icon}
                    </span>

                    <div
                      className={`overflow-hidden rounded-xl border ${
                        step.type === "HITL_GATE"
                          ? "border-amber-300 bg-amber-50/50"
                          : "border-[#D7E0EB] bg-[#F8FAFC]"
                      }`}
                    >
                      <button
                        type="button"
                        aria-expanded={hasPayload ? isOpen : undefined}
                        onClick={() => hasPayload && toggleStep(step.id)}
                        className={`flex w-full items-start justify-between gap-3 px-3.5 py-2.5 text-left ${
                          hasPayload ? "cursor-pointer hover:bg-slate-100/70" : "cursor-default"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-[#475569] tabular-nums">
                              {String(step.stepNumber).padStart(2, "0")}
                            </span>
                            <span className="break-words text-xs font-bold text-[#0F172A]">
                              {step.title}
                            </span>
                            <span
                              className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${visual.tagClass}`}
                            >
                              {visual.tag}
                            </span>
                            {originBadge && (
                              <span
                                className={`rounded-md border px-2 py-0.5 font-mono text-xs font-semibold ${originBadge.cls}`}
                              >
                                {originBadge.label}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 break-words text-xs leading-relaxed text-[#475569]">
                            {step.detail}
                          </p>
                        </div>

                        {hasPayload && (
                          <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#D7E0EB] bg-white px-2.5 py-1 font-mono text-xs font-semibold text-[#0F172A]">
                            <Code2 className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                            <span>JSON</span>
                            {isOpen ? (
                              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                          </span>
                        )}
                      </button>

                      {hasPayload && isOpen && (
                        <div className="border-t border-[#D7E0EB] bg-[#0F172A] p-3.5 text-xs text-slate-100">
                          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono leading-relaxed">
                            {JSON.stringify(step.payload, null, 2)}
                          </pre>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
