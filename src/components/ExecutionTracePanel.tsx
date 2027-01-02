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
  EmailDispatchRecord,
  GeneratedReport,
  PendingApproval,
  PurchaseOrder,
  StoreProfile,
} from "@/types/kasstok";
import {
  downloadBusinessReportCsv,
  downloadBusinessReportOffice,
  openPrintableBusinessReport,
} from "@/lib/report-export";
import { formatRp } from "@/lib/pdf-po";
import { formatJakartaTime } from "@/lib/validation";

interface ExecutionTracePanelProps {
  latestRun: AgentRunRecord | null;
  allApprovals?: PendingApproval[];
  purchaseOrders?: PurchaseOrder[];
  emailDispatches?: EmailDispatchRecord[];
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

function readCashReserveFromSummaryPayload(
  p: Record<string, unknown>
): number | null {
  const gp =
    p.guardrailPolicies && typeof p.guardrailPolicies === "object"
      ? (p.guardrailPolicies as Record<string, unknown>)
      : null;
  const raw =
    gp && gp.minSafeCashReserveRp !== undefined
      ? gp.minSafeCashReserveRp
      : p.minSafeCashReserveRp;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw;
  }
  return null;
}

function describeApprovalLiveStatus(status: PendingApproval["status"]): {
  label: string;
  toneClass: string;
} {
  switch (status) {
    case "PENDING":
      return {
        label: "Menunggu persetujuan",
        toneClass: "border-amber-300 bg-amber-50 text-[#92400E]",
      };
    case "APPROVED":
      return {
        label: "Disetujui",
        toneClass: "border-emerald-300 bg-emerald-50 text-[#047857]",
      };
    case "EDITED_AND_APPROVED":
      return {
        label: "Disetujui dengan edit",
        toneClass: "border-emerald-300 bg-emerald-50 text-[#047857]",
      };
    case "REJECTED":
      return {
        label: "Ditolak",
        toneClass: "border-rose-300 bg-rose-50 text-[#B91C1C]",
      };
    case "SUPERSEDED":
      return {
        label: "Digantikan revisi",
        toneClass: "border-blue-200 bg-[#EFF6FF] text-[#1D4ED8]",
      };
    case "STALE":
      return {
        label: "Kedaluwarsa (usang)",
        toneClass: "border-slate-300 bg-slate-100 text-[#475569]",
      };
    case "CANCELLED":
      return {
        label: "Dibatalkan",
        toneClass: "border-slate-300 bg-slate-100 text-[#475569]",
      };
  }
}

function describeEmailShort(em?: EmailDispatchRecord): string | null {
  if (!em) return null;
  const modeLabel =
    em.mode === "LIVE_RESEND_API" ? "kotak uji server" : "simulasi lokal";
  switch (em.dispatchStatus) {
    case "ACCEPTED":
      return `Surel diterima Resend (${modeLabel}, tujuan sintetis ${em.to})`;
    case "SIMULATED":
      return `Surel simulasi lokal (tujuan sintetis ${em.to})`;
    case "FAILED":
      return `Surel gagal (${modeLabel}, tujuan sintetis ${em.to})`;
    case "UNKNOWN":
      return `Surel status belum pasti (${modeLabel}, tujuan sintetis ${em.to})`;
    case "PENDING":
      return `Surel menunggu proses (${modeLabel})`;
    default:
      return null;
  }
}

function resolveTriggeredDrafts(
  run: AgentRunRecord,
  allApprovals: PendingApproval[]
): PendingApproval[] {
  const ids = run.triggeredApprovalIds ?? [];
  if (ids.length === 0) return [];
  return ids
    .map((id) => allApprovals.find((a) => a.id === id))
    .filter((a): a is PendingApproval => Boolean(a));
}

function summarizeLiveDraftsStatusText(
  triggeredIds: string[],
  matchedDrafts: PendingApproval[]
): string {
  if (triggeredIds.length === 0) return "";
  if (matchedDrafts.length === 0) {
    return `${triggeredIds.length} draf tercatat saat analisis (status terkini tidak ditemukan pada antrean aktif)`;
  }
  const counts = {
    pending: 0,
    approved: 0,
    editedApproved: 0,
    rejected: 0,
    superseded: 0,
    stale: 0,
    cancelled: 0,
  };
  for (const d of matchedDrafts) {
    if (d.status === "PENDING") counts.pending += 1;
    else if (d.status === "APPROVED") counts.approved += 1;
    else if (d.status === "EDITED_AND_APPROVED") counts.editedApproved += 1;
    else if (d.status === "REJECTED") counts.rejected += 1;
    else if (d.status === "SUPERSEDED") counts.superseded += 1;
    else if (d.status === "STALE") counts.stale += 1;
    else if (d.status === "CANCELLED") counts.cancelled += 1;
  }

  const parts: string[] = [];
  if (counts.approved > 0) parts.push(`${counts.approved} disetujui`);
  if (counts.editedApproved > 0)
    parts.push(`${counts.editedApproved} disetujui dengan edit`);
  if (counts.pending > 0) parts.push(`${counts.pending} menunggu persetujuan`);
  if (counts.superseded > 0) parts.push(`${counts.superseded} digantikan revisi`);
  if (counts.rejected > 0) parts.push(`${counts.rejected} ditolak`);
  if (counts.stale > 0) parts.push(`${counts.stale} kedaluwarsa`);
  if (counts.cancelled > 0) parts.push(`${counts.cancelled} dibatalkan`);

  const statusDetail = parts.join(", ");
  if (counts.pending === matchedDrafts.length) {
    return `Saat analisis: ${triggeredIds.length} draf ditahan HITL. Kondisi terkini: ${statusDetail} (belum ada debit untuk draf ini).`;
  }
  return `Saat analisis: ${triggeredIds.length} draf dibuat. Kondisi terkini: ${statusDetail}.`;
}

function extractRecordedNumericEvidence(
  run: AgentRunRecord,
  allApprovals: PendingApproval[]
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

  // Extract cashflow facts from get_cashflow_summary (reads guardrailPolicies.minSafeCashReserveRp + legacy fallback)
  const cashStep = run.steps.find(
    (s) => s.type === "TOOL_RESULT" && s.toolName === "get_cashflow_summary"
  );
  if (cashStep?.payload && typeof cashStep.payload === "object") {
    const p = cashStep.payload as Record<string, unknown>;
    const bal = Number(p.cashBalanceRp);
    const room = Number(p.spendableRoomRp ?? p.availableToSpendSafelyRp);
    const reserveVal = readCashReserveFromSummaryPayload(p);
    if (Number.isFinite(bal) && Number.isFinite(room)) {
      const reserveText =
        reserveVal !== null ? formatRp(reserveVal) : "tidak tersedia";
      items.push({
        label: "Batas aman kas (saat analisis)",
        value: `Saldo ${formatRp(bal)}, cadangan ${reserveText}, ruang belanja ${formatRp(room)}`,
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

  // Live status for every triggered draft ID (never claims waiting after approval/debit!)
  const triggeredIds = run.triggeredApprovalIds ?? [];
  const matchedDrafts = resolveTriggeredDrafts(run, allApprovals);
  const reportCount = run.generatedReportIds?.length ?? 0;
  items.push({
    label: "Status keputusan terkini",
    value:
      triggeredIds.length > 0
        ? summarizeLiveDraftsStatusText(triggeredIds, matchedDrafts)
        : reportCount > 0
          ? `${reportCount} dokumen laporan disusun dari basis data sesi`
          : run.status === "PARTIAL"
            ? "Memerlukan klarifikasi atau penyesuaian (tidak ada draf baru)"
            : "Pembacaan selesai tanpa perubahan saldo atau stok",
  });

  return items.slice(0, 5);
}

function classifyRunOutcomeState(
  run: AgentRunRecord,
  allApprovals: PendingApproval[]
): {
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

  const triggeredIds = run.triggeredApprovalIds ?? [];
  if (triggeredIds.length > 0) {
    const matched = resolveTriggeredDrafts(run, allApprovals);
    if (matched.length > 0) {
      const pendingCount = matched.filter((d) => d.status === "PENDING").length;
      const approvedCount = matched.filter(
        (d) => d.status === "APPROVED" || d.status === "EDITED_AND_APPROVED"
      ).length;
      const editedCount = matched.filter(
        (d) => d.status === "EDITED_AND_APPROVED"
      ).length;
      const supersededCount = matched.filter(
        (d) => d.status === "SUPERSEDED"
      ).length;
      const rejectedCount = matched.filter(
        (d) => d.status === "REJECTED"
      ).length;
      const staleCount = matched.filter((d) => d.status === "STALE").length;
      const cancelledCount = matched.filter(
        (d) => d.status === "CANCELLED"
      ).length;

      if (pendingCount > 0 && approvedCount > 0) {
        return {
          label: `${approvedCount} disetujui, ${pendingCount} menunggu`,
          toneClass: "border-blue-200 bg-[#EFF6FF] text-[#1D4ED8]",
          kind: "hitl",
        };
      }
      if (pendingCount > 0) {
        return {
          label:
            pendingCount > 1
              ? `${pendingCount} draf menunggu`
              : "Menunggu persetujuan",
          toneClass: "border-amber-300 bg-amber-50 text-[#92400E]",
          kind: "hitl",
        };
      }
      if (approvedCount === matched.length) {
        return {
          label:
            editedCount > 0
              ? "Disetujui dengan edit"
              : approvedCount > 1
                ? `${approvedCount} draf disetujui`
                : "Disetujui",
          toneClass: "border-emerald-300 bg-emerald-50 text-[#047857]",
          kind: "done",
        };
      }
      if (supersededCount === matched.length) {
        return {
          label: "Digantikan revisi",
          toneClass: "border-blue-200 bg-[#EFF6FF] text-[#1D4ED8]",
          kind: "done",
        };
      }
      if (rejectedCount === matched.length) {
        return {
          label: "Ditolak pemilik",
          toneClass: "border-rose-300 bg-rose-50 text-[#B91C1C]",
          kind: "infeasible",
        };
      }
      if (staleCount === matched.length) {
        return {
          label: "Kedaluwarsa (usang)",
          toneClass: "border-slate-300 bg-slate-100 text-[#475569]",
          kind: "partial",
        };
      }
      if (cancelledCount === matched.length) {
        return {
          label: "Dibatalkan",
          toneClass: "border-slate-300 bg-slate-100 text-[#475569]",
          kind: "partial",
        };
      }
      return {
        label: "Draf telah diproses",
        toneClass: "border-emerald-300 bg-emerald-50 text-[#047857]",
        kind: "done",
      };
    }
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
  if (
    run.status === "FALLBACK_COMPLETED" ||
    run.actualExecutionMode === "HYBRID_GEMINI_LOCAL"
  ) {
    return {
      label: "Fallback lokal terkontrol",
      toneClass: "border-indigo-200 bg-indigo-50 text-indigo-800",
      kind: "fallback",
    };
  }
  if (run.status === "PARTIAL") {
    return {
      label: "Perlu klarifikasi",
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
  allApprovals = [],
  purchaseOrders = [],
  emailDispatches = [],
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
    () =>
      latestRun ? extractRecordedNumericEvidence(latestRun, allApprovals) : [],
    [latestRun, allApprovals]
  );

  const triggeredLiveDrafts = useMemo(
    () => (latestRun ? resolveTriggeredDrafts(latestRun, allApprovals) : []),
    [latestRun, allApprovals]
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
        : latestRun.replanOfApprovalId ||
            latestRun.modelName.includes("deterministic-revision-engine")
          ? "Revisi Deterministik Lokal (aturan server)"
          : latestRun.modelName === "server-policy-validator"
            ? "Validasi Kebijakan Server"
            : "Mesin Lokal Deterministik";

  const outcomeBadge = classifyRunOutcomeState(latestRun, allApprovals);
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

          {/* Live Status Per Draft ID (Separated cleanly from historical analysis snapshot) */}
          {triggeredLiveDrafts.length > 0 && (
            <div className="rounded-xl border border-[#D7E0EB] bg-white p-3.5">
              <div className="text-xs font-bold text-[#0F172A]">
                Kondisi terkini per draf ({triggeredLiveDrafts.length} ID)
              </div>
              <div className="mt-2 space-y-2">
                {triggeredLiveDrafts.map((d) => {
                  const st = describeApprovalLiveStatus(d.status);
                  const linkedPo = d.resultingPoId
                    ? purchaseOrders.find((p) => p.id === d.resultingPoId)
                    : purchaseOrders.find((p) => p.approvalId === d.id);
                  const linkedEmail =
                    (d.dispatchId
                      ? emailDispatches.find(
                          (e) => e.dispatchId === d.dispatchId
                        )
                      : undefined) ??
                    emailDispatches.find((e) => e.approvalId === d.id);
                  const emailText = describeEmailShort(linkedEmail);
                  return (
                    <div
                      key={d.id}
                      className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs tabular-nums"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 font-semibold text-[#0F172A]">
                          <span className="font-mono text-[#1D4ED8]">
                            {d.id}
                          </span>{" "}
                          &bull; {d.title}
                        </div>
                        <span
                          className={`shrink-0 rounded-md border px-2 py-0.5 text-xs font-bold ${st.toneClass}`}
                        >
                          {st.label}
                        </span>
                      </div>
                      {(linkedPo || emailText || d.supersededByApprovalId || d.resolutionNote) && (
                        <div className="mt-1 space-y-0.5 text-[11px] text-[#475569]">
                          {linkedPo && (
                            <div>
                              Dokumen:{" "}
                              <strong className="font-mono text-[#0F172A]">
                                {linkedPo.poNumber}
                              </strong>{" "}
                              ({formatRp(linkedPo.totalAmountRp)})
                            </div>
                          )}
                          {d.supersededByApprovalId && (
                            <div>
                              Digantikan oleh{" "}
                              <span className="font-mono font-semibold text-[#1D4ED8]">
                                {d.supersededByApprovalId}
                              </span>
                            </div>
                          )}
                          {emailText && <div>{emailText}</div>}
                          {d.resolutionNote && d.status !== "PENDING" && (
                            <div>Catatan: {d.resolutionNote}</div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="rounded-xl border border-[#E2E8F0] bg-white p-3.5">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-1.5 text-xs">
              <span className="font-bold text-[#475569]">
                Saat analisis ({formatJakartaTime(latestRun.createdAt)})
              </span>
              {triggeredLiveDrafts.some((d) => d.status !== "PENDING") && (
                <span className="text-[11px] text-[#475569]">
                  Arsip ringkasan historis; lihat Kondisi terkini di atas
                </span>
              )}
            </div>
            <FormattedAgentReport content={latestRun.finalReply} />
          </div>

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
