import crypto from "node:crypto";
import {
  addPendingApprovalToDraft,
  appendAuditLogToDraft,
  commitSessionMutation,
  enforceRateLimit,
  loadSessionSnapshot,
  recalculateAllProductStatuses,
  recordEmailDispatchToDraft,
  recordGeneratedReportToDraft,
  SessionSnapshot,
} from "@/lib/db/store";
import {
  BusinessReportType,
  EmailDispatchRecord,
  EmailDispatchStatus,
  GeneratedReport,
  KasStokDatabase,
  LowStockAlertItem,
  PendingApproval,
  ProcurementPlanRecord,
  PurchaseOrder,
  PurchaseOrderItem,
  PurchaseOrderStatus,
  RiskEscalationConfirmation,
} from "@/types/kasstok";
import { calculateDailyCsvRecap } from "@/lib/daily-recap";
import {
  buildLowStockAlertEmailHtml,
  buildPromoCampaignEmailHtml,
  buildPurchaseOrderEmailHtml,
  sendResendEmail,
  SendResendEmailParams,
} from "./email";
import {
  computeCashPolicy,
  computeDaysOfCover,
  computeUnitEconomics,
  evaluateDiscountPolicy,
  evaluatePoPolicy,
  resolvePlanApprovalContext,
  RestockSimulationResult,
  simulateRestockPlanPure,
  validateRiskEscalationConfirmation,
} from "./policy";
import {
  assertSyntheticDemoEmail,
  BusinessRuleError,
  formatJakartaDate,
  jakartaDateSlug,
  makeUniqueId,
  StoreConflictError,
  ValidationError,
} from "@/lib/validation";

export type ToolCategory = "SAFE_READ" | "SAFE_COMPUTE" | "CRITICAL_WRITE";

export const TOOL_CATEGORIES: Record<string, ToolCategory> = {
  get_inventory_status: "SAFE_READ",
  get_cashflow_summary: "SAFE_READ",
  get_customer_orders_summary: "SAFE_READ",
  get_recent_transactions: "SAFE_READ",
  get_purchase_orders_and_emails: "SAFE_READ",
  compare_supplier_offers: "SAFE_READ",
  analyze_sales_csv_report: "SAFE_COMPUTE",
  simulate_restock_plan: "SAFE_COMPUTE",
  generate_business_report: "SAFE_COMPUTE",
  create_and_send_po: "CRITICAL_WRITE",
  apply_deadstock_discount: "CRITICAL_WRITE",
  send_low_stock_alert_email: "CRITICAL_WRITE",
};

export const AGENT_TOOL_DECLARATIONS = [
  {
    type: "function" as const,
    name: "get_inventory_status",
    description:
      "Membaca data inventori gudang UMKM dari basis data, termasuk stok saat ini, ambang reorder point (ROP), laju penjualan harian, hari cakupan stok (null jika penjualan nol), harga modal/jual, dan status kesehatan stok (CRITICAL_LOW, LOW, HEALTHY, DEAD_STOCK).",
    parameters: {
      type: "object",
      properties: {
        filter: {
          type: "string",
          enum: ["ALL", "LOW_AND_CRITICAL", "DEAD_STOCK"],
          description:
            "Filter kategori stok: LOW_AND_CRITICAL untuk barang hampir habis, DEAD_STOCK untuk barang mengendap >=35 hari, atau ALL untuk semua SKU.",
        },
      },
      required: ["filter"],
    },
  },
  {
    type: "function" as const,
    name: "get_cashflow_summary",
    description:
      "Mengecek posisi saldo kas aktif toko, ruang belanja aman di atas cadangan kas minimum, utang usaha terpisah, alamat email notifikasi sintetis, serta parameter Policy Guardrail.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function" as const,
    name: "compare_supplier_offers",
    description:
      "Membandingkan penawaran harga grosir, MOQ, waktu pengiriman (lead time), alamat email sintetis, dan skor keandalan antar pemasok B2B untuk daftar produk tertentu.",
    parameters: {
      type: "object",
      properties: {
        product_ids: {
          type: "array",
          items: { type: "string" },
          description:
            "Daftar ID produk (misal ['PRD-001', 'PRD-002']) yang ingin dibandingkan penawaran pemasoknya.",
        },
      },
      required: ["product_ids"],
    },
  },
  {
    type: "function" as const,
    name: "analyze_sales_csv_report",
    description:
      "Membaca dan memproses isi berkas CSV rekap pesanan marketplace harian (format baris: sku,qty_sold,channel atau EXPENSE,nominal,keterangan) secara menyeluruh untuk mengevaluasi dampak penurunan stok dan mendeteksi SKU baru yang jatuh ke status kritis.",
    parameters: {
      type: "object",
      properties: {
        csv_content: {
          type: "string",
          description:
            "Isi teks berkas CSV laporan penjualan harian yang diunggah pengguna.",
        },
      },
      required: ["csv_content"],
    },
  },
  {
    type: "function" as const,
    name: "simulate_restock_plan",
    description:
      "Menghitung simulasi alokasi pembelian restock sesuai ruang kas aman, plafon anggaran, MOQ pemasok, waktu kirim, dan hari cakupan stok (mendukung satu SKU tertentu via product_ids atau multi-SKU).",
    parameters: {
      type: "object",
      properties: {
        max_budget_rp: {
          type: "number",
          description:
            "Batas maksimal anggaran belanja restock dalam Rupiah (misal 500000 atau 350000; 0 berarti tidak ada anggaran).",
        },
        product_ids: {
          type: "array",
          items: { type: "string" },
          description:
            "Opsional: daftar ID produk atau kode SKU spesifik yang ingin disimulasikan (misal ['PRD-002'] atau ['FAS-Pash-Htm']).",
        },
      },
      required: ["max_budget_rp"],
    },
  },
  {
    type: "function" as const,
    name: "create_and_send_po",
    description:
      "AKSI KRITIS: Membuat draf Purchase Order (PO) pengadaan stok dan menyiapkan pengiriman surel pemasok melalui Resend Email API. Wajib ditahan di gerbang Human-in-the-Loop (HITL) dan tidak boleh melampaui ruang kas aman.",
    parameters: {
      type: "object",
      properties: {
        supplier_id: {
          type: "string",
          description: "ID supplier tujuan yang valid (misal 'SUP-BDG-01' atau 'SUP-SBY-03').",
        },
        items: {
          type: "array",
          description: "Daftar item dan kuantitas bulat positif sesuai MOQ yang dipesan ke supplier tersebut.",
          items: {
            type: "object",
            properties: {
              product_id: { type: "string", description: "ID produk (misal 'PRD-002')." },
              quantity: { type: "number", description: "Jumlah unit bulat positif yang dipesan." },
            },
            required: ["product_id", "quantity"],
          },
        },
        reasoning: {
          type: "string",
          description:
            "Penjelasan analisis bisnis agen mengapa memilih supplier dan kuantitas tersebut.",
        },
        notes: {
          type: "string",
          description: "Catatan pengiriman tambahan pada dokumen Purchase Order.",
        },
      },
      required: ["supplier_id", "items", "reasoning"],
    },
  },
  {
    type: "function" as const,
    name: "send_low_stock_alert_email",
    description:
      "AKSI KRITIS: Menyiapkan draf Email Peringatan Stok Menipis via Resend Email API berisi daftar SKU kritis, hari cakupan stok, dan saran pemasok. Wajib melewati verifikasi Human-in-the-Loop.",
    parameters: {
      type: "object",
      properties: {
        recipient_email: {
          type: "string",
          description: "Alamat email tampilan sintetis (@demo.kasstok.id); kosongkan untuk memakai email pemilik di guardrail.",
        },
        subject: {
          type: "string",
          description: "Subjek email peringatan stok menipis.",
        },
        body_note: {
          type: "string",
          description: "Ringkasan isi peringatan dan saran langkah cepat untuk pemilik toko.",
        },
        product_ids: {
          type: "array",
          items: { type: "string" },
          description: "Daftar ID produk yang stoknya menipis/kritis.",
        },
      },
      required: ["subject", "body_note", "product_ids"],
    },
  },
  {
    type: "function" as const,
    name: "apply_deadstock_discount",
    description:
      "AKSI KRITIS: Mengajukan diskon cuci gudang untuk produk berstatus DEAD_STOCK dalam plafon keras demo dan di atas HPP modal, serta menyiarkan promo via Resend Email API. Wajib melewati verifikasi Human-in-the-Loop.",
    parameters: {
      type: "object",
      properties: {
        campaign_name: {
          type: "string",
          description: "Nama kampanye promo cuci gudang.",
        },
        broadcast_message: {
          type: "string",
          description: "Teks pesan promosi untuk pelanggan/reseller.",
        },
        reasoning: {
          type: "string",
          description: "Alasan pemilihan besaran diskon dan perhitungan keamanan margin.",
        },
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              product_id: { type: "string" },
              discount_percent: {
                type: "number",
                description: "Persentase diskon bulat positif dalam plafon demo dan tetap di atas HPP.",
              },
            },
            required: ["product_id", "discount_percent"],
          },
        },
      },
      required: ["campaign_name", "broadcast_message", "reasoning", "items"],
    },
  },
  {
    type: "function" as const,
    name: "get_recent_transactions",
    description:
      "Membaca riwayat mutasi Buku Kas harian terbaru (pemasukan IN, pengeluaran OUT, kategori, nominal Rupiah, dan ringkasan arus kas bersih) dari basis data.",
    parameters: {
      type: "object",
      properties: {
        limit: {
          type: "number",
          description: "Jumlah transaksi terbaru yang ingin dibaca (default 10, maksimal 25).",
        },
        type: {
          type: "string",
          enum: ["ALL", "IN", "OUT"],
          description: "Filter jenis mutasi kas: ALL, IN (pemasukan), atau OUT (pengeluaran).",
        },
      },
      required: [],
    },
  },
  {
    type: "function" as const,
    name: "get_purchase_orders_and_emails",
    description:
      "Membaca riwayat dokumen Purchase Order (PO) ke pemasok, status pengiriman Email Resend, dan daftar antrean persetujuan Human-in-the-Loop (HITL) yang sedang menunggu.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    type: "function" as const,
    name: "get_customer_orders_summary",
    description:
      "Membaca data pesanan pembeli sintetis (Customer Orders) dari basis data: jumlah total order, jumlah pembeli unik, jumlah pembeli repeat order, total unit terjual, omzet, laba, rincian per kanal (Shopee, Tokopedia, TikTok Shop, Kasir Toko), dan daftar pesanan terbaru.",
    parameters: {
      type: "object",
      properties: {
        channel: {
          type: "string",
          enum: ["ALL", "Shopee", "Tokopedia", "TikTok Shop", "Kasir Toko"],
          description: "Filter kanal penjualan (default ALL).",
        },
        limit: {
          type: "number",
          description: "Jumlah daftar pesanan terbaru yang ditampilkan (default 10, maksimal 25).",
        },
      },
      required: [],
    },
  },
  {
    type: "function" as const,
    name: "generate_business_report",
    description:
      "Menyusun dokumen laporan bisnis resmi siap unduh dalam format PDF (cetak), Microsoft Excel (.xlsx), Microsoft Word (.docx), dan CSV berdasarkan data riil di basis data KasStok.",
    parameters: {
      type: "object",
      properties: {
        report_type: {
          type: "string",
          enum: [
            "SALES_ORDERS",
            "INVENTORY_STOCK",
            "PROCUREMENT_PO",
            "EXECUTIVE_SUMMARY",
          ],
          description:
            "Jenis dokumen laporan: SALES_ORDERS, INVENTORY_STOCK, PROCUREMENT_PO, atau EXECUTIVE_SUMMARY.",
        },
        custom_title: {
          type: "string",
          description: "Judul khusus laporan jika diminta pengguna (opsional).",
        },
      },
      required: ["report_type"],
    },
  },
];

export interface ToolExecutionContext {
  planId?: string;
  rootPlanId?: string;
  parentPlanId?: string;
  sourceRunId?: string;
  explicitCeilingRp?: number | null;
  draftCeilingRp?: number | null;
  planAlreadyCommittedRp?: number;
  planPaidSpendRp?: number;
  enforcedProductIds?: string[];
  supersedeApprovalId?: string;
  revisionReason?: string;
  revisionChanges?: string[];
  lastSimulation?: RestockSimulationResult;
  rawCsvFromServer?: string;
}

function upsertProcurementPlanRecord(
  db: KasStokDatabase,
  params: {
    planId: string;
    rootPlanId?: string;
    parentPlanId?: string;
    targetBudgetRp: number | null;
    ceilingSource: "EXPLICIT_OWNER" | "CASH_ROOM";
    productIds: string[];
    approvalId?: string;
    incrementRevision?: boolean;
  }
): ProcurementPlanRecord {
  if (!db.procurementPlans) {
    db.procurementPlans = {};
  }
  const now = new Date().toISOString();
  const existing = db.procurementPlans[params.planId];
  if (existing) {
    existing.updatedAt = now;
    if (params.approvalId && !existing.approvalIds.includes(params.approvalId)) {
      existing.approvalIds.push(params.approvalId);
    }
    if (params.incrementRevision) {
      existing.revisionCount += 1;
    }
    return existing;
  }
  const created: ProcurementPlanRecord = {
    planId: params.planId,
    rootPlanId: params.rootPlanId ?? params.planId,
    parentPlanId: params.parentPlanId,
    createdAt: now,
    updatedAt: now,
    targetBudgetRp: params.targetBudgetRp,
    ceilingSource: params.ceilingSource,
    productIds: Array.from(new Set(params.productIds)),
    committedSpendRp: 0,
    approvedPoIds: [],
    approvalIds: params.approvalId ? [params.approvalId] : [],
    revisionCount: params.incrementRevision ? 1 : 0,
  };
  db.procurementPlans[params.planId] = created;
  return created;
}

export interface ToolExecutionOutcome {
  result: Record<string, unknown>;
  triggeredApproval?: PendingApproval;
  generatedReport?: GeneratedReport;
  simulationResult?: RestockSimulationResult;
}

function sha256Short(input: unknown): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(input))
    .digest("hex")
    .slice(0, 24);
}

/**
 * Computes a deterministic basis fingerprint for a draft so approval detects if
 * underlying prices, supplier offers, products, or key policy caps drifted before execution.
 */
export function computeApprovalBasisFingerprint(
  db: KasStokDatabase,
  payload: PendingApproval["payload"]
): string {
  if (payload.kind === "CREATE_AND_SEND_PO") {
    const sup = db.suppliers.find((s) => s.id === payload.supplierId);
    const itemsBasis = payload.items.map((item) => {
      const prod = db.products.find((p) => p.id === item.productId);
      const offer = sup?.offers.find((o) => o.productId === item.productId);
      return {
        productId: item.productId,
        exists: Boolean(prod),
        offerPrice: offer?.wholesalePriceRp ?? null,
        offerMoq: offer?.moq ?? null,
      };
    });
    return sha256Short({
      kind: payload.kind,
      supplierId: payload.supplierId,
      supplierExists: Boolean(sup),
      itemsBasis,
      minSafeCashReserveRp: db.guardrails.minSafeCashReserveRp,
      maxAutoSpendRp: db.guardrails.maxAutoSpendRp,
    });
  }

  if (payload.kind === "APPLY_DEADSTOCK_DISCOUNT") {
    const itemsBasis = payload.items.map((item) => {
      const prod = db.products.find((p) => p.id === item.productId);
      return {
        productId: item.productId,
        exists: Boolean(prod),
        status: prod?.status ?? null,
        costPriceRp: prod?.costPriceRp ?? null,
        sellingPriceRp: prod?.sellingPriceRp ?? null,
      };
    });
    return sha256Short({
      kind: payload.kind,
      itemsBasis,
      maxAutoDiscountPercent: db.guardrails.maxAutoDiscountPercent,
    });
  }

  const itemsBasis = payload.items.map((item) => {
    const prod = db.products.find((p) => p.id === item.productId);
    return {
      productId: item.productId,
      exists: Boolean(prod),
    };
  });
  return sha256Short({
    kind: payload.kind,
    itemsBasis,
  });
}

function mapDispatchStatusToPoStatus(
  status: EmailDispatchStatus
): PurchaseOrderStatus {
  switch (status) {
    case "ACCEPTED":
      return "APPROVED_SENT";
    case "SIMULATED":
      return "APPROVED_SIMULATED";
    case "FAILED":
      return "APPROVED_EMAIL_FAILED";
    case "UNKNOWN":
      return "APPROVED_EMAIL_UNKNOWN";
    case "PENDING":
      return "APPROVED_EMAIL_PENDING";
  }
}

export function executeAgentTool(
  db: KasStokDatabase,
  toolName: string,
  args: Record<string, unknown>,
  context?: ToolExecutionContext
): ToolExecutionOutcome {
  if (toolName === "get_inventory_status") {
    const filter = String(args.filter || "ALL");
    const filtered = db.products.filter((p) => {
      if (filter === "LOW_AND_CRITICAL") {
        return p.status === "CRITICAL_LOW" || p.status === "LOW";
      }
      if (filter === "DEAD_STOCK") {
        return p.status === "DEAD_STOCK";
      }
      return true;
    });

    return {
      result: {
        filter,
        totalMatchedSku: filtered.length,
        metricDefinitions: {
          reorderPoint:
            "Ambang stok minimum (unit) yang memicu status menipis/kritis, berbeda dari hari cakupan stok.",
          daysOfCover:
            "Estimasi hari cakupan stok saat ini berdasarkan laju penjualan harian (null jika penjualan harian nol).",
        },
        items: filtered.map((p) => {
          const daysOfCover = computeDaysOfCover(p);
          return {
            id: p.id,
            sku: p.sku,
            name: p.name,
            category: p.category,
            currentStock: p.currentStock,
            reorderPoint: p.reorderPoint,
            optimalStock: p.optimalStock,
            dailySalesVelocity: p.dailySalesVelocity,
            daysOfCover,
            estimatedDaysUntilStockout: daysOfCover,
            daysSinceLastSale: p.daysSinceLastSale,
            costPriceRp: p.costPriceRp,
            sellingPriceRp: p.sellingPriceRp,
            activeDiscountPercent: p.activeDiscountPercent,
            status: p.status,
          };
        }),
      },
    };
  }

  if (toolName === "get_cashflow_summary") {
    const policy = computeCashPolicy(
      db.store,
      db.guardrails,
      context?.explicitCeilingRp
    );
    return {
      result: {
        storeName: db.store.storeName,
        cashBalanceRp: policy.cashBalanceRp,
        reservedCashRp: db.store.reservedCashRp,
        pendingPayablesRp: policy.pendingPayablesRp,
        pendingPayablesNote: policy.pendingPayablesNote,
        alertRecipientEmail: db.guardrails.alertRecipientEmail,
        guardrailPolicies: {
          maxAutoSpendRp: policy.maxAutoSpendRp,
          maxAutoSpendMeaning:
            "Ambang eskalasi risiko: di atas angka ini wajib konfirmasi ekstra pemilik; semua aksi kritis tetap memerlukan HITL.",
          minSafeCashReserveRp: policy.minSafeCashReserveRp,
          maxAutoDiscountPercent: policy.maxAutoDiscountPercent,
          maxAutoDiscountMeaning:
            "Plafon keras diskon promo mode demo; harga setelah diskon wajib di atas HPP produk.",
          requireApprovalForExternalWebhook: true,
        },
        spendableRoomRp: policy.spendableRoomRp,
        recommendedMaxSafeSpendRp: policy.spendableRoomRp,
        effectiveCeilingRp: policy.effectiveCeilingRp,
        reserveBreached: policy.reserveBreached,
        reserveDeficitRp: policy.reserveDeficitRp,
      },
    };
  }

  if (toolName === "analyze_sales_csv_report") {
    const rawCsv = (
      context?.rawCsvFromServer ?? String(args.csv_content || "")
    ).trim();
    const recap = calculateDailyCsvRecap(
      rawCsv,
      db.products,
      db.store.cashBalanceRp
    );

    return {
      result: {
        isValid: recap.isValid,
        validationErrors: recap.errors,
        processedRowCount: recap.salesRows.length,
        totalUnitsSold: recap.totalUnitsSold,
        totalGrossSalesRp: recap.grossRevenueRp,
        totalCogsRp: recap.totalCogsRp,
        grossProfitRp: recap.grossProfitRp,
        grossMarginPercent: recap.grossMarginPercent,
        totalOperationalExpensesRp: recap.totalExpensesRp,
        netCashflowRp: recap.netCashflowRp,
        urgentProductIds: recap.urgentProductIds,
        syntheticBuyerAssumptionNote: recap.syntheticBuyerAssumptionNote,
        costBasisNote: recap.costBasisNote,
        rows: recap.salesRows,
        expenses: recap.expenseRows,
      },
    };
  }

  if (toolName === "compare_supplier_offers") {
    const requestedIds = Array.isArray(args.product_ids)
      ? args.product_ids.map(String)
      : [];
    const targetIds =
      requestedIds.length > 0
        ? requestedIds
        : db.products
            .filter((p) => p.status === "CRITICAL_LOW" || p.status === "LOW")
            .map((p) => p.id);

    const comparisons = targetIds.map((pid) => {
      const product = db.products.find(
        (p) => p.id === pid || p.sku.toLowerCase() === pid.toLowerCase()
      );
      const resolvedPid = product?.id ?? pid;
      const supplierQuotes = db.suppliers
        .flatMap((sup) => {
          const offer = sup.offers.find((o) => o.productId === resolvedPid);
          if (!offer) return [];
          return [
            {
              supplierId: sup.id,
              supplierName: sup.name,
              city: sup.city,
              email: sup.email,
              leadTimeDays: sup.leadTimeDays,
              reliabilityScore: sup.reliabilityScore,
              wholesalePriceRp: offer.wholesalePriceRp,
              moq: offer.moq,
              minOrderCostRp: offer.wholesalePriceRp * offer.moq,
            },
          ];
        })
        .sort((a, b) => {
          if (a.wholesalePriceRp !== b.wholesalePriceRp) {
            return a.wholesalePriceRp - b.wholesalePriceRp;
          }
          if (a.leadTimeDays !== b.leadTimeDays) {
            return a.leadTimeDays - b.leadTimeDays;
          }
          return b.reliabilityScore - a.reliabilityScore;
        });

      return {
        productId: resolvedPid,
        sku: product?.sku ?? pid,
        productName: product?.name ?? pid,
        currentStock: product?.currentStock ?? 0,
        daysOfCover: product ? computeDaysOfCover(product) : null,
        quotes: supplierQuotes,
        bestValueSupplierId: supplierQuotes[0]?.supplierId ?? null,
      };
    });

    return {
      result: {
        comparedProductCount: comparisons.length,
        comparisons,
      },
    };
  }

  if (toolName === "get_recent_transactions") {
    const limit = Math.min(25, Math.max(1, Math.round(Number(args.limit ?? 10))));
    const typeFilter = String(args.type || "ALL");
    const filtered = db.transactions.filter((tx) =>
      typeFilter === "ALL" ? true : tx.type === typeFilter
    );
    const totalInRp = db.transactions
      .filter((t) => t.type === "IN")
      .reduce((acc, t) => acc + t.amountRp, 0);
    const totalOutRp = db.transactions
      .filter((t) => t.type === "OUT")
      .reduce((acc, t) => acc + t.amountRp, 0);

    return {
      result: {
        cashBalanceRp: db.store.cashBalanceRp,
        totalTransactionCount: db.transactions.length,
        totalInRp,
        totalOutRp,
        netFlowRp: totalInRp - totalOutRp,
        recentTransactions: filtered.slice(0, limit).map((tx) => ({
          id: tx.id,
          timestamp: tx.timestamp,
          type: tx.type,
          category: tx.category,
          amountRp: tx.amountRp,
          description: tx.description,
        })),
      },
    };
  }

  if (toolName === "get_purchase_orders_and_emails") {
    const pendingList = db.pendingApprovals.filter(
      (a) => a.status === "PENDING"
    );
    return {
      result: {
        pendingApprovalsCount: pendingList.length,
        pendingApprovals: pendingList.map((a) => ({
          id: a.id,
          actionType: a.actionType,
          riskLevel: a.riskLevel,
          title: a.title,
          totalSpendRp: a.financialImpact.totalSpendRp,
        })),
        purchaseOrdersCount: db.purchaseOrders.length,
        recentPurchaseOrders: db.purchaseOrders.slice(0, 8).map((po) => ({
          poNumber: po.poNumber,
          supplierName: po.supplierName,
          totalAmountRp: po.totalAmountRp,
          status: po.status,
          dispatchStatus: po.dispatchStatus,
          emailMode: po.emailMode,
          approvedAt: po.approvedAt,
          stockReceiptNote:
            po.stockReceiptNote ??
            "Pembelian dan penerimaan disimulasikan saat disetujui",
        })),
        recentEmailDispatches: db.emailDispatches.slice(0, 8).map((e) => ({
          id: e.id,
          dispatchId: e.dispatchId,
          to: e.to,
          subject: e.subject,
          category: e.category,
          dispatchStatus: e.dispatchStatus,
          mode: e.mode,
          sentAt: e.sentAt,
        })),
      },
    };
  }

  if (toolName === "get_customer_orders_summary") {
    const channelFilter = String(args.channel || "ALL");
    const limit = Math.min(25, Math.max(1, Math.round(Number(args.limit ?? 10))));
    const orders = db.customerOrders.filter((ord) =>
      channelFilter === "ALL"
        ? true
        : ord.channel.toLowerCase().includes(channelFilter.toLowerCase())
    );

    const buyerFrequency = new Map<string, number>();
    const byChannel: Record<
      string,
      { orders: number; units: number; revenueRp: number }
    > = {};
    const byStatus: Record<string, number> = {};
    const productStats = new Map<
      string,
      { sku: string; productName: string; units: number; revenueRp: number }
    >();

    let totalUnitsSold = 0;
    let totalRevenueRp = 0;
    let totalProfitRp = 0;

    for (const ord of orders) {
      buyerFrequency.set(
        ord.customerCode,
        (buyerFrequency.get(ord.customerCode) ?? 0) + 1
      );
      totalUnitsSold += ord.quantity;
      totalRevenueRp += ord.totalAmountRp;
      totalProfitRp += ord.profitRp;

      if (!byChannel[ord.channel]) {
        byChannel[ord.channel] = { orders: 0, units: 0, revenueRp: 0 };
      }
      byChannel[ord.channel].orders += 1;
      byChannel[ord.channel].units += ord.quantity;
      byChannel[ord.channel].revenueRp += ord.totalAmountRp;

      byStatus[ord.status] = (byStatus[ord.status] ?? 0) + 1;

      const prevProd = productStats.get(ord.productId) ?? {
        sku: ord.sku,
        productName: ord.productName,
        units: 0,
        revenueRp: 0,
      };
      prevProd.units += ord.quantity;
      prevProd.revenueRp += ord.totalAmountRp;
      productStats.set(ord.productId, prevProd);
    }

    const uniqueBuyersCount = buyerFrequency.size;
    const repeatBuyersCount = Array.from(buyerFrequency.values()).filter(
      (count) => count > 1
    ).length;
    const topProducts = Array.from(productStats.values())
      .sort((a, b) => b.revenueRp - a.revenueRp)
      .slice(0, 5);

    return {
      result: {
        channelFilter,
        noteSyntheticData:
          "Seluruh catatan pembeli menggunakan kode pelanggan sintetis anonim (CUST-XXX) tanpa identitas pribadi asli. Entri hasil rekap harian memakai asumsi satu entri pesanan sintetis per baris kanal.",
        totalOrdersCount: orders.length,
        uniqueBuyersCount,
        repeatBuyersCount,
        totalUnitsSold,
        totalRevenueRp,
        totalProfitRp,
        averageOrderValueRp:
          orders.length > 0 ? Math.round(totalRevenueRp / orders.length) : 0,
        byChannel,
        byStatus,
        topProducts,
        recentOrders: orders.slice(0, limit).map((o) => ({
          orderNumber: o.orderNumber,
          createdAt: o.createdAt,
          customerCode: o.customerCode,
          customerLabel: o.customerLabel,
          channel: o.channel,
          sku: o.sku,
          productName: o.productName,
          quantity: o.quantity,
          totalAmountRp: o.totalAmountRp,
          status: o.status,
        })),
      },
    };
  }

  if (toolName === "generate_business_report") {
    const rawType = String(args.report_type || "EXECUTIVE_SUMMARY").toUpperCase();
    const validTypes: BusinessReportType[] = [
      "SALES_ORDERS",
      "INVENTORY_STOCK",
      "PROCUREMENT_PO",
      "EXECUTIVE_SUMMARY",
    ];
    const reportType: BusinessReportType = validTypes.includes(
      rawType as BusinessReportType
    )
      ? (rawType as BusinessReportType)
      : "EXECUTIVE_SUMMARY";
    const customTitle = String(args.custom_title || "").trim().slice(0, 140);
    const fmtRp = (v: number) => `Rp${Math.round(v).toLocaleString("id-ID")}`;
    const nowIso = new Date().toISOString();
    const reportId = makeUniqueId("RPT");
    const cashPolicy = computeCashPolicy(db.store, db.guardrails);

    let report: GeneratedReport;

    if (reportType === "SALES_ORDERS") {
      const orders = db.customerOrders;
      const uniqueBuyers = new Set(orders.map((o) => o.customerCode)).size;
      const totalRevenue = orders.reduce((s, o) => s + o.totalAmountRp, 0);
      const totalProfit = orders.reduce((s, o) => s + o.profitRp, 0);
      const totalUnits = orders.reduce((s, o) => s + o.quantity, 0);
      const marginPct =
        totalRevenue > 0
          ? Number(((totalProfit / totalRevenue) * 100).toFixed(1))
          : 0;

      report = {
        id: reportId,
        createdAt: nowIso,
        reportType,
        title: customTitle || "Laporan Penjualan & Pesanan Pembeli",
        subtitle: `Rekapitulasi transaksi order omnichannel ${db.store.storeName} (data sintetis, laba dihitung dari HPP standar produk).`,
        summaryMetrics: [
          {
            label: "Total Pesanan",
            value: `${orders.length} Order`,
            note: `${totalUnits} unit terjual`,
          },
          {
            label: "Kode Pembeli Sintetis",
            value: `${uniqueBuyers} Kode`,
            note: "Kode anonim CUST-XXX",
          },
          {
            label: "Total Omzet Order",
            value: fmtRp(totalRevenue),
            note: "Lintas kanal aktif",
          },
          {
            label: "Estimasi Laba Kotor",
            value: fmtRp(totalProfit),
            note: `Margin ${marginPct}% (HPP standar)`,
          },
        ],
        columns: [
          "No. Order",
          "Pembeli (Anonim)",
          "Kanal",
          "Produk & SKU",
          "Qty",
          "Total",
          "Status",
        ],
        rows: orders.map((o) => [
          o.orderNumber,
          `${o.customerCode} (${o.customerLabel})`,
          o.channel,
          `${o.productName} [${o.sku}]`,
          `${o.quantity} unit`,
          fmtRp(o.totalAmountRp),
          o.status,
        ]),
        recommendations: [
          `Tercatat ${uniqueBuyers} kode pembeli sintetis dengan total ${orders.length} pesanan senilai ${fmtRp(totalRevenue)}.`,
          "Catatan: Laba kotor dihitung berdasarkan HPP standar produk pada katalog saat ini, bukan HPP rata-rata.",
          "Lakukan rekap Excel/CSV harian setiap malam pada menu Buku Kas agar data order dan stok selalu sinkron.",
        ],
      };
    } else if (reportType === "INVENTORY_STOCK") {
      const products = db.products;
      const criticalCount = products.filter(
        (p) => p.status === "CRITICAL_LOW"
      ).length;
      const lowCount = products.filter((p) => p.status === "LOW").length;
      const deadCount = products.filter((p) => p.status === "DEAD_STOCK").length;
      const totalAssetRp = products.reduce(
        (s, p) => s + p.currentStock * p.costPriceRp,
        0
      );
      const deadCapitalRp = products
        .filter((p) => p.status === "DEAD_STOCK")
        .reduce((s, p) => s + p.currentStock * p.costPriceRp, 0);

      const statusText = (s: string) => {
        if (s === "CRITICAL_LOW") return "KRITIS";
        if (s === "LOW") return "MENIPIS";
        if (s === "DEAD_STOCK") return "DEAD-STOCK";
        return "AMAN";
      };

      report = {
        id: reportId,
        createdAt: nowIso,
        reportType,
        title: customTitle || "Laporan Kondisi Stok Barang & Gudang",
        subtitle: `Audit menyeluruh seluruh SKU gudang ${db.store.storeName}, ambang Reorder Point, dan valuasi HPP standar.`,
        summaryMetrics: [
          {
            label: "Total SKU Gudang",
            value: `${products.length} SKU`,
            note: `${products.reduce((s, p) => s + p.currentStock, 0)} unit fisik`,
          },
          {
            label: "Perlu Restock",
            value: `${criticalCount + lowCount} SKU`,
            note: `${criticalCount} kritis, ${lowCount} menipis`,
          },
          {
            label: "Modal Dead-Stock",
            value: fmtRp(deadCapitalRp),
            note: `${deadCount} SKU mengendap >=35 hr`,
          },
          {
            label: "Total Nilai Aset HPP",
            value: fmtRp(totalAssetRp),
            note: "HPP standar katalog",
          },
        ],
        columns: [
          "SKU",
          "Nama Produk",
          "Kategori",
          "Stok / ROP",
          "Laju Jual",
          "HPP Standar",
          "Harga Jual",
          "Status",
        ],
        rows: products.map((p) => {
          const econ = computeUnitEconomics({
            sellingPriceRp: p.sellingPriceRp,
            activeDiscountPercent: p.activeDiscountPercent,
            costPriceRp: p.costPriceRp,
            quantity: 1,
          });
          return [
            p.sku,
            p.name,
            p.category,
            `${p.currentStock} / min ${p.reorderPoint} ${p.unit}`,
            `${p.dailySalesVelocity}/hr`,
            fmtRp(p.costPriceRp),
            p.activeDiscountPercent > 0
              ? `${fmtRp(econ.unitSellingPriceRp)} (-${p.activeDiscountPercent}%)`
              : fmtRp(p.sellingPriceRp),
            statusText(p.status),
          ];
        }),
        recommendations: [
          criticalCount + lowCount > 0
            ? `Terdapat ${criticalCount} SKU kritis dan ${lowCount} SKU menipis yang perlu direncanakan pengadaannya sesuai ruang belanja aman ${fmtRp(cashPolicy.spendableRoomRp)}.`
            : "Seluruh stok fast-moving berada pada batas di atas Reorder Point.",
          deadCount > 0
            ? `Evaluasi promo cuci gudang dalam plafon ${cashPolicy.maxAutoDiscountPercent}% (tetap di atas HPP) untuk mencairkan modal tertahan ${fmtRp(deadCapitalRp)} pada ${deadCount} SKU dead-stock.`
            : "Tidak ada modal yang tertahan pada barang dead-stock.",
        ],
      };
    } else if (reportType === "PROCUREMENT_PO") {
      const pos = db.purchaseOrders;
      const totalPoValue = pos.reduce((s, po) => s + po.totalAmountRp, 0);
      const pendingCount = db.pendingApprovals.filter(
        (a) => a.status === "PENDING"
      ).length;
      const acceptedEmails = db.emailDispatches.filter(
        (e) => e.dispatchStatus === "ACCEPTED"
      ).length;
      const simulatedEmails = db.emailDispatches.filter(
        (e) => e.dispatchStatus === "SIMULATED"
      ).length;

      report = {
        id: reportId,
        createdAt: nowIso,
        reportType,
        title: customTitle || "Laporan Pemesanan Stok (Purchase Order) & Pemasok",
        subtitle: `Riwayat pengadaan B2B, status pengiriman Email Resend aktual, dan otorisasi HITL ${db.store.storeName}.`,
        summaryMetrics: [
          {
            label: "Total PO Disetujui",
            value: `${pos.length} PO`,
            note: "Pembelian & penerimaan disimulasikan",
          },
          {
            label: "Total Nilai Belanja PO",
            value: fmtRp(totalPoValue),
            note: "Akumulasi pengadaan",
          },
          {
            label: "Antrean HITL Aktif",
            value: `${pendingCount} Draf`,
            note: "Menunggu otorisasi",
          },
          {
            label: "Log Surel Resend",
            value: `${acceptedEmails} Diterima / ${simulatedEmails} Simulasi`,
            note: `Dari ${db.emailDispatches.length} catatan`,
          },
        ],
        columns: [
          "Nomor PO",
          "Tanggal",
          "Pemasok",
          "Rincian Item",
          "Total Nilai",
          "Status PO",
          "Status Email",
        ],
        rows:
          pos.length > 0
            ? pos.map((po) => [
                po.poNumber,
                formatJakartaDate(po.approvedAt),
                `${po.supplierName} (${po.supplierCity})`,
                po.items.map((i) => `${i.sku} (${i.quantity}x)`).join(", "),
                fmtRp(po.totalAmountRp),
                po.status,
                `${po.dispatchStatus ?? "SIMULATED"} (${po.emailMode})`,
              ])
            : [
                [
                  "-",
                  "-",
                  "Belum ada PO final",
                  "Jalankan agen restock & setujui di Gerbang HITL",
                  "Rp0",
                  "-",
                  "-",
                ],
              ],
        recommendations: [
          `Saldo kas aktif ${fmtRp(cashPolicy.cashBalanceRp)} dengan cadangan aman ${fmtRp(cashPolicy.minSafeCashReserveRp)} (ruang belanja aman: ${fmtRp(cashPolicy.spendableRoomRp)}).`,
          "Catatan mode demo: Pembelian dan penerimaan stok disimulasikan saat PO disetujui pemilik di Gerbang HITL.",
          pendingCount > 0
            ? `Terdapat ${pendingCount} draf aksi yang menunggu verifikasi pemilik di Gerbang Persetujuan (HITL).`
            : "Tidak ada antrean draf PO yang tertunda saat ini.",
        ],
      };
    } else {
      const orders = db.customerOrders;
      const uniqueBuyers = new Set(orders.map((o) => o.customerCode)).size;
      const totalOrderRev = orders.reduce((s, o) => s + o.totalAmountRp, 0);
      const urgentCount = db.products.filter(
        (p) => p.status === "CRITICAL_LOW" || p.status === "LOW"
      ).length;
      const deadCount = db.products.filter(
        (p) => p.status === "DEAD_STOCK"
      ).length;
      const totalPoVal = db.purchaseOrders.reduce(
        (s, p) => s + p.totalAmountRp,
        0
      );
      const totalIn = db.transactions
        .filter((t) => t.type === "IN")
        .reduce((s, t) => s + t.amountRp, 0);
      const totalOut = db.transactions
        .filter((t) => t.type === "OUT")
        .reduce((s, t) => s + t.amountRp, 0);

      report = {
        id: reportId,
        createdAt: nowIso,
        reportType: "EXECUTIVE_SUMMARY",
        title: customTitle || "Laporan Ringkasan Eksekutif Operasional Toko",
        subtitle: `Laporan terpadu kas harian, pesanan pembeli, stok gudang, dan pengadaan PO ${db.store.storeName}.`,
        summaryMetrics: [
          {
            label: "Saldo Kas Aktif",
            value: fmtRp(cashPolicy.cashBalanceRp),
            note: cashPolicy.reserveBreached
              ? `Di bawah cadangan (defisit ${fmtRp(cashPolicy.reserveDeficitRp)})`
              : `Ruang aman ${fmtRp(cashPolicy.spendableRoomRp)}`,
          },
          {
            label: "Pesanan & Kode Pembeli",
            value: `${orders.length} Order / ${uniqueBuyers} Kode`,
            note: `Omzet ${fmtRp(totalOrderRev)}`,
          },
          {
            label: "Kesehatan Gudang",
            value: `${urgentCount} Restock / ${deadCount} Dead`,
            note: `Dari ${db.products.length} total SKU`,
          },
          {
            label: "Pengadaan PO",
            value: `${db.purchaseOrders.length} PO`,
            note: `Total ${fmtRp(totalPoVal)}`,
          },
        ],
        columns: [
          "Area Operasional",
          "Indikator Utama",
          "Nilai Saat Ini",
          "Keterangan",
        ],
        rows: [
          [
            "Keuangan & Kas",
            "Saldo Kas Aktif",
            fmtRp(cashPolicy.cashBalanceRp),
            cashPolicy.reserveBreached
              ? `PERINGATAN: di bawah cadangan minimum ${fmtRp(cashPolicy.minSafeCashReserveRp)}`
              : `Ruang belanja aman di atas cadangan: ${fmtRp(cashPolicy.spendableRoomRp)}`,
          ],
          [
            "Kewajiban Terpisah",
            "Utang Usaha (Pending Payables)",
            fmtRp(cashPolicy.pendingPayablesRp),
            cashPolicy.pendingPayablesNote,
          ],
          [
            "Arus Kas Buku Kas",
            "Masuk vs Keluar",
            `+${fmtRp(totalIn)} / -${fmtRp(totalOut)}`,
            `Arus bersih: ${fmtRp(totalIn - totalOut)} (${db.transactions.length} transaksi)`,
          ],
          [
            "Penjualan & Order",
            "Total Order & Kode Pembeli",
            `${orders.length} Order (${uniqueBuyers} Kode Sintetis)`,
            `Total omzet order tercatat ${fmtRp(totalOrderRev)}`,
          ],
          [
            "Gudang & Inventori",
            "SKU Perlu Restock",
            `${urgentCount} SKU`,
            `${db.products.filter((p) => p.status === "CRITICAL_LOW").length} berstatus KRITIS`,
          ],
          [
            "Gudang & Inventori",
            "Barang Dead-Stock",
            `${deadCount} SKU`,
            `Modal tertahan ${fmtRp(
              db.products
                .filter((p) => p.status === "DEAD_STOCK")
                .reduce((s, p) => s + p.currentStock * p.costPriceRp, 0)
            )}`,
          ],
          [
            "Pengadaan B2B",
            "Purchase Order & Email",
            `${db.purchaseOrders.length} PO / ${db.emailDispatches.length} Log Email`,
            `${db.pendingApprovals.filter((a) => a.status === "PENDING").length} antrean persetujuan HITL aktif`,
          ],
        ],
        recommendations: [
          `Ruang belanja aman saat ini ${fmtRp(cashPolicy.spendableRoomRp)} dengan cadangan kas minimum ${fmtRp(cashPolicy.minSafeCashReserveRp)}.`,
          `Cairkan ${deadCount} SKU dead-stock dalam plafon diskon ${cashPolicy.maxAutoDiscountPercent}% agar tetap di atas HPP.`,
          "Gunakan laporan per kategori (Laporan Penjualan, Laporan Stok, atau Laporan PO) untuk rincian baris penuh.",
        ],
      };
    }

    recordGeneratedReportToDraft(db, report);
    appendAuditLogToDraft(db, {
      actor: "AI_AGENT",
      actorLabel: "KasStok Document Generator",
      eventType: "BUSINESS_REPORT_GENERATED",
      summary: `Menyusun dokumen resmi: ${report.title} (${report.rows.length} baris)`,
      details: `ID Laporan: ${report.id} | Jenis: ${report.reportType} | Format siap unduh: PDF, Excel (.xlsx), Word (.docx), & CSV`,
      badge: "SAFE",
    });

    return {
      generatedReport: report,
      result: {
        status: "REPORT_DOCUMENT_READY",
        reportId: report.id,
        reportType: report.reportType,
        title: report.title,
        rowCount: report.rows.length,
        summaryMetrics: report.summaryMetrics,
        instructionToAgent:
          "Dokumen laporan resmi siap unduh (PDF, Excel .xlsx, Word .docx, CSV) sudah ditampilkan pada kartu dokumen pengguna. Ringkas metrik utamanya secara singkat.",
      },
    };
  }

  if (toolName === "simulate_restock_plan") {
    const rawBudget = args.max_budget_rp;
    const modelBudget =
      typeof rawBudget === "number" && Number.isFinite(rawBudget)
        ? Math.max(0, Math.round(rawBudget))
        : null;

    // Owner's explicit normalized ceiling is binding: model can NEVER raise it!
    const ownerCeiling =
      context?.explicitCeilingRp !== undefined &&
      context?.explicitCeilingRp !== null
        ? Math.max(0, Math.round(context.explicitCeilingRp))
        : null;
    const draftCeiling =
      context?.draftCeilingRp !== undefined && context?.draftCeilingRp !== null
        ? Math.max(0, Math.round(context.draftCeilingRp))
        : null;

    let effectiveExplicitBudget: number | null;
    if (ownerCeiling !== null && modelBudget !== null) {
      effectiveExplicitBudget = Math.min(ownerCeiling, modelBudget);
    } else if (ownerCeiling !== null) {
      effectiveExplicitBudget = ownerCeiling;
    } else {
      effectiveExplicitBudget = modelBudget;
    }

    const argProductIds = Array.isArray(args.product_ids)
      ? args.product_ids.map((v) => String(v).trim()).filter(Boolean)
      : undefined;

    // Enforce normalized product scope when owner requested specific SKU(s)
    let scopedProductIds = argProductIds;
    if (context?.enforcedProductIds && context.enforcedProductIds.length > 0) {
      if (argProductIds && argProductIds.length > 0) {
        const resolvedArgIds = argProductIds
          .map((tok) => {
            const p = db.products.find(
              (prod) =>
                prod.id.toLowerCase() === tok.toLowerCase() ||
                prod.sku.toLowerCase() === tok.toLowerCase()
            );
            return p?.id ?? tok;
          });
        const outOfScope = resolvedArgIds.filter(
          (id) => !context.enforcedProductIds!.includes(id)
        );
        if (outOfScope.length > 0) {
          return {
            result: {
              feasible: false,
              status: "SCOPE_VIOLATION",
              message: `SKU ${outOfScope.join(", ")} berada di luar lingkup permintaan pemilik (${context.enforcedProductIds.join(", ")}).`,
            },
          };
        }
        scopedProductIds = resolvedArgIds;
      } else {
        scopedProductIds = context.enforcedProductIds;
      }
    }

    const sim = simulateRestockPlanPure({
      db,
      maxBudgetRp: effectiveExplicitBudget,
      productIds: scopedProductIds,
      planAlreadyCommittedRp: context?.planAlreadyCommittedRp ?? 0,
      planPaidSpendRp: context?.planPaidSpendRp ?? 0,
      draftCeilingRp: draftCeiling,
    });

    return {
      simulationResult: sim,
      result: {
        feasible: sim.feasible,
        selectionStrategy: sim.selectionStrategy,
        supplierSelectionRule: sim.supplierSelectionRule,
        requestedCeilingRp: ownerCeiling,
        maxBudgetRp: sim.maxBudgetRp,
        spendableRoomRp: sim.cashPolicy.spendableRoomRp,
        planRemainingCeilingRp: sim.cashPolicy.planRemainingCeilingRp,
        allocatedRp: sim.allocatedRp,
        remainingBudgetRp: sim.remainingBudgetRp,
        cashAfterRestockRp: sim.cashAfterRestockRp,
        shortfallRp: sim.shortfallRp,
        safeActionHint: sim.safeActionHint,
        daysOfCover: sim.daysOfCover,
        leadTimeDays: sim.leadTimeDays,
        projectedGapDays: sim.projectedGapDays,
        alternatives: sim.alternatives,
        excludedReasons: sim.excludedReasons,
        allocations: sim.allocations,
        groupedBySupplier: sim.groupedBySupplier,
      },
    };
  }

  if (toolName === "create_and_send_po") {
    const supplierId = String(args.supplier_id || "").trim();
    const rawItems = Array.isArray(args.items)
      ? (args.items as Array<{ product_id?: string; quantity?: number }>)
      : [];
    const reasoning = String(
      args.reasoning ||
        "Pengadaan ulang stok kritis berdasarkan laju penjualan harian dan batas ruang kas aman."
    ).slice(0, 800);
    const notes = String(
      args.notes ||
        "Mohon diproses segera dan konfirmasi estimasi pengiriman melalui balasan surel ini."
    ).slice(0, 400);

    const parsedItems = rawItems.map((entry) => {
      const rawPid = String(entry.product_id || "").trim();
      const matched = db.products.find(
        (p) =>
          p.id.toLowerCase() === rawPid.toLowerCase() ||
          p.sku.toLowerCase() === rawPid.toLowerCase()
      );
      return {
        productId: matched?.id ?? rawPid,
        quantity: Number(entry.quantity),
      };
    });

    // Scope validation: if owner requested specific SKU(s), reject out-of-scope items
    if (context?.enforcedProductIds && context.enforcedProductIds.length > 0) {
      const outOfScope = parsedItems.filter(
        (it) => !context.enforcedProductIds!.includes(it.productId)
      );
      if (outOfScope.length > 0) {
        return {
          result: {
            status: "POLICY_REJECTED",
            errors: [
              `Item ${outOfScope.map((i) => i.productId).join(", ")} tidak termasuk dalam lingkup SKU yang diminta pemilik.`,
            ],
            message:
              "Draf PO ditolak karena menyertakan SKU di luar lingkup permintaan pemilik.",
          },
        };
      }
    }

    // Feasibility validation against relevant simulation when available
    if (context?.lastSimulation) {
      if (!context.lastSimulation.feasible) {
        return {
          result: {
            status: "POLICY_REJECTED",
            errors: [
              "Simulasi terakhir menyatakan tidak ada rencana pembelian yang layak pada plafon dan ruang kas saat ini.",
            ],
            shortfallRp: context.lastSimulation.shortfallRp,
            safeActionHint: context.lastSimulation.safeActionHint,
            message:
              "Draf PO ditolak karena simulasi restock tidak layak.",
          },
        };
      }
    }

    const hasExplicitOwnerCeiling =
      context?.explicitCeilingRp !== undefined &&
      context?.explicitCeilingRp !== null;
    const ownerCeilingRp = hasExplicitOwnerCeiling
      ? Math.max(0, Math.round(context!.explicitCeilingRp!))
      : null;
    const draftCeilingRp =
      context?.draftCeilingRp !== undefined && context?.draftCeilingRp !== null
        ? Math.max(0, Math.round(context.draftCeilingRp))
        : null;

    const evaluation = evaluatePoPolicy({
      db,
      supplierId,
      items: parsedItems,
      explicitCeilingRp: ownerCeilingRp,
      planAlreadyCommittedRp: context?.planAlreadyCommittedRp ?? 0,
      planPaidSpendRp: context?.planPaidSpendRp ?? 0,
      draftCeilingRp,
      enforcePlanCeiling: true,
    });

    if (!evaluation.allowed || !evaluation.supplier) {
      return {
        result: {
          status: "POLICY_REJECTED",
          errors: evaluation.errors,
          shortfallRp: evaluation.shortfallRp,
          spendableRoomRp: evaluation.spendableRoomRp,
          effectiveCeilingRp: evaluation.effectiveCeilingRp,
          safeActionHint: evaluation.safeActionHint,
          message:
            evaluation.errors.join(" ") ||
            "Draf PO ditolak oleh kebijakan kas dan validasi pemasok.",
        },
      };
    }

    const supplier = evaluation.supplier;
    const sim = context?.lastSimulation;
    const firstAlloc = sim?.allocations.find((a) =>
      evaluation.items.some((i) => i.productId === a.productId)
    );

    const planId = context?.planId || makeUniqueId("PLN");
    const rootPlanId = context?.rootPlanId || planId;
    const ceilingSource: "EXPLICIT_OWNER" | "CASH_ROOM" =
      hasExplicitOwnerCeiling || draftCeilingRp !== null
        ? "EXPLICIT_OWNER"
        : "CASH_ROOM";

    const storedTargetBudgetRp =
      draftCeilingRp !== null
        ? draftCeilingRp
        : hasExplicitOwnerCeiling
          ? ownerCeilingRp!
          : undefined;

    const remainingAfterThisProposal =
      storedTargetBudgetRp !== undefined
        ? Math.max(
            0,
            (evaluation.effectiveCeilingRp ?? storedTargetBudgetRp) -
              evaluation.totalSpendRp
          )
        : sim?.remainingBudgetRp;

    const payload: PendingApproval["payload"] = {
      kind: "CREATE_AND_SEND_PO",
      supplierId: supplier.id,
      supplierName: supplier.name,
      supplierCity: supplier.city,
      supplierEmail: supplier.email,
      leadTimeDays: supplier.leadTimeDays,
      items: evaluation.items,
      notes,
      targetBudgetRp: storedTargetBudgetRp,
      ceilingSource,
      ...(draftCeilingRp !== null ? { draftCeilingRp } : {}),
      productIds: evaluation.items.map((i) => i.productId),
      supplierSelectionRule: sim?.supplierSelectionRule,
      alternatives:
        firstAlloc?.alternatives ?? sim?.alternatives ?? undefined,
      daysOfCover: firstAlloc?.daysOfCover ?? sim?.daysOfCover ?? null,
      projectedGapDays:
        firstAlloc?.projectedGapDays ?? sim?.projectedGapDays ?? null,
      remainingBudgetRp: remainingAfterThisProposal,
    };

    const pending = addPendingApprovalToDraft(
      db,
      {
        actionType: "CREATE_AND_SEND_PO",
        riskLevel: evaluation.riskLevel,
        title: `Purchase Order ke ${supplier.name} (${evaluation.items.length} SKU - Rp${evaluation.totalSpendRp.toLocaleString("id-ID")})`,
        agentReasoning: reasoning,
        guardrailsTriggered: evaluation.guardrailsTriggered,
        financialImpact: {
          totalSpendRp: evaluation.totalSpendRp,
          cashBeforeRp: evaluation.cashBeforeRp,
          cashAfterRp: evaluation.cashAfterRp,
          projectedRevenueRp: evaluation.projectedRevenueRp,
        },
        payload,
        planId,
        rootPlanId,
        ceilingSource,
        scopeProductIds:
          context?.enforcedProductIds && context.enforcedProductIds.length > 0
            ? context.enforcedProductIds
            : evaluation.items.map((i) => i.productId),
        sourceRunId: context?.sourceRunId,
        revisionReason: context?.revisionReason,
        revisionChanges: context?.revisionChanges,
        basisFingerprint: computeApprovalBasisFingerprint(db, payload),
      },
      {
        supersedeApprovalId: context?.supersedeApprovalId,
        revisionReason: context?.revisionReason,
      }
    );

    upsertProcurementPlanRecord(db, {
      planId,
      rootPlanId,
      parentPlanId: context?.parentPlanId,
      targetBudgetRp: hasExplicitOwnerCeiling ? ownerCeilingRp : null,
      ceilingSource: hasExplicitOwnerCeiling ? "EXPLICIT_OWNER" : "CASH_ROOM",
      productIds:
        context?.enforcedProductIds && context.enforcedProductIds.length > 0
          ? context.enforcedProductIds
          : evaluation.items.map((i) => i.productId),
      approvalId: pending.id,
      incrementRevision: Boolean(context?.supersedeApprovalId),
    });

    return {
      triggeredApproval: pending,
      result: {
        status: "PAUSED_AT_HUMAN_IN_THE_LOOP_GATE",
        approvalId: pending.id,
        planId,
        riskLevel: pending.riskLevel,
        supplierName: supplier.name,
        supplierEmail: supplier.email,
        totalSpendRp: evaluation.totalSpendRp,
        targetBudgetRp: storedTargetBudgetRp ?? null,
        cashAfterRp: evaluation.cashAfterRp,
        guardrailsTriggered: evaluation.guardrailsTriggered,
        stockReceiptNote:
          "Pembelian dan penerimaan disimulasikan saat disetujui.",
        instructionToAgent:
          "Draf PO telah ditahan di Gerbang Persetujuan (HITL). Sampaikan rincian pemasok, nominal, plafon, sisa kas, dan arahkan pemilik toko meninjau/menyetujui.",
      },
    };
  }

  if (toolName === "send_low_stock_alert_email") {
    const requestedIds = Array.isArray(args.product_ids)
      ? args.product_ids.map(String)
      : [];
    const targetProducts =
      requestedIds.length > 0
        ? db.products.filter((p) => requestedIds.includes(p.id))
        : db.products.filter(
            (p) => p.status === "CRITICAL_LOW" || p.status === "LOW"
          );

    if (targetProducts.length === 0) {
      return {
        result: {
          status: "NO_URGENT_ITEMS",
          message: "Seluruh stok saat ini dalam kondisi aman.",
        },
      };
    }

    const rawRecipient =
      String(args.recipient_email || "").trim() ||
      db.guardrails.alertRecipientEmail;
    let recipientEmail: string;
    try {
      recipientEmail = assertSyntheticDemoEmail(
        rawRecipient,
        "Email peringatan"
      );
    } catch (err) {
      return {
        result: {
          status: "VALIDATION_ERROR",
          message:
            err instanceof Error
              ? err.message
              : "Alamat email peringatan tidak valid.",
        },
      };
    }

    const alertItems: LowStockAlertItem[] = targetProducts.map((p) => {
      const sup = db.suppliers.find((s) =>
        s.offers.some((o) => o.productId === p.id)
      );
      return {
        productId: p.id,
        sku: p.sku,
        productName: p.name,
        currentStock: p.currentStock,
        reorderPoint: p.reorderPoint,
        estimatedDaysLeft: computeDaysOfCover(p),
        recommendedSupplier: sup?.name || "Belum ada penawaran pemasok",
      };
    });

    const subject = (
      String(args.subject || "").trim() ||
      `[Peringatan Stok Menipis] ${alertItems.length} SKU Perlu Segera Restock - ${db.store.storeName}`
    ).slice(0, 180);
    const bodyNote = (
      String(args.body_note || "").trim() ||
      `Agen KasStok mendeteksi ${alertItems.length} produk yang stoknya sudah turun di bawah batas minimum (Reorder Point). Harap segera jadwalkan restock sesuai ruang kas aman.`
    ).slice(0, 600);

    const payload: PendingApproval["payload"] = {
      kind: "SEND_LOW_STOCK_EMAIL",
      recipientEmail,
      subject,
      bodyNote,
      items: alertItems,
    };

    const pending = addPendingApprovalToDraft(
      db,
      {
        actionType: "SEND_LOW_STOCK_EMAIL",
        riskLevel: "MEDIUM",
        title: `Kirim Email Peringatan Stok Menipis (${alertItems.length} SKU) via Resend`,
        agentReasoning:
          "Stok beberapa produk unggulan telah melewati ambang batas minimum (ROP). Mengirim ringkasan surel peringatan ke pemilik/tim gudang setelah otorisasi manusia.",
        guardrailsTriggered: [
          `Otorisasi HITL wajib sebelum pengiriman surel eksternal melalui Resend Email API (tampilan tujuan: ${recipientEmail}).`,
        ],
        financialImpact: {
          totalSpendRp: 0,
          cashBeforeRp: db.store.cashBalanceRp,
          cashAfterRp: db.store.cashBalanceRp,
          projectedRevenueRp: 0,
        },
        payload,
        planId: context?.planId,
        sourceRunId: context?.sourceRunId,
        basisFingerprint: computeApprovalBasisFingerprint(db, payload),
      },
      {
        supersedeApprovalId: context?.supersedeApprovalId,
        revisionReason: context?.revisionReason,
      }
    );

    return {
      triggeredApproval: pending,
      result: {
        status: "PAUSED_AT_HUMAN_IN_THE_LOOP_GATE",
        approvalId: pending.id,
        recipientEmail,
        itemCount: alertItems.length,
        instructionToAgent:
          "Draf Email Peringatan Stok Menipis via Resend telah ditahan di Gerbang Persetujuan. Arahkan pemilik toko untuk memeriksa alamat surel dan menekan Setujui & Kirim Email.",
      },
    };
  }

  if (toolName === "apply_deadstock_discount") {
    const campaignName = String(
      args.campaign_name || "Promo Cuci Gudang Pencairan Modal UMKM"
    ).slice(0, 140);
    const broadcastMessage = String(
      args.broadcast_message ||
        "Flash Sale Cuci Gudang Toko Berkah Nusantara! Diskon spesial stok terbatas hari ini."
    ).slice(0, 500);
    const reasoning = String(
      args.reasoning ||
        "Mencairkan modal kerja yang tertahan pada barang dead-stock dengan diskon dalam plafon keras demo dan harga promo di atas HPP."
    ).slice(0, 800);
    const rawItems = Array.isArray(args.items)
      ? (args.items as Array<{ product_id?: string; discount_percent?: number }>)
      : [];

    const evaluation = evaluateDiscountPolicy({
      db,
      items: rawItems.map((i) => ({
        productId: String(i.product_id || "").trim(),
        discountPercent: Number(i.discount_percent),
      })),
    });

    if (!evaluation.allowed) {
      return {
        result: {
          status: "POLICY_REJECTED",
          errors: evaluation.errors,
          maxAutoDiscountPercent: db.guardrails.maxAutoDiscountPercent,
          message:
            evaluation.errors.join(" ") ||
            "Draf diskon ditolak karena melanggar plafon demo atau batas HPP.",
        },
      };
    }

    const payload: PendingApproval["payload"] = {
      kind: "APPLY_DEADSTOCK_DISCOUNT",
      campaignName,
      recipientEmail: db.guardrails.alertRecipientEmail,
      broadcastMessage,
      items: evaluation.items,
    };

    const pending = addPendingApprovalToDraft(
      db,
      {
        actionType: "APPLY_DEADSTOCK_DISCOUNT",
        riskLevel: evaluation.riskLevel,
        title: `${campaignName} (${evaluation.items.length} SKU - Maks Diskon ${evaluation.maxProposedPct}%)`,
        agentReasoning: reasoning,
        guardrailsTriggered: evaluation.guardrailsTriggered,
        financialImpact: {
          totalSpendRp: 0,
          cashBeforeRp: db.store.cashBalanceRp,
          cashAfterRp: db.store.cashBalanceRp,
          projectedRevenueRp: evaluation.projectedCashRecoveryRp,
        },
        payload,
        planId: context?.planId,
        sourceRunId: context?.sourceRunId,
        revisionReason: context?.revisionReason,
        revisionChanges: context?.revisionChanges,
        basisFingerprint: computeApprovalBasisFingerprint(db, payload),
      },
      {
        supersedeApprovalId: context?.supersedeApprovalId,
        revisionReason: context?.revisionReason,
      }
    );

    return {
      triggeredApproval: pending,
      result: {
        status: "PAUSED_AT_HUMAN_IN_THE_LOOP_GATE",
        approvalId: pending.id,
        campaignName,
        maxProposedPct: evaluation.maxProposedPct,
        projectedCashRecoveryRp: evaluation.projectedCashRecoveryRp,
        guardrailsTriggered: evaluation.guardrailsTriggered,
        instructionToAgent:
          "Perubahan diskon katalog & surel promo ditahan di gerbang Human-in-the-Loop. Jelaskan estimasi pencairan modal kerja dan minta persetujuan pemilik toko.",
      },
    };
  }

  return {
    result: {
      status: "UNKNOWN_TOOL",
      message: `Tool ${toolName} tidak ditemukan.`,
    },
  };
}

// ============================================================================
// P0-A Two-Phase Transactional HITL Approval & Email Dispatch / Retry
// ============================================================================

export interface ResolveApprovalInput {
  approvalId: string;
  decision: "APPROVE" | "REJECT";
  requestId?: string;
  expectedVersion?: number;
  draftVersion?: number;
  resolutionNote?: string;
  editedRecipientEmail?: string;
  editedPoItems?: Array<{ productId: string; quantity: number }>;
  editedPoNotes?: string;
  editedDiscounts?: Array<{ productId: string; discountPercent: number }>;
  editedBroadcastMessage?: string;
  editedAlertSubject?: string;
  editedAlertBody?: string;
  riskEscalationConfirm?: RiskEscalationConfirmation;
}

export interface RetryEmailInput {
  approvalId: string;
  confirmed: boolean;
  expectedVersion?: number;
  acknowledgeUnknownOutside24h?: boolean;
}

interface Phase1CommitResult {
  alreadyProcessed: boolean;
  approval: PendingApproval;
  createdPo?: PurchaseOrder;
  emailDispatch?: EmailDispatchRecord;
  emailJob?: SendResendEmailParams;
}

function buildDecisionFingerprint(
  approval: PendingApproval,
  input: ResolveApprovalInput
): string {
  if (input.decision === "REJECT") {
    return sha256Short({
      approvalId: approval.id,
      decision: "REJECT",
    });
  }
  if (approval.payload.kind === "CREATE_AND_SEND_PO") {
    const items = approval.payload.items.map((orig) => {
      const ov = input.editedPoItems?.find(
        (e) => e.productId === orig.productId
      );
      return {
        productId: orig.productId,
        quantity: ov !== undefined ? ov.quantity : orig.quantity,
      };
    });
    const email = (
      input.editedRecipientEmail?.trim() || approval.payload.supplierEmail
    ).toLowerCase();
    const notes =
      input.editedPoNotes !== undefined
        ? input.editedPoNotes.trim()
        : approval.payload.notes;
    return sha256Short({
      approvalId: approval.id,
      decision: "APPROVE",
      email,
      notes,
      items,
    });
  }
  if (approval.payload.kind === "APPLY_DEADSTOCK_DISCOUNT") {
    const items = approval.payload.items.map((orig) => {
      const ov = input.editedDiscounts?.find(
        (e) => e.productId === orig.productId
      );
      return {
        productId: orig.productId,
        discountPercent:
          ov !== undefined ? ov.discountPercent : orig.proposedDiscountPercent,
      };
    });
    const email = (
      input.editedRecipientEmail?.trim() || approval.payload.recipientEmail
    ).toLowerCase();
    const broadcastMessage =
      input.editedBroadcastMessage !== undefined
        ? input.editedBroadcastMessage.trim()
        : approval.payload.broadcastMessage;
    return sha256Short({
      approvalId: approval.id,
      decision: "APPROVE",
      email,
      broadcastMessage,
      items,
    });
  }
  const email = (
    input.editedRecipientEmail?.trim() || approval.payload.recipientEmail
  ).toLowerCase();
  const subject =
    input.editedAlertSubject !== undefined
      ? input.editedAlertSubject.trim()
      : approval.payload.subject;
  const body =
    input.editedAlertBody !== undefined
      ? input.editedAlertBody.trim()
      : approval.payload.bodyNote;
  return sha256Short({
    approvalId: approval.id,
    decision: "APPROVE",
    email,
    subject,
    body,
  });
}

function buildEmailJobForApprovedRecord(
  db: KasStokDatabase,
  approval: PendingApproval,
  createdPo: PurchaseOrder | undefined,
  dispatchId: string,
  idempotencyKey: string
): SendResendEmailParams {
  if (approval.payload.kind === "CREATE_AND_SEND_PO" && createdPo) {
    return {
      to: createdPo.supplierEmail,
      subject: `[Purchase Order ${createdPo.poNumber}] Pesanan Restock dari ${db.store.storeName}`,
      html: buildPurchaseOrderEmailHtml({
        poNumber: createdPo.poNumber,
        storeName: db.store.storeName,
        ownerName: db.store.ownerName,
        supplierName: createdPo.supplierName,
        totalAmountRp: createdPo.totalAmountRp,
        notes: createdPo.notes || "-",
        items: createdPo.items,
      }),
      textPreview: createdPo.emailMessageText,
      category: "PURCHASE_ORDER",
      dispatchId,
      idempotencyKey,
      approvalId: approval.id,
      poId: createdPo.id,
    };
  }

  if (approval.payload.kind === "SEND_LOW_STOCK_EMAIL") {
    const p = approval.payload;
    const textPreview = [
      p.subject,
      p.bodyNote,
      "----------------------------------------",
      ...p.items.map(
        (i) =>
          `- ${i.productName} (${i.sku}): Sisa ${i.currentStock} / min ${i.reorderPoint} (Cakupan ${i.estimatedDaysLeft !== null ? `~${i.estimatedDaysLeft} hr` : "tidak tersedia"}) - Pemasok: ${i.recommendedSupplier}`
      ),
    ].join("\n");
    return {
      to: p.recipientEmail,
      subject: p.subject,
      html: buildLowStockAlertEmailHtml({
        storeName: db.store.storeName,
        subject: p.subject,
        bodyNote: p.bodyNote,
        items: p.items,
      }),
      textPreview,
      category: "LOW_STOCK_ALERT",
      dispatchId,
      idempotencyKey,
      approvalId: approval.id,
    };
  }

  if (approval.payload.kind === "APPLY_DEADSTOCK_DISCOUNT") {
    const p = approval.payload;
    const promoText = [
      `KAMPANYE PROMO AKTIF - ${p.campaignName}`,
      p.broadcastMessage,
      "----------------------------------------",
      ...p.items.map(
        (item) =>
          `- ${item.productName}: Diskon ${item.proposedDiscountPercent}% (Rp${item.originalPriceRp.toLocaleString("id-ID")} -> Rp${item.discountedPriceRp.toLocaleString("id-ID")})`
      ),
      "----------------------------------------",
      `Disetujui oleh: ${db.store.ownerName}`,
    ].join("\n");

    return {
      to: p.recipientEmail,
      subject: `[Promo Aktif] ${p.campaignName} - ${db.store.storeName}`,
      html: buildPromoCampaignEmailHtml({
        storeName: db.store.storeName,
        campaignName: p.campaignName,
        broadcastMessage: p.broadcastMessage,
        items: p.items,
      }),
      textPreview: promoText,
      category: "PROMO_CAMPAIGN",
      dispatchId,
      idempotencyKey,
      approvalId: approval.id,
    };
  }

  throw new ValidationError("Payload persetujuan tidak dikenali untuk pengiriman surel.");
}

async function executePhase2DispatchAndPersist(
  sessionId: string,
  approvalId: string,
  poId: string | undefined,
  emailJob: SendResendEmailParams
): Promise<{
  dispatch: EmailDispatchRecord;
  snapshot: SessionSnapshot;
  approval: PendingApproval;
  createdPo?: PurchaseOrder;
}> {
  const dispatch = await sendResendEmail(emailJob);

  const { result, snapshot } = await commitSessionMutation({
    sessionId,
    retryOnConflict: 4,
    mutate(draft) {
      recordEmailDispatchToDraft(draft, dispatch);

      const apr = draft.pendingApprovals.find((a) => a.id === approvalId);
      if (apr) {
        apr.dispatchStatus = dispatch.dispatchStatus;
        apr.dispatchId = dispatch.dispatchId;
        apr.idempotencyKey = dispatch.idempotencyKey;
      }

      let updatedPo: PurchaseOrder | undefined;
      if (poId) {
        const po = draft.purchaseOrders.find((p) => p.id === poId);
        if (po) {
          po.dispatchStatus = dispatch.dispatchStatus;
          po.dispatchId = dispatch.dispatchId;
          po.emailMode = dispatch.mode;
          po.emailDelivered = dispatch.delivered;
          po.status = mapDispatchStatusToPoStatus(
            dispatch.dispatchStatus ?? "FAILED"
          );
          updatedPo = structuredClone(po);
        }
      }

      const statusText =
        dispatch.dispatchStatus === "ACCEPTED"
          ? `Diterima Resend (ID: ${dispatch.resendMessageId || "-"})`
          : dispatch.dispatchStatus === "SIMULATED"
            ? "Simulasi Lokal (tidak dikirim ke surel eksternal)"
            : dispatch.dispatchStatus === "UNKNOWN"
              ? `Status tidak pasti: ${dispatch.errorDetail || "timeout/jaringan"}`
              : `Gagal dikirim: ${dispatch.errorDetail || "ditolak penyedia"}`;

      appendAuditLogToDraft(draft, {
        actor: "SYSTEM_GUARDRAIL",
        actorLabel: "Email Dispatch Tracker",
        eventType: `EMAIL_DISPATCH_${dispatch.dispatchStatus ?? "FAILED"}`,
        summary: `Hasil pengiriman surel (${dispatch.category}) ke ${dispatch.to}: ${dispatch.dispatchStatus}`,
        details: statusText,
        badge:
          dispatch.dispatchStatus === "ACCEPTED" ||
          dispatch.dispatchStatus === "SIMULATED"
            ? "SAFE"
            : "REJECTED",
      });

      return {
        approval: apr ? structuredClone(apr) : undefined,
        createdPo: updatedPo,
      };
    },
  });

  if (!result.approval) {
    throw new StoreConflictError(
      "APPROVAL_NOT_FOUND_AFTER_DISPATCH",
      "Sesi berubah saat mencatat hasil surel. Muat ulang data terbaru.",
      snapshot.version
    );
  }

  return {
    dispatch,
    snapshot,
    approval: result.approval,
    createdPo: result.createdPo,
  };
}

/**
 * Two-phase transactional HITL approval:
 * Phase 1 commits decision + single PO + single debit + stock + PENDING dispatch atomically via CAS.
 * Only the single winner of Phase 1 performs Phase 2 Resend email dispatch outside the lock.
 */
export async function resolvePendingApprovalInSession(
  sessionId: string,
  input: ResolveApprovalInput
): Promise<{
  approval: PendingApproval;
  createdPo?: PurchaseOrder;
  emailDispatch?: EmailDispatchRecord;
  alreadyProcessed?: boolean;
  snapshot: SessionSnapshot;
}> {
  if (input.decision !== "APPROVE" && input.decision !== "REJECT") {
    throw new ValidationError("Keputusan wajib berupa APPROVE atau REJECT.");
  }

  let phase1: {
    result: Phase1CommitResult;
    snapshot: SessionSnapshot;
    wrote: boolean;
  };

  try {
    phase1 = await commitSessionMutation<Phase1CommitResult>({
      sessionId,
      expectedVersion: input.expectedVersion,
      mutate(draft, currentVersion) {
        const approval = draft.pendingApprovals.find(
          (a) => a.id === input.approvalId
        );
        if (!approval) {
          throw new ValidationError("Data persetujuan tidak ditemukan pada sesi ini.");
        }

        const fingerprint = buildDecisionFingerprint(approval, input);

        // Idempotency check by approval identity (even across different requestIds)
        if (approval.status !== "PENDING") {
          if (
            approval.decisionFingerprint &&
            approval.decisionFingerprint === fingerprint
          ) {
            const existingPo = approval.resultingPoId
              ? draft.purchaseOrders.find(
                  (p) => p.id === approval.resultingPoId
                )
              : undefined;
            const existingDispatch = approval.dispatchId
              ? draft.emailDispatches.find(
                  (e) => e.dispatchId === approval.dispatchId
                )
              : undefined;
            return {
              skipWrite: true,
              result: {
                alreadyProcessed: true,
                approval: structuredClone(approval),
                createdPo: existingPo ? structuredClone(existingPo) : undefined,
                emailDispatch: existingDispatch
                  ? structuredClone(existingDispatch)
                  : undefined,
              },
            };
          }
          throw new StoreConflictError(
            "APPROVAL_ALREADY_RESOLVED",
            `Draf ${approval.id} sudah berstatus ${approval.status} dan tidak dapat diproses dengan keputusan berbeda. Muat ulang data terbaru.`,
            currentVersion
          );
        }

        if (
          input.draftVersion !== undefined &&
          (approval.draftVersion ?? 1) !== input.draftVersion
        ) {
          throw new StoreConflictError(
            "DRAFT_VERSION_CONFLICT",
            "Versi draf persetujuan sudah usang. Muat ulang data terbaru.",
            currentVersion
          );
        }

        const now = new Date().toISOString();

        // Explicit REJECT path: never changes cash, stock, prices, or sends email
        if (input.decision === "REJECT") {
          approval.status = "REJECTED";
          approval.resolvedAt = now;
          approval.resolvedBy = draft.store.ownerName;
          approval.resolutionNote =
            input.resolutionNote?.trim().slice(0, 400) ||
            "Ditolak oleh pemilik toko pada gerbang HITL.";
          approval.decisionFingerprint = fingerprint;
          approval.lastRequestId = input.requestId;

          appendAuditLogToDraft(draft, {
            actor: "HUMAN_OWNER",
            actorLabel: draft.store.ownerName,
            eventType: "HITL_ACTION_REJECTED",
            summary: `Menolak eksekusi: ${approval.title}`,
            details: `Catatan manusia: ${approval.resolutionNote} | Tidak ada perubahan kas, stok, harga, atau surel.`,
            badge: "REJECTED",
          });

          return {
            alreadyProcessed: false,
            approval: structuredClone(approval),
          };
        }

        // Verify decision basis has not drifted before executing APPROVE
        if (approval.basisFingerprint) {
          const liveBasis = computeApprovalBasisFingerprint(
            draft,
            approval.payload
          );
          if (liveBasis !== approval.basisFingerprint) {
            throw new StoreConflictError(
              "DECISION_BASIS_CHANGED",
              "Dasar keputusan draf (data produk, harga penawaran pemasok, atau kebijakan batas kendali) telah berubah sejak draf dibuat. Muat ulang dan buat rencana baru.",
              currentVersion
            );
          }
        }

        // 1. APPROVE PURCHASE ORDER
        if (approval.payload.kind === "CREATE_AND_SEND_PO") {
          if (input.editedPoItems) {
            const seenEditIds = new Set<string>();
            for (const edit of input.editedPoItems) {
              if (seenEditIds.has(edit.productId)) {
                throw new ValidationError(
                  `Item edit PO duplikat untuk produk ${edit.productId}.`
                );
              }
              seenEditIds.add(edit.productId);
              const inDraft = approval.payload.items.some(
                (i) => i.productId === edit.productId
              );
              if (!inDraft) {
                throw new ValidationError(
                  `Produk ${edit.productId} tidak terdapat pada draf PO ini.`
                );
              }
            }
          }

          let wasEdited = false;
          const requestedItems = approval.payload.items.map((orig) => {
            const override = input.editedPoItems?.find(
              (e) => e.productId === orig.productId
            );
            const qty =
              override !== undefined ? override.quantity : orig.quantity;
            if (qty !== orig.quantity) {
              wasEdited = true;
            }
            return { productId: orig.productId, quantity: qty };
          });

          const finalNotes =
            input.editedPoNotes !== undefined &&
            input.editedPoNotes.trim() !== approval.payload.notes
              ? ((wasEdited = true), input.editedPoNotes.trim().slice(0, 400))
              : approval.payload.notes;

          const rawEmail =
            input.editedRecipientEmail?.trim() ||
            approval.payload.supplierEmail;
          const finalEmail = assertSyntheticDemoEmail(
            rawEmail,
            "Email tujuan pemasok"
          );
          if (finalEmail !== approval.payload.supplierEmail.toLowerCase()) {
            wasEdited = true;
          }

          // Resolve plan context (including legacy ambiguity check & cumulative paid PO spend)
          const planCtx = resolvePlanApprovalContext(draft, approval);
          if (planCtx.requiresRecalculation) {
            throw new BusinessRuleError(
              planCtx.recalculationReason ||
                "Draf lama ini memiliki batas plafon yang ambigu dan perlu dihitung ulang secara eksplisit melalui Revisi Ulang sebelum persetujuan.",
              { requiresRecalculation: true }
            );
          }

          // Re-validate edited PO atomically on live server prices, availability, MOQ,
          // live cash room, AND remaining owner plan ceiling (without double-subtracting paid POs!)
          const evaluation = evaluatePoPolicy({
            db: draft,
            supplierId: approval.payload.supplierId,
            items: requestedItems,
            explicitCeilingRp: planCtx.planTargetBudgetRp,
            planPaidSpendRp: planCtx.planPaidSpendRp,
            draftCeilingRp: planCtx.draftCeilingRp,
            planAlreadyCommittedRp: 0,
            enforcePlanCeiling: true,
          });

          if (!evaluation.allowed || !evaluation.supplier) {
            throw new BusinessRuleError(
              evaluation.errors.join(" "),
              {
                shortfallRp: evaluation.shortfallRp,
                spendableRoomRp: evaluation.spendableRoomRp,
                effectiveCeilingRp: evaluation.effectiveCeilingRp,
                planRemainingCeilingRp: evaluation.planRemainingCeilingRp,
                safeActionHint: evaluation.safeActionHint,
              }
            );
          }

          // Extra risk confirmation when total > maxAutoSpendRp (bound to draft, version, and value).
          // Checked AFTER hard limits so extra confirmation can NEVER bypass hard cash/ceiling/MOQ rules!
          const riskCheck = validateRiskEscalationConfirmation({
            approvalId: approval.id,
            draftVersion: approval.draftVersion ?? 1,
            totalSpendRp: evaluation.totalSpendRp,
            maxAutoSpendRp: draft.guardrails.maxAutoSpendRp,
            confirmation: input.riskEscalationConfirm,
          });
          if (!riskCheck.valid) {
            throw new BusinessRuleError(
              riskCheck.reason ||
                "Konfirmasi ekstra eskalasi risiko wajib dilakukan untuk nilai PO ini.",
              {
                requiresRiskEscalationConfirmation: true,
                expectedTotalSpendRp: evaluation.totalSpendRp,
                expectedDraftVersion: approval.draftVersion ?? 1,
                maxAutoSpendRp: draft.guardrails.maxAutoSpendRp,
              }
            );
          }

          const finalItems: PurchaseOrderItem[] = evaluation.items;
          const totalRp = evaluation.totalSpendRp;

          const poId = makeUniqueId("PO");
          const poNumber = `PO-${jakartaDateSlug()}-${poId.slice(-4)}`;
          const dispatchId = makeUniqueId("DSP");
          const idempotencyKey = `kasstok-po-${poId}-${sha256Short({
            poNumber,
            finalEmail,
            finalItems,
            finalNotes,
          })}`;

          const lines = finalItems
            .map(
              (i, idx) =>
                `${idx + 1}. ${i.productName} (${i.sku}) - ${i.quantity} pcs x Rp${i.unitPriceRp.toLocaleString("id-ID")} = Rp${i.subtotalRp.toLocaleString("id-ID")}`
            )
            .join("\n");

          const messageText = [
            `PURCHASE ORDER RESMI (${poNumber}) - ${draft.store.storeName}`,
            `Kepada: ${evaluation.supplier.name} (${evaluation.supplier.city})`,
            `Email Pemasok (Tampilan Sintetis): ${finalEmail}`,
            "----------------------------------------",
            lines,
            "----------------------------------------",
            `Total Nilai PO: Rp${totalRp.toLocaleString("id-ID")}`,
            `Estimasi Lead Time: ${evaluation.supplier.leadTimeDays} hari`,
            `Catatan: ${finalNotes}`,
            "Catatan Demo: Pembelian dan penerimaan disimulasikan saat disetujui.",
            `Otorisasi HITL: ${draft.store.ownerName} (${wasEdited ? "Diedit & Disetujui" : "Disetujui"})`,
          ].join("\n");

          const po: PurchaseOrder = {
            id: poId,
            poNumber,
            createdAt: approval.createdAt,
            approvedAt: now,
            approvedBy: `${draft.store.ownerName} (${wasEdited ? "Diedit & Disetujui" : "Disetujui"})`,
            supplierId: evaluation.supplier.id,
            supplierName: evaluation.supplier.name,
            supplierCity: evaluation.supplier.city,
            supplierEmail: finalEmail,
            leadTimeDays: evaluation.supplier.leadTimeDays,
            items: finalItems,
            totalAmountRp: totalRp,
            status: "APPROVED_EMAIL_PENDING",
            dispatchStatus: "PENDING",
            dispatchId,
            approvalId: approval.id,
            planId: approval.planId,
            rootPlanId: approval.rootPlanId ?? approval.planId,
            stockReceiptNote:
              "Pembelian dan penerimaan disimulasikan saat disetujui",
            emailDelivered: false,
            emailMode:
              process.env.RESEND_API_KEY?.trim() &&
              process.env.RESEND_TEST_TO_EMAIL?.trim()
                ? "LIVE_RESEND_API"
                : "SIMULATED_EMAIL",
            emailMessageText: messageText,
            notes: finalNotes,
          };

          // Single debit ONLY - NEVER increment reservedCashRp for the same paid PO
          draft.store.cashBalanceRp = evaluation.cashAfterRp;

          // Atomically update non-pruned procurement plan ledger so cumulative paid spend is durable
          if (approval.planId) {
            const planRec = upsertProcurementPlanRecord(draft, {
              planId: approval.planId,
              rootPlanId: approval.rootPlanId ?? approval.planId,
              targetBudgetRp: planCtx.planTargetBudgetRp,
              ceilingSource: planCtx.ceilingSource ?? "CASH_ROOM",
              productIds: planCtx.scopeProductIds,
              approvalId: approval.id,
            });
            planRec.committedSpendRp = planCtx.planPaidSpendRp + totalRp;
            if (!planRec.approvedPoIds.includes(po.id)) {
              planRec.approvedPoIds.push(po.id);
            }
            planRec.updatedAt = now;
          }

          draft.transactions.unshift({
            id: makeUniqueId("TRX"),
            timestamp: now,
            type: "OUT",
            category: "Pengadaan Stok (PO Disetujui)",
            amountRp: totalRp,
            description: `Pembayaran ${po.poNumber} ke ${po.supplierName} (${finalItems.length} SKU; pembelian dan penerimaan disimulasikan saat disetujui)`,
            referenceId: po.poNumber,
          });

          for (const item of finalItems) {
            const product = draft.products.find((p) => p.id === item.productId);
            if (product) {
              product.currentStock += item.quantity;
            }
          }
          recalculateAllProductStatuses(draft);
          draft.purchaseOrders.unshift(po);

          const pendingDispatch: EmailDispatchRecord = {
            id: dispatchId,
            dispatchId,
            idempotencyKey,
            sentAt: now,
            attemptedAt: now,
            to: finalEmail,
            subject: `[Purchase Order ${po.poNumber}] Pesanan Restock dari ${draft.store.storeName}`,
            category: "PURCHASE_ORDER",
            delivered: false,
            dispatchStatus: "PENDING",
            mode: po.emailMode,
            textPreview: messageText,
            approvalId: approval.id,
            poId: po.id,
          };
          recordEmailDispatchToDraft(draft, pendingDispatch);

          approval.payload.items = finalItems;
          approval.payload.notes = finalNotes;
          approval.payload.supplierEmail = finalEmail;
          approval.title = `Purchase Order ke ${evaluation.supplier.name} (${finalItems.length} SKU - Rp${totalRp.toLocaleString("id-ID")})`;
          approval.riskLevel = evaluation.riskLevel;
          approval.guardrailsTriggered = evaluation.guardrailsTriggered;
          approval.financialImpact = {
            totalSpendRp: totalRp,
            cashBeforeRp: evaluation.cashBeforeRp,
            cashAfterRp: evaluation.cashAfterRp,
            projectedRevenueRp: evaluation.projectedRevenueRp,
          };
          approval.status = wasEdited ? "EDITED_AND_APPROVED" : "APPROVED";
          approval.resolvedAt = now;
          approval.resolvedBy = draft.store.ownerName;
          approval.resolutionNote =
            input.resolutionNote?.trim().slice(0, 400) ||
            (wasEdited
              ? "Parameter kuantitas/email disesuaikan manusia lalu disetujui."
              : "Disetujui penuh oleh pemilik toko.");
          approval.resultingPoId = po.id;
          approval.dispatchStatus = "PENDING";
          approval.dispatchId = dispatchId;
          approval.idempotencyKey = idempotencyKey;
          approval.decisionFingerprint = fingerprint;
          approval.lastRequestId = input.requestId;

          appendAuditLogToDraft(draft, {
            actor: "HUMAN_OWNER",
            actorLabel: draft.store.ownerName,
            eventType: wasEdited
              ? "PO_EDITED_AND_EXECUTED"
              : "PO_APPROVED_AND_EXECUTED",
            summary: `Menyetujui ${po.poNumber} ke ${po.supplierName} senilai Rp${totalRp.toLocaleString("id-ID")}`,
            details: `Satu debit tercatat; pembelian dan penerimaan disimulasikan saat disetujui | Sisa Kas: Rp${draft.store.cashBalanceRp.toLocaleString("id-ID")} | Pengiriman surel: PENDING`,
            badge: "APPROVED",
          });

          const emailJob = buildEmailJobForApprovedRecord(
            draft,
            approval,
            po,
            dispatchId,
            idempotencyKey
          );

          return {
            alreadyProcessed: false,
            approval: structuredClone(approval),
            createdPo: structuredClone(po),
            emailDispatch: structuredClone(pendingDispatch),
            emailJob,
          };
        }

        // 2. APPROVE LOW-STOCK ALERT EMAIL
        if (approval.payload.kind === "SEND_LOW_STOCK_EMAIL") {
          let wasEdited = false;
          const payload = approval.payload;
          const finalEmail = assertSyntheticDemoEmail(
            input.editedRecipientEmail?.trim() || payload.recipientEmail,
            "Email peringatan"
          );
          if (finalEmail !== payload.recipientEmail.toLowerCase()) {
            wasEdited = true;
          }
          const finalSubject =
            input.editedAlertSubject !== undefined &&
            input.editedAlertSubject.trim() !== payload.subject
              ? ((wasEdited = true), input.editedAlertSubject.trim().slice(0, 180))
              : payload.subject;
          const finalBody =
            input.editedAlertBody !== undefined &&
            input.editedAlertBody.trim() !== payload.bodyNote
              ? ((wasEdited = true), input.editedAlertBody.trim().slice(0, 600))
              : payload.bodyNote;

          if (!finalSubject || !finalBody) {
            throw new ValidationError(
              "Subjek dan isi peringatan surel tidak boleh kosong."
            );
          }

          payload.recipientEmail = finalEmail;
          payload.subject = finalSubject;
          payload.bodyNote = finalBody;

          const dispatchId = makeUniqueId("DSP");
          const idempotencyKey = `kasstok-alert-${approval.id}-${sha256Short({
            finalEmail,
            finalSubject,
            finalBody,
          })}`;

          const emailJob = buildEmailJobForApprovedRecord(
            draft,
            approval,
            undefined,
            dispatchId,
            idempotencyKey
          );

          const pendingDispatch: EmailDispatchRecord = {
            id: dispatchId,
            dispatchId,
            idempotencyKey,
            sentAt: now,
            attemptedAt: now,
            to: finalEmail,
            subject: finalSubject,
            category: "LOW_STOCK_ALERT",
            delivered: false,
            dispatchStatus: "PENDING",
            mode:
              process.env.RESEND_API_KEY?.trim() &&
              process.env.RESEND_TEST_TO_EMAIL?.trim()
                ? "LIVE_RESEND_API"
                : "SIMULATED_EMAIL",
            textPreview: emailJob.textPreview,
            approvalId: approval.id,
          };
          recordEmailDispatchToDraft(draft, pendingDispatch);

          approval.status = wasEdited ? "EDITED_AND_APPROVED" : "APPROVED";
          approval.resolvedAt = now;
          approval.resolvedBy = draft.store.ownerName;
          approval.resolutionNote =
            input.resolutionNote?.trim().slice(0, 400) ||
            "Email peringatan stok menipis disetujui.";
          approval.dispatchStatus = "PENDING";
          approval.dispatchId = dispatchId;
          approval.idempotencyKey = idempotencyKey;
          approval.decisionFingerprint = fingerprint;
          approval.lastRequestId = input.requestId;

          appendAuditLogToDraft(draft, {
            actor: "HUMAN_OWNER",
            actorLabel: draft.store.ownerName,
            eventType: "LOW_STOCK_EMAIL_APPROVED",
            summary: `Menyetujui pengiriman Email Peringatan Stok (${payload.items.length} SKU) ke ${finalEmail}`,
            details: "Status pengiriman surel: PENDING.",
            badge: "APPROVED",
          });

          return {
            alreadyProcessed: false,
            approval: structuredClone(approval),
            emailDispatch: structuredClone(pendingDispatch),
            emailJob,
          };
        }

        // 3. APPROVE DEAD-STOCK DISCOUNT CAMPAIGN
        let wasEdited = false;
        const payload = approval.payload;

        if (input.editedDiscounts) {
          const seen = new Set<string>();
          for (const d of input.editedDiscounts) {
            if (seen.has(d.productId)) {
              throw new ValidationError(`Duplikat edit diskon pada ${d.productId}.`);
            }
            seen.add(d.productId);
            if (!payload.items.some((orig) => orig.productId === d.productId)) {
              throw new ValidationError(
                `Produk ${d.productId} tidak terdapat pada draf promo ini.`
              );
            }
          }
        }

        const requestedDiscounts = payload.items.map((orig) => {
          const override = input.editedDiscounts?.find(
            (d) => d.productId === orig.productId
          );
          const pct =
            override !== undefined
              ? override.discountPercent
              : orig.proposedDiscountPercent;
          if (pct !== orig.proposedDiscountPercent) {
            wasEdited = true;
          }
          return { productId: orig.productId, discountPercent: pct };
        });

        const evaluation = evaluateDiscountPolicy({
          db: draft,
          items: requestedDiscounts,
        });
        if (!evaluation.allowed) {
          throw new BusinessRuleError(evaluation.errors.join(" "));
        }

        const finalBroadcast =
          input.editedBroadcastMessage !== undefined &&
          input.editedBroadcastMessage.trim() !== payload.broadcastMessage
            ? ((wasEdited = true), input.editedBroadcastMessage.trim().slice(0, 500))
            : payload.broadcastMessage;
        if (!finalBroadcast) {
          throw new ValidationError("Teks siaran promosi tidak boleh kosong.");
        }

        const finalEmail = assertSyntheticDemoEmail(
          input.editedRecipientEmail?.trim() ||
            payload.recipientEmail ||
            draft.guardrails.alertRecipientEmail,
          "Email tujuan promo"
        );
        if (finalEmail !== payload.recipientEmail.toLowerCase()) {
          wasEdited = true;
        }

        for (const plan of evaluation.items) {
          const prod = draft.products.find((p) => p.id === plan.productId);
          if (prod) {
            prod.activeDiscountPercent = plan.proposedDiscountPercent;
          }
        }

        payload.items = evaluation.items;
        payload.broadcastMessage = finalBroadcast;
        payload.recipientEmail = finalEmail;

        const dispatchId = makeUniqueId("DSP");
        const idempotencyKey = `kasstok-promo-${approval.id}-${sha256Short({
          finalEmail,
          finalBroadcast,
          items: evaluation.items,
        })}`;

        const emailJob = buildEmailJobForApprovedRecord(
          draft,
          approval,
          undefined,
          dispatchId,
          idempotencyKey
        );

        const pendingDispatch: EmailDispatchRecord = {
          id: dispatchId,
          dispatchId,
          idempotencyKey,
          sentAt: now,
          attemptedAt: now,
          to: finalEmail,
          subject: emailJob.subject,
          category: "PROMO_CAMPAIGN",
          delivered: false,
          dispatchStatus: "PENDING",
          mode:
            process.env.RESEND_API_KEY?.trim() &&
            process.env.RESEND_TEST_TO_EMAIL?.trim()
              ? "LIVE_RESEND_API"
              : "SIMULATED_EMAIL",
          textPreview: emailJob.textPreview,
          approvalId: approval.id,
        };
        recordEmailDispatchToDraft(draft, pendingDispatch);

        approval.title = `${payload.campaignName} (${evaluation.items.length} SKU - Maks Diskon ${evaluation.maxProposedPct}%)`;
        approval.riskLevel = evaluation.riskLevel;
        approval.guardrailsTriggered = evaluation.guardrailsTriggered;
        approval.financialImpact.projectedRevenueRp =
          evaluation.projectedCashRecoveryRp;
        approval.status = wasEdited ? "EDITED_AND_APPROVED" : "APPROVED";
        approval.resolvedAt = now;
        approval.resolvedBy = draft.store.ownerName;
        approval.resolutionNote =
          input.resolutionNote?.trim().slice(0, 400) ||
          (wasEdited
            ? "Besaran diskon disesuaikan oleh pemilik toko lalu diaktifkan."
            : "Kampanye diskon disetujui dan disiarkan.");
        approval.dispatchStatus = "PENDING";
        approval.dispatchId = dispatchId;
        approval.idempotencyKey = idempotencyKey;
        approval.decisionFingerprint = fingerprint;
        approval.lastRequestId = input.requestId;

        appendAuditLogToDraft(draft, {
          actor: "HUMAN_OWNER",
          actorLabel: draft.store.ownerName,
          eventType: "PROMO_APPROVED_AND_EXECUTED",
          summary: `Mengaktifkan ${payload.campaignName} pada ${evaluation.items.length} SKU dead-stock (maks ${evaluation.maxProposedPct}%)`,
          details: `Pengiriman surel promo ke ${finalEmail}: PENDING.`,
          badge: "APPROVED",
        });

        return {
          alreadyProcessed: false,
          approval: structuredClone(approval),
          emailDispatch: structuredClone(pendingDispatch),
          emailJob,
        };
      },
    });
  } catch (err) {
    // On CAS conflict (e.g. two simultaneous clicks), re-read and return idempotent result
    // if the exact same approval & decision already succeeded!
    if (err instanceof StoreConflictError && err.code === "STATE_VERSION_CONFLICT") {
      const latest = await loadSessionSnapshot(sessionId);
      const apr = latest.db.pendingApprovals.find(
        (a) => a.id === input.approvalId
      );
      if (apr && apr.status !== "PENDING") {
        const expectedFp = buildDecisionFingerprint(apr, input);
        if (apr.decisionFingerprint === expectedFp) {
          const existingPo = apr.resultingPoId
            ? latest.db.purchaseOrders.find((p) => p.id === apr.resultingPoId)
            : undefined;
          const existingDispatch = apr.dispatchId
            ? latest.db.emailDispatches.find(
                (e) => e.dispatchId === apr.dispatchId
              )
            : undefined;
          return {
            approval: apr,
            createdPo: existingPo,
            emailDispatch: existingDispatch,
            alreadyProcessed: true,
            snapshot: latest,
          };
        }
        throw new StoreConflictError(
          "APPROVAL_ALREADY_RESOLVED",
          `Draf ${apr.id} telah diproses bersamaan dengan status ${apr.status}. Muat ulang data terbaru.`,
          latest.version
        );
      }
    }
    throw err;
  }

  // If already processed idempotently or REJECTED -> do NOT dispatch email!
  if (phase1.result.alreadyProcessed || !phase1.result.emailJob) {
    return {
      approval: phase1.result.approval,
      createdPo: phase1.result.createdPo,
      emailDispatch: phase1.result.emailDispatch,
      alreadyProcessed: phase1.result.alreadyProcessed,
      snapshot: phase1.snapshot,
    };
  }

  // Phase 2: Only the winning CAS committer sends the email and records dispatch result
  const phase2 = await executePhase2DispatchAndPersist(
    sessionId,
    phase1.result.approval.id,
    phase1.result.createdPo?.id,
    phase1.result.emailJob
  );

  return {
    approval: phase2.approval,
    createdPo: phase2.createdPo ?? phase1.result.createdPo,
    emailDispatch: phase2.dispatch,
    alreadyProcessed: false,
    snapshot: phase2.snapshot,
  };
}

/**
 * Retries ONLY the email dispatch for an already-approved PO/Alert/Promo whose email
 * previously FAILED or was UNKNOWN, without EVER debiting cash or adding stock twice.
 */
export async function retryApprovalEmailInSession(
  sessionId: string,
  input: RetryEmailInput
): Promise<{
  approval: PendingApproval;
  createdPo?: PurchaseOrder;
  emailDispatch: EmailDispatchRecord;
  snapshot: SessionSnapshot;
}> {
  if (!input.confirmed) {
    throw new ValidationError(
      "Kirim ulang surel memerlukan konfirmasi eksplisit pemilik toko (confirmed: true)."
    );
  }

  await enforceRateLimit(sessionId, "EMAIL");

  const phase1 = await commitSessionMutation<{
    approvalId: string;
    poId?: string;
    emailJob: SendResendEmailParams;
  }>({
    sessionId,
    expectedVersion: input.expectedVersion,
    mutate(draft, currentVersion) {
      const approval = draft.pendingApprovals.find(
        (a) => a.id === input.approvalId
      );
      if (!approval) {
        throw new ValidationError("Data persetujuan tidak ditemukan.");
      }
      if (
        approval.status !== "APPROVED" &&
        approval.status !== "EDITED_AND_APPROVED"
      ) {
        throw new StoreConflictError(
          "APPROVAL_NOT_APPROVED",
          "Hanya aksi yang sudah disetujui pemilik yang boleh dikirim ulang surelnya.",
          currentVersion
        );
      }

      const currentStatus = approval.dispatchStatus ?? "FAILED";
      if (
        currentStatus !== "FAILED" &&
        currentStatus !== "UNKNOWN"
      ) {
        throw new StoreConflictError(
          "EMAIL_RETRY_NOT_ALLOWED",
          `Status surel saat ini adalah ${currentStatus}; kirim ulang hanya diizinkan untuk status FAILED atau UNKNOWN.`,
          currentVersion
        );
      }

      const prevDispatch = approval.dispatchId
        ? draft.emailDispatches.find(
            (e) => e.dispatchId === approval.dispatchId
          )
        : undefined;

      const lastAttemptMs = prevDispatch?.attemptedAt
        ? new Date(prevDispatch.attemptedAt).getTime()
        : 0;
      const outside24hWindow =
        lastAttemptMs > 0 && Date.now() - lastAttemptMs > 24 * 60 * 60 * 1000;

      if (
        currentStatus === "UNKNOWN" &&
        outside24hWindow &&
        !input.acknowledgeUnknownOutside24h
      ) {
        throw new BusinessRuleError(
          "Percobaan pengiriman sebelumnya berstatus tidak pasti (UNKNOWN) dan telah melampaui jendela idempotensi 24 jam penyedia. Konfirmasikan ulang bila Anda telah memverifikasi surel belum diterima.",
          { requiresOutside24hConfirmation: true }
        );
      }

      const linkedPo = approval.resultingPoId
        ? draft.purchaseOrders.find((p) => p.id === approval.resultingPoId)
        : undefined;

      // Keep fixed Idempotency-Key within provider's 24h window for identical payload;
      // mint fresh dispatch/idempotency key only if failed cleanly or outside 24h with confirmation
      const useFreshKey = currentStatus === "FAILED" || outside24hWindow;
      const dispatchId = useFreshKey
        ? makeUniqueId("DSP")
        : approval.dispatchId || makeUniqueId("DSP");
      const idempotencyKey = useFreshKey
        ? `kasstok-retry-${dispatchId}-${sha256Short({
            approvalId: approval.id,
            payload: approval.payload,
          })}`
        : approval.idempotencyKey || `kasstok-retry-${dispatchId}`;

      const emailJob = buildEmailJobForApprovedRecord(
        draft,
        approval,
        linkedPo,
        dispatchId,
        idempotencyKey
      );

      const now = new Date().toISOString();
      approval.dispatchStatus = "PENDING";
      approval.dispatchId = dispatchId;
      approval.idempotencyKey = idempotencyKey;

      if (linkedPo) {
        linkedPo.dispatchStatus = "PENDING";
        linkedPo.dispatchId = dispatchId;
        linkedPo.status = "APPROVED_EMAIL_PENDING";
      }

      recordEmailDispatchToDraft(draft, {
        id: dispatchId,
        dispatchId,
        idempotencyKey,
        sentAt: now,
        attemptedAt: now,
        to: emailJob.to,
        subject: emailJob.subject,
        category: emailJob.category,
        delivered: false,
        dispatchStatus: "PENDING",
        mode:
          process.env.RESEND_API_KEY?.trim() &&
          process.env.RESEND_TEST_TO_EMAIL?.trim()
            ? "LIVE_RESEND_API"
            : "SIMULATED_EMAIL",
        textPreview: emailJob.textPreview,
        approvalId: approval.id,
        poId: linkedPo?.id,
      });

      appendAuditLogToDraft(draft, {
        actor: "HUMAN_OWNER",
        actorLabel: draft.store.ownerName,
        eventType: "EMAIL_RETRY_REQUESTED",
        summary: `Meminta kirim ulang surel saja untuk ${linkedPo ? linkedPo.poNumber : approval.id}`,
        details:
          "Tidak ada debit kas kedua atau penambahan stok ulang. Payload tetap identik.",
        badge: "GUARDED",
      });

      return {
        approvalId: approval.id,
        poId: linkedPo?.id,
        emailJob,
      };
    },
  });

  const phase2 = await executePhase2DispatchAndPersist(
    sessionId,
    phase1.result.approvalId,
    phase1.result.poId,
    phase1.result.emailJob
  );

  return {
    approval: phase2.approval,
    createdPo: phase2.createdPo,
    emailDispatch: phase2.dispatch,
    snapshot: phase2.snapshot,
  };
}
