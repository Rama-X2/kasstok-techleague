"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Database,
  GitBranch,
  Layers,
  Loader2,
  ShieldAlert,
  Terminal,
} from "lucide-react";
import { AgentExecutionStep, AgentRunRecord } from "@/types/kasstok";

interface ExecutionTracePanelProps {
  latestRun: AgentRunRecord | null;
  isLoading: boolean;
}

function renderInlineFormatting(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
  return tokens.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={idx} className="font-semibold text-zinc-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={idx} className="italic text-zinc-600">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={idx}
          className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[11px] text-blue-900"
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
        className="my-2.5 space-y-1.5 border-l-2 border-stone-200 pl-3.5 text-[13px] leading-relaxed text-zinc-700"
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
          className="mt-4 mb-1.5 text-xs font-bold uppercase tracking-wider text-blue-900"
        >
          {cleanHeading}
        </h4>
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
    const cleanedLine = line.replace(/^🛡️\s*/, "");
    const isHitlCallout = line.includes("Menunggu Otorisasi Manusia");

    if (isHitlCallout) {
      blocks.push(
        <div
          key={`callout-${index}`}
          className="mt-3 rounded-lg border border-amber-200/90 bg-amber-50/70 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-amber-950"
        >
          {renderInlineFormatting(cleanedLine)}
        </div>
      );
      return;
    }

    blocks.push(
      <p
        key={`p-${index}`}
        className="my-1.5 text-[13px] leading-relaxed text-zinc-700"
      >
        {renderInlineFormatting(cleanedLine)}
      </p>
    );
  });

  flushBullets("end");
  return <div>{blocks}</div>;
}

export function ExecutionTracePanel({
  latestRun,
  isLoading,
}: ExecutionTracePanelProps) {
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>(
    {}
  );

  const toggleStep = (id: string) => {
    setExpandedSteps((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  if (isLoading) {
    return (
      <div className="rounded-xl border border-stone-200 bg-white p-6">
        <div className="flex items-center gap-3.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-950 text-white">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-zinc-900">
              Menjalankan Audit Data &amp; Simulasi Pengadaan...
            </h3>
            <p className="text-xs text-zinc-500">
              Memeriksa inventori gudang, saldo kas aktif, penawaran pemasok, dan mengevaluasi batas kendali.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!latestRun) {
    return (
      <div className="rounded-xl border border-dashed border-stone-300 bg-white/60 px-6 py-10 text-center">
        <Layers className="mx-auto mb-2.5 h-7 w-7 text-stone-400" />
        <h3 className="text-sm font-semibold text-zinc-800">
          Log Analisis &amp; Eksekusi Sistem Siap Merekam
        </h3>
        <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-zinc-500">
          Pilih perintah cepat di atas atau masukkan instruksi operasional untuk melihat rangkaian kueri basis data, perbandingan pemasok, dan keputusan gerbang kendali secara transparan.
        </p>
      </div>
    );
  }

  const renderStepNodeStyle = (step: AgentExecutionStep) => {
    switch (step.type) {
      case "PLANNING":
        return {
          dot: "bg-blue-900 text-white border-blue-900",
          icon: <GitBranch className="h-3.5 w-3.5" />,
          tag: "PERENCANAAN",
          tagClass: "bg-blue-50 text-blue-900 border-blue-200",
        };
      case "THOUGHT":
        return {
          dot: "bg-zinc-800 text-white border-zinc-800",
          icon: <Layers className="h-3.5 w-3.5" />,
          tag: "PENALARAN",
          tagClass: "bg-zinc-100 text-zinc-700 border-zinc-200",
        };
      case "TOOL_CALL":
        return {
          dot: "bg-white text-blue-900 border-blue-300",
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
              : "bg-stone-100 text-zinc-700 border-stone-200",
        };
      case "TOOL_RESULT":
        return {
          dot: "bg-stone-100 text-zinc-700 border-stone-300",
          icon: <Database className="h-3.5 w-3.5" />,
          tag: "DATA DITERIMA",
          tagClass: "bg-stone-100 text-zinc-600 border-stone-200",
        };
      case "HITL_GATE":
        return {
          dot: "bg-amber-600 text-white border-amber-600",
          icon: <ShieldAlert className="h-3.5 w-3.5" />,
          tag: "DITAHAN • HITL GATE",
          tagClass: "bg-amber-50 text-amber-900 border-amber-300",
        };
      case "FINAL_ANSWER":
        return {
          dot: "bg-zinc-900 text-white border-zinc-900",
          icon: <CheckCircle2 className="h-3.5 w-3.5" />,
          tag: "SELESAI",
          tagClass: "bg-zinc-100 text-zinc-800 border-zinc-300",
        };
    }
  };

  return (
    <div className="space-y-4">
      {/* Clean Executive Summary Report */}
      <div className="rounded-xl border border-stone-200 bg-white p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
          <div>
            <h3 className="text-sm font-bold tracking-tight text-zinc-900">
              Ringkasan Analisis &amp; Rekomendasi
            </h3>
            <p className="mt-0.5 font-mono text-[11px] text-zinc-500">
              {latestRun.engineMode === "LIVE_GEMINI_API"
                ? `Engine: Google Gemini (${latestRun.modelName})`
                : "Engine: Lokal Deterministik (Tambahkan GEMINI_API_KEY untuk live LLM)"}
            </p>
          </div>
          <span className="rounded-md border border-stone-200 bg-stone-50 px-2.5 py-1 font-mono text-[11px] font-semibold text-zinc-600 tabular-nums">
            {latestRun.steps.length} tahap terekam
          </span>
        </div>

        <FormattedAgentReport content={latestRun.finalReply} />
      </div>

      {/* Vertical Timeline Inspector (Stripe / Linear style) */}
      <div className="rounded-xl border border-stone-200 bg-white p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
          <div>
            <h4 className="text-sm font-bold tracking-tight text-zinc-900">
              Jejak Eksekusi Sistem (Tool Calling Inspector)
            </h4>
            <p className="text-xs text-zinc-500">
              Klik <span className="font-mono font-semibold text-zinc-700">Payload</span> pada langkah mana saja untuk memeriksa argumen dan keluaran JSON asli.
            </p>
          </div>
        </div>

        <div className="relative ml-3 space-y-3 border-l border-stone-200 pl-5">
          {latestRun.steps.map((step) => {
            const hasPayload = step.payload !== undefined;
            const isOpen = Boolean(expandedSteps[step.id]);
            const visual = renderStepNodeStyle(step);

            return (
              <div key={step.id} className="relative">
                {/* Timeline Dot */}
                <span
                  className={`absolute -left-[31px] top-2.5 flex h-6 w-6 items-center justify-center rounded-full border ${visual.dot}`}
                >
                  {visual.icon}
                </span>

                <div
                  className={`overflow-hidden rounded-lg border transition ${
                    step.type === "HITL_GATE"
                      ? "border-amber-300 bg-amber-50/40"
                      : "border-stone-200/90 bg-stone-50/40 hover:bg-stone-50"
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
                        <span className="font-mono text-[11px] font-semibold text-zinc-400 tabular-nums">
                          {String(step.stepNumber).padStart(2, "0")}
                        </span>
                        <span className="text-xs font-bold text-zinc-900">
                          {step.title}
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${visual.tagClass}`}
                        >
                          {visual.tag}
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-zinc-600">
                        {step.detail}
                      </p>
                    </div>

                    {hasPayload && (
                      <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded border border-stone-200 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-zinc-600 hover:border-blue-300 hover:text-blue-900">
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
                    <div className="border-t border-stone-200 bg-zinc-950 p-3.5 text-[11px] text-zinc-200">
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
  );
}
