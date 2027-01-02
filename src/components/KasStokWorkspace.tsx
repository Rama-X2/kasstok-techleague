"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Boxes,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  LayoutDashboard,
  LayoutGrid,
  List,
  Mail,
  Menu,
  MessageSquare,
  Pencil,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  Tag,
  Trash2,
  Truck,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import {
  AgentIntent,
  AgentRunRecord,
  BusinessReportType,
  EmailDispatchRecord,
  GeneratedReport,
  KasStokDatabase,
  Product,
  PurchaseOrder,
  RuntimeInfo,
  StockHealthStatus,
  Supplier,
} from "@/types/kasstok";
import {
  ApprovalResolveRequest,
  ApprovalReviseRequest,
} from "./ApprovalGateCard";
import { ApprovalQueue, DecisionProofRecord } from "./ApprovalQueue";
import { CashflowRecapPanel } from "./CashflowRecapPanel";
import { ExecutionTracePanel } from "./ExecutionTracePanel";
import { FloatingAgentChat } from "./FloatingAgentChat";
import {
  AddCashModal,
  AddProductModal,
  AddSupplierModal,
  EditProductModal,
  EditSupplierModal,
  ModalSubmitResult,
  QuickSaleModal,
  StockActionModal,
} from "./OperationsModals";
import { SummaryMetrics } from "./SummaryMetrics";
import {
  describeDispatchStatusLabel,
  formatRp,
  openPrintablePurchaseOrder,
} from "@/lib/pdf-po";
import {
  downloadBusinessReportCsv,
  downloadBusinessReportOffice,
  downloadTableOffice,
  openPrintableBusinessReport,
  parseSpreadsheetFile,
} from "@/lib/report-export";
import { UNIFIED_SAMPLE_DAILY_CSV } from "@/lib/daily-recap";
import { resolvePlanApprovalContext } from "@/lib/agent/policy";
import {
  escapeCsvCell,
  formatJakartaDateTime,
  formatJakartaTime,
  jakartaDateSlug,
} from "@/lib/validation";

interface KasStokWorkspaceProps {
  initialDb: KasStokDatabase;
  runtimeInfo: RuntimeInfo;
}

type ActiveTab =
  | "COMMAND_CENTER"
  | "CASHFLOW"
  | "INVENTORY"
  | "PROCUREMENT"
  | "GUARDRAILS";

const QUICK_SCENARIOS: Array<{
  title: string;
  hint: string;
  prompt: string;
  intent: AgentIntent;
}> = [
  {
    title: "Audit stok kritis & siapkan PO aman kas",
    hint: "Bandingkan 3 pemasok, jaga cadangan kas & siapkan draf PO",
    prompt:
      "Cek barang yang stoknya kritis minggu ini, sesuaikan dengan batas aman saldo kas toko, bandingkan harga grosir supplier terbaik, lalu siapkan draf Purchase Order.",
    intent: "RESTOCK",
  },
  {
    title: "Buat dokumen laporan penjualan & stok (PDF/Excel/Word)",
    hint: "Hasilkan berkas resmi siap cetak PDF, Excel (.xlsx) & Word (.docx)",
    prompt:
      "Buatkan dokumen laporan penjualan dan laporan stok barang lengkap siap unduh dalam format PDF, Excel (.xlsx), dan Word (.docx) dari data terbaru toko.",
    intent: "REPORT",
  },
  {
    title: "Cek jumlah pembeli & sebaran order",
    hint: "Hitung pembeli unik, repeat order & omzet tiap kanal",
    prompt:
      "Berapa orang yang sudah melakukan order saat ini? Tampilkan jumlah pembeli unik, total pesanan, dan sebaran omzet per kanal penjualan.",
    intent: "CUSTOMERS",
  },
  {
    title: "Cairkan barang dead-stock dengan promo",
    hint: "Hitung diskon aman di atas HPP modal & update etalase",
    prompt:
      "Audit produk dead-stock yang mengendap lebih dari 35 hari di gudang, hitung diskon cuci gudang yang tetap aman di atas harga modal (HPP), dan siapkan kampanye promonya.",
    intent: "DISCOUNT",
  },
];

function formatEmailBadge(em: EmailDispatchRecord): {
  label: string;
  cls: string;
} {
  const st = em.dispatchStatus ?? (em.mode === "SIMULATED_EMAIL" ? "SIMULATED" : em.delivered ? "ACCEPTED" : "FAILED");
  switch (st) {
    case "ACCEPTED":
      return {
        label: "DITERIMA RESEND",
        cls: "bg-emerald-50 text-emerald-700",
      };
    case "SIMULATED":
      return {
        label: "SIMULASI LOKAL",
        cls: "bg-slate-100 text-slate-700",
      };
    case "PENDING":
      return {
        label: "MENUNGGU",
        cls: "bg-blue-50 text-blue-700",
      };
    case "UNKNOWN":
      return {
        label: "TIDAK PASTI",
        cls: "bg-amber-50 text-amber-800",
      };
    default:
      return {
        label: "GAGAL",
        cls: "bg-rose-50 text-rose-700",
      };
  }
}

function triggerCsvDownload(filename: string, csvContent: string): void {
  const blob = new Blob(["\uFEFF" + csvContent], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function BrandMark() {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0 shadow-xs"
    >
      <rect width="28" height="28" rx="8" fill="#2563EB" />
      <path
        d="M7.6 8.5H10.4V13.3L14.6 8.5H17.9L13.2 13.7L18.1 19.5H14.7L11.2 15.3L10.4 16.2V19.5H7.6V8.5Z"
        fill="#FFFFFF"
      />
      <rect x="19.2" y="8.5" width="2.8" height="2.8" rx="0.8" fill="#FBBF24" />
    </svg>
  );
}

export function KasStokWorkspace({
  initialDb,
  runtimeInfo,
}: KasStokWorkspaceProps) {
  const [db, setDb] = useState<KasStokDatabase>(initialDb);
  const [liveRuntimeInfo, setLiveRuntimeInfo] =
    useState<RuntimeInfo>(runtimeInfo);
  const [activeTab, setActiveTab] = useState<ActiveTab>("COMMAND_CENTER");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [promptInput, setPromptInput] = useState(QUICK_SCENARIOS[0].prompt);
  const [isRunningAgent, setIsRunningAgent] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [isTestingEmail, setIsTestingEmail] = useState(false);
  const [retryingEmailId, setRetryingEmailId] = useState<string | null>(null);
  const [isSyncingState, setIsSyncingState] = useState(false);
  const [isServiceUnavailable, setIsServiceUnavailable] = useState(false);
  const [latestRun, setLatestRun] = useState<AgentRunRecord | null>(
    initialDb.agentRuns[0] ?? null
  );
  const [lastCreatedPo, setLastCreatedPo] = useState<PurchaseOrder | null>(
    null
  );
  const [lastGeneratedReport, setLastGeneratedReport] =
    useState<GeneratedReport | null>(null);
  const [generatingReportType, setGeneratingReportType] =
    useState<BusinessReportType | null>(null);
  const [proactiveTransitions, setProactiveTransitions] = useState<
    Array<{ product: Product; previousStatus: StockHealthStatus }>
  >([]);
  const [lastDecisionProof, setLastDecisionProof] =
    useState<DecisionProofRecord | null>(null);
  const [popupBlockedNotice, setPopupBlockedNotice] = useState<{
    message: string;
    onRetry: () => void;
  } | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const approvalHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const chatTriggerRef = useRef<HTMLButtonElement | null>(null);
  const activeOpIdRef = useRef(0);
  const isBusyRef = useRef(false);

  // Modals
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [showQuickSale, setShowQuickSale] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [stockModalProduct, setStockModalProduct] = useState<Product | null>(
    null
  );
  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [showAddCash, setShowAddCash] = useState(false);
  const [showAllOrders, setShowAllOrders] = useState(false);
  const [exportingOfficeKey, setExportingOfficeKey] = useState<string | null>(
    null
  );

  // Inventory filters
  const [invFilter, setInvFilter] = useState<
    "ALL" | "URGENT" | "DEAD_STOCK" | "HEALTHY"
  >("ALL");
  const [invCategory, setInvCategory] = useState<string>("ALL");
  const [invSort, setInvSort] = useState<
    "DEFAULT" | "STOCK_ASC" | "PRICE_DESC" | "VELOCITY_DESC"
  >("DEFAULT");
  const [invSearch, setInvSearch] = useState("");
  const [invViewMode, setInvViewMode] = useState<"TABLE" | "STOREFRONT">(
    "TABLE"
  );

  // Guardrails & Email test state
  const [maxAutoSpendRp, setMaxAutoSpendRp] = useState(
    initialDb.guardrails.maxAutoSpendRp
  );
  const [minSafeCashReserveRp, setMinSafeCashReserveRp] = useState(
    initialDb.guardrails.minSafeCashReserveRp
  );
  const [maxAutoDiscountPercent, setMaxAutoDiscountPercent] = useState(
    initialDb.guardrails.maxAutoDiscountPercent
  );
  const [requireWebhookApproval, setRequireWebhookApproval] = useState(
    initialDb.guardrails.requireApprovalForExternalWebhook
  );
  const [alertRecipientEmail, setAlertRecipientEmail] = useState(
    initialDb.guardrails.alertRecipientEmail
  );
  const [testEmailTarget, setTestEmailTarget] = useState(
    initialDb.guardrails.alertRecipientEmail
  );
  const [isSavingGuardrails, setIsSavingGuardrails] = useState(false);

  const pendingApprovals = db.pendingApprovals.filter(
    (a) => a.status === "PENDING"
  );
  const criticalProductsCount = db.products.filter(
    (p) => p.status === "CRITICAL_LOW"
  ).length;
  const lowProductsCount = db.products.filter((p) => p.status === "LOW").length;
  const criticalAndLowProducts = db.products.filter(
    (p) => p.status === "CRITICAL_LOW" || p.status === "LOW"
  );
  const deadStockProducts = db.products.filter((p) => p.status === "DEAD_STOCK");
  const deadStockLockedCapitalRp = deadStockProducts.reduce(
    (sum, p) => sum + p.currentStock * p.costPriceRp,
    0
  );
  const totalOrdersCount = db.customerOrders.length;
  const uniqueBuyersCount = new Set(
    db.customerOrders.map((o) => o.customerCode)
  ).size;
  const totalOrdersRevenueRp = db.customerOrders.reduce(
    (sum, o) => sum + o.totalAmountRp,
    0
  );
  const safeSpendableRp = Math.max(
    0,
    db.store.cashBalanceRp - db.guardrails.minSafeCashReserveRp
  );
  const reserveBreached =
    db.store.cashBalanceRp < db.guardrails.minSafeCashReserveRp;
  const reserveDeficitRp = reserveBreached
    ? db.guardrails.minSafeCashReserveRp - db.store.cashBalanceRp
    : 0;
  const reserveRatioPercent =
    db.store.cashBalanceRp > 0
      ? Math.min(
          100,
          Math.round(
            (db.guardrails.minSafeCashReserveRp / db.store.cashBalanceRp) * 100
          )
        )
      : 100;

  useEffect(() => {
    isBusyRef.current = isRunningAgent || isResetting || isTestingEmail;
  }, [isRunningAgent, isResetting, isTestingEmail]);

  const applyServerSnapshot = useCallback(
    (
      nextDb: KasStokDatabase,
      nextVersion?: number,
      nextRuntimeInfo?: RuntimeInfo
    ) => {
      setDb(nextDb);
      setIsServiceUnavailable(false);
      if (nextRuntimeInfo) {
        setLiveRuntimeInfo(nextRuntimeInfo);
      } else if (typeof nextVersion === "number") {
        setLiveRuntimeInfo((prev) => ({ ...prev, version: nextVersion }));
      }
      setMaxAutoSpendRp(nextDb.guardrails.maxAutoSpendRp);
      setMinSafeCashReserveRp(nextDb.guardrails.minSafeCashReserveRp);
      setMaxAutoDiscountPercent(nextDb.guardrails.maxAutoDiscountPercent);
      setRequireWebhookApproval(true);
      setAlertRecipientEmail(nextDb.guardrails.alertRecipientEmail);
      setTestEmailTarget(nextDb.guardrails.alertRecipientEmail);
    },
    []
  );

  const syncStateFromServer = useCallback(
    async (noticeMessage?: string) => {
      const opId = ++activeOpIdRef.current;
      setIsSyncingState(true);
      try {
        const res = await fetch("/api/state", { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (opId !== activeOpIdRef.current) return;
        if (res.status === 503) {
          setIsServiceUnavailable(true);
          setErrorMessage(
            data.error ||
              "Penyimpanan cloud sementara tidak dapat diakses. Klik Coba Lagi."
          );
          return;
        }
        if (!res.ok || !data.db) {
          throw new Error(data.error || "Gagal menyinkronkan data sesi.");
        }
        applyServerSnapshot(data.db, data.version, data.runtimeInfo);
        if (data.db.agentRuns?.length === 0) {
          setLatestRun(null);
        } else if (data.db.agentRuns?.[0]) {
          setLatestRun((prev) =>
            prev && data.db.agentRuns.some((r: AgentRunRecord) => r.id === prev.id)
              ? prev
              : data.db.agentRuns[0]
          );
        }
        if (noticeMessage) {
          setErrorMessage(noticeMessage);
        } else {
          setErrorMessage(null);
        }
      } catch (err) {
        if (opId !== activeOpIdRef.current) return;
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Gagal memuat ulang data sesi terbaru."
        );
      } finally {
        if (opId === activeOpIdRef.current) {
          setIsSyncingState(false);
        }
      }
    },
    [applyServerSnapshot]
  );

  // Re-sync state cleanly when browser tab regains focus while idle
  useEffect(() => {
    const onFocus = () => {
      if (!isBusyRef.current) {
        void syncStateFromServer();
      }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [syncStateFromServer]);

  const handleRunAgent = async (
    overridePrompt?: string,
    opts?: {
      intent?: AgentIntent;
      isAdaptiveReplan?: boolean;
      replanOfApprovalId?: string;
      replanReason?: string;
      constraints?: {
        maxBudgetRp?: number;
        productIds?: string[];
        maxDiscountPercent?: number;
      };
      csvContent?: string;
      csvFileName?: string;
      startNewThread?: boolean;
      stayOnCurrentTab?: boolean;
    }
  ): Promise<{ ok: boolean; error?: string }> => {
    const targetPrompt = (overridePrompt ?? promptInput).trim();
    if (!targetPrompt || isRunningAgent) {
      return { ok: false, error: "Agen sedang sibuk atau instruksi kosong." };
    }

    const opId = ++activeOpIdRef.current;
    setErrorMessage(null);
    setBannerMessage(null);
    setIsServiceUnavailable(false);
    setIsRunningAgent(true);
    if (!opts?.stayOnCurrentTab) {
      setActiveTab("COMMAND_CENTER");
    }

    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: targetPrompt,
          intent: opts?.intent,
          isAdaptiveReplan: opts?.isAdaptiveReplan,
          replanOfApprovalId: opts?.replanOfApprovalId,
          replanReason: opts?.replanReason,
          constraints: opts?.constraints,
          csvContent: opts?.csvContent,
          csvFileName: opts?.csvFileName,
          startNewThread: opts?.startNewThread,
          expectedVersion: liveRuntimeInfo.version,
        }),
      });
      const rawText = await res.text();
      // Drop stale response if user clicked Reset or triggered a newer operation
      if (opId !== activeOpIdRef.current) {
        return { ok: false };
      }

      let data: {
        error?: string;
        code?: string;
        run?: AgentRunRecord;
        db?: KasStokDatabase;
        version?: number;
        runtimeInfo?: RuntimeInfo;
        newApprovals?: Array<{ id: string }>;
        generatedReports?: GeneratedReport[];
      };
      try {
        data = JSON.parse(rawText);
      } catch {
        throw new Error(
          res.status === 504
            ? "Waktu tunggu server habis (HTTP 504). Silakan kirim ulang."
            : `Respons server tidak valid (HTTP ${res.status}). Silakan coba lagi.`
        );
      }

      if (res.status === 503) {
        setIsServiceUnavailable(true);
        const msg =
          data.error ||
          "Penyimpanan cloud sementara tidak tersedia. Klik Coba Lagi.";
        setErrorMessage(msg);
        return { ok: false, error: msg };
      }

      if (res.status === 409) {
        const msg =
          data.error ||
          "Data sesi berubah atau telah direset saat agen berjalan. Memuat ulang data terbaru.";
        await syncStateFromServer(msg);
        return { ok: false, error: msg };
      }

      if (!res.ok || !data.run || !data.db) {
        throw new Error(data.error || "Gagal menjalankan analisis agen.");
      }

      setLatestRun(data.run);
      applyServerSnapshot(data.db, data.version, data.runtimeInfo);
      setProactiveTransitions([]);

      const createdApprovals = data.newApprovals ?? [];
      const createdReports = data.generatedReports ?? [];
      if (createdReports.length > 0) {
        setLastGeneratedReport(createdReports[0]);
        setBannerMessage(
          `${createdReports.length} dokumen laporan resmi (${createdReports.map((r) => r.title).join(", ")}) siap diunduh.`
        );
      } else if (createdApprovals.length > 0) {
        setLastGeneratedReport(null);
        setBannerMessage(
          `${createdApprovals.length} draf keputusan bisnis siap ditinjau di Gerbang Persetujuan (HITL).`
        );
      }
      return { ok: true };
    } catch (err) {
      if (opId !== activeOpIdRef.current) return { ok: false };
      const msg =
        err instanceof Error ? err.message : "Terjadi kesalahan jaringan.";
      setErrorMessage(msg);
      return { ok: false, error: msg };
    } finally {
      if (opId === activeOpIdRef.current) {
        setIsRunningAgent(false);
      }
    }
  };

  const handleCsvFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    try {
      const parsed = await parseSpreadsheetFile(file);
      const shortPrompt = `Analisis berkas ${parsed.sourceFormat.toUpperCase()} rekap penjualan harian (${parsed.fileName}), cek SKU kritis, sesuaikan ruang kas aman, lalu siapkan draf PO.`;
      setPromptInput(shortPrompt);
      e.target.value = "";
      await handleRunAgent(shortPrompt, {
        intent: "RESTOCK",
        csvContent: parsed.csvText,
        csvFileName: parsed.fileName,
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Gagal membaca berkas Excel (.xlsx) atau CSV."
      );
      e.target.value = "";
    }
  };

  const handleExportOfficeReport = async (
    rep: GeneratedReport,
    format: "xlsx" | "docx"
  ) => {
    const key = `${rep.id}-${format}`;
    setErrorMessage(null);
    setExportingOfficeKey(key);
    try {
      await downloadBusinessReportOffice(rep, format);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : `Gagal mengunduh berkas ${format.toUpperCase()}.`
      );
    } finally {
      setExportingOfficeKey(null);
    }
  };

  const handleExportOfficeTable = async (
    source: "INVENTORY" | "CASHFLOW" | "ORDERS" | "AUDIT",
    format: "xlsx" | "docx"
  ) => {
    const key = `${source}-${format}`;
    setErrorMessage(null);
    setExportingOfficeKey(key);
    try {
      await downloadTableOffice(source, format);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : `Gagal mengekspor data ${format.toUpperCase()}.`
      );
    } finally {
      setExportingOfficeKey(null);
    }
  };

  const handleLoadSampleCsv = async () => {
    const shortPrompt =
      "Analisis contoh rekap penjualan harian marketplace hari ini, evaluasi dampaknya pada stok kritis dan ruang kas aman, lalu ajukan draf PO pengadaan.";
    setPromptInput(shortPrompt);
    await handleRunAgent(shortPrompt, {
      intent: "RESTOCK",
      csvContent: UNIFIED_SAMPLE_DAILY_CSV,
      csvFileName: "contoh-rekap-harian.csv",
    });
  };

  const jakartaDateHyphen = () => {
    const s = jakartaDateSlug();
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  };

  const handlePrintPoSafe = (po: PurchaseOrder) => {
    setPopupBlockedNotice(null);
    const out = openPrintablePurchaseOrder(po, db.store);
    if (!out.opened) {
      setPopupBlockedNotice({
        message:
          out.reason ||
          "Pop-up pratinjau cetak diblokir peramban. Izinkan pop-up lalu coba lagi (tidak mengulang persetujuan).",
        onRetry: () => handlePrintPoSafe(po),
      });
    }
  };

  const handlePrintReportSafe = (rep: GeneratedReport) => {
    setPopupBlockedNotice(null);
    const out = openPrintableBusinessReport(rep, db.store);
    if (!out.opened) {
      setPopupBlockedNotice({
        message:
          out.reason ||
          "Pop-up pratinjau cetak diblokir peramban. Izinkan pop-up lalu coba lagi.",
        onRetry: () => handlePrintReportSafe(rep),
      });
    }
  };

  const jumpToApprovalGate = () => {
    setActiveTab("COMMAND_CENTER");
    setTimeout(() => {
      const el = document.getElementById("hitl-approval-gate");
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
      setTimeout(() => {
        approvalHeadingRef.current?.focus({ preventScroll: true });
      }, 220);
    }, 60);
  };

  const handleExportInventoryCsv = () => {
    const header = [
      "id",
      "sku",
      "nama_produk",
      "kategori",
      "stok_saat_ini",
      "reorder_point",
      "laju_jual_harian",
      "hari_tanpa_jual",
      "hpp_rp",
      "harga_jual_rp",
      "diskon_aktif_persen",
      "status",
    ]
      .map(escapeCsvCell)
      .join(",");
    const rows = db.products.map((p) =>
      [
        p.id,
        p.sku,
        p.name,
        p.category,
        p.currentStock,
        p.reorderPoint,
        p.dailySalesVelocity,
        p.daysSinceLastSale,
        p.costPriceRp,
        p.sellingPriceRp,
        p.activeDiscountPercent,
        p.status,
      ]
        .map(escapeCsvCell)
        .join(",")
    );
    triggerCsvDownload(
      `kasstok-inventori-${jakartaDateHyphen()}.csv`,
      [header, ...rows].join("\n")
    );
  };

  const handleExportCashCsv = () => {
    const header = [
      "id",
      "waktu",
      "jenis",
      "kategori",
      "nominal_rp",
      "keterangan",
      "referensi",
    ]
      .map(escapeCsvCell)
      .join(",");
    const rows = db.transactions.map((t) =>
      [
        t.id,
        t.timestamp,
        t.type,
        t.category,
        t.type === "OUT" ? -t.amountRp : t.amountRp,
        t.description,
        t.referenceId || "",
      ]
        .map(escapeCsvCell)
        .join(",")
    );
    triggerCsvDownload(
      `kasstok-buku-kas-${jakartaDateHyphen()}.csv`,
      [header, ...rows].join("\n")
    );
  };

  const handleExportAuditCsv = () => {
    const header = [
      "id",
      "waktu",
      "aktor",
      "nama_aktor",
      "tipe_event",
      "ringkasan",
      "detail",
      "badge",
    ]
      .map(escapeCsvCell)
      .join(",");
    const rows = db.auditLogs.map((l) =>
      [
        l.id,
        l.timestamp,
        l.actor,
        l.actorLabel,
        l.eventType,
        l.summary,
        l.details,
        l.badge,
      ]
        .map(escapeCsvCell)
        .join(",")
    );
    triggerCsvDownload(
      `kasstok-audit-log-${jakartaDateHyphen()}.csv`,
      [header, ...rows].join("\n")
    );
  };

  // CRUD handlers (return ModalSubmitResult so modals NEVER close/lose inputs on failure)
  const handleAddProduct = async (data: {
    sku: string;
    name: string;
    category: string;
    currentStock: number;
    reorderPoint: number;
    optimalStock: number;
    dailySalesVelocity: number;
    costPriceRp: number;
    sellingPriceRp: number;
    unit: string;
    supplierId: string;
  }): Promise<ModalSubmitResult> => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...data,
          expectedVersion: liveRuntimeInfo.version,
        }),
      });
      const out = await res.json().catch(() => ({}));
      if (res.status === 409) {
        const msg = out.error || "Versi data berubah. Data sesi dimuat ulang.";
        await syncStateFromServer(msg);
        return { ok: false, error: msg };
      }
      if (res.status === 503) {
        setIsServiceUnavailable(true);
        const msg = out.error || "Penyimpanan cloud sementara tidak tersedia.";
        setErrorMessage(msg);
        return { ok: false, error: msg };
      }
      if (!res.ok || !out.db) {
        const msg = out.error || "Gagal menambah produk.";
        setErrorMessage(msg);
        return { ok: false, error: msg };
      }
      applyServerSnapshot(out.db, out.version, out.runtimeInfo);
      setBannerMessage(
        `Barang baru "${out.product.name}" (${out.product.sku}) berhasil ditambahkan ke gudang.`
      );
      return { ok: true };
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Gagal menghubungi server saat menambah produk.";
      setErrorMessage(msg);
      return { ok: false, error: msg };
    }
  };

  const handleStockUpdate = async (data: {
    productId: string;
    mode: "RECORD_SALE" | "SET_STOCK" | "RESTOCK_MANUAL";
    quantity: number;
    channel: string;
  }): Promise<ModalSubmitResult> => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/products", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...data,
          expectedVersion: liveRuntimeInfo.version,
        }),
      });
      const out = await res.json().catch(() => ({}));
      if (res.status === 409) {
        const msg = out.error || "Versi data berubah. Data sesi dimuat ulang.";
        await syncStateFromServer(msg);
        return { ok: false, error: msg };
      }
      if (res.status === 503) {
        setIsServiceUnavailable(true);
        const msg = out.error || "Penyimpanan cloud sementara tidak tersedia.";
        setErrorMessage(msg);
        return { ok: false, error: msg };
      }
      if (!res.ok || !out.db) {
        const msg = out.error || "Gagal memperbarui stok.";
        setErrorMessage(msg);
        return { ok: false, error: msg };
      }
      applyServerSnapshot(out.db, out.version, out.runtimeInfo);
      if (out.transitionedToWorseStatus && out.product && out.previousStatus) {
        setProactiveTransitions([
          { product: out.product, previousStatus: out.previousStatus },
        ]);
      }
      setBannerMessage(
        data.mode === "RECORD_SALE"
          ? `Penjualan ${out.product.name} tercatat. Pendapatan +${formatRp(out.saleRevenueRp)} masuk ke Saldo Kas.`
          : `Stok ${out.product.name} diperbarui menjadi ${out.product.currentStock} ${out.product.unit}.`
      );
      return { ok: true };
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Gagal menghubungi server saat memperbarui stok.";
      setErrorMessage(msg);
      return { ok: false, error: msg };
    }
  };

  const handleEditProduct = async (data: {
    productId: string;
    name: string;
    category: string;
    reorderPoint: number;
    optimalStock: number;
    dailySalesVelocity: number;
    costPriceRp: number;
    sellingPriceRp: number;
    unit: string;
    endActivePromo?: boolean;
  }): Promise<ModalSubmitResult> => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/products", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...data,
          expectedVersion: liveRuntimeInfo.version,
        }),
      });
      const out = await res.json().catch(() => ({}));
      if (res.status === 409) {
        const msg = out.error || "Versi data berubah. Data sesi dimuat ulang.";
        await syncStateFromServer(msg);
        return { ok: false, error: msg };
      }
      if (res.status === 503) {
        setIsServiceUnavailable(true);
        const msg = out.error || "Penyimpanan cloud sementara tidak tersedia.";
        setErrorMessage(msg);
        return { ok: false, error: msg };
      }
      if (!res.ok || !out.db) {
        const msg = out.error || "Gagal memperbarui detail produk.";
        setErrorMessage(msg);
        return { ok: false, error: msg };
      }
      applyServerSnapshot(out.db, out.version, out.runtimeInfo);
      setBannerMessage(
        data.endActivePromo
          ? `Promo aktif pada "${out.product.name}" (${out.product.sku}) berhasil diakhiri.`
          : `Detail produk "${out.product.name}" (${out.product.sku}) berhasil diperbarui.`
      );
      return { ok: true };
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Gagal menghubungi server saat mengedit produk.";
      setErrorMessage(msg);
      return { ok: false, error: msg };
    }
  };

  const handleDeleteProduct = async (prod: Product) => {
    if (!confirm(`Hapus "${prod.name}" dari gudang?`)) return;
    setErrorMessage(null);
    try {
      const res = await fetch(
        `/api/products?id=${encodeURIComponent(prod.id)}&expectedVersion=${liveRuntimeInfo.version}`,
        { method: "DELETE" }
      );
      const out = await res.json().catch(() => ({}));
      if (res.status === 409) {
        await syncStateFromServer(out.error || "Versi data berubah. Dimuat ulang.");
        return;
      }
      if (!res.ok || !out.db) {
        setErrorMessage(out.error || "Gagal menghapus produk.");
        return;
      }
      applyServerSnapshot(out.db, out.version, out.runtimeInfo);
      setBannerMessage(
        out.staleApprovalsCount > 0
          ? `Produk "${prod.name}" dihapus (${out.staleApprovalsCount} draf tertunda terkait ditandai usang).`
          : `Produk "${prod.name}" dihapus dari gudang.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Gagal menghubungi server saat menghapus produk."
      );
    }
  };

  const handleAddSupplier = async (data: {
    name: string;
    city: string;
    email: string;
    leadTimeDays: number;
    paymentTerms: string;
  }): Promise<ModalSubmitResult> => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/suppliers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...data,
          expectedVersion: liveRuntimeInfo.version,
        }),
      });
      const out = await res.json().catch(() => ({}));
      if (res.status === 409) {
        const msg = out.error || "Versi data berubah. Data sesi dimuat ulang.";
        await syncStateFromServer(msg);
        return { ok: false, error: msg };
      }
      if (!res.ok || !out.db) {
        const msg = out.error || "Gagal menambah pemasok.";
        setErrorMessage(msg);
        return { ok: false, error: msg };
      }
      applyServerSnapshot(out.db, out.version, out.runtimeInfo);
      setBannerMessage(
        `Pemasok B2B baru "${out.supplier.name}" (${out.supplier.email}) berhasil ditambahkan.`
      );
      return { ok: true };
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Gagal menghubungi server saat menambah pemasok.";
      setErrorMessage(msg);
      return { ok: false, error: msg };
    }
  };

  const handleEditSupplier = async (data: {
    supplierId: string;
    name: string;
    city: string;
    email: string;
    leadTimeDays: number;
    paymentTerms: string;
  }): Promise<ModalSubmitResult> => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/suppliers", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...data,
          expectedVersion: liveRuntimeInfo.version,
        }),
      });
      const out = await res.json().catch(() => ({}));
      if (res.status === 409) {
        const msg = out.error || "Versi data berubah. Data sesi dimuat ulang.";
        await syncStateFromServer(msg);
        return { ok: false, error: msg };
      }
      if (!res.ok || !out.db) {
        const msg = out.error || "Gagal memperbarui data pemasok.";
        setErrorMessage(msg);
        return { ok: false, error: msg };
      }
      applyServerSnapshot(out.db, out.version, out.runtimeInfo);
      setBannerMessage(
        `Data pemasok "${out.supplier.name}" berhasil diperbarui.`
      );
      return { ok: true };
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Gagal menghubungi server saat mengedit pemasok.";
      setErrorMessage(msg);
      return { ok: false, error: msg };
    }
  };

  const handleDeleteSupplier = async (sup: Supplier) => {
    if (!confirm(`Hapus mitra pemasok "${sup.name}"?`)) return;
    setErrorMessage(null);
    try {
      const res = await fetch(
        `/api/suppliers?id=${encodeURIComponent(sup.id)}&expectedVersion=${liveRuntimeInfo.version}`,
        { method: "DELETE" }
      );
      const out = await res.json().catch(() => ({}));
      if (res.status === 409) {
        await syncStateFromServer(out.error || "Versi data berubah. Dimuat ulang.");
        return;
      }
      if (!res.ok || !out.db) {
        setErrorMessage(out.error || "Gagal menghapus pemasok.");
        return;
      }
      applyServerSnapshot(out.db, out.version, out.runtimeInfo);
      setBannerMessage(
        out.staleApprovalsCount > 0
          ? `Mitra pemasok "${sup.name}" dihapus (${out.staleApprovalsCount} draf PO terkait ditandai usang).`
          : `Mitra pemasok "${sup.name}" berhasil dihapus.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Gagal menghubungi server saat menghapus pemasok."
      );
    }
  };

  const handleAddCash = async (data: {
    type: "IN" | "OUT";
    category: string;
    amountRp: number;
    description: string;
    confirmReserveBreach?: boolean;
  }): Promise<ModalSubmitResult> => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/cashflow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...data,
          expectedVersion: liveRuntimeInfo.version,
        }),
      });
      const out = await res.json().catch(() => ({}));
      if (res.status === 409) {
        const msg = out.error || "Versi data berubah. Data sesi dimuat ulang.";
        await syncStateFromServer(msg);
        return { ok: false, error: msg };
      }
      if (!res.ok || !out.db) {
        const msg = out.error || "Gagal mencatat transaksi kas.";
        setErrorMessage(msg);
        return { ok: false, error: msg };
      }
      applyServerSnapshot(out.db, out.version, out.runtimeInfo);
      setBannerMessage(
        out.reserveWarning
          ? `Transaksi dicatat. ${out.reserveWarning}`
          : `Transaksi ${data.type === "IN" ? "Kas Masuk" : "Kas Keluar"} senilai ${formatRp(data.amountRp)} berhasil dicatat.`
      );
      return { ok: true };
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Gagal menghubungi server saat mencatat kas.";
      setErrorMessage(msg);
      return { ok: false, error: msg };
    }
  };

  const handleResolveApproval = async (payload: ApprovalResolveRequest) => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          expectedVersion: liveRuntimeInfo.version,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) {
        await syncStateFromServer(
          data.error ||
            "Keputusan bentrok dengan perubahan terbaru. Data sesi dimuat ulang."
        );
        return;
      }
      if (res.status === 503) {
        setIsServiceUnavailable(true);
        setErrorMessage(
          data.error ||
            "Penyimpanan cloud sementara tidak tersedia. Klik Coba Lagi."
        );
        return;
      }
      if (!res.ok || !data.db) {
        throw new Error(data.error || "Gagal memproses keputusan otorisasi.");
      }

      const prevCashBalanceRp = db.store.cashBalanceRp;
      const prevProductsMap = new Map(
        db.products.map((p) => [p.id, p.currentStock])
      );
      const targetDraft = db.pendingApprovals.find(
        (a) => a.id === payload.approvalId
      );

      applyServerSnapshot(data.db, data.version, data.runtimeInfo);

      const dispatch: EmailDispatchRecord | undefined = data.emailDispatch;
      const emailStatusPhrase = dispatch
        ? dispatch.dispatchStatus === "ACCEPTED"
          ? ` Surel diterima penyedia Resend (ID: ${dispatch.resendMessageId || "-"}) via kotak uji server.`
          : dispatch.dispatchStatus === "SIMULATED"
            ? " Surel dicatat pada mode simulasi lokal (tidak dikirim ke email nyata)."
            : dispatch.dispatchStatus === "UNKNOWN"
              ? " Status pengiriman surel belum pasti (UNKNOWN); Anda dapat mengirim ulang surel saja."
              : " Surel gagal dikirim (FAILED); Anda dapat mengirim ulang surel saja tanpa debit kedua."
        : "";

      if (data.createdPo) {
        setLastCreatedPo(data.createdPo);
        const stockParts = (data.createdPo.items as PurchaseOrder["items"]).map(
          (item) => {
            const before = prevProductsMap.get(item.productId);
            const afterProd = (data.db as KasStokDatabase).products.find(
              (p) => p.id === item.productId
            );
            return before !== undefined && afterProd
              ? `${item.sku}: ${before} -> ${afterProd.currentStock}`
              : `${item.sku} +${item.quantity}`;
          }
        );

        let proofTargetBudgetRp: number | null = null;
        let proofRemainingBudgetRp: number | null = null;
        if (targetDraft && targetDraft.payload.kind === "CREATE_AND_SEND_PO") {
          const prevCtx = resolvePlanApprovalContext(db, targetDraft);
          const effectiveTarget =
            prevCtx.draftCeilingRp ?? prevCtx.planTargetBudgetRp ?? null;
          if (effectiveTarget !== null) {
            proofTargetBudgetRp = effectiveTarget;
            proofRemainingBudgetRp = Math.max(
              0,
              effectiveTarget -
                (prevCtx.draftCeilingRp !== null ? 0 : prevCtx.planPaidSpendRp) -
                data.createdPo.totalAmountRp
            );
          }
        }

        setLastDecisionProof({
          kind: "PO_APPROVED",
          timestamp: new Date().toISOString(),
          approvalId: payload.approvalId,
          headline: `${data.createdPo.poNumber} disetujui (pembelian dan penerimaan disimulasikan saat disetujui).`,
          poId: data.createdPo.id,
          po: data.createdPo,
          cashBeforeRp: prevCashBalanceRp,
          cashAfterRp: data.db.store.cashBalanceRp,
          targetBudgetRp: proofTargetBudgetRp,
          remainingBudgetRp: proofRemainingBudgetRp,
          stockSummary: stockParts.join(", "),
          emailDispatch: dispatch,
        });

        const failedEmail =
          dispatch?.dispatchStatus === "FAILED" ||
          dispatch?.dispatchStatus === "UNKNOWN";
        setBannerMessage(
          failedEmail
            ? `${data.createdPo.poNumber} disetujui, surel ${dispatch?.dispatchStatus === "UNKNOWN" ? "status tidak pasti" : "gagal"} (stok disimulasikan diterima; gunakan tombol Kirim Ulang Email Saja).`
            : `${data.createdPo.poNumber} disetujui (pembelian dan penerimaan disimulasikan saat disetujui).${emailStatusPhrase}`
        );
      } else if (payload.decision === "APPROVE") {
        setLastCreatedPo(null);
        setLastDecisionProof({
          kind:
            targetDraft?.actionType === "APPLY_DEADSTOCK_DISCOUNT"
              ? "PROMO_APPROVED"
              : "ALERT_APPROVED",
          timestamp: new Date().toISOString(),
          approvalId: payload.approvalId,
          headline:
            targetDraft?.actionType === "APPLY_DEADSTOCK_DISCOUNT"
              ? "Promo diskon stok mengendap disetujui dan diterapkan di etalase."
              : "Peringatan stok menipis disetujui.",
          cashBeforeRp: prevCashBalanceRp,
          cashAfterRp: data.db.store.cashBalanceRp,
          stockSummary: "Stok tidak berubah",
          emailDispatch: dispatch,
        });
        setBannerMessage(`Keputusan disetujui dan dieksekusi.${emailStatusPhrase}`);
      } else {
        setLastCreatedPo(null);
        setLastDecisionProof({
          kind: "REJECTED",
          timestamp: new Date().toISOString(),
          approvalId: payload.approvalId,
          headline:
            "Usulan ditolak pemilik toko tanpa mengubah saldo kas, stok, harga, atau mengirim email.",
          cashBeforeRp: prevCashBalanceRp,
          cashAfterRp: data.db.store.cashBalanceRp,
          stockSummary: "Stok tidak berubah",
        });
        setBannerMessage(
          "Usulan ditolak dan keputusan telah dicatat pada Riwayat audit demo (tanpa mengubah kas, stok, harga, atau surel)."
        );
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal memproses persetujuan."
      );
    }
  };

  const handleReviseApproval = async (req: ApprovalReviseRequest) => {
    const promptText =
      req.maxBudgetRp !== undefined
        ? `Revisi draf pengadaan dengan plafon anggaran Rp${req.maxBudgetRp.toLocaleString("id-ID")}${req.reason ? ` (${req.reason})` : ""}`
        : req.maxDiscountPercent !== undefined
          ? `Revisi draf promo cuci gudang menjadi diskon ${req.maxDiscountPercent}%${req.reason ? ` (${req.reason})` : ""}`
          : req.reason || "Revisi draf pengadaan sesuai catatan pemilik toko";

    setPromptInput(promptText);
    await handleRunAgent(promptText, {
      isAdaptiveReplan: true,
      replanOfApprovalId: req.approvalId,
      replanReason: req.reason,
      constraints: {
        maxBudgetRp: req.maxBudgetRp,
        maxDiscountPercent: req.maxDiscountPercent,
        productIds: req.productIds,
      },
    });
  };

  const handleRetryEmailOnly = async (
    approvalId: string,
    label: string,
    isUnknownStatus = false
  ) => {
    const confirmed = confirm(
      isUnknownStatus
        ? `Status pengiriman surel untuk ${label} sebelumnya tidak pasti (UNKNOWN). Konfirmasi kirim ulang surel saja (tanpa debit kas atau penambahan stok kedua)?`
        : `Kirim ulang surel saja untuk ${label}? Tidak ada debit kas kedua atau perubahan stok.`
    );
    if (!confirmed) return;

    setErrorMessage(null);
    setRetryingEmailId(approvalId);
    try {
      const res = await fetch("/api/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "RETRY_EMAIL",
          approvalId,
          confirmed: true,
          expectedVersion: liveRuntimeInfo.version,
          acknowledgeUnknownOutside24h: isUnknownStatus,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) {
        await syncStateFromServer(
          data.error || "Status surel telah berubah. Data dimuat ulang."
        );
        return;
      }
      if (!res.ok || !data.db) {
        throw new Error(data.error || "Gagal mengirim ulang surel.");
      }
      applyServerSnapshot(data.db, data.version, data.runtimeInfo);
      const st = data.emailDispatch?.dispatchStatus;
      setBannerMessage(
        st === "ACCEPTED"
          ? `Surel untuk ${label} diterima penyedia Resend (ID: ${data.emailDispatch?.resendMessageId || "-"}) tanpa debit ganda.`
          : st === "SIMULATED"
            ? `Pengiriman ulang surel untuk ${label} tercatat pada mode simulasi lokal.`
            : `Pengiriman ulang surel untuk ${label} menghasilkan status ${st || "FAILED"}: ${data.emailDispatch?.errorDetail || "periksa konfigurasi Resend."}`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal mengirim ulang surel."
      );
    } finally {
      setRetryingEmailId(null);
    }
  };

  const handleClearPendingQueue = async () => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/approvals", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: "Antrean draf dibatalkan pemilik toko sebelum komit.",
          expectedVersion: liveRuntimeInfo.version,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) {
        await syncStateFromServer(data.error || "Versi data berubah. Dimuat ulang.");
        return;
      }
      if (!res.ok || !data.db) {
        throw new Error(data.error || "Gagal membatalkan antrean draf.");
      }
      applyServerSnapshot(data.db, data.version, data.runtimeInfo);
      setBannerMessage(
        "Antrean draf dibatalkan dengan jejak audit (tanpa mengubah kas, stok, harga, atau surel)."
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal membatalkan antrean."
      );
    }
  };

  const handleSaveGuardrails = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingGuardrails(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/guardrails", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          maxAutoSpendRp,
          minSafeCashReserveRp,
          maxAutoDiscountPercent,
          requireApprovalForExternalWebhook: true,
          alertRecipientEmail,
          expectedVersion: liveRuntimeInfo.version,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) {
        await syncStateFromServer(data.error || "Versi data berubah. Dimuat ulang.");
        return;
      }
      if (!res.ok || !data.db) {
        throw new Error(data.error || "Gagal menyimpan kebijakan.");
      }
      applyServerSnapshot(data.db, data.version, data.runtimeInfo);
      setBannerMessage(
        "Kebijakan Batas Kendali & Email Tampilan Sintetis berhasil disimpan."
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal menyimpan kebijakan."
      );
    } finally {
      setIsSavingGuardrails(false);
    }
  };

  const handleTestResendEmail = async () => {
    const okConfirm = confirm(
      `Konfirmasi kirim surel diagnostik uji Resend (tampilan: ${testEmailTarget})? Pengiriman fisik hanya diarahkan ke kotak uji server atau mode simulasi.`
    );
    if (!okConfirm) return;

    setIsTestingEmail(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/email-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toEmail: testEmailTarget, confirmed: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 503) {
        setIsServiceUnavailable(true);
        setErrorMessage(data.error || "Penyimpanan cloud sementara tidak tersedia.");
        return;
      }
      if (!res.ok || !data.db) {
        throw new Error(data.error || "Gagal menjalankan uji surel Resend.");
      }
      applyServerSnapshot(data.db, data.version, data.runtimeInfo);

      const st = data.dispatch?.dispatchStatus;
      if (st === "ACCEPTED") {
        setBannerMessage(
          `Surel diagnostik diterima penyedia Resend (ACCEPTED, ID: ${data.dispatch.resendMessageId || "-"}) menuju kotak uji terkendali server (tampilan: ${data.dispatch.to}).`
        );
      } else if (st === "SIMULATED") {
        setBannerMessage(
          `Uji surel dicatat pada Mode Simulasi Lokal (SIMULATED, tampilan: ${data.dispatch.to}). Tetapkan RESEND_API_KEY dan RESEND_TEST_TO_EMAIL di server untuk pengiriman uji nyata.`
        );
      } else {
        setErrorMessage(
          `Uji surel berstatus ${st || "FAILED"}: ${data.dispatch?.errorDetail || "Pengiriman tidak berhasil."}`
        );
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Gagal menghubungi server saat tes Resend."
      );
    } finally {
      setIsTestingEmail(false);
    }
  };

  const handleGenerateReportDirect = async (reportType: BusinessReportType) => {
    setErrorMessage(null);
    setGeneratingReportType(reportType);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportType,
          expectedVersion: liveRuntimeInfo.version,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) {
        await syncStateFromServer(data.error || "Versi data berubah. Dimuat ulang.");
        return;
      }
      if (!res.ok || !data.report || !data.db) {
        throw new Error(data.error || "Gagal menyusun dokumen laporan.");
      }
      applyServerSnapshot(data.db, data.version, data.runtimeInfo);
      setLastCreatedPo(null);
      setLastGeneratedReport(data.report);
      setBannerMessage(
        `Dokumen "${data.report.title}" (${data.report.rows.length} baris) selesai disusun dan siap diunduh.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal menyusun dokumen laporan."
      );
    } finally {
      setGeneratingReportType(null);
    }
  };

  const handleResetDemo = async () => {
    const opId = ++activeOpIdRef.current;
    setIsResetting(true);
    setIsRunningAgent(false);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/reset", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (opId !== activeOpIdRef.current) return;
      if (res.status === 503) {
        setIsServiceUnavailable(true);
        setErrorMessage(data.error || "Penyimpanan cloud sementara tidak tersedia.");
        return;
      }
      if (!res.ok || !data.db) {
        throw new Error(data.error || "Gagal mereset data simulasi sesi.");
      }
      applyServerSnapshot(data.db, data.version, data.runtimeInfo);
      setPromptInput(QUICK_SCENARIOS[0].prompt);
      setLatestRun(null);
      setLastCreatedPo(null);
      setLastGeneratedReport(null);
      setLastDecisionProof(null);
      setPopupBlockedNotice(null);
      setProactiveTransitions([]);
      setBannerMessage(
        "Data simulasi sesi ini dikembalikan ke kondisi awal (Kas Rp8.450.000, 13 SKU)."
      );
    } catch (err) {
      if (opId !== activeOpIdRef.current) return;
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal mereset data simulasi."
      );
    } finally {
      if (opId === activeOpIdRef.current) {
        setIsResetting(false);
      }
    }
  };

  const productCategories = Array.from(
    new Set(db.products.map((p) => p.category))
  ).sort();

  const filteredProducts = db.products
    .filter((p) => {
      const q = invSearch.trim().toLowerCase();
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.sku.toLowerCase().includes(q) &&
        !p.category.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (invCategory !== "ALL" && p.category !== invCategory) {
        return false;
      }
      if (invFilter === "URGENT") {
        return p.status === "CRITICAL_LOW" || p.status === "LOW";
      }
      if (invFilter === "DEAD_STOCK") {
        return p.status === "DEAD_STOCK";
      }
      if (invFilter === "HEALTHY") {
        return p.status === "HEALTHY";
      }
      return true;
    })
    .sort((a, b) => {
      if (invSort === "STOCK_ASC") return a.currentStock - b.currentStock;
      if (invSort === "PRICE_DESC") return b.sellingPriceRp - a.sellingPriceRp;
      if (invSort === "VELOCITY_DESC")
        return b.dailySalesVelocity - a.dailySalesVelocity;
      return 0;
    });

  const pageMeta: Record<ActiveTab, { title: string; subtitle: string }> = {
    COMMAND_CENTER: {
      title: "Ringkasan & Agen AI",
      subtitle:
        "Pantau stok menipis, ruang belanja aman, dan otorisasi keputusan dalam satu layar.",
    },
    CASHFLOW: {
      title: "Buku Kas & Rekap Harian",
      subtitle:
        "Hitung rekap Excel/CSV, laba kotor, dan kelola mutasi kas toko.",
    },
    INVENTORY: {
      title: "Gudang & Etalase SKU",
      subtitle:
        "Kelola stok barang, catat penjualan, dan tinjau etalase diskon aktif.",
    },
    PROCUREMENT: {
      title: "Pengadaan PO & Log Surel",
      subtitle:
        "Kelola pemasok B2B, cetak PDF Purchase Order, dan pantau status surel.",
    },
    GUARDRAILS: {
      title: "Batas Kendali & Audit",
      subtitle:
        "Atur batas kebijakan agen, uji surel Resend, dan tinjau riwayat audit demo.",
    },
  };

  const selectTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    setMobileNavOpen(false);
  };

  const renderSidebarInner = (isMobileDrawer: boolean) => (
    <div className="flex h-full flex-col justify-between">
      <div className="overflow-y-auto">
        {/* Brand Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <BrandMark />
            <div>
              <div className="text-[15px] font-extrabold tracking-tight text-slate-900">
                Kas<span className="text-blue-600">Stok</span>
              </div>
              <div className="text-[11px] font-medium text-slate-500">
                Operasional UMKM &amp; AI
              </div>
            </div>
          </div>

          {isMobileDrawer && (
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Tutup menu navigasi"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Active Store Pill */}
        <div className="px-4 pt-4">
          <div className="mb-1.5 px-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Entitas Aktif (Demo)
          </div>
          <div className="rounded-xl border border-slate-200/90 bg-slate-50/90 p-3">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
              <Store className="h-3.5 w-3.5 shrink-0 text-blue-600" />
              <span className="truncate">Toko Berkah Nusantara</span>
            </div>
            <div className="mt-1 truncate text-[11px] text-slate-500">
              Shopee &bull; Tokopedia &bull; TikTok Shop
            </div>
          </div>
        </div>

        {/* Navigation Groups */}
        <nav className="mt-5 space-y-5 px-3 pb-4">
          <div>
            <div className="mb-1.5 px-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Menu Utama
            </div>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => selectTab("COMMAND_CENTER")}
                className={`relative flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs font-semibold transition ${
                  activeTab === "COMMAND_CENTER"
                    ? "bg-blue-50/90 text-blue-700"
                    : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900"
                }`}
              >
                {activeTab === "COMMAND_CENTER" && (
                  <span className="absolute top-1.5 bottom-1.5 left-0 w-1 rounded-r-full bg-blue-600" />
                )}
                <span className="flex items-center gap-2.5">
                  <LayoutDashboard className="h-4 w-4" />
                  Ringkasan &amp; Agen AI
                </span>
                {pendingApprovals.length > 0 && (
                  <span className="rounded-full bg-amber-500 px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-white">
                    {pendingApprovals.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => selectTab("CASHFLOW")}
                className={`relative flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs font-semibold transition ${
                  activeTab === "CASHFLOW"
                    ? "bg-blue-50/90 text-blue-700"
                    : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900"
                }`}
              >
                {activeTab === "CASHFLOW" && (
                  <span className="absolute top-1.5 bottom-1.5 left-0 w-1 rounded-r-full bg-blue-600" />
                )}
                <span className="flex items-center gap-2.5">
                  <Receipt className="h-4 w-4" />
                  Buku Kas &amp; Rekap
                </span>
                <span className="font-mono text-[11px] text-slate-400">
                  {db.transactions.length}
                </span>
              </button>
            </div>
          </div>

          <div>
            <div className="mb-1.5 px-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Gudang &amp; Pengadaan
            </div>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => selectTab("INVENTORY")}
                className={`relative flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs font-semibold transition ${
                  activeTab === "INVENTORY"
                    ? "bg-blue-50/90 text-blue-700"
                    : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900"
                }`}
              >
                {activeTab === "INVENTORY" && (
                  <span className="absolute top-1.5 bottom-1.5 left-0 w-1 rounded-r-full bg-blue-600" />
                )}
                <span className="flex items-center gap-2.5">
                  <Boxes className="h-4 w-4" />
                  Gudang &amp; Etalase SKU
                </span>
                <span className="font-mono text-[11px] text-slate-400">
                  {db.products.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => selectTab("PROCUREMENT")}
                className={`relative flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs font-semibold transition ${
                  activeTab === "PROCUREMENT"
                    ? "bg-blue-50/90 text-blue-700"
                    : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900"
                }`}
              >
                {activeTab === "PROCUREMENT" && (
                  <span className="absolute top-1.5 bottom-1.5 left-0 w-1 rounded-r-full bg-blue-600" />
                )}
                <span className="flex items-center gap-2.5">
                  <Truck className="h-4 w-4" />
                  Pengadaan &amp; Email PO
                </span>
                <span className="font-mono text-[11px] text-slate-400">
                  {db.purchaseOrders.length}
                </span>
              </button>
            </div>
          </div>

          <div>
            <div className="mb-1.5 px-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Tata Kelola &amp; HITL
            </div>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => selectTab("GUARDRAILS")}
                className={`relative flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs font-semibold transition ${
                  activeTab === "GUARDRAILS"
                    ? "bg-blue-50/90 text-blue-700"
                    : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900"
                }`}
              >
                {activeTab === "GUARDRAILS" && (
                  <span className="absolute top-1.5 bottom-1.5 left-0 w-1 rounded-r-full bg-blue-600" />
                )}
                <span className="flex items-center gap-2.5">
                  <SlidersHorizontal className="h-4 w-4" />
                  Batas Kendali &amp; Audit
                </span>
                <span className="font-mono text-[11px] text-slate-400">
                  {db.auditLogs.length}
                </span>
              </button>
            </div>
          </div>
        </nav>
      </div>

      {/* Clean Footer Telemetry */}
      <div className="border-t border-slate-100 bg-slate-50/70 p-4">
        <div className="space-y-1.5 text-[11px] text-slate-500">
          <div className="flex items-center justify-between gap-2">
            <span>Gemini AI</span>
            <span className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-slate-700">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  liveRuntimeInfo.geminiConfigured
                    ? "bg-emerald-500"
                    : "bg-amber-400"
                }`}
              />
              {liveRuntimeInfo.geminiConfigured
                ? liveRuntimeInfo.geminiModel
                : "Lokal"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Email Resend</span>
            <span className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-slate-700">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  liveRuntimeInfo.resendConfigured
                    ? "bg-emerald-500"
                    : "bg-amber-400"
                }`}
              />
              {liveRuntimeInfo.resendConfigured ? "Kotak Uji Server" : "Simulasi"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Penyimpanan</span>
            <span
              title={liveRuntimeInfo.storageLabel}
              className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-slate-700"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  liveRuntimeInfo.storageMode === "SUPABASE_CLOUD"
                    ? "bg-emerald-500"
                    : liveRuntimeInfo.storageMode === "VERCEL_EPHEMERAL_TMP"
                      ? "bg-amber-500"
                      : "bg-blue-500"
                }`}
              />
              {liveRuntimeInfo.storageMode === "SUPABASE_CLOUD"
                ? "Supabase"
                : liveRuntimeInfo.storageMode === "VERCEL_EPHEMERAL_TMP"
                  ? "Sementara /tmp"
                  : "Lokal Sesi"}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setMobileNavOpen(false);
            handleResetDemo();
          }}
          disabled={isResetting}
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-xs font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-100 disabled:opacity-50"
        >
          <RotateCcw
            className={`h-3.5 w-3.5 ${isResetting ? "animate-spin" : ""}`}
          />
          Reset Data Simulasi
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col bg-[#F4F7FB] text-[#0F172A] lg:flex-row">
      {/* Modals */}
      {showQuickSale && (
        <QuickSaleModal
          products={db.products}
          onClose={() => setShowQuickSale(false)}
          onSubmit={handleStockUpdate}
        />
      )}
      {showAddProduct && (
        <AddProductModal
          suppliers={db.suppliers}
          onClose={() => setShowAddProduct(false)}
          onSubmit={handleAddProduct}
        />
      )}
      {editingProduct && (
        <EditProductModal
          product={editingProduct}
          onClose={() => setEditingProduct(null)}
          onSubmit={handleEditProduct}
        />
      )}
      {stockModalProduct && (
        <StockActionModal
          product={stockModalProduct}
          onClose={() => setStockModalProduct(null)}
          onSubmit={handleStockUpdate}
        />
      )}
      {showAddSupplier && (
        <AddSupplierModal
          onClose={() => setShowAddSupplier(false)}
          onSubmit={handleAddSupplier}
        />
      )}
      {editingSupplier && (
        <EditSupplierModal
          supplier={editingSupplier}
          onClose={() => setEditingSupplier(null)}
          onSubmit={handleEditSupplier}
        />
      )}
      {showAddCash && (
        <AddCashModal
          cashBalanceRp={db.store.cashBalanceRp}
          minSafeCashReserveRp={db.guardrails.minSafeCashReserveRp}
          onClose={() => setShowAddCash(false)}
          onSubmit={handleAddCash}
        />
      )}

      {/* Mobile Sticky Top Header Bar (Includes dedicated accessible AI chat trigger so nothing overlaps bottom buttons) */}
      <div className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-[#D7E0EB] bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.05)] lg:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Buka menu navigasi"
            className="relative flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl border border-[#D7E0EB] bg-white text-[#0F172A] hover:bg-[#F4F7FB]"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
            {pendingApprovals.length > 0 && (
              <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#92400E] px-1 font-mono text-[10px] font-bold text-white">
                {pendingApprovals.length}
              </span>
            )}
          </button>
          <div className="flex min-w-0 items-center gap-2">
            <BrandMark />
            <div className="min-w-0 leading-tight">
              <div className="text-sm font-bold tracking-tight text-[#0F172A]">
                Kas<span className="text-[#1D4ED8]">Stok</span>
              </div>
              <div className="truncate text-xs text-[#475569]">
                Toko Berkah
              </div>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowQuickSale(true)}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[#D7E0EB] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F4F7FB]"
          >
            <ShoppingBag className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
            <span>Jual</span>
          </button>
          <button
            type="button"
            onClick={() => setShowAddCash(true)}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[#D7E0EB] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F4F7FB]"
          >
            <Wallet className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
            <span>Kas</span>
          </button>
          <button
            type="button"
            ref={chatTriggerRef}
            onClick={() => setChatOpen(true)}
            aria-label="Buka panel chat KasStok AI"
            className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-[#0F172A] px-2.5 py-1.5 text-xs font-bold text-white hover:bg-[#1D4ED8]"
          >
            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            <span>AI</span>
          </button>
        </div>
      </div>

      {/* Mobile Slide-Out Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            onClick={() => setMobileNavOpen(false)}
            className="fixed inset-0 bg-slate-950/45"
          />
          <aside className="relative z-10 flex h-full w-[272px] max-w-[85vw] flex-col bg-white shadow-2xl">
            {renderSidebarInner(true)}
          </aside>
        </div>
      )}

      {/* Persistent Desktop Sidebar (232px width in 1280-1440px range) */}
      <aside className="hidden shrink-0 border-r border-[#D7E0EB] bg-white lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-[232px] lg:flex-col">
        {renderSidebarInner(false)}
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="hidden border-b border-[#D7E0EB] bg-white px-5 py-3.5 lg:block xl:px-6">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <h1 className="text-[22px] font-bold leading-tight tracking-tight text-[#0F172A] xl:text-[24px]">
                {pageMeta[activeTab].title}
              </h1>
              <p className="mt-0.5 text-xs text-[#475569]">
                {pageMeta[activeTab].subtitle}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setShowQuickSale(true)}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold ${
                  activeTab === "COMMAND_CENTER"
                    ? "border border-[#D7E0EB] bg-white text-[#0F172A] hover:bg-[#F4F7FB]"
                    : "bg-[#1D4ED8] font-bold text-white hover:bg-[#1E40AF]"
                }`}
              >
                <ShoppingBag
                  className={`h-3.5 w-3.5 ${
                    activeTab === "COMMAND_CENTER" ? "text-[#1D4ED8]" : "text-white"
                  }`}
                  aria-hidden="true"
                />
                <span>Catat Penjualan</span>
              </button>

              <button
                type="button"
                onClick={() => setShowAddProduct(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#D7E0EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F4F7FB]"
              >
                <Plus className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                <span>Barang Baru</span>
              </button>

              <button
                type="button"
                onClick={() => setShowAddCash(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#D7E0EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F4F7FB]"
              >
                <Wallet className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                <span>Catat Kas</span>
              </button>

              <button
                type="button"
                onClick={() => setChatOpen(true)}
                aria-label="Buka panel chat KasStok AI"
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#0F172A] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#1D4ED8]"
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tanya AI</span>
              </button>

              <div className="hidden items-center gap-2 rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] px-2.5 py-1.5 xl:flex">
                <div className="flex h-6 w-6 items-center justify-center rounded-full bg-[#1D4ED8] text-xs font-bold text-white">
                  KT
                </div>
                <span className="text-xs font-semibold text-[#0F172A]">
                  {db.store.ownerName}
                </span>
              </div>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-4 pb-10 sm:p-5 lg:p-6">
          {/* Mobile Page Heading (Compact so CTA stays inside first viewport on 390x844) */}
          <div className="mb-3 lg:hidden">
            <h1 className="text-[22px] font-bold leading-tight tracking-tight text-[#0F172A]">
              {pageMeta[activeTab].title}
            </h1>
            <p className="mt-0.5 text-xs leading-relaxed text-[#475569]">
              {pageMeta[activeTab].subtitle}
            </p>
          </div>

          {/* Live Status Region for Announcements */}
          <div aria-live="polite" className="space-y-3">
            {/* PROACTIVE TRANSITION BANNER (Read-Only Suggestion) */}
            {proactiveTransitions.length > 0 && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-[#92400E]">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <div className="font-bold text-[#0F172A]">
                      Perubahan kesehatan stok ({proactiveTransitions.length}{" "}
                      SKU menurun)
                    </div>
                    <div className="mt-0.5 tabular-nums">
                      {proactiveTransitions
                        .map(
                          (t) =>
                            `${t.product.sku} (${t.previousStatus} -> ${t.product.status}, sisa ${t.product.currentStock}/${t.product.reorderPoint})`
                        )
                        .join(" | ")}{" "}
                      &bull; Ruang belanja aman:{" "}
                      <strong>{formatRp(safeSpendableRp)}</strong>.
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const skus = proactiveTransitions
                        .map((t) => t.product.sku)
                        .join(", ");
                      const draftPrompt = `Siapkan draf PO aman kas untuk SKU terdampak (${skus}) dengan memperhitungkan MOQ pemasok dan cadangan kas minimum.`;
                      setPromptInput(draftPrompt);
                      setActiveTab("COMMAND_CENTER");
                      setProactiveTransitions([]);
                      setBannerMessage(
                        `Instruksi untuk ${skus} telah diisi di kolom perintah. Tinjau lalu klik "Jalankan Agen AI" untuk memproses (tombol "Audit semua stok" tidak menimpa teks ini).`
                      );
                      setTimeout(() => {
                        document.getElementById("main-agent-prompt")?.focus();
                      }, 80);
                    }}
                    className="min-h-[38px] rounded-xl bg-[#1D4ED8] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#1E40AF]"
                  >
                    Siapkan instruksi SKU ini
                  </button>
                  <button
                    type="button"
                    onClick={() => setProactiveTransitions([])}
                    className="min-h-[38px] rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#92400E] hover:bg-amber-100"
                  >
                    Tutup
                  </button>
                </div>
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-medium text-[#B91C1C]"
              >
                <div className="flex items-center gap-2.5">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="break-words">{errorMessage}</span>
                </div>
                {(isServiceUnavailable || errorMessage.includes("Muat ulang")) && (
                  <button
                    type="button"
                    disabled={isSyncingState}
                    onClick={() => void syncStateFromServer()}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#B91C1C] px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${isSyncingState ? "animate-spin" : ""}`}
                      aria-hidden="true"
                    />
                    <span>Coba Lagi</span>
                  </button>
                )}
              </div>
            )}

            {bannerMessage && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-[#EFF6FF] px-4 py-3 text-xs font-medium text-[#0F172A]">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#047857]" aria-hidden="true" />
                  <span className="break-words">{bannerMessage}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {lastCreatedPo && (
                    <button
                      type="button"
                      onClick={() => handlePrintPoSafe(lastCreatedPo)}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#1E40AF]"
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Cetak PDF {lastCreatedPo.poNumber}</span>
                    </button>
                  )}
                  {lastGeneratedReport && (
                    <>
                      <button
                        type="button"
                        onClick={() => handlePrintReportSafe(lastGeneratedReport)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#1E40AF]"
                      >
                        <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>PDF</span>
                      </button>
                      <button
                        type="button"
                        disabled={exportingOfficeKey !== null}
                        onClick={() =>
                          handleExportOfficeReport(lastGeneratedReport, "xlsx")
                        }
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-[#047857] hover:bg-emerald-100 disabled:opacity-50"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Excel (.xlsx)</span>
                      </button>
                      <button
                        type="button"
                        disabled={exportingOfficeKey !== null}
                        onClick={() =>
                          handleExportOfficeReport(lastGeneratedReport, "docx")
                        }
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-bold text-[#1D4ED8] hover:bg-blue-50 disabled:opacity-50"
                      >
                        <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Word (.docx)</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* TAB 1: COMMAND CENTER & HITL GATE */}
          {activeTab === "COMMAND_CENTER" && (
            <div className="space-y-4 lg:space-y-5">
              {/* Primary Decision Hero Strip (Urgency & Spendable Room First, Zero Redundancy with SummaryMetrics) */}
              <section
                aria-label="Keputusan prioritas pengadaan"
                className="ks-card flex flex-col gap-3.5 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#475569]">
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-[#D7E0EB] bg-[#F4F7FB] px-2 py-0.5 font-mono text-[#0F172A]">
                      {liveRuntimeInfo.geminiConfigured
                        ? `Konfigurasi: Gemini (${liveRuntimeInfo.geminiModel})`
                        : "Konfigurasi: Mesin Lokal Deterministik"}
                    </span>
                    <span className="text-xs text-[#475569]">
                      Semua aksi kritis ditahan di HITL
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm font-semibold leading-snug text-[#0F172A] tabular-nums">
                    <span className="text-[#B91C1C]">
                      {criticalProductsCount} SKU kritis
                    </span>
                    {lowProductsCount > 0
                      ? `, ${lowProductsCount} stok menipis`
                      : ""}
                    {" "}&bull; Ruang belanja aman{" "}
                    <span className="whitespace-nowrap text-[#047857]">
                      {formatRp(safeSpendableRp)}
                    </span>
                    .
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isRunningAgent}
                    onClick={() => {
                      // Runs full low-stock audit directly WITHOUT overwriting typed promptInput!
                      void handleRunAgent(QUICK_SCENARIOS[0].prompt, {
                        intent: "RESTOCK",
                      });
                    }}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-4 py-2.5 text-sm font-bold text-white shadow-xs hover:bg-[#1E40AF] disabled:opacity-50 sm:flex-initial"
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {isRunningAgent
                        ? "Menyusun rencana..."
                        : "Audit semua stok"}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={isRunningAgent}
                    onClick={() => {
                      const demoPrompt =
                        "Siapkan draf PO untuk FAS-Pash-Htm dengan plafon Rp500.000";
                      setPromptInput(demoPrompt);
                      setBannerMessage(
                        'Contoh revisi pemasok (FAS-Pash-Htm, plafon Rp500.000) telah diisi di kolom perintah. Tinjau lalu klik "Jalankan Agen AI".'
                      );
                      setTimeout(() => {
                        const el = document.getElementById("main-agent-prompt");
                        el?.scrollIntoView({ behavior: "smooth", block: "center" });
                        el?.focus({ preventScroll: true });
                      }, 60);
                    }}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#1D4ED8]/30 bg-[#EFF6FF] px-3.5 py-2 text-xs font-bold text-[#1D4ED8] hover:bg-blue-100 disabled:opacity-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Coba revisi pemasok</span>
                  </button>

                  {pendingApprovals.length > 0 && (
                    <button
                      type="button"
                      onClick={jumpToApprovalGate}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-[#92400E] hover:bg-amber-100"
                    >
                      <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                      <span>Tinjau {pendingApprovals.length} draf</span>
                    </button>
                  )}
                </div>
              </section>

              {/* 4 Concise KPI Cards */}
              <SummaryMetrics
                cashBalanceRp={db.store.cashBalanceRp}
                minSafeCashReserveRp={db.guardrails.minSafeCashReserveRp}
                pendingPayablesRp={db.store.pendingPayablesRp}
                safeSpendableRp={safeSpendableRp}
                reserveBreached={reserveBreached}
                reserveDeficitRp={reserveDeficitRp}
                reserveRatioPercent={reserveRatioPercent}
                criticalCount={criticalProductsCount}
                lowCount={lowProductsCount}
                deadStockCount={deadStockProducts.length}
                deadStockLockedCapitalRp={deadStockLockedCapitalRp}
                totalOrdersCount={totalOrdersCount}
                uniqueBuyersCount={uniqueBuyersCount}
                totalOrdersRevenueRp={totalOrdersRevenueRp}
                pendingApprovalsCount={pendingApprovals.length}
                purchaseOrdersCount={db.purchaseOrders.length}
                emailDispatchesCount={db.emailDispatches.length}
              />

              {/* Single-Instance Responsive Grid (7:5 on Desktop; Mobile stacks CTA -> Approval Gate -> Trace -> Reports) */}
              <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] xl:gap-6">
                {/* Block 1 (order-1, Desktop Left Row 1): Other Scenarios, Free Input & File Upload */}
                <div className="min-w-0 order-1 lg:col-start-1 lg:row-start-1">
                  <section
                    aria-label="Instruksi bebas dan skenario tambahan"
                    className="ks-card overflow-hidden"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D7E0EB] bg-[#F8FAFC] px-4 py-3">
                      <h2 className="text-base font-bold text-[#0F172A]">
                        Instruksi &amp; Skenario Cepat
                      </h2>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept=".xlsx,.csv,.txt"
                          onChange={handleCsvFileUpload}
                          className="hidden"
                        />
                        <button
                          type="button"
                          disabled={isRunningAgent}
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#D7E0EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F4F7FB] disabled:opacity-50"
                        >
                          <Upload className="h-3.5 w-3.5 text-[#475569]" aria-hidden="true" />
                          <span>Unggah Excel/CSV</span>
                        </button>
                        <button
                          type="button"
                          disabled={isRunningAgent}
                          onClick={handleLoadSampleCsv}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-blue-200 bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] hover:bg-blue-100 disabled:opacity-50"
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Contoh CSV</span>
                        </button>
                      </div>
                    </div>

                    <div className="space-y-3.5 p-4">
                      {/* All 4 Quick Scenarios remain accessible */}
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {QUICK_SCENARIOS.map((sc, i) => (
                          <button
                            key={i}
                            type="button"
                            disabled={isRunningAgent}
                            onClick={() => {
                              setPromptInput(sc.prompt);
                              void handleRunAgent(sc.prompt, {
                                intent: sc.intent,
                              });
                            }}
                            className="group min-h-[44px] rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] px-3.5 py-2.5 text-left hover:border-[#1D4ED8] hover:bg-[#EFF6FF]/60 disabled:opacity-50"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#0F172A] group-hover:text-[#1D4ED8]">
                              <span>{sc.title}</span>
                              <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[#475569] group-hover:text-[#1D4ED8]" aria-hidden="true" />
                            </div>
                            <div className="mt-0.5 text-xs text-[#475569]">
                              {sc.hint}
                            </div>
                          </button>
                        ))}
                      </div>

                      {/* Free-form Prompt Input */}
                      <div>
                        <label
                          htmlFor="main-agent-prompt"
                          className="block text-xs font-semibold text-[#475569]"
                        >
                          Instruksi bebas ke agen
                        </label>
                        <div className="mt-1.5 overflow-hidden rounded-xl border border-[#D7E0EB] bg-white focus-within:border-[#1D4ED8] focus-within:ring-2 focus-within:ring-[#1D4ED8]/15">
                          <textarea
                            id="main-agent-prompt"
                            rows={2}
                            value={promptInput}
                            onChange={(e) => setPromptInput(e.target.value)}
                            placeholder="Contoh: Siapkan draf PO untuk FAS-Pash-Htm dengan plafon Rp500.000..."
                            className="w-full resize-none border-0 bg-transparent px-3.5 pt-2.5 pb-2 text-sm leading-relaxed text-[#0F172A] placeholder:text-[#475569]/70 focus:outline-none"
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#D7E0EB] bg-[#F8FAFC] px-3 py-2">
                            <span className="text-xs text-[#475569]">
                              Aksi kritis selalu ditahan di Gerbang Persetujuan.
                            </span>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {promptInput.trim().length > 0 && (
                                <button
                                  type="button"
                                  disabled={isRunningAgent}
                                  onClick={() => setPromptInput("")}
                                  className="min-h-[38px] rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#475569] hover:bg-slate-200/70 hover:text-[#0F172A] disabled:opacity-40"
                                >
                                  Bersihkan
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isRunningAgent || !promptInput.trim()}
                                onClick={() => void handleRunAgent()}
                                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#0F172A] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                              >
                                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>
                                  {isRunningAgent
                                    ? "Memproses..."
                                    : "Jalankan Agen AI"}
                                </span>
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </section>
                </div>

                {/* Block 2 (SINGLE INSTANCE! Mobile order-2 right below CTA; Desktop Right Column top) */}
                <div
                  id="hitl-approval-gate"
                  className="min-w-0 order-2 scroll-mt-[76px] lg:col-start-2 lg:row-start-1 lg:row-span-5"
                >
                  <ApprovalQueue
                    headingRef={approvalHeadingRef}
                    db={db}
                    pendingApprovals={pendingApprovals}
                    resendConfigured={liveRuntimeInfo.resendConfigured}
                    isBusyExternal={isRunningAgent}
                    retryingEmailId={retryingEmailId}
                    lastDecisionProof={lastDecisionProof}
                    popupBlockedNotice={popupBlockedNotice}
                    onDismissPopupNotice={() => setPopupBlockedNotice(null)}
                    onResolve={handleResolveApproval}
                    onRevise={handleReviseApproval}
                    onClearQueue={handleClearPendingQueue}
                    onRetryEmailOnly={handleRetryEmailOnly}
                    onPrintPo={handlePrintPoSafe}
                    onOpenAuditTab={() => setActiveTab("GUARDRAILS")}
                    onOpenProcurementTab={() => setActiveTab("PROCUREMENT")}
                  />
                </div>

                {/* Block 3 (order-3, Desktop Left Row 2): Session History + Execution Trace */}
                <div className="min-w-0 order-3 space-y-4 lg:col-start-1 lg:row-start-2">
                  {db.agentRuns.length > 1 && (
                    <div className="ks-card flex flex-wrap items-center gap-1.5 px-3.5 py-2.5 text-xs">
                      <span className="font-semibold text-[#475569]">
                        Riwayat sesi agen:
                      </span>
                      {db.agentRuns.slice(0, 4).map((r, idx) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => setLatestRun(r)}
                          className={`min-h-[34px] rounded-lg px-2.5 py-1 font-mono text-xs font-semibold ${
                            latestRun?.id === r.id
                              ? "bg-[#1D4ED8] text-white"
                              : "bg-[#F4F7FB] text-[#0F172A] hover:bg-slate-200"
                          }`}
                        >
                          #{db.agentRuns.length - idx} (
                          {formatJakartaTime(r.createdAt)})
                        </button>
                      ))}
                    </div>
                  )}

                  <ExecutionTracePanel
                    latestRun={latestRun}
                    allApprovals={db.pendingApprovals}
                    purchaseOrders={db.purchaseOrders}
                    emailDispatches={db.emailDispatches}
                    isLoading={isRunningAgent}
                    lastErrorMessage={errorMessage}
                    generatedReports={db.generatedReports}
                    store={db.store}
                    onRetryLastPrompt={() => void handleRunAgent()}
                  />
                </div>

                {/* Block 4 (order-4, Desktop Left Row 3): Reports Center & Buyer History below primary actions */}
                <div className="min-w-0 order-4 space-y-5 lg:col-start-1 lg:row-start-3">
                  {/* Pusat Dokumen Laporan Resmi (PDF, Excel & Word) */}
                  <div className="ks-card overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D7E0EB] bg-[#F8FAFC] px-4 py-3.5">
                      <div className="flex items-center gap-2">
                        <FileText className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                        <div>
                          <h3 className="text-base font-bold text-[#0F172A]">
                            Pusat Dokumen Laporan Resmi
                          </h3>
                          <p className="text-xs text-[#475569]">
                            Susun berkas siap cetak PDF, Excel (.xlsx), Word
                            (.docx), dan CSV.
                          </p>
                        </div>
                      </div>
                      <span className="rounded-lg border border-[#D7E0EB] bg-white px-2.5 py-0.5 font-mono text-xs font-semibold text-[#475569] tabular-nums">
                        {db.generatedReports.length} tersimpan
                      </span>
                    </div>

                    <div className="p-4">
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        {(
                          [
                            [
                              "SALES_ORDERS",
                              "Laporan Penjualan & Order",
                              `${totalOrdersCount} order dari ${uniqueBuyersCount} kode pembeli`,
                            ],
                            [
                              "INVENTORY_STOCK",
                              "Laporan Stok Barang",
                              `${db.products.length} SKU (${criticalAndLowProducts.length} perlu restock)`,
                            ],
                            [
                              "PROCUREMENT_PO",
                              "Laporan Pemesanan (PO)",
                              `${db.purchaseOrders.length} PO & ${db.emailDispatches.length} log email`,
                            ],
                            [
                              "EXECUTIVE_SUMMARY",
                              "Ringkasan Eksekutif Toko",
                              "Gabungan kas, order, gudang & PO",
                            ],
                          ] as const
                        ).map(([type, title, desc]) => (
                          <button
                            key={type}
                            type="button"
                            disabled={generatingReportType !== null}
                            onClick={() => handleGenerateReportDirect(type)}
                            className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] px-3.5 py-2.5 text-left hover:border-[#1D4ED8] hover:bg-[#EFF6FF]/60 disabled:opacity-50"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[#0F172A]">
                                {title}
                              </div>
                              <div className="mt-0.5 text-xs text-[#475569]">
                                {generatingReportType === type
                                  ? "Menyusun dokumen..."
                                  : desc}
                              </div>
                            </div>
                            <span className="shrink-0 rounded-lg bg-[#1D4ED8] px-2.5 py-1 text-xs font-bold text-white">
                              Buat
                            </span>
                          </button>
                        ))}
                      </div>

                      {db.generatedReports.length > 0 && (
                        <div className="mt-4 space-y-2 border-t border-[#D7E0EB] pt-3.5">
                          <div className="text-xs font-bold text-[#475569]">
                            Dokumen terbaru siap unduh
                          </div>
                          {db.generatedReports.slice(0, 3).map((rep) => (
                            <div
                              key={rep.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] px-3 py-2.5 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="font-bold text-[#0F172A]">
                                  {rep.title}
                                </div>
                                <div className="text-xs text-[#475569]">
                                  {rep.rows.length} baris &bull;{" "}
                                  {formatJakartaTime(rep.createdAt)}
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handlePrintReportSafe(rep)}
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#1D4ED8] px-2.5 py-1 text-xs font-bold text-white hover:bg-[#1E40AF]"
                                >
                                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>PDF</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={exportingOfficeKey !== null}
                                  onClick={() =>
                                    handleExportOfficeReport(rep, "xlsx")
                                  }
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-[#047857] hover:bg-emerald-100 disabled:opacity-50"
                                >
                                  <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>
                                    {exportingOfficeKey === `${rep.id}-xlsx`
                                      ? "..."
                                      : "Excel"}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={exportingOfficeKey !== null}
                                  onClick={() =>
                                    handleExportOfficeReport(rep, "docx")
                                  }
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-xs font-bold text-[#1D4ED8] hover:bg-blue-50 disabled:opacity-50"
                                >
                                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>
                                    {exportingOfficeKey === `${rep.id}-docx`
                                      ? "..."
                                      : "Word"}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => downloadBusinessReportCsv(rep)}
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#D7E0EB] bg-white px-2.5 py-1 text-xs font-semibold text-[#0F172A] hover:bg-[#F4F7FB]"
                                >
                                  CSV
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Pesanan Pembeli Terbaru (Data Sintetis Omnichannel) */}
                  <div className="ks-card overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D7E0EB] bg-[#F8FAFC] px-4 py-3.5">
                      <div className="flex items-center gap-2">
                        <ShoppingBag className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                        <div>
                          <h3 className="text-base font-bold text-[#0F172A]">
                            Pesanan Pembeli Terbaru (Sintetis)
                          </h3>
                          <p className="text-xs text-[#475569] tabular-nums">
                            {totalOrdersCount} order dari {uniqueBuyersCount}{" "}
                            kode pembeli (CUST-XXX) &bull; Total{" "}
                            {formatRp(totalOrdersRevenueRp)}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={exportingOfficeKey !== null}
                          onClick={() => handleExportOfficeTable("ORDERS", "xlsx")}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-[#047857] hover:bg-emerald-100 disabled:opacity-50"
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Excel</span>
                        </button>
                        {db.customerOrders.length > 6 && (
                          <button
                            type="button"
                            onClick={() => setShowAllOrders((v) => !v)}
                            className="min-h-[36px] rounded-lg border border-[#D7E0EB] bg-white px-2.5 py-1 text-xs font-semibold text-[#0F172A] hover:bg-[#F4F7FB]"
                          >
                            {showAllOrders
                              ? "Ringkas"
                              : `Semua (${db.customerOrders.length})`}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isRunningAgent}
                          onClick={() => {
                            const p =
                              "Berapa orang yang sudah melakukan order saat ini? Tampilkan jumlah pembeli unik, repeat order, dan buatkan dokumen laporan penjualan.";
                            setPromptInput(p);
                            void handleRunAgent(p);
                          }}
                          className="min-h-[36px] rounded-lg border border-blue-200 bg-[#EFF6FF] px-2.5 py-1 text-xs font-bold text-[#1D4ED8] hover:bg-blue-100"
                        >
                          Analisis di Agen AI
                        </button>
                      </div>
                    </div>

                    <div className="p-4">
                      {/* Mobile stacked orders */}
                      <div className="space-y-2.5 sm:hidden">
                        {(showAllOrders
                          ? db.customerOrders
                          : db.customerOrders.slice(0, 5)
                        ).map((ord) => (
                          <div
                            key={ord.id}
                            className="rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] p-3 text-xs tabular-nums"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="whitespace-nowrap font-mono font-bold text-[#1D4ED8]">
                                {ord.orderNumber}
                              </span>
                              <span className="whitespace-nowrap rounded-md border border-[#D7E0EB] bg-white px-2 py-0.5 font-semibold text-[#475569]">
                                {ord.channel}
                              </span>
                            </div>
                            <div className="mt-1 font-semibold text-[#0F172A]">
                              {ord.productName} ({ord.quantity}x)
                            </div>
                            <div className="mt-1.5 flex items-center justify-between">
                              <span className="font-mono text-[#475569]">
                                {ord.customerCode}
                              </span>
                              <span className="font-bold text-[#0F172A]">
                                {formatRp(ord.totalAmountRp)}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Desktop compact table */}
                      <div className="hidden overflow-x-auto rounded-xl border border-[#D7E0EB] sm:block">
                        <table className="w-full text-left text-xs tabular-nums">
                          <thead className="border-b border-[#D7E0EB] bg-[#F8FAFC] font-bold text-[#475569]">
                            <tr>
                              <th className="px-3 py-2.5">Order &amp; Pembeli</th>
                              <th className="px-3 py-2.5">Kanal</th>
                              <th className="px-3 py-2.5">Produk</th>
                              <th className="px-3 py-2.5 text-right">Total</th>
                              <th className="px-3 py-2.5 text-center">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E2E8F0]">
                            {(showAllOrders
                              ? db.customerOrders
                              : db.customerOrders.slice(0, 6)
                            ).map((ord) => (
                              <tr key={ord.id} className="hover:bg-[#F8FAFC]">
                                <td className="whitespace-nowrap px-3 py-2.5">
                                  <div className="font-mono font-bold text-[#0F172A]">
                                    {ord.orderNumber}
                                  </div>
                                  <div className="font-mono text-[#475569]">
                                    {ord.customerCode}
                                  </div>
                                </td>
                                <td className="whitespace-nowrap px-3 py-2.5">
                                  <span className="inline-block whitespace-nowrap rounded-md bg-[#F4F7FB] px-2 py-0.5 font-semibold text-[#0F172A]">
                                    {ord.channel}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="max-w-[180px] truncate font-medium text-[#0F172A]">
                                    {ord.productName}
                                  </div>
                                  <div className="text-[#475569]">
                                    {ord.quantity} unit
                                  </div>
                                </td>
                                <td className="whitespace-nowrap px-3 py-2.5 text-right font-bold text-[#0F172A]">
                                  {formatRp(ord.totalAmountRp)}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2.5 text-center">
                                  <span
                                    className={`rounded-md px-2 py-0.5 font-bold ${
                                      ord.status === "SELESAI"
                                        ? "bg-emerald-50 text-[#047857]"
                                        : ord.status === "DIKIRIM"
                                          ? "bg-[#EFF6FF] text-[#1D4ED8]"
                                          : "bg-amber-50 text-[#92400E]"
                                    }`}
                                  >
                                    {ord.status}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Trailing Desktop Spacer Row so excess right-column height stays cleanly below left blocks */}
                <div className="hidden lg:col-start-1 lg:row-start-4 lg:row-span-2 lg:block" />
              </div>
            </div>
          )}

          {/* TAB 1B: BUKU KAS & REKAP HARIAN */}
          {activeTab === "CASHFLOW" && (
            <CashflowRecapPanel
              transactions={db.transactions}
              cashBalanceRp={db.store.cashBalanceRp}
              minSafeCashReserveRp={db.guardrails.minSafeCashReserveRp}
              currentVersion={liveRuntimeInfo.version}
              onOpenAddCash={() => setShowAddCash(true)}
              onExportCashCsv={handleExportCashCsv}
              onSendCsvToAgent={(csvContent, label) => {
                const shortPrompt = `Analisis rekap harian (${label}), hitung omzet, laba, serta dampak stok kritis, lalu siapkan draf PO sesuai ruang kas aman.`;
                setPromptInput(shortPrompt);
                void handleRunAgent(shortPrompt, {
                  intent: "RESTOCK",
                  csvContent,
                  csvFileName: label,
                });
              }}
              onCommittedRecap={(
                updatedDb,
                updatedVersion,
                updatedRuntimeInfo,
                transitioned,
                msg
              ) => {
                applyServerSnapshot(
                  updatedDb,
                  updatedVersion,
                  updatedRuntimeInfo
                );
                setBannerMessage(msg);
                if (transitioned.length > 0) {
                  setProactiveTransitions(transitioned);
                }
              }}
              onConflictReload={syncStateFromServer}
            />
          )}

          {/* TAB 2: INVENTORY CRUD + CUSTOMER STOREFRONT PREVIEW */}
          {activeTab === "INVENTORY" && (
            <div className="overflow-hidden rounded-2xl border border-slate-300/75 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/90 px-4 py-3.5 sm:px-5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ["ALL", `Semua (${db.products.length})`],
                      [
                        "URGENT",
                        `Perlu Restock (${criticalAndLowProducts.length})`,
                      ],
                      ["DEAD_STOCK", `Dead-Stock (${deadStockProducts.length})`],
                      [
                        "HEALTHY",
                        `Aman (${
                          db.products.filter((p) => p.status === "HEALTHY")
                            .length
                        })`,
                      ],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setInvFilter(key)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                        invFilter === key
                          ? "bg-slate-900 text-white"
                          : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddProduct(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-blue-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Tambah Barang
                  </button>

                  <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5">
                    <button
                      type="button"
                      onClick={() => setInvViewMode("TABLE")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                        invViewMode === "TABLE"
                          ? "bg-white text-slate-900 shadow-2xs"
                          : "text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      <List className="h-3.5 w-3.5" />
                      Tabel Gudang
                    </button>
                    <button
                      type="button"
                      onClick={() => setInvViewMode("STOREFRONT")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                        invViewMode === "STOREFRONT"
                          ? "bg-white text-slate-900 shadow-2xs"
                          : "text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      <LayoutGrid className="h-3.5 w-3.5" />
                      Etalase Toko
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={exportingOfficeKey !== null}
                    onClick={() => handleExportOfficeTable("INVENTORY", "xlsx")}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Excel (.xlsx)
                  </button>

                  <button
                    type="button"
                    onClick={handleExportInventoryCsv}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    CSV
                  </button>
                </div>
              </div>

              <div className="p-4 sm:p-5">
              {/* Search Bar + Category Filter + Sort + Visual Stock Health Distribution Bar */}
              <div className="grid grid-cols-1 items-center gap-3 lg:grid-cols-12">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center lg:col-span-6">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={invSearch}
                      onChange={(e) => setInvSearch(e.target.value)}
                      placeholder="Cari produk atau SKU..."
                      className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50/70 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <select
                    value={invCategory}
                    onChange={(e) => setInvCategory(e.target.value)}
                    aria-label="Filter kategori produk"
                    className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="ALL">Semua Kategori</option>
                    {productCategories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                  <select
                    value={invSort}
                    onChange={(e) =>
                      setInvSort(
                        e.target.value as
                          | "DEFAULT"
                          | "STOCK_ASC"
                          | "PRICE_DESC"
                          | "VELOCITY_DESC"
                      )
                    }
                    aria-label="Urutkan produk"
                    className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="DEFAULT">Urutan Default</option>
                    <option value="STOCK_ASC">Stok Tersedikit</option>
                    <option value="VELOCITY_DESC">Laju Jual Tercepat</option>
                    <option value="PRICE_DESC">Harga Tertinggi</option>
                  </select>
                </div>

                <div className="flex flex-col justify-center rounded-xl border border-slate-200/80 bg-slate-50/60 px-3.5 py-2 lg:col-span-6">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-semibold text-slate-600 tabular-nums">
                    <span>Distribusi Kesehatan Stok ({db.products.length} SKU)</span>
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-rose-500" />
                        Kritis ({db.products.filter((p) => p.status === "CRITICAL_LOW").length})
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-amber-400" />
                        Menipis ({db.products.filter((p) => p.status === "LOW").length})
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-indigo-400" />
                        Dead-Stock ({deadStockProducts.length})
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-blue-600" />
                        Aman ({db.products.filter((p) => p.status === "HEALTHY").length})
                      </span>
                    </div>
                  </div>
                  <div className="mt-1.5 flex h-2 w-full overflow-hidden rounded-full bg-slate-200">
                    {[
                      {
                        count: db.products.filter((p) => p.status === "CRITICAL_LOW").length,
                        cls: "bg-rose-500",
                      },
                      {
                        count: db.products.filter((p) => p.status === "LOW").length,
                        cls: "bg-amber-400",
                      },
                      {
                        count: deadStockProducts.length,
                        cls: "bg-indigo-400",
                      },
                      {
                        count: db.products.filter((p) => p.status === "HEALTHY").length,
                        cls: "bg-blue-600",
                      },
                    ].map((seg, idx) => (
                      <div
                        key={idx}
                        className={seg.cls}
                        style={{
                          width: `${(seg.count / Math.max(1, db.products.length)) * 100}%`,
                        }}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {filteredProducts.length === 0 ? (
                <div className="mt-5 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-10 text-center text-xs text-slate-500">
                  Tidak ada produk di gudang yang cocok dengan filter/pencarian saat ini.
                  <div className="mt-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setInvSearch("");
                        setInvCategory("ALL");
                        setInvFilter("ALL");
                        setInvSort("DEFAULT");
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      Reset Filter Gudang
                    </button>
                  </div>
                </div>
              ) : invViewMode === "TABLE" ? (
                <>
                  {/* Mobile Card List (Zero Horizontal Scroll Clutter) */}
                  <div className="mt-4 space-y-2.5 md:hidden">
                    {filteredProducts.map((prod) => {
                      const effectivePrice = Math.round(
                        prod.sellingPriceRp *
                          (1 - prod.activeDiscountPercent / 100)
                      );
                      const stockBarPct = Math.min(
                        100,
                        Math.round(
                          (prod.currentStock / Math.max(1, prod.optimalStock)) *
                            100
                        )
                      );
                      const barColor =
                        prod.status === "CRITICAL_LOW"
                          ? "bg-rose-600"
                          : prod.status === "LOW"
                            ? "bg-amber-500"
                            : prod.status === "DEAD_STOCK"
                              ? "bg-indigo-400"
                              : "bg-blue-600";

                      return (
                        <div
                          key={prod.id}
                          className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-900">
                                {prod.name}
                              </div>
                              <div className="mt-0.5 font-mono text-[10.5px] text-slate-500">
                                {prod.sku} &bull; {prod.category}
                              </div>
                            </div>
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${
                                prod.status === "CRITICAL_LOW"
                                  ? "bg-rose-50 text-rose-700"
                                  : prod.status === "LOW"
                                    ? "bg-amber-50 text-amber-800"
                                    : prod.status === "DEAD_STOCK"
                                      ? "bg-indigo-50 text-indigo-800"
                                      : "bg-emerald-50 text-emerald-700"
                              }`}
                            >
                              {prod.status === "CRITICAL_LOW"
                                ? "KRITIS"
                                : prod.status === "LOW"
                                  ? "MENIPIS"
                                  : prod.status === "DEAD_STOCK"
                                    ? "DEAD-STOCK"
                                    : "AMAN"}
                            </span>
                          </div>

                          <div className="mt-3 grid grid-cols-2 gap-3 text-[11px] tabular-nums">
                            <div>
                              <div className="flex items-center justify-between">
                                <span className="font-bold text-slate-900">
                                  Stok: {prod.currentStock} {prod.unit}
                                </span>
                                <span className="text-[10px] text-slate-400">
                                  min {prod.reorderPoint}
                                </span>
                              </div>
                              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                                <div
                                  className={`h-full ${barColor}`}
                                  style={{ width: `${stockBarPct}%` }}
                                />
                              </div>
                            </div>

                            <div className="text-right">
                              <div className="font-bold text-blue-700">
                                {formatRp(effectivePrice)}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                HPP {formatRp(prod.costPriceRp)} &bull;{" "}
                                {prod.dailySalesVelocity}/hr
                              </div>
                            </div>
                          </div>

                          <div className="mt-3 flex items-center gap-2 border-t border-slate-200/70 pt-2.5">
                            <button
                              type="button"
                              onClick={() => setStockModalProduct(prod)}
                              className="flex-1 rounded-lg bg-white py-1.5 text-center text-[11px] font-bold text-slate-800 ring-1 ring-slate-300 transition hover:bg-blue-50 hover:text-blue-700"
                            >
                              Jual / Stok
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingProduct(prod)}
                              title="Edit detail produk"
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                            >
                              <Pencil className="h-3 w-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteProduct(prod)}
                              title="Hapus produk"
                              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop Table */}
                  <div className="mt-4 hidden overflow-x-auto rounded-xl border border-slate-200 md:block">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-3.5 py-2.5">Produk &amp; SKU</th>
                        <th className="px-3.5 py-2.5">Level Stok vs ROP</th>
                        <th className="px-3.5 py-2.5 text-center">Laju Jual</th>
                        <th className="px-3.5 py-2.5 text-right">HPP Modal</th>
                        <th className="px-3.5 py-2.5 text-right">Harga Jual</th>
                        <th className="px-3.5 py-2.5 text-center">Status</th>
                        <th className="px-3.5 py-2.5 text-right">Aksi Gudang</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {filteredProducts.map((prod) => {
                        const effectivePrice = Math.round(
                          prod.sellingPriceRp *
                            (1 - prod.activeDiscountPercent / 100)
                        );
                        const stockBarPct = Math.min(
                          100,
                          Math.round(
                            (prod.currentStock / Math.max(1, prod.optimalStock)) *
                              100
                          )
                        );
                        const barColor =
                          prod.status === "CRITICAL_LOW"
                            ? "bg-rose-600"
                            : prod.status === "LOW"
                              ? "bg-amber-500"
                              : prod.status === "DEAD_STOCK"
                                ? "bg-indigo-400"
                                : "bg-blue-600";

                        return (
                          <tr key={prod.id} className="hover:bg-slate-50/80">
                            <td className="px-3.5 py-3">
                              <div className="font-semibold text-slate-900">
                                {prod.name}
                              </div>
                              <div className="font-mono text-[11px] text-slate-400">
                                {prod.sku} &bull; {prod.category}
                              </div>
                            </td>
                            <td className="px-3 py-3">
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="font-bold text-slate-900">
                                  {prod.currentStock} {prod.unit}
                                </span>
                                <span className="text-slate-400">
                                  min {prod.reorderPoint}
                                </span>
                              </div>
                              <div className="mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-slate-200">
                                <div
                                  className={`h-full ${barColor}`}
                                  style={{ width: `${stockBarPct}%` }}
                                />
                              </div>
                            </td>
                            <td className="px-3 py-3 text-center text-slate-600">
                              <div className="font-semibold">
                                {prod.dailySalesVelocity}/hr
                              </div>
                              {prod.daysSinceLastSale >= 15 && (
                                <div className="text-[10px] font-semibold text-amber-800">
                                  {prod.daysSinceLastSale} hr diam
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right text-slate-500">
                              {formatRp(prod.costPriceRp)}
                            </td>
                            <td className="px-3 py-3 text-right">
                              <div className="font-bold text-slate-900">
                                {formatRp(effectivePrice)}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {prod.activeDiscountPercent > 0 ? (
                                  <span className="font-bold text-amber-700">
                                    Promo -{prod.activeDiscountPercent}%
                                  </span>
                                ) : (
                                  <span>
                                    Margin{" "}
                                    {Math.round(
                                      ((effectivePrice - prod.costPriceRp) /
                                        Math.max(1, effectivePrice)) *
                                        100
                                    )}
                                    %
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-center">
                              {prod.status === "CRITICAL_LOW" && (
                                <span className="whitespace-nowrap rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-bold text-[#B91C1C]">
                                  Kritis
                                </span>
                              )}
                              {prod.status === "LOW" && (
                                <span className="whitespace-nowrap rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-bold text-[#92400E]">
                                  Menipis
                                </span>
                              )}
                              {prod.status === "DEAD_STOCK" && (
                                <span className="whitespace-nowrap rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs font-bold text-indigo-800">
                                  Stok mengendap
                                </span>
                              )}
                              {prod.status === "HEALTHY" && (
                                <span className="whitespace-nowrap rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-bold text-[#047857]">
                                  Aman
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setStockModalProduct(prod)}
                                  className="whitespace-nowrap rounded-lg border border-[#D7E0EB] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] hover:border-[#1D4ED8] hover:text-[#1D4ED8]"
                                >
                                  Jual / Stok
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingProduct(prod)}
                                  title="Edit detail produk"
                                  className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteProduct(prod)}
                                  title="Hapus produk"
                                  className="rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  </div>
                </>
              ) : (
                <div className="mt-5">
                  <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
                    <strong>Pratinjau Etalase Publik - Toko Berkah Nusantara</strong>{" "}
                    (Harga diskon dan jumlah stok terhubung langsung ke basis data gudang).
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredProducts.map((prod) => {
                      const hasDiscount = prod.activeDiscountPercent > 0;
                      const effectivePrice = Math.round(
                        prod.sellingPriceRp *
                          (1 - prod.activeDiscountPercent / 100)
                      );
                      return (
                        <div
                          key={prod.id}
                          className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-2xs"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                {prod.category}
                              </span>
                              {hasDiscount ? (
                                <span className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                                  <Tag className="h-2.5 w-2.5" />
                                  HEMAT {prod.activeDiscountPercent}%
                                </span>
                              ) : prod.status === "CRITICAL_LOW" ? (
                                <span className="font-mono text-[10px] font-bold text-rose-600">
                                  Sisa {prod.currentStock} {prod.unit}
                                </span>
                              ) : (
                                <span className="font-mono text-[10px] text-slate-400">
                                  Stok {prod.currentStock}
                                </span>
                              )}
                            </div>

                            <h3 className="mt-2.5 text-sm font-bold leading-snug text-slate-900">
                              {prod.name}
                            </h3>
                            <div className="mt-1 font-mono text-[11px] text-slate-400">
                              SKU: {prod.sku}
                            </div>
                          </div>

                          <div className="mt-4 flex items-end justify-between border-t border-slate-100 pt-3 tabular-nums">
                            <div>
                              {hasDiscount && (
                                <div className="text-[11px] text-slate-400 line-through">
                                  {formatRp(prod.sellingPriceRp)}
                                </div>
                              )}
                              <div className="text-base font-extrabold text-blue-700 tabular-nums">
                                {formatRp(effectivePrice)}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => setStockModalProduct(prod)}
                              className="rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700"
                            >
                              Catat Beli
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              </div>
            </div>
          )}

          {/* TAB 3: PURCHASE ORDERS, SUPPLIERS & EMAIL LOG */}
          {activeTab === "PROCUREMENT" && (
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
              <div className="space-y-4 xl:col-span-7">
                <div className="overflow-hidden rounded-2xl border border-slate-300/75 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
                  <div className="border-b border-slate-200 bg-slate-50/90 px-4 py-3.5 sm:px-5">
                    <h2 className="text-sm font-bold text-slate-900">
                      Riwayat Purchase Order (PO) Terotorisasi
                    </h2>
                    <p className="text-xs text-slate-500">
                      Setiap PO memproses surel tujuan sintetis melalui Resend (kotak uji server atau simulasi lokal, tanpa alamat pribadi) dan dapat dicetak menjadi PDF resmi.
                    </p>
                  </div>

                  <div className="space-y-4 p-4 sm:p-5">
                    {db.purchaseOrders.map((po) => {
                      const poDispatchStatus =
                        po.dispatchStatus ??
                        (po.emailMode === "SIMULATED_EMAIL"
                          ? "SIMULATED"
                          : po.emailDelivered
                            ? "ACCEPTED"
                            : "FAILED");
                      const needsEmailRetry =
                        Boolean(po.approvalId) &&
                        (poDispatchStatus === "FAILED" ||
                          poDispatchStatus === "UNKNOWN");
                      return (
                      <div
                        key={po.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 p-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-sm font-extrabold text-blue-700">
                                {po.poNumber}
                              </span>
                              <span
                                className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${
                                  poDispatchStatus === "FAILED"
                                    ? "border-rose-200 bg-rose-50 text-rose-800"
                                    : poDispatchStatus === "UNKNOWN"
                                      ? "border-amber-200 bg-amber-50 text-amber-800"
                                      : "border-blue-200 bg-blue-50 text-blue-700"
                                }`}
                              >
                                {poDispatchStatus === "FAILED"
                                  ? "PO disetujui, email gagal"
                                  : poDispatchStatus === "UNKNOWN"
                                    ? "PO disetujui, status email belum pasti"
                                    : po.status}
                              </span>
                              <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                                {describeDispatchStatusLabel(po)}
                              </span>
                            </div>
                            <div className="mt-1 text-xs font-bold text-slate-800">
                              {po.supplierName} ({po.supplierCity}) &bull;{" "}
                              <span className="font-mono font-normal text-slate-500">
                                {po.supplierEmail}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Validator: {po.approvedBy} &bull;{" "}
                              {formatJakartaDateTime(po.approvedAt)}
                            </div>
                            <div className="mt-0.5 text-[10.5px] text-slate-500">
                              {po.stockReceiptNote ||
                                "Pembelian dan penerimaan disimulasikan saat disetujui."}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {needsEmailRetry && po.approvalId && (
                              <button
                                type="button"
                                disabled={retryingEmailId !== null}
                                onClick={() =>
                                  void handleRetryEmailOnly(
                                    po.approvalId!,
                                    po.poNumber,
                                    poDispatchStatus === "UNKNOWN"
                                  )
                                }
                                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                                {retryingEmailId === po.approvalId
                                  ? "Mengirim..."
                                  : "Kirim Ulang Email Saja"}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handlePrintPoSafe(po)}
                              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1D4ED8] px-3 py-2 text-xs font-bold text-white hover:bg-[#1E40AF]"
                            >
                              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Cetak PDF PO</span>
                            </button>
                          </div>
                        </div>

                        <div className="mt-3 divide-y divide-slate-200/70 rounded-xl border border-slate-200 bg-white px-3 py-1 text-xs tabular-nums">
                          {po.items.map((item) => (
                            <div
                              key={item.productId}
                              className="flex items-center justify-between gap-2 py-1.5"
                            >
                              <span>
                                <strong className="text-slate-900">
                                  {item.productName}
                                </strong>{" "}
                                <span className="text-slate-500">
                                  ({item.quantity} &times;{" "}
                                  {formatRp(item.unitPriceRp)})
                                </span>
                              </span>
                              <span className="shrink-0 font-bold text-slate-900">
                                {formatRp(item.subtotalRp)}
                              </span>
                            </div>
                          ))}
                          <div className="flex items-center justify-between py-2 text-xs font-extrabold text-blue-700">
                            <span>TOTAL NILAI PO</span>
                            <span className="text-sm">
                              {formatRp(po.totalAmountRp)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                    })}
                  </div>
                </div>
              </div>

              <div className="space-y-4 xl:col-span-5">
                <div className="overflow-hidden rounded-2xl border border-slate-300/75 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/90 px-4 py-3.5 sm:px-5">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">
                        Direktori Mitra Pemasok B2B
                      </h2>
                      <p className="text-xs text-slate-500">
                        {db.suppliers.length} pemasok aktif terdaftar.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAddSupplier(true)}
                      className="inline-flex items-center gap-1 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-blue-700"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Pemasok
                    </button>
                  </div>

                  <div className="space-y-3 p-4 sm:p-5">
                    {db.suppliers.map((sup) => (
                      <div
                        key={sup.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs font-bold text-slate-900">
                            {sup.name}
                          </div>
                          <span className="shrink-0 rounded-md bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-bold text-blue-700">
                            Skor {sup.reliabilityScore}%
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500">
                          {sup.city} &bull; Kirim {sup.leadTimeDays} hr
                        </div>
                        <div className="mt-0.5 break-words font-mono text-[11px] text-slate-700">
                          {sup.email}
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-600">
                          <span>
                            {sup.offers.length} SKU katalog &bull;{" "}
                            {sup.paymentTerms}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setEditingSupplier(sup)}
                              title="Edit data pemasok"
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10.5px] font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                            >
                              <Pencil className="h-3 w-3" />
                              Edit
                            </button>
                            {db.suppliers.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleDeleteSupplier(sup)}
                                title="Hapus pemasok"
                                className="rounded-lg border border-slate-200 bg-white p-1 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Full Email Dispatch History */}
                <div className="ks-card overflow-hidden">
                  <div className="border-b border-[#D7E0EB] bg-[#F8FAFC] px-4 py-3 sm:px-5">
                    <h2 className="text-sm font-bold text-[#0F172A]">
                      Riwayat Log Surel (Resend)
                    </h2>
                  </div>
                  <div className="p-4 sm:p-5">
                    {db.emailDispatches.length === 0 ? (
                      <p className="text-xs text-[#475569]">
                        Belum ada log surel pada sesi ini.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {db.emailDispatches.slice(0, 6).map((em) => {
                          const badge = formatEmailBadge(em);
                          return (
                            <div
                              key={em.id}
                              className="rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] p-3 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span
                                  className={`rounded-md px-2 py-0.5 font-mono text-xs font-bold ${badge.cls}`}
                                >
                                  {badge.label}
                                </span>
                                <span className="font-mono text-xs text-[#475569]">
                                  {formatJakartaTime(em.sentAt)}
                                </span>
                              </div>
                              <div className="mt-1 font-semibold text-[#0F172A]">
                                {em.subject}
                              </div>
                              <div className="break-all font-mono text-xs text-[#475569]">
                                Tujuan sintetis: {em.to} ({em.mode === "LIVE_RESEND_API" ? "Kotak uji server" : "Simulasi lokal"})
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: POLICY GUARDRAILS, API INTEGRATIONS & AUDIT LOG */}
          {activeTab === "GUARDRAILS" && (
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
              <div className="space-y-4 xl:col-span-5">
                <form
                  onSubmit={handleSaveGuardrails}
                  className="overflow-hidden rounded-2xl border border-slate-300/75 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]"
                >
                  <div className="border-b border-slate-200 bg-slate-50/90 px-4 py-3.5 sm:px-5">
                    <h2 className="text-sm font-bold text-slate-900">
                      Kebijakan Batas Kendali (Policy Guardrails)
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Tentukan batas transaksi dan email tujuan notifikasi Resend.
                    </p>
                  </div>

                  <div className="space-y-3.5 p-4 text-xs sm:p-5">
                    <div>
                      <label className="block font-bold text-slate-700">
                        Email Tampilan Peringatan Stok Sintetis (@demo.kasstok.id)
                      </label>
                      <input
                        type="email"
                        required
                        value={alertRecipientEmail}
                        onChange={(e) => setAlertRecipientEmail(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block font-bold text-slate-700">
                        Ambang Eskalasi Risiko Belanja (Rp)
                      </label>
                      <input
                        type="number"
                        step={100000}
                        min={0}
                        value={maxAutoSpendRp}
                        onChange={(e) =>
                          setMaxAutoSpendRp(Number(e.target.value || 0))
                        }
                        className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-semibold text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
                      />
                      <p className="mt-1 text-[10.5px] text-slate-500">
                        Bukan izin belanja otomatis: semua aksi kritis tetap memerlukan HITL; nilai di atas ambang ini mewajibkan konfirmasi risiko ekstra yang terikat ke nilai, versi, dan draf (kedaluwarsa bila diedit) tanpa menghapus batas keras plafon atau cadangan kas.
                      </p>
                    </div>

                    <div>
                      <label className="block font-bold text-slate-700">
                        Cadangan Kas Aman Minimal Toko (Rp)
                      </label>
                      <input
                        type="number"
                        step={250000}
                        min={0}
                        value={minSafeCashReserveRp}
                        onChange={(e) =>
                          setMinSafeCashReserveRp(Number(e.target.value || 0))
                        }
                        className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-semibold text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block font-bold text-slate-700">
                        Plafon Keras Diskon Promo Mode Demo (%)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={60}
                        value={maxAutoDiscountPercent}
                        onChange={(e) =>
                          setMaxAutoDiscountPercent(Number(e.target.value || 0))
                        }
                        className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-semibold text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
                      />
                      <p className="mt-1 text-[10.5px] text-slate-500">
                        Berlaku sebagai batas atas keras promo mode demo dan harga jual promo wajib tetap di atas HPP.
                      </p>
                    </div>

                    <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <input
                        type="checkbox"
                        checked={requireWebhookApproval}
                        disabled
                        readOnly
                        className="mt-0.5 h-4 w-4 accent-blue-600"
                      />
                      <div>
                        <div className="font-bold text-slate-800">
                          Otorisasi HITL Wajib untuk Surel Eksternal (Aktif Permanen di Demo)
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Pengiriman PO, surel peringatan stok, dan promosi melalui Resend API wajib melalui persetujuan manusia dan diarahkan aman ke kotak uji server.
                        </div>
                      </div>
                    </label>

                    <button
                      type="submit"
                      disabled={isSavingGuardrails}
                      className="w-full rounded-xl bg-blue-600 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50"
                    >
                      {isSavingGuardrails
                        ? "Menyimpan..."
                        : "Simpan Kebijakan Kendali"}
                    </button>
                  </div>
                </form>

                {/* Resend Email Diagnostics */}
                <div className="overflow-hidden rounded-2xl border border-slate-300/75 bg-white text-xs shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
                  <div className="border-b border-slate-200 bg-slate-50/90 px-4 py-3.5 sm:px-5">
                    <h3 className="font-bold text-slate-900">
                      Uji Integrasi Email Resend &amp; API Eksternal
                    </h3>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Status Konfigurasi Resend:{" "}
                      <strong className="font-mono text-blue-700">
                        {liveRuntimeInfo.resendConfigured
                          ? "KOTAK UJI TERKENDALI SERVER AKTIF"
                          : "Mode Simulasi Lokal (SIMULATED)"}
                      </strong>
                    </p>
                  </div>

                  <div className="space-y-3 p-4 sm:p-5">
                    <div>
                      <label className="block font-semibold text-slate-700">
                        Kirim Email Uji Peringatan Stok ke:
                      </label>
                      <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
                        <input
                          type="email"
                          value={testEmailTarget}
                          onChange={(e) => setTestEmailTarget(e.target.value)}
                          placeholder="owner.demo@demo.kasstok.id"
                          className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={isTestingEmail || !testEmailTarget.trim()}
                          onClick={handleTestResendEmail}
                          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 font-bold text-white transition hover:bg-blue-700 disabled:opacity-50"
                        >
                          <Mail className="h-3.5 w-3.5" />
                          {isTestingEmail ? "Mengirim..." : "Tes Resend"}
                        </button>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                      Privasi data terjaga: seluruh alamat email bawaan di layar menggunakan alamat sintetis{" "}
                      <code className="font-mono font-semibold text-slate-800">
                        @demo.kasstok.id
                      </code>{" "}
                      (tidak menampilkan email pribadi siapa pun). Pengiriman di mode sandbox Resend diarahkan aman di sisi server.
                    </div>
                  </div>
                </div>
              </div>

              {/* Demo Audit Log */}
              <div className="xl:col-span-7">
                <div className="ks-card overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D7E0EB] bg-[#F8FAFC] px-4 py-3.5 sm:px-5">
                    <div className="flex items-center gap-2">
                      <History className="h-4.5 w-4.5 text-[#1D4ED8]" aria-hidden="true" />
                      <div>
                        <h2 className="text-base font-bold text-[#0F172A]">
                          Riwayat audit demo
                        </h2>
                        <p className="text-xs text-[#475569]">
                          Catatan berurutan seluruh keputusan pemilik, perubahan gudang/kas, agen AI, dan log surel pada sesi ini.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={exportingOfficeKey !== null}
                        onClick={() => handleExportOfficeTable("AUDIT", "xlsx")}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                        Excel (.xlsx)
                      </button>
                      <button
                        type="button"
                        disabled={exportingOfficeKey !== null}
                        onClick={() => handleExportOfficeTable("AUDIT", "docx")}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Word (.docx)
                      </button>
                      <button
                        type="button"
                        onClick={handleExportAuditCsv}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        CSV
                      </button>
                    </div>
                  </div>

                  <div className="divide-y divide-slate-100 p-4 sm:p-5">
                    {db.auditLogs.map((log) => (
                      <div key={log.id} className="py-3 text-xs first:pt-0 last:pb-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                log.badge === "APPROVED"
                                  ? "bg-blue-50 text-blue-700"
                                  : log.badge === "REJECTED"
                                    ? "bg-rose-50 text-rose-800"
                                    : log.badge === "GUARDED"
                                      ? "bg-amber-50 text-amber-900"
                                      : "bg-slate-100 text-slate-700"
                              }`}
                            >
                              {log.actor}
                            </span>
                            <span className="font-bold text-slate-900">
                              {log.actorLabel}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] text-slate-400">
                            {formatJakartaDateTime(log.timestamp)}
                          </span>
                        </div>
                        <div className="mt-1 font-medium text-slate-800">
                          {log.summary}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {log.details}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Controlled AI Chat Dialog (Triggered cleanly from header on all 5 tabs, zero overlap!) */}
      <FloatingAgentChat
        isOpen={chatOpen}
        onClose={() => setChatOpen(false)}
        returnFocusRef={chatTriggerRef}
        store={db.store}
        agentRuns={db.agentRuns}
        pendingApprovals={db.pendingApprovals}
        generatedReports={db.generatedReports}
        activeRunId={latestRun?.id}
        geminiConfigured={liveRuntimeInfo.geminiConfigured}
        geminiModel={liveRuntimeInfo.geminiModel}
        isBusy={isRunningAgent}
        sessionGeneration={liveRuntimeInfo.sessionGeneration ?? 1}
        onSelectRun={(run) => {
          setLatestRun(run);
          setActiveTab("COMMAND_CENTER");
        }}
        onSendPrompt={(prompt, opts) =>
          handleRunAgent(prompt, {
            intent: opts?.intent,
            startNewThread: opts?.startNewThread,
            stayOnCurrentTab: true,
          })
        }
        onJumpToApprovals={jumpToApprovalGate}
      />
    </div>
  );
}
