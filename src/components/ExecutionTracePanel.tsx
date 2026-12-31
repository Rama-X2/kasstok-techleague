"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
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

interface ExecutionTracePanelProps {
  latestRun: AgentRunRecord | null;
  isLoading: boolean;
  generatedReports?: GeneratedReport[];
  store?: StoreProfile;
}

function renderInlineFormatting(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
  return tokens.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={idx} className="italic text-slate-600">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={idx}
          className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-blue-700"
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
        className="my-2.5 space-y-1.5 border-l-2 border-blue-200 pl-3.5 text-[13px] leading-relaxed text-slate-700"
      >
        {bulletBuffer.map((item, idx) => (
          <li key={idx} className="relative">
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
          className="mt-4 mb-1.5 text-xs font-bold uppercase tracking-wider text-blue-700"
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
          className="mt-3.5 mb-1.5 flex items-start gap-2 text-[13px] font-bold text-slate-900"
        >
          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-blue-600/10 text-[11px] font-bold text-blue-700 tabular-nums">
            {numSectionMatch[1]}
          </span>
          <span className="leading-snug">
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
          className="mt-3 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-amber-950"
        >
          {renderInlineFormatting(line)}
        </div>
      );
      return;
    }

    blocks.push(
      <p
        key={`p-${index}`}
        className="my-1.5 text-[13px] leading-relaxed text-slate-700"
      >
        {renderInlineFormatting(line)}
      </p>
    );
  });

  flushBullets("end");
  return <div className="tabular-nums">{blocks}</div>;
}

export function ExecutionTracePanel({
  latestRun,
  isLoading,
  generatedReports = [],
  store,
}: ExecutionTracePanelProps) {
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>(
    {}
  );
  const [expandFullTrace, setExpandFullTrace] = useState(false);
  const [exportingKey, setExportingKey] = useState<string | null>(null);

  const handleOfficeDownload = async (
    rep: GeneratedReport,
    format: "xlsx" | "docx"
  ) => {
    const key = `${rep.id}-${format}`;
    setExportingKey(key);
    try {
      await downloadBusinessReportOffice(rep, format);
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : `Gagal mengunduh file ${format.toUpperCase()}.`
      );
    } finally {
      setExportingKey(null);
    }
  };

  const toggleStep = (id: string) => {
    setExpandedSteps((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
        <div className="flex items-center gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Menjalankan Audit Data &amp; Simulasi Pengadaan...
            </h3>
            <p className="text-xs text-slate-500">
              Memeriksa inventori gudang, pesanan pembeli, saldo kas aktif,
              penawaran pemasok, dan mengevaluasi batas kendali.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!latestRun) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white/80 px-6 py-10 text-center">
        <Layers className="mx-auto mb-2.5 h-7 w-7 text-slate-400" />
        <h3 className="text-sm font-semibold text-slate-800">
          Log Analisis &amp; Eksekusi Sistem Siap Merekam
        </h3>
        <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500">
          Pilih perintah cepat di atas atau masukkan instruksi operasional untuk
          melihat rangkaian kueri basis data, dokumen laporan siap unduh, dan
          keputusan gerbang kendali secara transparan.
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

  const renderStepNodeStyle = (step: AgentExecutionStep) => {
    switch (step.type) {
      case "PLANNING":
        return {
          dot: "bg-blue-600 text-white border-blue-600",
          icon: <GitBranch className="h-3.5 w-3.5" />,
          tag: "PERENCANAAN",
          tagClass: "bg-blue-50 text-blue-700 border-blue-200",
        };
      case "THOUGHT":
        return {
          dot: "bg-slate-800 text-white border-slate-800",
          icon: <Layers className="h-3.5 w-3.5" />,
          tag: "PENALARAN",
          tagClass: "bg-slate-100 text-slate-700 border-slate-200",
        };
      case "TOOL_CALL":
        return {
          dot: "bg-white text-blue-600 border-blue-300",
          icon: <Terminal className="h-3.5 w-3.5" />,
          tag:
            step.toolCategory === "CRITICAL_WRITE"
              ? "AKSI KRITIS"
              : step.toolCategory === "SAFE_COMPUTE"
                ? "KALKULASI"
                : "KUERI DATA",
          tagClass:
            step.toolCategory === "CRITICAL_WRITE"
              ? "bg-rose-50 text-rose-800 border-rose-200"
              : "bg-slate-100 text-slate-700 border-slate-200",
        };
      case "TOOL_RESULT":
        return {
          dot: "bg-slate-100 text-slate-700 border-slate-300",
          icon: <Database className="h-3.5 w-3.5" />,
          tag: "DATA DITERIMA",
          tagClass: "bg-slate-100 text-slate-600 border-slate-200",
        };
      case "HITL_GATE":
        return {
          dot: "bg-amber-500 text-white border-amber-500",
          icon: <ShieldAlert className="h-3.5 w-3.5" />,
          tag: "DITAHAN • HITL GATE",
          tagClass: "bg-amber-50 text-amber-900 border-amber-300",
        };
      case "FINAL_ANSWER":
        return {
          dot: "bg-slate-900 text-white border-slate-900",
          icon: <CheckCircle2 className="h-3.5 w-3.5" />,
          tag: "SELESAI",
          tagClass: "bg-slate-100 text-slate-800 border-slate-300",
        };
    }
  };

  return (
    <div className="space-y-4">
      {/* Executive Summary Report */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/80 px-4 py-3.5 sm:px-5">
          <div>
            <h3 className="text-sm font-bold tracking-tight text-slate-900">
              Ringkasan Analisis &amp; Rekomendasi
            </h3>
            <p className="mt-0.5 font-mono text-[11px] text-slate-500">
              {latestRun.engineMode === "LIVE_GEMINI_API"
                ? `Engine: Google Gemini (${latestRun.modelName})`
                : "Engine: Lokal Deterministik (Tambahkan GEMINI_API_KEY untuk live LLM)"}
            </p>
          </div>
          <span className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-slate-600 tabular-nums">
            {latestRun.steps.length} tahap terekam
          </span>
        </div>

        <div className="p-4 sm:p-5">
          <FormattedAgentReport content={latestRun.finalReply} />

          {/* Embedded Generated Report Document Cards (PDF & CSV) */}
          {runReports.length > 0 && store && (
            <div className="mt-4 space-y-3 border-t border-slate-200/80 pt-4">
              <div className="text-[11px] font-bold uppercase tracking-wider text-blue-700">
                Dokumen Laporan Resmi Siap Unduh ({runReports.length} Berkas)
              </div>
              {runReports.map((rep) => (
                <div
                  key={rep.id}
                  className="rounded-xl border border-blue-200/90 bg-blue-50/50 p-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white shadow-xs">
                        <FileText className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900">
                          {rep.title}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-600">
                          {rep.rows.length} baris data &bull; ID{" "}
                          <span className="font-mono">{rep.id}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {rep.summaryMetrics.map((m) => (
                      <div
                        key={m.label}
                        className="rounded-lg border border-blue-100 bg-white px-2.5 py-1.5 tabular-nums"
                      >
                        <div className="text-[9.5px] font-bold uppercase text-slate-400">
                          {m.label}
                        </div>
                        <div className="mt-0.5 text-xs font-bold text-slate-900">
                          {m.value}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => openPrintableBusinessReport(rep, store)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-blue-700"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      Buka / Cetak PDF
                    </button>
                    <button
                      type="button"
                      disabled={exportingKey !== null}
                      onClick={() => handleOfficeDownload(rep, "xlsx")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {exportingKey === `${rep.id}-xlsx`
                        ? "Menyusun..."
                        : "Excel (.xlsx)"}
                    </button>
                    <button
                      type="button"
                      disabled={exportingKey !== null}
                      onClick={() => handleOfficeDownload(rep, "docx")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-800 transition hover:bg-indigo-100 disabled:opacity-50"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      {exportingKey === `${rep.id}-docx`
                        ? "Menyusun..."
                        : "Word (.docx)"}
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadBusinessReportCsv(rep)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      CSV
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Vertical Timeline Inspector */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/80 px-4 py-3.5 sm:px-5">
          <div>
            <h4 className="text-sm font-bold tracking-tight text-slate-900">
              Jejak Eksekusi Sistem (Tool Calling Inspector)
            </h4>
            <p className="mt-0.5 text-xs text-slate-500">
              Klik{" "}
              <span className="font-mono font-semibold text-slate-700">
                Payload
              </span>{" "}
              pada langkah mana saja untuk memeriksa argumen dan keluaran JSON
              asli.
            </p>
          </div>
          {latestRun.steps.length > 6 && (
            <button
              type="button"
              onClick={() => setExpandFullTrace((v) => !v)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-100"
            >
              {expandFullTrace
                ? "Ringkas Panel"
                : `Perluas Penuh (${latestRun.steps.length})`}
            </button>
          )}
        </div>

        <div
          className={`p-4 sm:p-5 ${
            !expandFullTrace && latestRun.steps.length > 6
              ? "max-h-[430px] overflow-y-auto"
              : ""
          }`}
        >
          <div className="relative ml-3 space-y-3 border-l-2 border-slate-200 pl-5">
            {latestRun.steps.map((step) => {
              const hasPayload = step.payload !== undefined;
              const isOpen = Boolean(expandedSteps[step.id]);
              const visual = renderStepNodeStyle(step);

              return (
                <div key={step.id} className="relative">
                  {/* Timeline Dot */}
                  <span
                    className={`absolute -left-[32px] top-2.5 flex h-6 w-6 items-center justify-center rounded-full border ${visual.dot}`}
                  >
                    {visual.icon}
                  </span>

                  <div
                    className={`overflow-hidden rounded-xl border transition ${
                      step.type === "HITL_GATE"
                        ? "border-amber-300 bg-amber-50/50"
                        : "border-slate-200 bg-slate-50/60 hover:bg-slate-50"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => hasPayload && toggleStep(step.id)}
                      className={`flex w-full items-start justify-between gap-3 px-3.5 py-2.5 text-left ${
                        hasPayload ? "cursor-pointer" : "cursor-default"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-semibold text-slate-400 tabular-nums">
                            {String(step.stepNumber).padStart(2, "0")}
                          </span>
                          <span className="text-xs font-bold text-slate-900">
                            {step.title}
                          </span>
                          <span
                            className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${visual.tagClass}`}
                          >
                            {visual.tag}
                          </span>
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-slate-600">
                          {step.detail}
                        </p>
                      </div>

                      {hasPayload && (
                        <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600 hover:border-blue-300 hover:text-blue-700">
                          <Code2 className="h-3 w-3" />
                          Payload
                          {isOpen ? (
                            <ChevronDown className="h-3 w-3" />
                          ) : (
                            <ChevronRight className="h-3 w-3" />
                          )}
                        </span>
                      )}
                    </button>

                    {hasPayload && isOpen && (
                      <div className="border-t border-slate-200 bg-slate-950 p-3.5 text-[11px] text-slate-200">
                        <pre className="max-h-64 overflow-auto font-mono leading-relaxed">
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
      </div>
    </div>
  );
}
