"use client";

import React, { useRef, useState } from "react";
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
  Pencil,
  Plus,
  Printer,
  Receipt,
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
  AgentRunRecord,
  BusinessReportType,
  GeneratedReport,
  KasStokDatabase,
  Product,
  PurchaseOrder,
  Supplier,
} from "@/types/kasstok";
import { ApprovalGateCard } from "./ApprovalGateCard";
import { CashflowRecapPanel } from "./CashflowRecapPanel";
import { ExecutionTracePanel } from "./ExecutionTracePanel";
import { FloatingAgentChat } from "./FloatingAgentChat";
import {
  AddCashModal,
  AddProductModal,
  AddSupplierModal,
  EditProductModal,
  EditSupplierModal,
  QuickSaleModal,
  StockActionModal,
} from "./OperationsModals";
import { formatRp, openPrintablePurchaseOrder } from "@/lib/pdf-po";
import {
  downloadBusinessReportCsv,
  downloadBusinessReportOffice,
  downloadTableOffice,
  openPrintableBusinessReport,
  parseSpreadsheetFile,
} from "@/lib/report-export";

interface KasStokWorkspaceProps {
  initialDb: KasStokDatabase;
  runtimeInfo: {
    geminiConfigured: boolean;
    geminiModel: string;
    resendConfigured: boolean;
    supabaseConfigured: boolean;
  };
}

type ActiveTab =
  | "COMMAND_CENTER"
  | "CASHFLOW"
  | "INVENTORY"
  | "PROCUREMENT"
  | "GUARDRAILS";

const SAMPLE_DAILY_CSV = `sku,qty_sold,channel
FAS-Koko-L,4,Shopee Mall UMKM
FAS-Pash-Htm,8,TikTok Shop
ELK-GaN-33W,6,Tokopedia
FAS-Tote-Kanvas,5,Shopee Mall UMKM
EXPENSE,125000,Biaya iklan Shopee Ads & packing harian`;

const QUICK_SCENARIOS = [
  {
    title: "Audit stok kritis & siapkan PO aman kas",
    hint: "Bandingkan 3 pemasok, jaga cadangan kas & kirim email PO",
    prompt:
      "Cek barang yang stoknya kritis minggu ini, sesuaikan dengan batas aman saldo kas toko, bandingkan harga grosir supplier terbaik, lalu siapkan draf Purchase Order.",
  },
  {
    title: "Buat dokumen laporan penjualan & stok (PDF/Excel/Word)",
    hint: "Hasilkan berkas resmi siap cetak PDF, Excel (.xlsx) & Word (.docx)",
    prompt:
      "Buatkan dokumen laporan penjualan dan laporan stok barang lengkap siap unduh dalam format PDF, Excel (.xlsx), dan Word (.docx) dari data terbaru toko.",
  },
  {
    title: "Cek jumlah pembeli & sebaran order",
    hint: "Hitung pembeli unik, repeat order & omzet tiap kanal",
    prompt:
      "Berapa orang yang sudah melakukan order saat ini? Tampilkan jumlah pembeli unik, total pesanan, dan sebaran omzet per kanal penjualan.",
  },
  {
    title: "Cairkan barang dead-stock dengan promo",
    hint: "Hitung diskon aman di atas HPP modal & update etalase",
    prompt:
      "Audit produk dead-stock yang mengendap lebih dari 35 hari di gudang, hitung diskon cuci gudang yang tetap aman di atas harga modal (HPP), dan siapkan kampanye promonya.",
  },
];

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
  const [activeTab, setActiveTab] = useState<ActiveTab>("COMMAND_CENTER");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [promptInput, setPromptInput] = useState(QUICK_SCENARIOS[0].prompt);
  const [isRunningAgent, setIsRunningAgent] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [isTestingEmail, setIsTestingEmail] = useState(false);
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
  const [proactiveLowStockProduct, setProactiveLowStockProduct] =
    useState<Product | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
  const reserveRatioPercent =
    db.store.cashBalanceRp > 0
      ? Math.min(
          100,
          Math.round(
            (db.guardrails.minSafeCashReserveRp / db.store.cashBalanceRp) * 100
          )
        )
      : 100;

  const handleRunAgent = async (
    overridePrompt?: string,
    opts?: { isAdaptiveReplan?: boolean; replanReason?: string }
  ) => {
    const targetPrompt = (overridePrompt ?? promptInput).trim();
    if (!targetPrompt || isRunningAgent) return;

    setErrorMessage(null);
    setBannerMessage(null);
    setProactiveLowStockProduct(null);
    setIsRunningAgent(true);
    setActiveTab("COMMAND_CENTER");

    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: targetPrompt,
          previousInteractionId: latestRun?.interactionId,
          isAdaptiveReplan: opts?.isAdaptiveReplan,
          replanReason: opts?.replanReason,
        }),
      });
      const rawText = await res.text();
      let data: {
        error?: string;
        run?: AgentRunRecord;
        db?: KasStokDatabase;
        newApprovals?: Array<{ id: string }>;
        generatedReports?: GeneratedReport[];
      };
      try {
        data = JSON.parse(rawText);
      } catch {
        throw new Error(
          res.status === 504
            ? "Waktu tunggu server habis (HTTP 504). Silakan klik Jalankan Agen AI kembali."
            : `Respons server tidak valid (HTTP ${res.status}). Silakan coba lagi.`
        );
      }
      if (!res.ok || !data.run || !data.db) {
        throw new Error(data.error || "Gagal menjalankan analisis agen.");
      }
      setLatestRun(data.run);
      setDb(data.db);
      const createdApprovals = data.newApprovals ?? [];
      const createdReports = data.generatedReports ?? [];
      if (createdReports.length > 0) {
        setLastGeneratedReport(createdReports[0]);
        setBannerMessage(
          `${createdReports.length} dokumen laporan resmi (${createdReports.map((r) => r.title).join(", ")}) siap cetak PDF & unduh CSV.`
        );
      } else if (createdApprovals.length > 0) {
        setLastGeneratedReport(null);
        setBannerMessage(
          `${createdApprovals.length} draf keputusan bisnis siap ditinjau di Gerbang Persetujuan (HITL).`
        );
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Terjadi kesalahan jaringan."
      );
    } finally {
      setIsRunningAgent(false);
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
      const trimmed = parsed.csvText.trim().slice(0, 3500);
      const composed = `Analisis berkas ${parsed.sourceFormat.toUpperCase()} penjualan harian berikut (${parsed.fileName}), cek SKU mana yang stoknya menjadi kritis, sesuaikan dengan batas aman kas, lalu siapkan draf PO:\n\`\`\`csv\n${trimmed}\n\`\`\``;
      setPromptInput(composed);
      e.target.value = "";
      await handleRunAgent(composed);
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
    const composed = `Analisis berkas CSV rekap pesanan marketplace hari ini, evaluasi dampaknya pada stok kritis dan kas, lalu ajukan draf PO pengadaan:\n\`\`\`csv\n${SAMPLE_DAILY_CSV}\n\`\`\``;
    setPromptInput(composed);
    await handleRunAgent(composed);
  };

  const handleExportInventoryCsv = () => {
    const header =
      "id,sku,nama_produk,kategori,stok_saat_ini,reorder_point,laju_jual_harian,hari_tanpa_jual,hpp_rp,harga_jual_rp,diskon_aktif_persen,status";
    const rows = db.products.map(
      (p) =>
        `${p.id},${p.sku},"${p.name.replace(/"/g, '""')}",${p.category},${p.currentStock},${p.reorderPoint},${p.dailySalesVelocity},${p.daysSinceLastSale},${p.costPriceRp},${p.sellingPriceRp},${p.activeDiscountPercent},${p.status}`
    );
    triggerCsvDownload(
      `kasstok-inventori-${new Date().toISOString().slice(0, 10)}.csv`,
      [header, ...rows].join("\n")
    );
  };

  const handleExportCashCsv = () => {
    const header = "id,waktu,jenis,kategori,nominal_rp,keterangan,referensi";
    const rows = db.transactions.map(
      (t) =>
        `${t.id},${t.timestamp},${t.type},"${t.category.replace(/"/g, '""')}",${t.amountRp},"${t.description.replace(/"/g, '""')}",${t.referenceId || ""}`
    );
    triggerCsvDownload(
      `kasstok-buku-kas-${new Date().toISOString().slice(0, 10)}.csv`,
      [header, ...rows].join("\n")
    );
  };

  const handleExportAuditCsv = () => {
    const header = "id,waktu,aktor,nama_aktor,tipe_event,ringkasan,detail,badge";
    const rows = db.auditLogs.map(
      (l) =>
        `${l.id},${l.timestamp},${l.actor},"${l.actorLabel.replace(/"/g, '""')}",${l.eventType},"${l.summary.replace(/"/g, '""')}","${l.details.replace(/"/g, '""')}",${l.badge}`
    );
    triggerCsvDownload(
      `kasstok-audit-log-${new Date().toISOString().slice(0, 10)}.csv`,
      [header, ...rows].join("\n")
    );
  };

  // CRUD handlers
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
  }) => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const out = await res.json();
      if (!res.ok) {
        setErrorMessage(out.error || "Gagal menambah produk.");
        return;
      }
      setDb(out.db);
      if (
        out.product.status === "CRITICAL_LOW" ||
        out.product.status === "LOW"
      ) {
        setProactiveLowStockProduct(out.product);
      } else {
        setBannerMessage(
          `Barang baru "${out.product.name}" (${out.product.sku}) berhasil ditambahkan ke gudang.`
        );
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal menghubungi server saat menambah produk."
      );
    }
  };

  const handleStockUpdate = async (data: {
    productId: string;
    mode: "RECORD_SALE" | "SET_STOCK" | "RESTOCK_MANUAL";
    quantity: number;
    channel: string;
  }) => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/products", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const out = await res.json();
      if (!res.ok) {
        setErrorMessage(out.error || "Gagal memperbarui stok.");
        return;
      }
      setDb(out.db);
      if (out.droppedIntoLowStock) {
        setProactiveLowStockProduct(out.product);
        setBannerMessage(null);
      } else {
        setProactiveLowStockProduct(null);
        setBannerMessage(
          data.mode === "RECORD_SALE"
            ? `Penjualan ${out.product.name} tercatat! Pendapatan +${formatRp(out.saleRevenueRp)} masuk ke Saldo Kas.`
            : `Stok ${out.product.name} diperbarui menjadi ${out.product.currentStock} ${out.product.unit}.`
        );
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal menghubungi server saat memperbarui stok."
      );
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
  }) => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/products", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const out = await res.json();
      if (!res.ok) {
        setErrorMessage(out.error || "Gagal memperbarui detail produk.");
        return;
      }
      setDb(out.db);
      setBannerMessage(
        `Detail produk "${out.product.name}" (${out.product.sku}) berhasil diperbarui.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal menghubungi server saat mengedit produk."
      );
    }
  };

  const handleDeleteProduct = async (prod: Product) => {
    if (!confirm(`Hapus "${prod.name}" dari gudang?`)) return;
    setErrorMessage(null);
    try {
      const res = await fetch(
        `/api/products?id=${encodeURIComponent(prod.id)}`,
        { method: "DELETE" }
      );
      const out = await res.json();
      if (!res.ok) {
        setErrorMessage(out.error || "Gagal menghapus produk.");
        return;
      }
      setDb(out.db);
      setBannerMessage(`Produk "${prod.name}" dihapus dari gudang.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal menghubungi server saat menghapus produk."
      );
    }
  };

  const handleAddSupplier = async (data: {
    name: string;
    city: string;
    email: string;
    leadTimeDays: number;
    paymentTerms: string;
  }) => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/suppliers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const out = await res.json();
      if (!res.ok) {
        setErrorMessage(out.error || "Gagal menambah pemasok.");
        return;
      }
      setDb(out.db);
      setBannerMessage(
        `Pemasok B2B baru "${out.supplier.name}" (${out.supplier.email}) berhasil ditambahkan.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal menghubungi server saat menambah pemasok."
      );
    }
  };

  const handleEditSupplier = async (data: {
    supplierId: string;
    name: string;
    city: string;
    email: string;
    leadTimeDays: number;
    paymentTerms: string;
  }) => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/suppliers", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const out = await res.json();
      if (!res.ok) {
        setErrorMessage(out.error || "Gagal memperbarui data pemasok.");
        return;
      }
      setDb(out.db);
      setBannerMessage(
        `Data pemasok "${out.supplier.name}" berhasil diperbarui.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal menghubungi server saat mengedit pemasok."
      );
    }
  };

  const handleDeleteSupplier = async (sup: Supplier) => {
    if (!confirm(`Hapus mitra pemasok "${sup.name}"?`)) return;
    setErrorMessage(null);
    try {
      const res = await fetch(
        `/api/suppliers?id=${encodeURIComponent(sup.id)}`,
        { method: "DELETE" }
      );
      const out = await res.json();
      if (!res.ok) {
        setErrorMessage(out.error || "Gagal menghapus pemasok.");
        return;
      }
      setDb(out.db);
      setBannerMessage(`Mitra pemasok "${sup.name}" berhasil dihapus.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal menghubungi server saat menghapus pemasok."
      );
    }
  };

  const handleAddCash = async (data: {
    type: "IN" | "OUT";
    category: string;
    amountRp: number;
    description: string;
  }) => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/cashflow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const out = await res.json();
      if (!res.ok) {
        setErrorMessage(out.error || "Gagal mencatat transaksi kas.");
        return;
      }
      setDb(out.db);
      setBannerMessage(
        `Transaksi ${data.type === "IN" ? "Kas Masuk" : "Kas Keluar"} senilai ${formatRp(data.amountRp)} berhasil dicatat.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal menghubungi server saat mencatat kas."
      );
    }
  };

  const handleResolveApproval = async (
    payload: {
      approvalId: string;
      decision: "APPROVE" | "REJECT";
      resolutionNote?: string;
      editedRecipientEmail?: string;
      editedPoItems?: Array<{ productId: string; quantity: number }>;
      editedPoNotes?: string;
      editedDiscounts?: Array<{ productId: string; discountPercent: number }>;
      editedBroadcastMessage?: string;
      editedAlertSubject?: string;
      editedAlertBody?: string;
    },
    options?: { triggerAdaptiveReplan?: boolean; rejectedTitle?: string }
  ) => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Gagal memproses keputusan otorisasi.");
      }
      setDb(data.db);

      const emailInfo = data.emailDispatch
        ? ` Email Resend (${
            data.emailDispatch.mode === "LIVE_RESEND_API"
              ? data.emailDispatch.sandboxRouted
                ? "Terkirim Live - Rute Sandbox"
                : "Terkirim Live"
              : "Simulasi Preview"
          }) ke ${data.emailDispatch.to}.`
        : "";

      if (data.createdPo) {
        setLastCreatedPo(data.createdPo);
        setBannerMessage(
          `Dokumen ${data.createdPo.poNumber} disetujui & stok diperbarui!${emailInfo}`
        );
      } else if (payload.decision === "APPROVE") {
        setLastCreatedPo(null);
        setBannerMessage(`Keputusan disetujui dan dieksekusi!${emailInfo}`);
      } else {
        setLastCreatedPo(null);
        if (options?.triggerAdaptiveReplan) {
          const feedbackReason =
            payload.resolutionNote?.trim() ||
            "Tekan anggaran belanja agar lebih konservatif dan aman bagi kas toko.";
          const cleanPrompt = `Susun ulang rencana yang lebih hemat untuk: ${options.rejectedTitle || "pengadaan stok"} (${feedbackReason})`;
          setPromptInput(cleanPrompt);
          await handleRunAgent(cleanPrompt, {
            isAdaptiveReplan: true,
            replanReason: feedbackReason,
          });
        } else {
          setBannerMessage(
            "Usulan ditolak dan keputusan telah dicatat pada Jejak Audit."
          );
        }
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal memproses persetujuan."
      );
    }
  };

  const handleClearPendingQueue = async () => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/approvals", { method: "DELETE" });
      if (!res.ok) {
        throw new Error("Gagal membersihkan antrean draf.");
      }
      const data = await res.json();
      setDb(data.db);
      setBannerMessage("Antrean draf persetujuan telah dibersihkan.");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal membersihkan antrean."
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
          requireApprovalForExternalWebhook: requireWebhookApproval,
          alertRecipientEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Gagal menyimpan kebijakan.");
      }
      setDb(data.db);
      setTestEmailTarget(data.guardrails.alertRecipientEmail);
      setBannerMessage(
        "Kebijakan Batas Kendali & Email Notifikasi Resend berhasil disimpan."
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
    setIsTestingEmail(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/email-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toEmail: testEmailTarget }),
      });
      const data = await res.json();
      setDb(data.db);
      if (data.dispatch?.delivered) {
        const msgIdInfo = data.dispatch.resendMessageId
          ? ` (ID: ${data.dispatch.resendMessageId})`
          : "";
        setBannerMessage(
          data.dispatch.mode === "LIVE_RESEND_API"
            ? data.dispatch.sandboxRouted
              ? `Email HTML peringatan stok berhasil diproses LIVE via Resend${msgIdInfo} untuk "${data.dispatch.to}" melalui rute sandbox aman (pengirim onboarding@resend.dev otomatis mengarahkan ke kotak masuk pemilik akun Resend tanpa domain kustom).`
              : `Email HTML peringatan stok berhasil dikirim LIVE via Resend${msgIdInfo} ke ${data.dispatch.to}!`
            : `Email uji dicatat pada Simulator Preview (${data.dispatch.to}). Tambahkan RESEND_API_KEY di .env.local untuk kirim ke inbox nyata.`
        );
      } else {
        setErrorMessage(
          data.dispatch?.errorDetail || "Gagal mengirim email via Resend."
        );
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal menghubungi server saat tes Resend."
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
        body: JSON.stringify({ reportType }),
      });
      const data = await res.json();
      if (!res.ok || !data.report || !data.db) {
        throw new Error(data.error || "Gagal menyusun dokumen laporan.");
      }
      setDb(data.db);
      setLastCreatedPo(null);
      setLastGeneratedReport(data.report);
      setBannerMessage(
        `Dokumen "${data.report.title}" (${data.report.rows.length} baris) selesai disusun dan siap diunduh dalam format PDF, Excel (.xlsx), atau Word (.docx).`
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
    setIsResetting(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/reset", { method: "POST" });
      const data = await res.json();
      setDb(data.db);
      setLatestRun(null);
      setLastCreatedPo(null);
      setLastGeneratedReport(null);
      setProactiveLowStockProduct(null);
      setMaxAutoSpendRp(data.db.guardrails.maxAutoSpendRp);
      setMinSafeCashReserveRp(data.db.guardrails.minSafeCashReserveRp);
      setMaxAutoDiscountPercent(data.db.guardrails.maxAutoDiscountPercent);
      setRequireWebhookApproval(
        data.db.guardrails.requireApprovalForExternalWebhook
      );
      setAlertRecipientEmail(data.db.guardrails.alertRecipientEmail);
      setTestEmailTarget(data.db.guardrails.alertRecipientEmail);
      setBannerMessage(
        "Data simulasi toko dikembalikan ke kondisi awal (Kas Rp8.450.000, 13 SKU)."
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal mereset data simulasi."
      );
    } finally {
      setIsResetting(false);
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
      title: "Ringkasan Operasional & Agen AI",
      subtitle:
        "Kendalikan kas, stok kritis, pengiriman Email Resend, dan otorisasi Human-in-the-Loop dari satu layar.",
    },
    CASHFLOW: {
      title: "Buku Kas & Rekap Harian",
      subtitle:
        "Unggah CSV penjualan harian untuk kalkulasi Omzet, HPP, Laba Kotor, dan kelola seluruh mutasi kas toko.",
    },
    INVENTORY: {
      title: "Gudang & Etalase Katalog",
      subtitle:
        "Tambah barang baru, catat penjualan harian (pemicu peringatan stok menipis ke Agen AI), dan pratinjau katalog toko.",
    },
    PROCUREMENT: {
      title: "Pengadaan PO, Pemasok & Log Email",
      subtitle:
        "Kelola mitra pemasok B2B, cetak PDF Purchase Order, dan pantau email keluar Resend API.",
    },
    GUARDRAILS: {
      title: "Batas Kendali, Integrasi API & Audit",
      subtitle:
        "Atur ambang batas otonomi agen, alamat email notifikasi Resend, uji pengiriman, dan jejak audit.",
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
          <div className="flex items-center justify-between">
            <span>Gemini AI</span>
            <span className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-slate-700">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  runtimeInfo.geminiConfigured ? "bg-emerald-500" : "bg-amber-400"
                }`}
              />
              {runtimeInfo.geminiConfigured ? runtimeInfo.geminiModel : "Lokal"}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Email Resend</span>
            <span className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-slate-700">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  runtimeInfo.resendConfigured ? "bg-emerald-500" : "bg-amber-400"
                }`}
              />
              {runtimeInfo.resendConfigured ? "Live API" : "Preview"}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Basis Data</span>
            <span className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-slate-700">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  runtimeInfo.supabaseConfigured ? "bg-emerald-500" : "bg-blue-500"
                }`}
              />
              {runtimeInfo.supabaseConfigured ? "Supabase" : "Lokal JSON"}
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
    <div className="flex min-h-screen flex-col bg-[#EEF2F7] lg:flex-row">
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
          onClose={() => setShowAddCash(false)}
          onSubmit={handleAddCash}
        />
      )}

      {/* Mobile Sticky Top Header Bar */}
      <div className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-300/80 bg-white/95 px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.05)] backdrop-blur-md lg:hidden">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Buka menu navigasi"
            className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-50 active:scale-95"
          >
            <Menu className="h-5 w-5" />
            {pendingApprovals.length > 0 && (
              <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 font-mono text-[9px] font-extrabold text-white">
                {pendingApprovals.length}
              </span>
            )}
          </button>
          <div className="flex items-center gap-2">
            <BrandMark />
            <div className="min-w-0 leading-tight">
              <div className="text-sm font-extrabold tracking-tight text-slate-900">
                Kas<span className="text-blue-600">Stok</span>
              </div>
              <div className="max-w-[125px] truncate text-[10px] font-medium text-slate-500">
                {pageMeta[activeTab].title}
              </div>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowQuickSale(true)}
            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-[11px] font-bold text-white shadow-2xs active:scale-95"
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            <span>Jual</span>
          </button>
          <button
            type="button"
            onClick={() => setShowAddCash(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 active:scale-95"
          >
            <Wallet className="h-3.5 w-3.5 text-blue-600" />
            <span>Kas</span>
          </button>
        </div>
      </div>

      {/* Mobile Slide-Out Navigation Drawer (CorpCenter-inspired clean drawer) */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            onClick={() => setMobileNavOpen(false)}
            className="fixed inset-0 bg-slate-950/45 backdrop-blur-[2px] transition-opacity"
          />
          <aside className="relative z-10 flex h-full w-[280px] max-w-[85vw] flex-col bg-white shadow-2xl">
            {renderSidebarInner(true)}
          </aside>
        </div>
      )}

      {/* Persistent Desktop Light Sidebar */}
      <aside className="hidden shrink-0 border-r border-slate-300/80 bg-white shadow-[1px_0_4px_rgba(15,23,42,0.03)] lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:flex-col">
        {renderSidebarInner(false)}
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="hidden border-b border-slate-300/80 bg-white px-6 py-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:block xl:px-8">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-lg font-extrabold tracking-tight text-slate-900">
                {pageMeta[activeTab].title}
              </h1>
              <p className="mt-0.5 text-xs text-slate-500">
                {pageMeta[activeTab].subtitle}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowQuickSale(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-blue-700"
              >
                <ShoppingBag className="h-3.5 w-3.5" />
                Catat Penjualan
              </button>

              <button
                type="button"
                onClick={() => setShowAddProduct(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 shadow-2xs transition hover:border-blue-300 hover:bg-blue-50/40"
              >
                <Plus className="h-3.5 w-3.5 text-blue-600" />
                Barang Baru
              </button>

              <button
                type="button"
                onClick={() => setShowAddCash(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 shadow-2xs transition hover:border-blue-300 hover:bg-blue-50/40"
              >
                <Wallet className="h-3.5 w-3.5 text-blue-600" />
                Catat Kas
              </button>

              <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5">
                <div className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-600 text-[10px] font-bold text-white">
                  KT
                </div>
                <span className="text-xs font-bold text-slate-800">
                  {db.store.ownerName}
                </span>
              </div>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-4 pb-28 sm:px-6 lg:px-8 lg:py-6 lg:pb-28">
          {/* Mobile Section Title */}
          <div className="mb-4 lg:hidden">
            <h1 className="text-base font-extrabold tracking-tight text-slate-900">
              {pageMeta[activeTab].title}
            </h1>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-slate-500">
              {pageMeta[activeTab].subtitle}
            </p>
          </div>
          {/* PROACTIVE LOW-STOCK AGENT ALERT BANNER */}
          {proactiveLowStockProduct && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3.5 shadow-xs">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div className="text-xs text-amber-950">
                  <div className="font-bold">
                    Deteksi Proaktif: Stok &ldquo;{proactiveLowStockProduct.name}&rdquo; Menipis!
                  </div>
                  <div className="mt-0.5 text-amber-900/90">
                    Tersisa{" "}
                    <strong className="font-bold tabular-nums">
                      {proactiveLowStockProduct.currentStock}{" "}
                      {proactiveLowStockProduct.unit}
                    </strong>{" "}
                    (di bawah batas minimal {proactiveLowStockProduct.reorderPoint}).
                    Biarkan Agen AI menyiapkan draf PO &amp; mengirim peringatan ke Email Resend?
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isRunningAgent}
                  onClick={() => {
                    const p = `Stok ${proactiveLowStockProduct.name} (${proactiveLowStockProduct.sku}) baru saja turun menjadi ${proactiveLowStockProduct.currentStock} ${proactiveLowStockProduct.unit}. Audit stok kritis sekarang, bandingkan pemasok, dan siapkan draf PO untuk dikirim ke email pemasok.`;
                    setPromptInput(p);
                    handleRunAgent(p);
                  }}
                  className="rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-blue-700"
                >
                  Agen Siapkan PO + Email
                </button>
                <button
                  type="button"
                  disabled={isRunningAgent}
                  onClick={() => {
                    const p = `Stok ${proactiveLowStockProduct.name} menipis menjadi ${proactiveLowStockProduct.currentStock}. Siapkan pengiriman email peringatan stok menipis via Resend ke pemilik toko sekarang.`;
                    setPromptInput(p);
                    handleRunAgent(p);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-amber-400 bg-white px-3 py-1.5 text-xs font-bold text-amber-950 hover:bg-amber-100"
                >
                  <Mail className="h-3.5 w-3.5" />
                  Kirim Email Peringatan (Resend)
                </button>
              </div>
            </div>
          )}

          {errorMessage && (
            <div className="mb-5 flex items-center gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-900 shadow-2xs">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
              <span>{errorMessage}</span>
            </div>
          )}

          {bannerMessage && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-medium text-blue-950 shadow-2xs">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-blue-600" />
                <span>{bannerMessage}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {lastCreatedPo && (
                  <button
                    type="button"
                    onClick={() =>
                      openPrintablePurchaseOrder(lastCreatedPo, db.store)
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Cetak PDF {lastCreatedPo.poNumber}
                  </button>
                )}
                {lastGeneratedReport && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        openPrintableBusinessReport(lastGeneratedReport, db.store)
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      PDF
                    </button>
                    <button
                      type="button"
                      disabled={exportingOfficeKey !== null}
                      onClick={() =>
                        handleExportOfficeReport(lastGeneratedReport, "xlsx")
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      Excel (.xlsx)
                    </button>
                    <button
                      type="button"
                      disabled={exportingOfficeKey !== null}
                      onClick={() =>
                        handleExportOfficeReport(lastGeneratedReport, "docx")
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      Word (.docx)
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* KPI Metric Strip (Shown cleanly on Ringkasan & Agen AI) */}
          {activeTab === "COMMAND_CENTER" && (
            <section className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
              <div className="rounded-2xl border border-slate-300/75 bg-white p-3.5 shadow-[0_1px_3px_rgba(15,23,42,0.06)] sm:p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[10px] font-bold uppercase tracking-wider text-slate-500 sm:text-[11px]">
                    Saldo Kas Aktif
                  </span>
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                    <Wallet className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="mt-2 text-lg font-extrabold tracking-tight text-slate-900 tabular-nums sm:text-xl xl:text-2xl">
                  {formatRp(db.store.cashBalanceRp)}
                </div>
                <div className="mt-2.5">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-blue-600"
                      style={{ width: `${reserveRatioPercent}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] text-slate-500 tabular-nums sm:text-[11px]">
                    <span>Min {formatRp(db.guardrails.minSafeCashReserveRp)}</span>
                    <span className="font-semibold text-blue-700">
                      Bebas {formatRp(safeSpendableRp)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-300/75 bg-white p-3.5 shadow-[0_1px_3px_rgba(15,23,42,0.06)] sm:p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[10px] font-bold uppercase tracking-wider text-slate-500 sm:text-[11px]">
                    Order &amp; Pembeli
                  </span>
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                    <ShoppingBag className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="mt-2 text-lg font-extrabold tracking-tight text-slate-900 tabular-nums sm:text-xl xl:text-2xl">
                  {totalOrdersCount}{" "}
                  <span className="text-xs font-semibold text-slate-400 sm:text-sm">
                    Order
                  </span>
                </div>
                <div className="mt-2 text-[11px] leading-snug text-slate-600 tabular-nums sm:text-xs">
                  <strong className="text-indigo-700">
                    {uniqueBuyersCount} pembeli unik
                  </strong>{" "}
                  &bull; {formatRp(totalOrdersRevenueRp)}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-300/75 bg-white p-3.5 shadow-[0_1px_3px_rgba(15,23,42,0.06)] sm:p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[10px] font-bold uppercase tracking-wider text-slate-500 sm:text-[11px]">
                    Perlu Restock
                  </span>
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
                    <Boxes className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="mt-2 text-lg font-extrabold tracking-tight text-slate-900 tabular-nums sm:text-xl xl:text-2xl">
                  {criticalAndLowProducts.length}{" "}
                  <span className="text-xs font-semibold text-slate-400 sm:text-sm">
                    SKU
                  </span>
                </div>
                <div className="mt-2 text-[11px] leading-snug text-slate-600 tabular-nums sm:text-xs">
                  <strong className="text-rose-600">
                    {
                      db.products.filter((p) => p.status === "CRITICAL_LOW")
                        .length
                    }{" "}
                    kritis
                  </strong>{" "}
                  &bull; {deadStockProducts.length} dead-stock (
                  {formatRp(deadStockLockedCapitalRp)})
                </div>
              </div>

              <div className="rounded-2xl border border-slate-300/75 bg-white p-3.5 shadow-[0_1px_3px_rgba(15,23,42,0.06)] sm:p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[10px] font-bold uppercase tracking-wider text-slate-500 sm:text-[11px]">
                    Otorisasi HITL
                  </span>
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                      pendingApprovals.length > 0
                        ? "bg-amber-50 text-amber-600"
                        : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="mt-2 text-lg font-extrabold tracking-tight text-slate-900 tabular-nums sm:text-xl xl:text-2xl">
                  {pendingApprovals.length}{" "}
                  <span className="text-xs font-semibold text-slate-400 sm:text-sm">
                    Antrean
                  </span>
                </div>
                <div className="mt-2 text-[11px] leading-snug text-slate-600 tabular-nums sm:text-xs">
                  <strong className="text-slate-900">
                    {db.purchaseOrders.length} PO
                  </strong>{" "}
                  &bull;{" "}
                  <strong className="text-slate-900">
                    {db.emailDispatches.length} Email
                  </strong>{" "}
                  &bull; 12 Tools
                </div>
              </div>
            </section>
          )}

          {/* TAB 1: COMMAND CENTER & HITL GATE */}
          {activeTab === "COMMAND_CENTER" && (
            <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-12">
              <div className="space-y-5 xl:col-span-7">
                <div className="overflow-hidden rounded-2xl border border-slate-300/75 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
                  <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 bg-slate-50/90 px-4 py-3.5 sm:px-5">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-bold text-slate-900">
                          Agen AI Operasional KasStok
                        </h2>
                        <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-bold text-blue-700">
                          {runtimeInfo.geminiConfigured
                            ? `Google Gemini (${runtimeInfo.geminiModel})`
                            : "Mode Simulasi Lokal - Siap API Google AI Studio"}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Ketik instruksi bisnis, minta dokumen laporan PDF/Excel/Word,
                        atau unggah Excel (.xlsx) / CSV - agen mengeksekusi 12 tools otonom.
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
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
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                      >
                        <Upload className="h-3.5 w-3.5 text-slate-500" />
                        Unggah Excel/CSV
                      </button>
                      <button
                        type="button"
                        disabled={isRunningAgent}
                        onClick={handleLoadSampleCsv}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 transition hover:bg-blue-100 disabled:opacity-50"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                        Contoh CSV
                      </button>
                    </div>
                  </div>

                  <div className="p-4 sm:p-5">
                    {/* Quick Scenarios */}
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {QUICK_SCENARIOS.map((sc, i) => (
                        <button
                          key={i}
                          type="button"
                          disabled={isRunningAgent}
                          onClick={() => {
                            setPromptInput(sc.prompt);
                            handleRunAgent(sc.prompt);
                          }}
                          className="group rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-left transition hover:border-blue-400 hover:bg-blue-50/40 disabled:opacity-50"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-800 group-hover:text-blue-700">
                            <span>{sc.title}</span>
                            <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-blue-600" />
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {sc.hint}
                          </div>
                        </button>
                      ))}
                    </div>

                    {/* Prompt Input */}
                    <div className="mt-4 overflow-hidden rounded-xl border border-slate-300 bg-white focus-within:border-blue-600 focus-within:ring-2 focus-within:ring-blue-600/15">
                      <textarea
                        rows={3}
                        value={promptInput}
                        onChange={(e) => setPromptInput(e.target.value)}
                        placeholder="Contoh: Berapa orang yang sudah order? Atau buatkan dokumen laporan penjualan, stok barang, dan pemesanan PO..."
                        className="w-full resize-none border-0 bg-transparent px-3.5 pt-3 pb-2 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3 py-2">
                        <span className="text-[11px] text-slate-500">
                          12 Tools Aktif: Gudang, Kas, Order Pembeli, Dokumen
                          PDF/Excel/Word, PO &amp; Resend
                        </span>
                        <div className="flex items-center gap-2">
                          {promptInput.trim().length > 0 && (
                            <button
                              type="button"
                              disabled={isRunningAgent}
                              onClick={() => setPromptInput("")}
                              className="rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800 disabled:opacity-40"
                            >
                              Bersihkan
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isRunningAgent || !promptInput.trim()}
                            onClick={() => handleRunAgent()}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50"
                          >
                            <Send className="h-3.5 w-3.5" />
                            {isRunningAgent
                              ? "Agen Bekerja..."
                              : "Jalankan Agen AI"}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {db.agentRuns.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-300/75 bg-white px-3.5 py-2.5 text-[11px] shadow-2xs">
                    <span className="font-semibold text-slate-500">
                      Riwayat Sesi Agen:
                    </span>
                    {db.agentRuns.slice(0, 4).map((r, idx) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setLatestRun(r)}
                        className={`rounded-lg px-2.5 py-1 font-mono text-[10px] font-semibold transition ${
                          latestRun?.id === r.id
                            ? "bg-blue-600 text-white"
                            : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                        }`}
                      >
                        #{db.agentRuns.length - idx} (
                        {new Date(r.createdAt).toLocaleTimeString("id-ID", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                        )
                      </button>
                    ))}
                  </div>
                )}

                <ExecutionTracePanel
                  latestRun={latestRun}
                  isLoading={isRunningAgent}
                  generatedReports={db.generatedReports}
                  store={db.store}
                />

                {/* Pusat Dokumen Laporan Resmi (PDF & CSV) */}
                <div className="overflow-hidden rounded-2xl border border-slate-300/75 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/90 px-4 py-3.5 sm:px-5">
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-blue-600" />
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          Pusat Dokumen Laporan Resmi (PDF, Excel &amp; Word)
                        </h3>
                        <p className="text-[11px] text-slate-500">
                          Susun laporan berbentuk dokumen siap cetak PDF, Microsoft
                          Excel (.xlsx), atau Microsoft Word (.docx) dalam 1 klik.
                        </p>
                      </div>
                    </div>
                    <span className="rounded-lg border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10.5px] font-semibold text-slate-600 tabular-nums">
                      {db.generatedReports.length} tersimpan
                    </span>
                  </div>

                  <div className="p-4 sm:p-5">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {(
                        [
                          [
                            "SALES_ORDERS",
                            "Laporan Penjualan & Order",
                            `${totalOrdersCount} order dari ${uniqueBuyersCount} pembeli unik`,
                          ],
                          [
                            "INVENTORY_STOCK",
                            "Laporan Stok Barang",
                            `${db.products.length} SKU (${criticalAndLowProducts.length} perlu restock)`,
                          ],
                          [
                            "PROCUREMENT_PO",
                            "Laporan Pemesanan (PO)",
                            `${db.purchaseOrders.length} PO & ${db.emailDispatches.length} email Resend`,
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
                          className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-left transition hover:border-blue-400 hover:bg-blue-50/50 disabled:opacity-50"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900">
                              {title}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              {generatingReportType === type
                                ? "Menyusun dokumen..."
                                : desc}
                            </div>
                          </div>
                          <span className="shrink-0 rounded-lg bg-blue-600 px-2.5 py-1 text-[10.5px] font-bold text-white">
                            Buat
                          </span>
                        </button>
                      ))}
                    </div>

                    {db.generatedReports.length > 0 && (
                      <div className="mt-4 space-y-2 border-t border-slate-200 pt-3.5">
                        <div className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
                          Dokumen Terbaru Siap Unduh
                        </div>
                        {db.generatedReports.slice(0, 3).map((rep) => (
                          <div
                            key={rep.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900">
                                {rep.title}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {rep.rows.length} baris &bull;{" "}
                                {new Date(rep.createdAt).toLocaleTimeString(
                                  "id-ID",
                                  { hour: "2-digit", minute: "2-digit" }
                                )}
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  openPrintableBusinessReport(rep, db.store)
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-blue-700"
                              >
                                <Printer className="h-3 w-3" />
                                PDF
                              </button>
                              <button
                                type="button"
                                disabled={exportingOfficeKey !== null}
                                onClick={() =>
                                  handleExportOfficeReport(rep, "xlsx")
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                              >
                                <FileSpreadsheet className="h-3 w-3" />
                                {exportingOfficeKey === `${rep.id}-xlsx`
                                  ? "..."
                                  : "Excel"}
                              </button>
                              <button
                                type="button"
                                disabled={exportingOfficeKey !== null}
                                onClick={() =>
                                  handleExportOfficeReport(rep, "docx")
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
                              >
                                <FileText className="h-3 w-3" />
                                {exportingOfficeKey === `${rep.id}-docx`
                                  ? "..."
                                  : "Word"}
                              </button>
                              <button
                                type="button"
                                onClick={() => downloadBusinessReportCsv(rep)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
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
                <div className="overflow-hidden rounded-2xl border border-slate-300/75 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/90 px-4 py-3.5 sm:px-5">
                    <div className="flex items-center gap-2">
                      <ShoppingBag className="h-4 w-4 text-indigo-600" />
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          Pesanan Pembeli Terbaru (Data Sintetis)
                        </h3>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          {totalOrdersCount} order dari {uniqueBuyersCount}{" "}
                          pembeli anonim (CUST-XXX) &bull; Total{" "}
                          {formatRp(totalOrdersRevenueRp)}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={exportingOfficeKey !== null}
                        onClick={() => handleExportOfficeTable("ORDERS", "xlsx")}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50"
                      >
                        <FileSpreadsheet className="h-3 w-3" />
                        Excel
                      </button>
                      {db.customerOrders.length > 6 && (
                        <button
                          type="button"
                          onClick={() => setShowAllOrders((v) => !v)}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-100"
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
                          handleRunAgent(p);
                        }}
                        className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-indigo-700 transition hover:bg-indigo-100"
                      >
                        Analisis di Agen AI
                      </button>
                    </div>
                  </div>

                  <div className="p-4 sm:p-5">
                    {/* Mobile stacked orders */}
                    <div className="space-y-2.5 sm:hidden">
                      {(showAllOrders
                        ? db.customerOrders
                        : db.customerOrders.slice(0, 5)
                      ).map((ord) => (
                        <div
                          key={ord.id}
                          className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs tabular-nums"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="whitespace-nowrap font-mono text-[10.5px] font-bold text-blue-700">
                              {ord.orderNumber}
                            </span>
                            <span className="whitespace-nowrap rounded-md bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 ring-1 ring-slate-200">
                              {ord.channel}
                            </span>
                          </div>
                          <div className="mt-1 font-semibold text-slate-900">
                            {ord.productName} ({ord.quantity}x)
                          </div>
                          <div className="mt-1.5 flex items-center justify-between text-[11px]">
                            <span className="font-mono text-slate-500">
                              {ord.customerCode}
                            </span>
                            <span className="font-bold text-slate-900">
                              {formatRp(ord.totalAmountRp)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Desktop compact table */}
                    <div className="hidden overflow-x-auto rounded-xl border border-slate-200 sm:block">
                      <table className="w-full text-left text-xs tabular-nums">
                        <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          <tr>
                            <th className="px-3 py-2">Order &amp; Pembeli</th>
                            <th className="px-3 py-2">Kanal</th>
                            <th className="px-3 py-2">Produk</th>
                            <th className="px-3 py-2 text-right">Total</th>
                            <th className="px-3 py-2 text-center">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {(showAllOrders
                            ? db.customerOrders
                            : db.customerOrders.slice(0, 6)
                          ).map((ord) => (
                            <tr key={ord.id} className="hover:bg-slate-50/80">
                              <td className="whitespace-nowrap px-3 py-2.5">
                                <div className="font-mono text-[11px] font-bold text-slate-900">
                                  {ord.orderNumber}
                                </div>
                                <div className="font-mono text-[10px] text-slate-500">
                                  {ord.customerCode}
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5">
                                <span className="inline-block whitespace-nowrap rounded-md bg-slate-100 px-2 py-0.5 text-[10.5px] font-semibold text-slate-700">
                                  {ord.channel}
                                </span>
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="max-w-[175px] truncate font-medium text-slate-800">
                                  {ord.productName}
                                </div>
                                <div className="text-[10px] text-slate-400">
                                  {ord.quantity} unit
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 text-right font-bold text-slate-900">
                                {formatRp(ord.totalAmountRp)}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 text-center">
                                <span
                                  className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                                    ord.status === "SELESAI"
                                      ? "bg-emerald-50 text-emerald-700"
                                      : ord.status === "DIKIRIM"
                                        ? "bg-blue-50 text-blue-700"
                                        : "bg-amber-50 text-amber-800"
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

              {/* Right 5 Columns: Sticky HITL Approval Gate + Outgoing Email & PO Proof */}
              <div
                id="hitl-approval-gate"
                className="space-y-5 xl:sticky xl:top-6 xl:col-span-5 xl:self-start"
              >
                <div className="overflow-hidden rounded-2xl border border-slate-300/75 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/90 px-4 py-3.5 sm:px-5">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4.5 w-4.5 shrink-0 text-blue-600" />
                      <div>
                        <h2 className="text-sm font-bold text-slate-900">
                          Gerbang Persetujuan (HITL)
                        </h2>
                        <p className="text-[11px] text-slate-500">
                          Otorisasi pemilik sebelum PO/Email dikirim atau harga
                          berubah.
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        className={`whitespace-nowrap rounded-lg px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                          pendingApprovals.length > 0
                            ? "bg-amber-100 text-amber-900"
                            : "border border-slate-200 bg-white text-slate-600"
                        }`}
                      >
                        {pendingApprovals.length} antrean
                      </span>
                      {pendingApprovals.length > 0 && (
                        <button
                          type="button"
                          onClick={handleClearPendingQueue}
                          title="Bersihkan semua antrean draf"
                          className="rounded-lg border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                        >
                          Bersihkan
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="p-4 sm:p-5">
                    {pendingApprovals.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-7 text-center">
                        <ShieldCheck className="mx-auto mb-2 h-6 w-6 text-slate-400" />
                        <div className="text-xs font-bold text-slate-700">
                          Belum Ada Aksi Menunggu Otorisasi
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                          Jalankan perintah di sebelah kiri atau catat penjualan
                          pada menu Gudang hingga stok menipis untuk memicu
                          gerbang persetujuan.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {pendingApprovals.map((apr) => (
                          <ApprovalGateCard
                            key={apr.id}
                            approval={apr}
                            currentCashBalanceRp={db.store.cashBalanceRp}
                            minSafeCashReserveRp={
                              db.guardrails.minSafeCashReserveRp
                            }
                            onResolve={handleResolveApproval}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Latest Resend Emails Sent */}
                <div className="overflow-hidden rounded-2xl border border-slate-300/75 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
                  <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/90 px-4 py-3 sm:px-5">
                    <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600">
                      <Mail className="h-3.5 w-3.5 text-blue-600" />
                      Email Keluar (Resend API)
                    </h3>
                    <button
                      type="button"
                      onClick={() => setActiveTab("PROCUREMENT")}
                      className="text-xs font-semibold text-blue-700 hover:underline"
                    >
                      Semua PO &amp; Email &rarr;
                    </button>
                  </div>

                  <div className="p-4 sm:p-5">
                    {db.emailDispatches.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        Belum ada email keluar. Setujui draf PO atau jalankan
                        perintah peringatan stok menipis untuk melihat
                        pengiriman Resend di sini.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {db.emailDispatches.slice(0, 3).map((em) => (
                          <div
                            key={em.id}
                            className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="font-mono text-[10px] font-bold text-blue-700">
                                {em.category} &bull;{" "}
                                {em.mode === "LIVE_RESEND_API"
                                  ? em.sandboxRouted
                                    ? "RESEND LIVE (SANDBOX)"
                                    : "RESEND LIVE"
                                  : "PREVIEW LOKAL"}
                              </span>
                              <span
                                className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                  em.delivered
                                    ? "bg-emerald-50 text-emerald-700"
                                    : "bg-rose-50 text-rose-700"
                                }`}
                              >
                                {em.delivered ? "TERKIRIM" : "GAGAL"}
                              </span>
                            </div>
                            <div className="mt-1 font-bold text-slate-900">
                              {em.subject}
                            </div>
                            <div className="break-all text-[11px] text-slate-500">
                              Kepada:{" "}
                              <span className="font-mono text-slate-700">
                                {em.to}
                              </span>
                            </div>
                            {em.errorDetail && (
                              <div className="mt-1 text-[11px] text-rose-700">
                                {em.errorDetail}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 1B: BUKU KAS & REKAP HARIAN */}
          {activeTab === "CASHFLOW" && (
            <CashflowRecapPanel
              transactions={db.transactions}
              cashBalanceRp={db.store.cashBalanceRp}
              minSafeCashReserveRp={db.guardrails.minSafeCashReserveRp}
              onOpenAddCash={() => setShowAddCash(true)}
              onExportCashCsv={handleExportCashCsv}
              onSendCsvToAgent={(csvContent) => {
                const composed = `Analisis berkas CSV rekap penjualan dan biaya harian berikut, hitung omzet/laba serta dampak stok kritis, lalu siapkan draf PO:\n\`\`\`csv\n${csvContent}\n\`\`\``;
                setPromptInput(composed);
                handleRunAgent(composed);
              }}
              onCommittedRecap={(updatedDb, newlyCritical, msg) => {
                setDb(updatedDb);
                setBannerMessage(msg);
                if (newlyCritical.length > 0) {
                  setProactiveLowStockProduct(newlyCritical[0]);
                }
              }}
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
                                <span className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                                  KRITIS
                                </span>
                              )}
                              {prod.status === "LOW" && (
                                <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                                  MENIPIS
                                </span>
                              )}
                              {prod.status === "DEAD_STOCK" && (
                                <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-800">
                                  DEAD-STOCK
                                </span>
                              )}
                              {prod.status === "HEALTHY" && (
                                <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                                  AMAN
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setStockModalProduct(prod)}
                                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800 hover:border-blue-600 hover:text-blue-700"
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
                      Setiap PO dikirim ke Email Resend pemasok dan dapat dicetak menjadi dokumen PDF resmi.
                    </p>
                  </div>

                  <div className="space-y-4 p-4 sm:p-5">
                    {db.purchaseOrders.map((po) => (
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
                              <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-bold text-blue-700">
                                {po.status}
                              </span>
                              <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                                Email: {po.emailMode === "LIVE_RESEND_API" ? "Resend Live" : "Preview"}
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
                              {new Date(po.approvedAt).toLocaleString("id-ID")}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              openPrintablePurchaseOrder(po, db.store)
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-blue-700"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            Cetak PDF PO
                          </button>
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
                    ))}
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
                        <div className="mt-1 break-all text-[11px] text-slate-500">
                          {sup.city} &bull; Kirim {sup.leadTimeDays} hr &bull;{" "}
                          <span className="font-mono text-slate-700">
                            {sup.email}
                          </span>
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
                <div className="overflow-hidden rounded-2xl border border-slate-300/75 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
                  <div className="border-b border-slate-200 bg-slate-50/90 px-4 py-3 sm:px-5">
                    <h2 className="text-sm font-bold text-slate-900">
                      Riwayat Email Terkirim (Resend)
                    </h2>
                  </div>
                  <div className="p-4 sm:p-5">
                    {db.emailDispatches.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        Belum ada email yang dikirim pada sesi ini.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {db.emailDispatches.slice(0, 6).map((em) => (
                          <div
                            key={em.id}
                            className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-mono text-[10px] font-bold text-blue-700">
                                {em.category} ({em.mode === "LIVE_RESEND_API" ? "LIVE" : "PREVIEW"})
                              </span>
                              <span className="font-mono text-[10px] text-slate-400">
                                {new Date(em.sentAt).toLocaleTimeString("id-ID")}
                              </span>
                            </div>
                            <div className="mt-1 font-semibold text-slate-900">
                              {em.subject}
                            </div>
                            <div className="break-all font-mono text-[11px] text-slate-500">
                              To: {em.to}
                            </div>
                          </div>
                        ))}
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
                        Email Penerima Peringatan Stok Menipis (Resend)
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
                        Batas Maksimal Belanja Tanpa Izin (Rp)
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
                        Batas Diskon Promo Otomatis (%)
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
                    </div>

                    <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <input
                        type="checkbox"
                        checked={requireWebhookApproval}
                        onChange={(e) =>
                          setRequireWebhookApproval(e.target.checked)
                        }
                        className="mt-0.5 h-4 w-4 accent-blue-600"
                      />
                      <div>
                        <div className="font-bold text-slate-800">
                          Wajib Otorisasi Manusia untuk Pengiriman Email (Resend)
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Pengiriman PO, email peringatan stok, dan promosi melalui Resend API tidak dapat dikirim tanpa klik Setujui.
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
                      Status Resend:{" "}
                      <strong className="font-mono text-blue-700">
                        {runtimeInfo.resendConfigured
                          ? "LIVE API AKTIF"
                          : "Mode Preview (Isi RESEND_API_KEY di .env.local)"}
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

              {/* Immutable Audit Log */}
              <div className="xl:col-span-7">
                <div className="overflow-hidden rounded-2xl border border-slate-300/75 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/90 px-4 py-3.5 sm:px-5">
                    <div className="flex items-center gap-2">
                      <History className="h-4.5 w-4.5 text-blue-600" />
                      <div>
                        <h2 className="text-sm font-bold text-slate-900">
                          Jejak Audit Kolaborasi (Immutable Audit Log)
                        </h2>
                        <p className="text-[11px] text-slate-500">
                          Merekam seluruh transaksi CRUD gudang, penalaran agen AI, dan pengiriman email.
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
                            {new Date(log.timestamp).toLocaleString("id-ID")}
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

      {/* Floating AI Assistant Popup (Two-Way Synced with Main Command Center & Persisted History) */}
      <FloatingAgentChat
        store={db.store}
        agentRuns={db.agentRuns}
        pendingApprovals={db.pendingApprovals}
        generatedReports={db.generatedReports}
        activeRunId={latestRun?.id}
        geminiConfigured={runtimeInfo.geminiConfigured}
        geminiModel={runtimeInfo.geminiModel}
        pendingApprovalsCount={pendingApprovals.length}
        onSelectRun={(run) => {
          setLatestRun(run);
          setActiveTab("COMMAND_CENTER");
        }}
        onAgentResponse={(updatedDb, run, newApprovals) => {
          setDb(updatedDb);
          setLatestRun(run);
          if (newApprovals.length > 0) {
            setBannerMessage(
              `KasStok AI menyiapkan ${newApprovals.length} draf tindakan di Gerbang Persetujuan (HITL).`
            );
          }
        }}
        onJumpToApprovals={() => {
          setActiveTab("COMMAND_CENTER");
          setTimeout(() => {
            document
              .getElementById("hitl-approval-gate")
              ?.scrollIntoView({ behavior: "smooth", block: "start" });
          }, 120);
        }}
      />
    </div>
  );
}
