"use client";

import React, { useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Calculator,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Plus,
  Search,
  Send,
  Upload,
} from "lucide-react";
import {
  DailyRecapSummary,
  UNIFIED_SAMPLE_DAILY_CSV,
} from "@/lib/daily-recap";
import { formatRp } from "@/lib/pdf-po";
import { formatJakartaDateTime } from "@/lib/validation";
import {
  downloadTableOffice,
  parseSpreadsheetFile,
} from "@/lib/report-export";
import {
  CashTransaction,
  KasStokDatabase,
  Product,
  RuntimeInfo,
  StockHealthStatus,
} from "@/types/kasstok";

interface CashflowRecapPanelProps {
  transactions: CashTransaction[];
  cashBalanceRp: number;
  minSafeCashReserveRp: number;
  currentVersion: number;
  onOpenAddCash: () => void;
  onExportCashCsv: () => void;
  onSendCsvToAgent: (csvText: string, label: string) => void;
  onCommittedRecap: (
    updatedDb: KasStokDatabase,
    updatedVersion: number,
    updatedRuntimeInfo: RuntimeInfo | undefined,
    transitionedProducts: Array<{
      product: Product;
      previousStatus: StockHealthStatus;
    }>,
    summaryText: string
  ) => void;
  onConflictReload: (message: string) => Promise<void>;
}

function downloadTemplateCsv(): void {
  const blob = new Blob(["\uFEFF" + UNIFIED_SAMPLE_DAILY_CSV], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", "kasstok-template-rekap-harian.csv");
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function makeRecapIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `RCP-${crypto.randomUUID().slice(0, 12).toUpperCase()}`;
  }
  return `RCP-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

function formatSignedRp(val: number): string {
  const rounded = Math.round(val);
  if (rounded < 0) return `-${formatRp(Math.abs(rounded))}`;
  if (rounded > 0) return `+${formatRp(rounded)}`;
  return formatRp(0);
}

export function CashflowRecapPanel({
  transactions,
  cashBalanceRp,
  minSafeCashReserveRp,
  currentVersion,
  onOpenAddCash,
  onExportCashCsv,
  onSendCsvToAgent,
  onCommittedRecap,
  onConflictReload,
}: CashflowRecapPanelProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const previewSeqRef = useRef(0);
  const activeBookKeyRef = useRef<string | null>(null);

  const [ledgerFilter, setLedgerFilter] = useState<"ALL" | "IN" | "OUT">("ALL");
  const [txSearch, setTxSearch] = useState("");
  const [csvText, setCsvText] = useState(UNIFIED_SAMPLE_DAILY_CSV);
  const [csvLabel, setCsvLabel] = useState("Rekap Harian Marketplace");
  const [preview, setPreview] = useState<DailyRecapSummary | null>(null);
  const [confirmReserveBreach, setConfirmReserveBreach] = useState(false);
  const [isCalculating, setIsCalculating] = useState(false);
  const [isBooking, setIsBooking] = useState(false);
  const [isExportingOffice, setIsExportingOffice] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const totalInRp = transactions
    .filter((t) => t.type === "IN")
    .reduce((sum, t) => sum + t.amountRp, 0);
  const totalOutRp = transactions
    .filter((t) => t.type === "OUT")
    .reduce((sum, t) => sum + t.amountRp, 0);
  const netFlowRp = totalInRp - totalOutRp;
  const maxBarRp = Math.max(1, totalInRp, totalOutRp);

  const reserveBreached = cashBalanceRp < minSafeCashReserveRp;
  const reserveDeficitRp = reserveBreached
    ? minSafeCashReserveRp - cashBalanceRp
    : 0;

  const filteredTx = transactions.filter((t) => {
    const q = txSearch.trim().toLowerCase();
    if (
      q &&
      !t.category.toLowerCase().includes(q) &&
      !t.description.toLowerCase().includes(q) &&
      !(t.referenceId || t.id).toLowerCase().includes(q)
    ) {
      return false;
    }
    if (ledgerFilter === "IN") return t.type === "IN";
    if (ledgerFilter === "OUT") return t.type === "OUT";
    return true;
  });

  const invalidatePreview = () => {
    previewSeqRef.current += 1;
    activeBookKeyRef.current = null;
    setPreview(null);
    setConfirmReserveBreach(false);
    setLocalError(null);
  };

  const handleCalculatePreview = async (overrideCsv?: string) => {
    const raw = (overrideCsv ?? csvText).trim();
    if (!raw) return;
    const reqId = ++previewSeqRef.current;
    activeBookKeyRef.current = null;
    setLocalError(null);
    setIsCalculating(true);
    try {
      const res = await fetch("/api/daily-recap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csvContent: raw, commit: false }),
      });
      const data = await res.json();
      // Ignore stale responses if user edited text or started a newer request
      if (reqId !== previewSeqRef.current) return;
      if (!res.ok) {
        throw new Error(data.error || "Gagal menghitung kalkulasi CSV.");
      }
      setPreview(data.summary);
      if (data.summary?.isValid) {
        activeBookKeyRef.current = makeRecapIdempotencyKey();
      }
    } catch (err) {
      if (reqId !== previewSeqRef.current) return;
      setLocalError(
        err instanceof Error ? err.message : "Gagal membaca berkas CSV."
      );
      setPreview(null);
    } finally {
      if (reqId === previewSeqRef.current) {
        setIsCalculating(false);
      }
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    invalidatePreview();
    setIsCalculating(true);
    try {
      const parsed = await parseSpreadsheetFile(file);
      setCsvText(parsed.csvText);
      setCsvLabel(
        `${parsed.fileName} (${parsed.sourceFormat.toUpperCase()})`
      );
      e.target.value = "";
      await handleCalculatePreview(parsed.csvText);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : "Gagal membaca berkas Excel (.xlsx) / CSV."
      );
      setIsCalculating(false);
      e.target.value = "";
    }
  };

  const handleExportCashOffice = async (format: "xlsx" | "docx") => {
    setLocalError(null);
    setIsExportingOffice(true);
    try {
      await downloadTableOffice("CASHFLOW", format);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : `Gagal mengekspor Buku Kas (${format.toUpperCase()}).`
      );
    } finally {
      setIsExportingOffice(false);
    }
  };

  const handleDownloadTemplateXlsx = async () => {
    setLocalError(null);
    setIsExportingOffice(true);
    try {
      await downloadTableOffice("TEMPLATE_RECAP", "xlsx");
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : "Gagal mengunduh template Excel (.xlsx)."
      );
    } finally {
      setIsExportingOffice(false);
    }
  };

  const handleBookRecap = async () => {
    if (!csvText.trim() || !preview?.isValid || isBooking) return;
    if (preview.breachesReserve && !confirmReserveBreach) {
      setLocalError(
        "Centang konfirmasi penurunan saldo di bawah cadangan kas aman terlebih dahulu."
      );
      return;
    }
    const bookKey = activeBookKeyRef.current || makeRecapIdempotencyKey();
    activeBookKeyRef.current = bookKey;
    setLocalError(null);
    setIsBooking(true);
    try {
      const res = await fetch("/api/daily-recap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          csvContent: csvText,
          commit: true,
          confirmReserveBreach: preview.breachesReserve
            ? confirmReserveBreach
            : false,
          label: csvLabel,
          expectedVersion: currentVersion,
          idempotencyKey: bookKey,
        }),
      });
      const data = await res.json();
      if (res.status === 409) {
        await onConflictReload(
          data.error ||
            "Versi data telah berubah sebelum rekap dibukukan. Data dimuat ulang."
        );
        invalidatePreview();
        return;
      }
      if (!res.ok) {
        if (data.summary) {
          setPreview(data.summary);
        }
        throw new Error(data.error || "Gagal membukukan rekap CSV.");
      }
      invalidatePreview();
      onCommittedRecap(
        data.db,
        data.version ?? currentVersion + 1,
        data.runtimeInfo,
        data.transitionedProducts || [],
        data.alreadyBooked
          ? `Rekap (${data.recapRef}) sudah pernah dibukukan sebelumnya (pembukuan ganda dicegah).`
          : `Rekap (${data.recapRef}) dibukukan: ${data.summary.totalUnitsSold} unit, Omzet +${formatRp(data.summary.grossRevenueRp)}, HPP standar ${formatRp(data.summary.totalCogsRp)}, Laba Kotor ${formatRp(data.summary.grossProfitRp)} (${data.summary.grossMarginPercent}%), Biaya -${formatRp(data.summary.totalExpensesRp)}.${data.reserveWarning ? ` ${data.reserveWarning}` : ""}`
      );
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : "Gagal membukukan rekap harian."
      );
    } finally {
      setIsBooking(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Row 1: Cashflow Financial Summary & Visual Comparison Bar */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 xl:col-span-7">
          <div className="ks-card min-w-0 p-3.5 sm:p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-[#475569]">
              <span>Kas masuk</span>
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#1D4ED8]">
                <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-2 whitespace-nowrap text-lg font-bold tracking-tight text-[#047857] tabular-nums xl:text-xl">
              +{formatRp(totalInRp)}
            </div>
            <div className="mt-1 text-xs text-[#475569]">
              Penjualan, rekap &amp; pencairan
            </div>
          </div>

          <div className="ks-card min-w-0 p-3.5 sm:p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-[#475569]">
              <span>Kas keluar</span>
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-rose-50 text-[#B91C1C]">
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-2 whitespace-nowrap text-lg font-bold tracking-tight text-[#B91C1C] tabular-nums xl:text-xl">
              -{formatRp(totalOutRp)}
            </div>
            <div className="mt-1 text-xs text-[#475569]">
              PO pengadaan &amp; operasional
            </div>
          </div>

          <div className="ks-card min-w-0 p-3.5 sm:p-4">
            <div className="text-xs font-semibold text-[#475569]">
              Arus kas bersih
            </div>
            <div
              className={`mt-2 whitespace-nowrap text-lg font-bold tracking-tight tabular-nums xl:text-xl ${
                netFlowRp >= 0 ? "text-[#0F172A]" : "text-[#B91C1C]"
              }`}
            >
              {formatSignedRp(netFlowRp)}
            </div>
            <div className="mt-1 text-xs text-[#475569]">
              {transactions.length} transaksi tercatat
            </div>
          </div>
        </div>

        {/* Visual Bar Comparison */}
        <div className="ks-card p-4 xl:col-span-5">
          <div className="flex items-center justify-between text-xs font-semibold text-[#475569]">
            <span>Perbandingan arus kas</span>
            <span className="font-bold text-[#0F172A] tabular-nums">
              Saldo: {formatRp(cashBalanceRp)}
            </span>
          </div>
          <div className="mt-3 space-y-2.5 text-xs tabular-nums">
            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="font-semibold text-[#0F172A]">Kas masuk</span>
                <span className="font-bold text-[#1D4ED8]">
                  {formatRp(totalInRp)}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                <div
                  className="h-full rounded-full bg-[#1D4ED8]"
                  style={{
                    width: `${Math.max(4, Math.round((totalInRp / maxBarRp) * 100))}%`,
                  }}
                />
              </div>
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="font-semibold text-[#0F172A]">Kas keluar</span>
                <span className="font-bold text-[#92400E]">
                  {formatRp(totalOutRp)}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                <div
                  className="h-full rounded-full bg-amber-600"
                  style={{
                    width: `${Math.max(4, Math.round((totalOutRp / maxBarRp) * 100))}%`,
                  }}
                />
              </div>
            </div>

            {reserveBreached ? (
              <div
                role="alert"
                className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-[#B91C1C]"
              >
                Peringatan: saldo berada di bawah cadangan minimum{" "}
                {formatRp(minSafeCashReserveRp)} (defisit{" "}
                {formatRp(reserveDeficitRp)}).
              </div>
            ) : (
              <div className="pt-0.5 text-xs text-[#475569]">
                Cadangan kas aman: minimum{" "}
                <strong className="text-[#0F172A]">
                  {formatRp(minSafeCashReserveRp)}
                </strong>
                , ruang belanja{" "}
                <strong className="text-[#047857]">
                  {formatRp(Math.max(0, cashBalanceRp - minSafeCashReserveRp))}
                </strong>
                .
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Row 2: Daily CSV Upload & Profit Calculator */}
      <div className="overflow-hidden rounded-2xl border border-slate-300/75 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-slate-50/90 px-4 py-3.5 sm:px-5">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Unggah &amp; Kalkulasi Rekap Penjualan / Kas Harian (Excel .xlsx
              &amp; CSV)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Unggah berkas Microsoft Excel (<code>.xlsx</code>) atau{" "}
              <code>.csv</code> harian (maks. 3 MB, nilai statis) untuk
              menghitung Omzet, HPP standar, Laba Kotor, Biaya Operasional, lalu
              bukukan secara atomik.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.csv,.txt"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-blue-700"
            >
              <Upload className="h-3.5 w-3.5" />
              Unggah Excel / CSV
            </button>
            <button
              type="button"
              onClick={() => {
                invalidatePreview();
                setCsvText(UNIFIED_SAMPLE_DAILY_CSV);
                setCsvLabel("Contoh Rekap Harian");
                handleCalculatePreview(UNIFIED_SAMPLE_DAILY_CSV);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-100"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Muat Contoh Data
            </button>
            <button
              type="button"
              disabled={isExportingOffice}
              onClick={handleDownloadTemplateXlsx}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              Template Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={downloadTemplateCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Template CSV
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 p-4 sm:p-5 lg:grid-cols-12">
          {/* Left: Editable CSV Editor */}
          <div className="lg:col-span-5">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Data CSV Harian ({csvLabel})
            </label>
            <textarea
              rows={7}
              value={csvText}
              onChange={(e) => {
                setCsvText(e.target.value);
                invalidatePreview();
              }}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-800 focus:border-blue-600 focus:bg-white focus:outline-none"
            />
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                Format: <code>sku,qty,kanal</code> atau{" "}
                <code>EXPENSE,nominal,ket</code>
              </span>
              <button
                type="button"
                disabled={isCalculating}
                onClick={() => handleCalculatePreview()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50"
              >
                <Calculator className="h-3.5 w-3.5" />
                {isCalculating ? "Menghitung..." : "Hitung Kalkulasi"}
              </button>
            </div>
            {localError && (
              <div
                role="alert"
                className="mt-2 break-words rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-[#B91C1C]"
              >
                {localError}
              </div>
            )}
          </div>

          {/* Right: Live P&L Calculation Preview */}
          <div className="lg:col-span-7">
            {!preview ? (
              <div className="flex h-full min-h-[210px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
                <Calculator className="mb-2 h-6 w-6 text-slate-400" />
                <div className="text-xs font-bold text-slate-700">
                  Klik &quot;Hitung Kalkulasi&quot; atau &quot;Unggah Excel /
                  CSV&quot;
                </div>
                <p className="mt-1 max-w-sm text-[11px] text-slate-500">
                  Sistem memvalidasi seluruh baris secara ketat (tidak ada
                  pembukuan parsial) dan menghitung Omzet, HPP standar, Laba
                  Kotor (%), serta dampak stok kumulatif per produk.
                </p>
              </div>
            ) : (
              <div className="space-y-3.5 rounded-xl border border-blue-200 bg-blue-50/40 p-4">
                {preview.errors.length > 0 && (
                  <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900">
                    <div className="flex items-center gap-1.5 font-bold text-rose-800">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>
                        Ditemukan {preview.errors.length} Kesalahan Validasi
                        (Pembukuan Diblokir)
                      </span>
                    </div>
                    <ul className="mt-1.5 list-inside list-disc space-y-1 text-[11px]">
                      {preview.errors.map((err, idx) => (
                        <li key={idx}>
                          <strong className="font-mono">
                            Baris {err.lineNumber}:
                          </strong>{" "}
                          {err.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2.5 tabular-nums sm:grid-cols-4">
                  <div className="min-w-0 rounded-xl border border-[#D7E0EB] bg-white p-2.5">
                    <div className="text-xs font-semibold text-[#475569]">
                      Omzet harian
                    </div>
                    <div className="mt-0.5 whitespace-nowrap text-sm font-bold text-[#1D4ED8]">
                      {formatRp(preview.grossRevenueRp)}
                    </div>
                    <div className="text-xs text-[#475569]">
                      {preview.totalUnitsSold} unit terjual
                    </div>
                  </div>
                  <div className="min-w-0 rounded-xl border border-[#D7E0EB] bg-white p-2.5">
                    <div className="text-xs font-semibold text-[#475569]">
                      HPP standar
                    </div>
                    <div className="mt-0.5 whitespace-nowrap text-sm font-bold text-[#0F172A]">
                      {formatRp(preview.totalCogsRp)}
                    </div>
                    <div className="text-xs text-[#475569]">
                      {preview.salesRows.length} baris valid
                    </div>
                  </div>
                  <div className="min-w-0 rounded-xl border border-[#D7E0EB] bg-white p-2.5">
                    <div className="text-xs font-semibold text-[#475569]">
                      Laba kotor
                    </div>
                    <div
                      className={`mt-0.5 whitespace-nowrap text-sm font-bold ${
                        preview.grossProfitRp >= 0
                          ? "text-[#047857]"
                          : "text-[#B91C1C]"
                      }`}
                    >
                      {formatSignedRp(preview.grossProfitRp)}
                    </div>
                    <div
                      className={`text-xs font-semibold ${
                        preview.grossMarginPercent >= 0
                          ? "text-[#1D4ED8]"
                          : "text-[#B91C1C]"
                      }`}
                    >
                      Margin {preview.grossMarginPercent}%
                    </div>
                  </div>
                  <div className="min-w-0 rounded-xl border border-[#D7E0EB] bg-white p-2.5">
                    <div className="text-xs font-semibold text-[#475569]">
                      Biaya ops
                    </div>
                    <div className="mt-0.5 whitespace-nowrap text-sm font-bold text-[#92400E]">
                      -{formatRp(preview.totalExpensesRp)}
                    </div>
                    <div
                      className={`whitespace-nowrap text-xs font-semibold ${
                        preview.netCashflowRp >= 0
                          ? "text-[#0F172A]"
                          : "text-[#B91C1C]"
                      }`}
                    >
                      Net: {formatSignedRp(preview.netCashflowRp)}
                    </div>
                  </div>
                </div>

                {/* Projected Balance & Reserve Delta BEFORE Commit (P0.2.4) */}
                {preview.projectedCashAfterRp !== null && (
                  <div
                    className={`rounded-xl border p-3 text-xs tabular-nums ${
                      preview.breachesReserve
                        ? "border-amber-300 bg-amber-50 text-[#92400E]"
                        : "border-[#D7E0EB] bg-white text-[#0F172A]"
                    }`}
                  >
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div>
                        <div className="text-[11px] font-semibold text-[#475569]">
                          Saldo proyeksi setelah komit
                        </div>
                        <div
                          className={`mt-0.5 whitespace-nowrap text-sm font-bold ${
                            preview.breachesReserve
                              ? "text-[#B91C1C]"
                              : "text-[#1D4ED8]"
                          }`}
                        >
                          {formatRp(preview.projectedCashAfterRp)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold text-[#475569]">
                          Selisih terhadap cadangan ({formatRp(minSafeCashReserveRp)})
                        </div>
                        <div
                          className={`mt-0.5 whitespace-nowrap text-sm font-bold ${
                            (preview.reserveDeltaRp ??
                              preview.projectedCashAfterRp - minSafeCashReserveRp) <
                            0
                              ? "text-[#B91C1C]"
                              : "text-[#047857]"
                          }`}
                        >
                          {formatSignedRp(
                            preview.reserveDeltaRp ??
                              preview.projectedCashAfterRp - minSafeCashReserveRp
                          )}
                        </div>
                      </div>
                    </div>

                    {preview.breachesReserve && preview.isValid && (
                      <label className="mt-2.5 flex cursor-pointer items-start gap-2 border-t border-amber-300/70 pt-2.5 text-xs text-[#92400E]">
                        <input
                          type="checkbox"
                          checked={confirmReserveBreach}
                          onChange={(e) =>
                            setConfirmReserveBreach(e.target.checked)
                          }
                          className="mt-0.5 h-4 w-4 shrink-0 accent-[#92400E]"
                        />
                        <span>
                          <strong>Peringatan cadangan kas:</strong> Pembukuan
                          rekap ini menurunkan saldo menjadi{" "}
                          <strong className="whitespace-nowrap">
                            {formatRp(preview.projectedCashAfterRp)}
                          </strong>{" "}
                          (kurang{" "}
                          <strong className="whitespace-nowrap">
                            {formatRp(preview.reserveDeficitRp)}
                          </strong>{" "}
                          dari cadangan minimum{" "}
                          <strong className="whitespace-nowrap">
                            {formatRp(minSafeCashReserveRp)}
                          </strong>
                          ). Saya mengonfirmasi pembukuan rekap ini.
                        </span>
                      </label>
                    )}
                  </div>
                )}

                {preview.salesRows.length > 0 && (
                  <>
                    {/* Mobile-friendly recap breakdown cards (easy to read Laba column on 390px!) */}
                    <div className="space-y-2 sm:hidden">
                      {preview.salesRows.map((r, i) => (
                        <div
                          key={`${r.sku}-${r.lineNumber}-${i}`}
                          className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs tabular-nums"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900">
                                {r.productName}
                              </div>
                              <div className="font-mono text-[11px] text-slate-500">
                                {r.sku} &bull; {r.channel}
                              </div>
                            </div>
                            <span
                              className={`shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 font-bold ${
                                r.profitRp >= 0
                                  ? "bg-emerald-50 text-[#047857]"
                                  : "bg-rose-50 text-[#B91C1C]"
                              }`}
                            >
                              Laba {formatSignedRp(r.profitRp)}
                            </span>
                          </div>
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-1.5 text-[11px] text-slate-600">
                            <span>
                              Terjual: <strong className="text-slate-900">-{r.qtySold}</strong>
                            </span>
                            <span>
                              Stok: {r.stockBefore} &rarr;{" "}
                              <strong
                                className={
                                  r.projectedStockAfter < 0 || r.becomesUrgent
                                    ? "text-rose-700"
                                    : "text-slate-900"
                                }
                              >
                                {r.projectedStockAfter}
                              </strong>
                              {r.projectedStockAfter < 0 ? (
                                <span className="ml-1 rounded bg-rose-100 px-1 py-0.5 text-[9px] font-bold text-rose-700">
                                  OVERSELL
                                </span>
                              ) : r.becomesUrgent ? (
                                <span className="ml-1 rounded bg-amber-100 px-1 py-0.5 text-[9px] font-bold text-amber-800">
                                  ROP
                                </span>
                              ) : null}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Desktop/Tablet recap table */}
                    <div className="hidden max-h-44 overflow-auto rounded-xl border border-slate-200 bg-white sm:block">
                      <table className="w-full text-left text-[11px] tabular-nums">
                        <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase text-slate-500">
                          <tr>
                            <th className="px-2.5 py-1.5">SKU / Kanal</th>
                            <th className="px-2.5 py-1.5 text-center">Terjual</th>
                            <th className="px-2.5 py-1.5 text-center">
                              Proyeksi Stok
                            </th>
                            <th className="px-2.5 py-1.5 text-right">Laba</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {preview.salesRows.map((r, i) => (
                            <tr key={`${r.sku}-${r.lineNumber}-${i}`}>
                              <td className="px-2.5 py-1.5 font-medium text-slate-900">
                                {r.productName}{" "}
                                <span className="font-mono text-[10px] text-slate-400">
                                  ({r.channel})
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-2.5 py-1.5 text-center font-bold">
                                -{r.qtySold}
                              </td>
                              <td className="whitespace-nowrap px-2.5 py-1.5 text-center">
                                {r.stockBefore} &rarr;{" "}
                                <strong
                                  className={
                                    r.projectedStockAfter < 0 || r.becomesUrgent
                                      ? "text-rose-700"
                                      : "text-slate-900"
                                  }
                                >
                                  {r.projectedStockAfter}
                                </strong>
                                {r.projectedStockAfter < 0 ? (
                                  <span className="ml-1 rounded bg-rose-100 px-1 py-0.5 text-[9px] font-bold text-rose-700">
                                    OVERSELL
                                  </span>
                                ) : r.becomesUrgent ? (
                                  <span className="ml-1 rounded bg-amber-100 px-1 py-0.5 text-[9px] font-bold text-amber-800">
                                    ROP
                                  </span>
                                ) : null}
                              </td>
                              <td
                                className={`whitespace-nowrap px-2.5 py-1.5 text-right font-bold ${
                                  r.profitRp >= 0
                                    ? "text-[#047857]"
                                    : "text-[#B91C1C]"
                                }`}
                              >
                                {formatSignedRp(r.profitRp)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}

                <div className="space-y-0.5 text-[10.5px] text-slate-600">
                  <div>{preview.syntheticBuyerAssumptionNote}</div>
                  <div>{preview.costBasisNote}</div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={
                      isBooking ||
                      !preview.isValid ||
                      (preview.breachesReserve && !confirmReserveBreach)
                    }
                    onClick={handleBookRecap}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {isBooking
                      ? "Membukukan..."
                      : "Bukukan ke Buku Kas & Kurangi Stok"}
                  </button>
                  <button
                    type="button"
                    disabled={!preview.isValid}
                    onClick={() => onSendCsvToAgent(csvText, csvLabel)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 transition hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5 text-blue-600" />
                    Analisis di Agen AI
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Row 3: Complete Cashflow Ledger Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-300/75 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/90 px-4 py-3.5 sm:px-5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["ALL", `Semua (${transactions.length})`],
                [
                  "IN",
                  `Kas Masuk (${transactions.filter((t) => t.type === "IN").length})`,
                ],
                [
                  "OUT",
                  `Kas Keluar (${transactions.filter((t) => t.type === "OUT").length})`,
                ],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setLedgerFilter(key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  ledgerFilter === key
                    ? "bg-slate-900 text-white"
                    : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-52">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={txSearch}
                onChange={(e) => setTxSearch(e.target.value)}
                placeholder="Cari transaksi..."
                className="w-full rounded-xl border border-slate-300 bg-white py-1.5 pr-2.5 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={onOpenAddCash}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-blue-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Catat Kas Manual
            </button>
            <button
              type="button"
              disabled={isExportingOffice}
              onClick={() => handleExportCashOffice("xlsx")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Excel (.xlsx)
            </button>
            <button
              type="button"
              disabled={isExportingOffice}
              onClick={() => handleExportCashOffice("docx")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-800 transition hover:bg-indigo-100 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              Word (.docx)
            </button>
            <button
              type="button"
              onClick={onExportCashCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5">
          {filteredTx.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-xs text-slate-500">
              Tidak ada transaksi kas yang cocok dengan filter atau kata kunci{" "}
              <strong className="text-slate-700">&quot;{txSearch}&quot;</strong>.
            </div>
          ) : (
            <>
              {/* Mobile Ledger Cards */}
              <div className="space-y-2.5 md:hidden">
                {filteredTx.map((tx) => (
                  <div
                    key={tx.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900">
                          {tx.category}
                        </div>
                        <div className="mt-0.5 text-[11px] leading-snug text-slate-500">
                          {tx.description}
                        </div>
                      </div>
                      <div
                        className={`shrink-0 whitespace-nowrap text-xs font-extrabold tabular-nums ${
                          tx.type === "IN" ? "text-blue-700" : "text-rose-600"
                        }`}
                      >
                        {tx.type === "IN" ? "+" : "-"}
                        {formatRp(tx.amountRp)}
                      </div>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-[10px] text-slate-400">
                      <span className="font-mono">
                        {formatJakartaDateTime(tx.timestamp)}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono font-bold ${
                          tx.type === "IN"
                            ? "bg-blue-50 text-blue-700"
                            : "bg-amber-50 text-amber-800"
                        }`}
                      >
                        {tx.type === "IN" ? "MASUK" : "KELUAR"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Ledger Table */}
              <div className="hidden overflow-x-auto rounded-xl border border-slate-200 md:block">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-3.5 py-2.5">Waktu</th>
                      <th className="px-3.5 py-2.5">
                        Kategori &amp; Keterangan
                      </th>
                      <th className="px-3.5 py-2.5">Referensi</th>
                      <th className="px-3.5 py-2.5 text-center">Jenis</th>
                      <th className="px-3.5 py-2.5 text-right">Nominal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {filteredTx.map((tx) => (
                      <tr key={tx.id} className="hover:bg-slate-50/80">
                        <td className="whitespace-nowrap px-3.5 py-3 font-mono text-[11px] text-slate-500">
                          {formatJakartaDateTime(tx.timestamp)}
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="font-semibold text-slate-900">
                            {tx.category}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {tx.description}
                          </div>
                        </td>
                        <td className="px-3.5 py-3 font-mono text-[11px] text-slate-500">
                          {tx.referenceId || tx.id}
                        </td>
                        <td className="px-3.5 py-3 text-center">
                          <span
                            className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${
                              tx.type === "IN"
                                ? "border-blue-200 bg-blue-50 text-blue-700"
                                : "border-amber-200 bg-amber-50 text-amber-800"
                            }`}
                          >
                            {tx.type === "IN" ? "MASUK" : "KELUAR"}
                          </span>
                        </td>
                        <td
                          className={`whitespace-nowrap px-3.5 py-3 text-right font-bold tabular-nums ${
                            tx.type === "IN" ? "text-blue-700" : "text-rose-600"
                          }`}
                        >
                          {tx.type === "IN" ? "+" : "-"}
                          {formatRp(tx.amountRp)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
