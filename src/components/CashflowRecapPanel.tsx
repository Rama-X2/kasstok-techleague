"use client";

import React, { useRef, useState } from "react";
import {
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
import { DailyRecapSummary } from "@/lib/daily-recap";
import { formatRp } from "@/lib/pdf-po";
import {
  downloadTableOffice,
  parseSpreadsheetFile,
} from "@/lib/report-export";
import {
  CashTransaction,
  KasStokDatabase,
  Product,
} from "@/types/kasstok";

const TEMPLATE_DAILY_CSV = `sku,qty_sold,channel
FAS-Koko-L,3,Shopee Mall UMKM
FAS-Pash-Htm,7,TikTok Shop
HOM-LunchBox-3S,5,Tokopedia
ELK-GaN-33W,4,Shopee Mall UMKM
EXPENSE,125000,Biaya iklan Shopee Ads & packing harian`;

interface CashflowRecapPanelProps {
  transactions: CashTransaction[];
  cashBalanceRp: number;
  minSafeCashReserveRp: number;
  onOpenAddCash: () => void;
  onExportCashCsv: () => void;
  onSendCsvToAgent: (csvText: string) => void;
  onCommittedRecap: (
    updatedDb: KasStokDatabase,
    newlyCritical: Product[],
    summaryText: string
  ) => void;
}

function downloadTemplateCsv(): void {
  const blob = new Blob(["\uFEFF" + TEMPLATE_DAILY_CSV], {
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

export function CashflowRecapPanel({
  transactions,
  cashBalanceRp,
  minSafeCashReserveRp,
  onOpenAddCash,
  onExportCashCsv,
  onSendCsvToAgent,
  onCommittedRecap,
}: CashflowRecapPanelProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [ledgerFilter, setLedgerFilter] = useState<"ALL" | "IN" | "OUT">("ALL");
  const [txSearch, setTxSearch] = useState("");
  const [csvText, setCsvText] = useState(TEMPLATE_DAILY_CSV);
  const [csvLabel, setCsvLabel] = useState("Rekap Harian Marketplace");
  const [preview, setPreview] = useState<DailyRecapSummary | null>(null);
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

  const handleCalculatePreview = async (overrideCsv?: string) => {
    const raw = (overrideCsv ?? csvText).trim();
    if (!raw) return;
    setLocalError(null);
    setIsCalculating(true);
    try {
      const res = await fetch("/api/daily-recap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csvContent: raw, commit: false }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Gagal menghitung kalkulasi CSV.");
      }
      setPreview(data.summary);
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : "Gagal membaca berkas CSV."
      );
      setPreview(null);
    } finally {
      setIsCalculating(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLocalError(null);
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
    if (!csvText.trim()) return;
    setLocalError(null);
    setIsBooking(true);
    try {
      const res = await fetch("/api/daily-recap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          csvContent: csvText,
          commit: true,
          label: csvLabel,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Gagal membukukan rekap CSV.");
      }
      setPreview(null);
      onCommittedRecap(
        data.db,
        data.newlyCriticalProducts || [],
        `Rekap CSV (${data.recapRef}) dibukukan! Omzet +${formatRp(data.summary.grossRevenueRp)}, Biaya -${formatRp(data.summary.totalExpensesRp)}, Laba Kotor ${formatRp(data.summary.grossProfitRp)} (${data.summary.grossMarginPercent}%).`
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
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:col-span-7">
          <div className="rounded-2xl border border-slate-300/75 bg-white p-3.5 shadow-[0_1px_3px_rgba(15,23,42,0.06)] sm:p-4">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500 sm:text-[11px]">
              <span>Kas Masuk</span>
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                <ArrowDownLeft className="h-3.5 w-3.5" />
              </span>
            </div>
            <div className="mt-2 text-base font-extrabold tracking-tight text-blue-700 tabular-nums sm:text-xl">
              +{formatRp(totalInRp)}
            </div>
            <div className="mt-1 text-[10.5px] text-slate-500 sm:text-[11px]">
              Penjualan, CSV &amp; settlement
            </div>
          </div>

          <div className="rounded-2xl border border-slate-300/75 bg-white p-3.5 shadow-[0_1px_3px_rgba(15,23,42,0.06)] sm:p-4">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500 sm:text-[11px]">
              <span>Kas Keluar</span>
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
                <ArrowUpRight className="h-3.5 w-3.5" />
              </span>
            </div>
            <div className="mt-2 text-base font-extrabold tracking-tight text-rose-600 tabular-nums sm:text-xl">
              -{formatRp(totalOutRp)}
            </div>
            <div className="mt-1 text-[10.5px] text-slate-500 sm:text-[11px]">
              PO pengadaan &amp; operasional
            </div>
          </div>

          <div className="col-span-2 rounded-2xl border border-slate-300/75 bg-white p-3.5 shadow-[0_1px_3px_rgba(15,23,42,0.06)] sm:col-span-1 sm:p-4">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 sm:text-[11px]">
              Arus Kas Bersih
            </div>
            <div
              className={`mt-2 text-base font-extrabold tracking-tight tabular-nums sm:text-xl ${
                netFlowRp >= 0 ? "text-slate-900" : "text-rose-600"
              }`}
            >
              {netFlowRp >= 0 ? "+" : ""}
              {formatRp(netFlowRp)}
            </div>
            <div className="mt-1 text-[10.5px] text-slate-500 sm:text-[11px]">
              {transactions.length} transaksi tercatat
            </div>
          </div>
        </div>

        {/* Visual Bar Comparison */}
        <div className="rounded-2xl border border-slate-300/75 bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.06)] lg:col-span-5">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <span>Perbandingan Arus Kas</span>
            <span className="font-bold text-slate-800 tabular-nums">
              Saldo: {formatRp(cashBalanceRp)}
            </span>
          </div>
          <div className="mt-3 space-y-2.5 text-xs tabular-nums">
            <div>
              <div className="mb-1 flex justify-between text-[11px]">
                <span className="font-semibold text-slate-700">Kas Masuk</span>
                <span className="font-bold text-blue-700">
                  {formatRp(totalInRp)}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-blue-600"
                  style={{
                    width: `${Math.max(4, Math.round((totalInRp / maxBarRp) * 100))}%`,
                  }}
                />
              </div>
            </div>

            <div>
              <div className="mb-1 flex justify-between text-[11px]">
                <span className="font-semibold text-slate-700">Kas Keluar</span>
                <span className="font-bold text-amber-700">
                  {formatRp(totalOutRp)}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-amber-500"
                  style={{
                    width: `${Math.max(4, Math.round((totalOutRp / maxBarRp) * 100))}%`,
                  }}
                />
              </div>
            </div>

            <div className="pt-0.5 text-[11px] text-slate-500">
              Cadangan kas aman terjaga:{" "}
              <strong className="text-slate-800">
                {formatRp(minSafeCashReserveRp)}
              </strong>
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Daily CSV Upload & Profit Calculator */}
      <div className="overflow-hidden rounded-2xl border border-slate-300/75 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-slate-50/90 px-4 py-3.5 sm:px-5">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Unggah &amp; Kalkulasi Rekap Penjualan / Kas Harian (Excel .xlsx &amp; CSV)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Unggah berkas Microsoft Excel (<code>.xlsx</code>) atau <code>.csv</code> harian dari marketplace untuk menghitung Omzet, HPP, Laba Kotor, Biaya Operasional, lalu bukukan ke Kas + Stok + Order.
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
                setCsvText(TEMPLATE_DAILY_CSV);
                setCsvLabel("Contoh Rekap Harian");
                handleCalculatePreview(TEMPLATE_DAILY_CSV);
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
              onChange={(e) => setCsvText(e.target.value)}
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
              <div className="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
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
                  Klik &ldquo;Hitung Kalkulasi&rdquo; atau &ldquo;Unggah Excel /
                  CSV&rdquo;
                </div>
                <p className="mt-1 max-w-sm text-[11px] text-slate-500">
                  Sistem akan otomatis menghitung Omzet Kotor, HPP Modal, Laba
                  Kotor (%), Biaya Operasional, serta mengecek produk yang
                  stoknya jatuh di bawah batas minimal.
                </p>
              </div>
            ) : (
              <div className="space-y-3.5 rounded-xl border border-blue-200 bg-blue-50/40 p-4">
                <div className="grid grid-cols-2 gap-2.5 tabular-nums sm:grid-cols-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                    <div className="text-[10px] font-bold uppercase text-slate-400">
                      Omzet Harian
                    </div>
                    <div className="mt-0.5 text-sm font-extrabold text-blue-700">
                      {formatRp(preview.grossRevenueRp)}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {preview.totalUnitsSold} unit terjual
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                    <div className="text-[10px] font-bold uppercase text-slate-400">
                      Total HPP Modal
                    </div>
                    <div className="mt-0.5 text-sm font-bold text-slate-800">
                      {formatRp(preview.totalCogsRp)}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {preview.salesRows.length} SKU cocok
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                    <div className="text-[10px] font-bold uppercase text-slate-400">
                      Laba Kotor
                    </div>
                    <div className="mt-0.5 text-sm font-extrabold text-slate-900">
                      {formatRp(preview.grossProfitRp)}
                    </div>
                    <div className="text-[10px] font-semibold text-blue-700">
                      Margin {preview.grossMarginPercent}%
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                    <div className="text-[10px] font-bold uppercase text-slate-400">
                      Biaya Ops
                    </div>
                    <div className="mt-0.5 text-sm font-bold text-amber-800">
                      -{formatRp(preview.totalExpensesRp)}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Net: {formatRp(preview.netCashflowRp)}
                    </div>
                  </div>
                </div>

                <div className="max-h-40 overflow-auto rounded-xl border border-slate-200 bg-white">
                  <table className="w-full text-left text-[11px] tabular-nums">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase text-slate-500">
                      <tr>
                        <th className="px-2.5 py-1.5">SKU / Produk</th>
                        <th className="px-2.5 py-1.5 text-center">Terjual</th>
                        <th className="px-2.5 py-1.5 text-center">Stok Baru</th>
                        <th className="px-2.5 py-1.5 text-right">Laba</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {preview.salesRows.map((r, i) => (
                        <tr key={`${r.sku}-${i}`}>
                          <td className="px-2.5 py-1.5 font-medium text-slate-900">
                            {r.productName}{" "}
                            <span className="font-mono text-[10px] text-slate-400">
                              ({r.channel})
                            </span>
                          </td>
                          <td className="px-2.5 py-1.5 text-center font-bold">
                            -{r.qtySold}
                          </td>
                          <td className="px-2.5 py-1.5 text-center">
                            {r.stockBefore} &rarr;{" "}
                            <strong
                              className={
                                r.becomesUrgent
                                  ? "text-rose-700"
                                  : "text-slate-900"
                              }
                            >
                              {r.projectedStockAfter}
                            </strong>
                            {r.becomesUrgent && (
                              <span className="ml-1 rounded bg-rose-100 px-1 py-0.5 text-[9px] font-bold text-rose-700">
                                KRITIS
                              </span>
                            )}
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-bold text-blue-700">
                            +{formatRp(r.profitRp)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isBooking}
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
                    onClick={() => onSendCsvToAgent(csvText)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 transition hover:bg-slate-50"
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
              <strong className="text-slate-700">&ldquo;{txSearch}&rdquo;</strong>.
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
                    className={`shrink-0 text-xs font-extrabold tabular-nums ${
                      tx.type === "IN" ? "text-blue-700" : "text-rose-600"
                    }`}
                  >
                    {tx.type === "IN" ? "+" : "-"}
                    {formatRp(tx.amountRp)}
                  </div>
                </div>
                <div className="mt-2 flex items-center justify-between text-[10px] text-slate-400">
                  <span className="font-mono">
                    {new Date(tx.timestamp).toLocaleString("id-ID")}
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
                  <th className="px-3.5 py-2.5">Kategori &amp; Keterangan</th>
                  <th className="px-3.5 py-2.5">Referensi</th>
                  <th className="px-3.5 py-2.5 text-center">Jenis</th>
                  <th className="px-3.5 py-2.5 text-right">Nominal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {filteredTx.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50/80">
                    <td className="px-3.5 py-3 font-mono text-[11px] text-slate-500">
                      {new Date(tx.timestamp).toLocaleString("id-ID")}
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
                      className={`px-3.5 py-3 text-right font-bold tabular-nums ${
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
