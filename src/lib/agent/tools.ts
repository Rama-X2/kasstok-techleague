import {
  addPendingApproval,
  appendAuditLog,
  finalizePurchaseOrderExecution,
  flushDatabaseToCloud,
  getDatabase,
  loadDatabase,
  recordEmailDispatch,
  recordGeneratedReport,
  saveDatabase,
} from "@/lib/db/store";
import {
  BusinessReportType,
  DiscountItemPlan,
  EmailDispatchRecord,
  GeneratedReport,
  LowStockAlertItem,
  PendingApproval,
  PurchaseOrder,
  PurchaseOrderItem,
} from "@/types/kasstok";
import { calculateDailyCsvRecap } from "@/lib/daily-recap";
import {
  buildLowStockAlertEmailHtml,
  buildPurchaseOrderEmailHtml,
  sendResendEmail,
} from "./email";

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
      "Membaca data inventori gudang UMKM dari basis data, termasuk stok saat ini, reorder point, laju penjualan harian, harga modal/jual, dan status kesehatan stok (CRITICAL_LOW, LOW, HEALTHY, DEAD_STOCK).",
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
      "Mengecek posisi saldo kas aktif toko, kas yang sedang dicadangkan, tagihan jatuh tempo, alamat email notifikasi, serta batas anggaran belanja aman sesuai Policy Guardrail.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function" as const,
    name: "compare_supplier_offers",
    description:
      "Membandingkan penawaran harga grosir, MOQ, waktu pengiriman (lead time), alamat email, dan skor keandalan antar pemasok B2B untuk daftar produk tertentu.",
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
      "Membaca dan memproses isi berkas CSV rekap pesanan marketplace harian (format baris: sku,qty_sold,channel) untuk mengevaluasi dampak penurunan stok dan mendeteksi SKU baru yang jatuh ke status kritis.",
    parameters: {
      type: "object",
      properties: {
        csv_content: {
          type: "string",
          description:
            "Isi teks mentah dari berkas CSV laporan penjualan harian yang diunggah pengguna.",
        },
      },
      required: ["csv_content"],
    },
  },
  {
    type: "function" as const,
    name: "simulate_restock_plan",
    description:
      "Menghitung simulasi alokasi pembelian restock paling optimal berdasarkan urgensi kehabisan stok, kecepatan penjualan, MOQ supplier, dan batas anggaran kas maksimal.",
    parameters: {
      type: "object",
      properties: {
        max_budget_rp: {
          type: "number",
          description:
            "Batas maksimal anggaran belanja restock dalam Rupiah (misal 3000000).",
        },
      },
      required: ["max_budget_rp"],
    },
  },
  {
    type: "function" as const,
    name: "create_and_send_po",
    description:
      "AKSI KRITIS: Membuat draf Purchase Order (PO) pengadaan stok dan mengirimkannya ke Email pemasok melalui Resend Email API. Wajib ditahan di gerbang Human-in-the-Loop (HITL).",
    parameters: {
      type: "object",
      properties: {
        supplier_id: {
          type: "string",
          description: "ID supplier tujuan (misal 'SUP-BDG-01' atau 'SUP-JKT-02').",
        },
        items: {
          type: "array",
          description: "Daftar item dan kuantitas yang dipesan ke supplier tersebut.",
          items: {
            type: "object",
            properties: {
              product_id: { type: "string", description: "ID produk (misal 'PRD-001')." },
              quantity: { type: "number", description: "Jumlah unit yang dipesan." },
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
      "AKSI KRITIS: Menyiapkan dan mengirim Email Peringatan Stok Menipis via Resend Email API berisi daftar SKU yang kritis, estimasi hari habis, dan saran pemasok ke email pemilik toko / tim gudang. Wajib melewati verifikasi Human-in-the-Loop.",
    parameters: {
      type: "object",
      properties: {
        recipient_email: {
          type: "string",
          description: "Alamat email tujuan (kosongkan untuk memakai email pemilik di guardrail).",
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
      "AKSI KRITIS: Menerapkan diskon cuci gudang untuk mencairkan produk dead-stock dan menyiarkan kampanye promo melalui Resend Email API. Wajib melewati evaluasi Human-in-the-Loop.",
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
                description: "Persentase diskon (1 sampai 60).",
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
      "Membaca data pesanan pembeli sintetis (Customer Orders) dari basis data: jumlah total order, jumlah pembeli unik (berapa orang yang sudah melakukan order), jumlah pembeli repeat order, total unit terjual, omzet, laba, rincian per kanal (Shopee, Tokopedia, TikTok Shop, Kasir Toko), dan daftar pesanan terbaru.",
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
      "Menyusun dokumen laporan bisnis resmi siap unduh dalam format PDF (cetak), Microsoft Excel (.xlsx), Microsoft Word (.docx), dan CSV berdasarkan data riil di basis data KasStok. Gunakan tool ini setiap kali pengguna meminta dokumen laporan penjualan/order, laporan stok barang, laporan pemesanan (PO), atau laporan ringkasan eksekutif dalam format PDF, Excel, Word, atau dokumen resmi.",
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
            "Jenis dokumen laporan: SALES_ORDERS (laporan penjualan & jumlah pembeli/order), INVENTORY_STOCK (laporan kondisi stok gudang, kritis & dead-stock), PROCUREMENT_PO (laporan pemesanan Purchase Order & email pemasok), atau EXECUTIVE_SUMMARY (ringkasan eksekutif gabungan kas, penjualan, stok, dan PO).",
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

export interface ToolExecutionOutcome {
  result: Record<string, unknown>;
  triggeredApproval?: PendingApproval;
  generatedReport?: GeneratedReport;
}

export function executeAgentTool(
  toolName: string,
  args: Record<string, unknown>
): ToolExecutionOutcome {
  const db = getDatabase();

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
        items: filtered.map((p) => ({
          id: p.id,
          sku: p.sku,
          name: p.name,
          category: p.category,
          currentStock: p.currentStock,
          reorderPoint: p.reorderPoint,
          optimalStock: p.optimalStock,
          dailySalesVelocity: p.dailySalesVelocity,
          estimatedDaysUntilStockout:
            p.dailySalesVelocity > 0
              ? Number((p.currentStock / p.dailySalesVelocity).toFixed(1))
              : 999,
          daysSinceLastSale: p.daysSinceLastSale,
          costPriceRp: p.costPriceRp,
          sellingPriceRp: p.sellingPriceRp,
          activeDiscountPercent: p.activeDiscountPercent,
          status: p.status,
        })),
      },
    };
  }

  if (toolName === "get_cashflow_summary") {
    const safeSpendableRp = Math.max(
      0,
      db.store.cashBalanceRp - db.guardrails.minSafeCashReserveRp
    );
    return {
      result: {
        storeName: db.store.storeName,
        cashBalanceRp: db.store.cashBalanceRp,
        reservedCashRp: db.store.reservedCashRp,
        pendingPayablesRp: db.store.pendingPayablesRp,
        alertRecipientEmail: db.guardrails.alertRecipientEmail,
        guardrailPolicies: {
          maxAutoSpendRp: db.guardrails.maxAutoSpendRp,
          minSafeCashReserveRp: db.guardrails.minSafeCashReserveRp,
          maxAutoDiscountPercent: db.guardrails.maxAutoDiscountPercent,
          requireApprovalForExternalWebhook:
            db.guardrails.requireApprovalForExternalWebhook,
        },
        recommendedMaxSafeSpendRp: safeSpendableRp,
      },
    };
  }

  if (toolName === "analyze_sales_csv_report") {
    const rawCsv = String(args.csv_content || "").trim();
    const recap = calculateDailyCsvRecap(rawCsv, db.products);

    return {
      result: {
        processedRowCount: recap.salesRows.length,
        totalUnitsSold: recap.totalUnitsSold,
        totalGrossSalesRp: recap.grossRevenueRp,
        totalCogsRp: recap.totalCogsRp,
        grossProfitRp: recap.grossProfitRp,
        grossMarginPercent: recap.grossMarginPercent,
        totalOperationalExpensesRp: recap.totalExpensesRp,
        netCashflowRp: recap.netCashflowRp,
        urgentProductIds: recap.urgentProductIds,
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
      const product = db.products.find((p) => p.id === pid);
      const supplierQuotes = db.suppliers
        .flatMap((sup) => {
          const offer = sup.offers.find((o) => o.productId === pid);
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
        .sort((a, b) => a.wholesalePriceRp - b.wholesalePriceRp);

      return {
        productId: pid,
        productName: product?.name ?? pid,
        currentStock: product?.currentStock ?? 0,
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
    const limit = Math.min(25, Math.max(1, Number(args.limit ?? 10)));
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
          emailDelivered: po.emailDelivered,
          emailMode: po.emailMode,
          approvedAt: po.approvedAt,
        })),
        recentEmailDispatches: db.emailDispatches.slice(0, 8).map((e) => ({
          id: e.id,
          to: e.to,
          subject: e.subject,
          category: e.category,
          delivered: e.delivered,
          mode: e.mode,
          sentAt: e.sentAt,
        })),
      },
    };
  }

  if (toolName === "get_customer_orders_summary") {
    const channelFilter = String(args.channel || "ALL");
    const limit = Math.min(25, Math.max(1, Number(args.limit ?? 10)));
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
          "Seluruh catatan pembeli menggunakan kode pelanggan sintetis anonim (CUST-XXX) tanpa identitas pribadi asli.",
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
    const customTitle = String(args.custom_title || "").trim();
    const fmtRp = (v: number) => `Rp${Math.round(v).toLocaleString("id-ID")}`;
    const nowIso = new Date().toISOString();
    const reportId = `RPT-${Date.now().toString().slice(-6)}-${Math.random()
      .toString(36)
      .slice(2, 5)
      .toUpperCase()}`;

    let report: GeneratedReport;

    if (reportType === "SALES_ORDERS") {
      const orders = db.customerOrders;
      const uniqueBuyers = new Set(orders.map((o) => o.customerCode)).size;
      const totalRevenue = orders.reduce((s, o) => s + o.totalAmountRp, 0);
      const totalProfit = orders.reduce((s, o) => s + o.profitRp, 0);
      const totalUnits = orders.reduce((s, o) => s + o.quantity, 0);
      const marginPct =
        totalRevenue > 0 ? Math.round((totalProfit / totalRevenue) * 100) : 0;

      report = {
        id: reportId,
        createdAt: nowIso,
        reportType,
        title: customTitle || "Laporan Penjualan & Pesanan Pembeli",
        subtitle: `Rekapitulasi transaksi order omnichannel ${db.store.storeName} (data sintetis terstruktur).`,
        summaryMetrics: [
          {
            label: "Total Pesanan",
            value: `${orders.length} Order`,
            note: `${totalUnits} unit terjual`,
          },
          {
            label: "Pembeli Unik",
            value: `${uniqueBuyers} Pembeli`,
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
            note: `Margin rata-rata ${marginPct}%`,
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
          `Tercatat ${uniqueBuyers} pembeli unik dengan total ${orders.length} pesanan senilai ${fmtRp(totalRevenue)}.`,
          "Pertahankan ketersediaan SKU fast-moving di Shopee, Tokopedia, dan TikTok Shop agar tingkat repeat order terus naik.",
          "Lakukan rekap CSV penjualan harian setiap malam pada menu Buku Kas agar data order dan stok selalu sinkron.",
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
        if (s === "CRITICAL_LOW") return "KRITIS (<2 hr)";
        if (s === "LOW") return "MENIPIS";
        if (s === "DEAD_STOCK") return "DEAD-STOCK";
        return "AMAN";
      };

      report = {
        id: reportId,
        createdAt: nowIso,
        reportType,
        title: customTitle || "Laporan Kondisi Stok Barang & Gudang",
        subtitle: `Audit menyeluruh seluruh SKU gudang ${db.store.storeName}, status Reorder Point, dan modal tertahan.`,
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
            note: "Valuasi harga modal",
          },
        ],
        columns: [
          "SKU",
          "Nama Produk",
          "Kategori",
          "Stok / ROP",
          "Laju Jual",
          "HPP Modal",
          "Harga Jual",
          "Status",
        ],
        rows: products.map((p) => [
          p.sku,
          p.name,
          p.category,
          `${p.currentStock} / min ${p.reorderPoint} ${p.unit}`,
          `${p.dailySalesVelocity}/hr`,
          fmtRp(p.costPriceRp),
          p.activeDiscountPercent > 0
            ? `${fmtRp(Math.round(p.sellingPriceRp * (1 - p.activeDiscountPercent / 100)))} (-${p.activeDiscountPercent}%)`
            : fmtRp(p.sellingPriceRp),
          statusText(p.status),
        ]),
        recommendations: [
          criticalCount + lowCount > 0
            ? `Segera proses pengadaan ulang untuk ${criticalCount} SKU kritis dan ${lowCount} SKU menipis agar tidak kehilangan omzet.`
            : "Seluruh stok fast-moving berada pada batas aman di atas Reorder Point.",
          deadCount > 0
            ? `Aktifkan kampanye diskon cuci gudang terukur untuk mencairkan modal tertahan ${fmtRp(deadCapitalRp)} pada ${deadCount} SKU dead-stock.`
            : "Tidak ada modal yang tertahan pada barang dead-stock.",
        ],
      };
    } else if (reportType === "PROCUREMENT_PO") {
      const pos = db.purchaseOrders;
      const totalPoValue = pos.reduce((s, po) => s + po.totalAmountRp, 0);
      const pendingCount = db.pendingApprovals.filter(
        (a) => a.status === "PENDING"
      ).length;
      const deliveredEmails = db.emailDispatches.filter(
        (e) => e.delivered
      ).length;

      report = {
        id: reportId,
        createdAt: nowIso,
        reportType,
        title: customTitle || "Laporan Pemesanan Stok (Purchase Order) & Pemasok",
        subtitle: `Riwayat pengadaan B2B, status pengiriman Email Resend, dan otorisasi HITL ${db.store.storeName}.`,
        summaryMetrics: [
          {
            label: "Total PO Disetujui",
            value: `${pos.length} PO`,
            note: "Terekam di sistem",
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
            label: "Email Resend Terkirim",
            value: `${deliveredEmails} / ${db.emailDispatches.length}`,
            note: "PO, Alert & Promo",
          },
        ],
        columns: [
          "Nomor PO",
          "Tanggal",
          "Pemasok",
          "Rincian Item",
          "Total Nilai",
          "Status PO",
          "Email Resend",
        ],
        rows:
          pos.length > 0
            ? pos.map((po) => [
                po.poNumber,
                new Date(po.approvedAt).toLocaleDateString("id-ID"),
                `${po.supplierName} (${po.supplierCity})`,
                po.items
                  .map((i) => `${i.sku} (${i.quantity}x)`)
                  .join(", "),
                fmtRp(po.totalAmountRp),
                po.status,
                po.emailDelivered ? `Terkirim (${po.emailMode})` : "Belum",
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
          `Saldo kas aktif saat ini ${fmtRp(db.store.cashBalanceRp)} dengan cadangan kas aman ${fmtRp(db.guardrails.minSafeCashReserveRp)} (anggaran belanja bebas: ${fmtRp(Math.max(0, db.store.cashBalanceRp - db.guardrails.minSafeCashReserveRp))}).`,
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
            value: fmtRp(db.store.cashBalanceRp),
            note: `Min aman ${fmtRp(db.guardrails.minSafeCashReserveRp)}`,
          },
          {
            label: "Pesanan & Pembeli",
            value: `${orders.length} Order / ${uniqueBuyers} Pembeli`,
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
        columns: ["Area Operasional", "Indikator Utama", "Nilai Saat Ini", "Keterangan"],
        rows: [
          [
            "Keuangan & Kas",
            "Saldo Kas Aktif",
            fmtRp(db.store.cashBalanceRp),
            `Anggaran bebas di atas cadangan: ${fmtRp(Math.max(0, db.store.cashBalanceRp - db.guardrails.minSafeCashReserveRp))}`,
          ],
          [
            "Arus Kas Buku Kas",
            "Masuk vs Keluar",
            `+${fmtRp(totalIn)} / -${fmtRp(totalOut)}`,
            `Arus bersih: ${fmtRp(totalIn - totalOut)} (${db.transactions.length} transaksi)`,
          ],
          [
            "Penjualan & Order",
            "Total Order & Pembeli Unik",
            `${orders.length} Order (${uniqueBuyers} Pembeli)`,
            `Total omzet order tercatat ${fmtRp(totalOrderRev)}`,
          ],
          [
            "Gudang & Inventori",
            "SKU Perlu Restock",
            `${urgentCount} SKU`,
            `${db.products.filter((p) => p.status === "CRITICAL_LOW").length} berstatus KRITIS (<2 hari habis)`,
          ],
          [
            "Gudang & Inventori",
            "Barang Dead-Stock",
            `${deadCount} SKU`,
            `Modal tertahan ${fmtRp(db.products.filter((p) => p.status === "DEAD_STOCK").reduce((s, p) => s + p.currentStock * p.costPriceRp, 0))}`,
          ],
          [
            "Pengadaan B2B",
            "Purchase Order & Email",
            `${db.purchaseOrders.length} PO / ${db.emailDispatches.length} Email`,
            `${db.pendingApprovals.filter((a) => a.status === "PENDING").length} antrean persetujuan HITL aktif`,
          ],
        ],
        recommendations: [
          `Fokus utama: amankan ${urgentCount} SKU menipis/kritis dengan tetap mempertahankan saldo kas di atas ${fmtRp(db.guardrails.minSafeCashReserveRp)}.`,
          `Cairkan ${deadCount} SKU dead-stock menggunakan promo cuci gudang agar modal kembali mengalir ke SKU terlaris.`,
          "Gunakan laporan per kategori (Laporan Penjualan, Laporan Stok, atau Laporan PO) untuk rincian baris penuh.",
        ],
      };
    }

    recordGeneratedReport(report);
    appendAuditLog({
      actor: "AI_AGENT",
      actorLabel: "KasStok Document Generator",
      eventType: "BUSINESS_REPORT_GENERATED",
      summary: `Menyusun dokumen resmi: ${report.title} (${report.rows.length} baris)`,
      details: `ID Laporan: ${report.id} | Jenis: ${report.reportType} | Format siap unduh: PDF & CSV`,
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
          "Dokumen laporan resmi siap unduh dalam format PDF, Microsoft Excel (.xlsx), Microsoft Word (.docx), dan CSV telah berhasil disusun dan langsung ditampilkan sebagai kartu dokumen di layar pengguna. Ringkas poin metrik utamanya secara singkat dan arahkan pengguna memilih tombol PDF, Excel (.xlsx), atau Word (.docx) pada kartu dokumen tersebut.",
      },
    };
  }

  if (toolName === "simulate_restock_plan") {
    const safeDefault = Math.max(
      1200000,
      db.store.cashBalanceRp - db.guardrails.minSafeCashReserveRp
    );
    const maxBudgetRp = Math.min(
      db.store.cashBalanceRp,
      typeof args.max_budget_rp === "number" && args.max_budget_rp > 0
        ? args.max_budget_rp
        : safeDefault
    );

    const urgentProducts = [...db.products]
      .filter((p) => p.status === "CRITICAL_LOW" || p.status === "LOW")
      .sort((a, b) => {
        const daysA =
          a.dailySalesVelocity > 0 ? a.currentStock / a.dailySalesVelocity : 99;
        const daysB =
          b.dailySalesVelocity > 0 ? b.currentStock / b.dailySalesVelocity : 99;
        return daysA - daysB;
      });

    let remainingBudgetRp = maxBudgetRp;
    const allocations: Array<{
      productId: string;
      productName: string;
      supplierId: string;
      supplierName: string;
      recommendedQty: number;
      unitPriceRp: number;
      subtotalRp: number;
      projectedProfitRp: number;
    }> = [];

    for (const prod of urgentProducts) {
      const candidates = db.suppliers
        .flatMap((s) => {
          const off = s.offers.find((o) => o.productId === prod.id);
          return off ? [{ supplier: s, offer: off }] : [];
        })
        .sort(
          (a, b) =>
            a.offer.wholesalePriceRp +
            a.supplier.leadTimeDays * 500 -
            (b.offer.wholesalePriceRp + b.supplier.leadTimeDays * 500)
        );

      if (candidates.length === 0) continue;
      const best = candidates[0];
      const desiredGap = Math.max(
        best.offer.moq,
        Math.min(prod.optimalStock - prod.currentStock, best.offer.moq * 2)
      );
      const maxAffordableQty = Math.floor(
        remainingBudgetRp / best.offer.wholesalePriceRp
      );
      if (maxAffordableQty < best.offer.moq) continue;

      const qty = Math.min(desiredGap, maxAffordableQty);
      const subtotalRp = qty * best.offer.wholesalePriceRp;
      remainingBudgetRp -= subtotalRp;

      allocations.push({
        productId: prod.id,
        productName: prod.name,
        supplierId: best.supplier.id,
        supplierName: best.supplier.name,
        recommendedQty: qty,
        unitPriceRp: best.offer.wholesalePriceRp,
        subtotalRp,
        projectedProfitRp:
          qty * (prod.sellingPriceRp - best.offer.wholesalePriceRp),
      });
    }

    const groupedBySupplier = Object.values(
      allocations.reduce<
        Record<
          string,
          {
            supplierId: string;
            supplierName: string;
            totalSupplierRp: number;
            items: typeof allocations;
          }
        >
      >((acc, item) => {
        if (!acc[item.supplierId]) {
          acc[item.supplierId] = {
            supplierId: item.supplierId,
            supplierName: item.supplierName,
            totalSupplierRp: 0,
            items: [],
          };
        }
        acc[item.supplierId].items.push(item);
        acc[item.supplierId].totalSupplierRp += item.subtotalRp;
        return acc;
      }, {})
    );

    return {
      result: {
        maxBudgetRp,
        allocatedRp: maxBudgetRp - remainingBudgetRp,
        remainingBudgetRp,
        cashAfterRestockRp:
          db.store.cashBalanceRp - (maxBudgetRp - remainingBudgetRp),
        groupedBySupplier,
      },
    };
  }

  if (toolName === "create_and_send_po") {
    const supplierId = String(args.supplier_id || "");
    const supplier =
      db.suppliers.find((s) => s.id === supplierId) ?? db.suppliers[0];
    const rawItems = Array.isArray(args.items)
      ? (args.items as Array<{ product_id?: string; quantity?: number }>)
      : [];
    const reasoning = String(
      args.reasoning ||
        "Pengadaan ulang stok kritis berdasarkan laju penjualan harian dan batas kas aman."
    );
    const notes = String(
      args.notes || "Mohon diproses segera dan konfirmasi resi kargo melalui balasan email ini."
    );

    const poItems: PurchaseOrderItem[] = [];
    let projectedRevenueRp = 0;

    for (const entry of rawItems) {
      const pid = String(entry.product_id || "");
      const product = db.products.find((p) => p.id === pid);
      if (!product) continue;
      const offer = supplier.offers.find((o) => o.productId === pid);
      const unitPriceRp = offer ? offer.wholesalePriceRp : product.costPriceRp;
      const minMoq = offer ? offer.moq : 5;
      const quantity = Math.max(
        minMoq,
        Math.round(Number(entry.quantity || minMoq))
      );
      const subtotalRp = quantity * unitPriceRp;

      poItems.push({
        productId: product.id,
        sku: product.sku,
        productName: product.name,
        quantity,
        unitPriceRp,
        subtotalRp,
      });
      projectedRevenueRp += quantity * product.sellingPriceRp;
    }

    if (poItems.length === 0) {
      return {
        result: {
          status: "VALIDATION_ERROR",
          message: "Tidak ada item produk valid untuk dibuatkan Purchase Order.",
        },
      };
    }

    const totalSpendRp = poItems.reduce((sum, i) => sum + i.subtotalRp, 0);
    const cashBeforeRp = db.store.cashBalanceRp;
    const cashAfterRp = cashBeforeRp - totalSpendRp;

    const guardrailsTriggered: string[] = [];
    if (totalSpendRp > db.guardrails.maxAutoSpendRp) {
      guardrailsTriggered.push(
        `Nominal PO (Rp${totalSpendRp.toLocaleString("id-ID")}) melampaui batas belanja otomatis (Rp${db.guardrails.maxAutoSpendRp.toLocaleString("id-ID")})`
      );
    }
    if (cashAfterRp < db.guardrails.minSafeCashReserveRp) {
      guardrailsTriggered.push(
        `Sisa kas pasca-transaksi (Rp${cashAfterRp.toLocaleString("id-ID")}) menyentuh di bawah Cadangan Kas Aman (Rp${db.guardrails.minSafeCashReserveRp.toLocaleString("id-ID")})`
      );
    }
    const targetSupplierEmail = supplier.email;

    if (db.guardrails.requireApprovalForExternalWebhook) {
      guardrailsTriggered.push(
        `Pengiriman Purchase Order eksternal ke Email Resend pemasok (${targetSupplierEmail}) wajib otorisasi manusia`
      );
    }
    if (guardrailsTriggered.length === 0) {
      guardrailsTriggered.push(
        "Checkpoint wajib otorisasi transaksi pengadaan stok UMKM"
      );
    }

    const riskLevel =
      cashAfterRp < db.guardrails.minSafeCashReserveRp
        ? "CRITICAL"
        : totalSpendRp > db.guardrails.maxAutoSpendRp
          ? "HIGH"
          : "MEDIUM";

    const pending = addPendingApproval({
      actionType: "CREATE_AND_SEND_PO",
      riskLevel,
      title: `Purchase Order ke ${supplier.name} (${poItems.length} SKU - Rp${totalSpendRp.toLocaleString("id-ID")})`,
      agentReasoning: reasoning,
      guardrailsTriggered,
      financialImpact: {
        totalSpendRp,
        cashBeforeRp,
        cashAfterRp,
        projectedRevenueRp,
      },
      payload: {
        kind: "CREATE_AND_SEND_PO",
        supplierId: supplier.id,
        supplierName: supplier.name,
        supplierCity: supplier.city,
        supplierEmail: supplier.email,
        leadTimeDays: supplier.leadTimeDays,
        items: poItems,
        notes,
      },
    });

    return {
      triggeredApproval: pending,
      result: {
        status: "PAUSED_AT_HUMAN_IN_THE_LOOP_GATE",
        approvalId: pending.id,
        riskLevel: pending.riskLevel,
        supplierName: supplier.name,
        supplierEmail: pending.payload.kind === "CREATE_AND_SEND_PO" ? pending.payload.supplierEmail : supplier.email,
        totalSpendRp,
        cashAfterRp,
        guardrailsTriggered,
        instructionToAgent:
          "Aksi pengadaan & pengiriman Email PO via Resend telah ditahan di Gerbang Persetujuan (HITL). Sampaikan rincian PO, dampak saldo kas, dan minta pemilik toko meninjau/menyetujui.",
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
        estimatedDaysLeft:
          p.dailySalesVelocity > 0
            ? Number((p.currentStock / p.dailySalesVelocity).toFixed(1))
            : 99,
        recommendedSupplier: sup?.name || db.suppliers[0]?.name || "Pemasok Utama",
      };
    });

    const recipientEmail =
      String(args.recipient_email || "").trim() ||
      db.guardrails.alertRecipientEmail;
    const subject =
      String(args.subject || "").trim() ||
      `[Peringatan Stok Menipis] ${alertItems.length} SKU Perlu Segera Restock - ${db.store.storeName}`;
    const bodyNote =
      String(args.body_note || "").trim() ||
      `Agen KasStok mendeteksi ${alertItems.length} produk yang stoknya sudah turun di bawah batas minimum (Reorder Point). Harap segera jadwalkan restock agar tidak terjadi kehabisan stok.`;

    const pending = addPendingApproval({
      actionType: "SEND_LOW_STOCK_EMAIL",
      riskLevel: "MEDIUM",
      title: `Kirim Email Peringatan Stok Menipis (${alertItems.length} SKU) via Resend`,
      agentReasoning:
        "Stok beberapa produk unggulan telah melewati ambang batas minimum. Mengirim ringkasan email peringatan ke pemilik/tim gudang agar tindakan restock tidak terlambat.",
      guardrailsTriggered: [
        `Pengiriman email eksternal melalui Resend Email API ke ${recipientEmail} memerlukan persetujuan manusia`,
      ],
      financialImpact: {
        totalSpendRp: 0,
        cashBeforeRp: db.store.cashBalanceRp,
        cashAfterRp: db.store.cashBalanceRp,
        projectedRevenueRp: 0,
      },
      payload: {
        kind: "SEND_LOW_STOCK_EMAIL",
        recipientEmail,
        subject,
        bodyNote,
        items: alertItems,
      },
    });

    return {
      triggeredApproval: pending,
      result: {
        status: "PAUSED_AT_HUMAN_IN_THE_LOOP_GATE",
        approvalId: pending.id,
        recipientEmail,
        itemCount: alertItems.length,
        instructionToAgent:
          "Draf Email Peringatan Stok Menipis via Resend telah ditahan di Gerbang Persetujuan. Arahkan pemilik toko untuk memeriksa alamat email tujuan dan menekan tombol Setujui & Kirim Email.",
      },
    };
  }

  if (toolName === "apply_deadstock_discount") {
    const campaignName = String(
      args.campaign_name || "Promo Cuci Gudang Pencairan Modal UMKM"
    );
    const broadcastMessage = String(
      args.broadcast_message ||
        "Flash Sale Cuci Gudang Toko Berkah Nusantara! Diskon spesial stok terbatas hari ini."
    );
    const reasoning = String(
      args.reasoning ||
        "Mencairkan modal kerja yang tertahan pada barang dead-stock (>45 hari tanpa penjualan) dengan tetap menjaga margin positif di atas HPP."
    );
    const rawItems = Array.isArray(args.items)
      ? (args.items as Array<{ product_id?: string; discount_percent?: number }>)
      : [];

    const plans: DiscountItemPlan[] = [];
    let projectedCashRecoveryRp = 0;

    for (const item of rawItems) {
      const prod = db.products.find(
        (p) => p.id === String(item.product_id || "")
      );
      if (!prod) continue;
      const pct = Math.min(
        60,
        Math.max(5, Math.round(Number(item.discount_percent || 20)))
      );
      const discountedPriceRp = Math.round(
        prod.sellingPriceRp * (1 - pct / 100)
      );
      const estimatedMarginPerUnitRp = discountedPriceRp - prod.costPriceRp;

      plans.push({
        productId: prod.id,
        sku: prod.sku,
        productName: prod.name,
        currentStock: prod.currentStock,
        costPriceRp: prod.costPriceRp,
        originalPriceRp: prod.sellingPriceRp,
        proposedDiscountPercent: pct,
        discountedPriceRp,
        estimatedMarginPerUnitRp,
      });
      projectedCashRecoveryRp += discountedPriceRp * prod.currentStock;
    }

    if (plans.length === 0) {
      return {
        result: {
          status: "VALIDATION_ERROR",
          message: "Tidak ada produk valid untuk kampanye diskon.",
        },
      };
    }

    const maxProposedPct = Math.max(
      ...plans.map((p) => p.proposedDiscountPercent)
    );
    const hasNegativeMargin = plans.some((p) => p.estimatedMarginPerUnitRp < 0);
    const guardrailsTriggered: string[] = [];

    if (maxProposedPct > db.guardrails.maxAutoDiscountPercent) {
      guardrailsTriggered.push(
        `Diskon tertinggi (${maxProposedPct}%) melebihi batas diskon otomatis (${db.guardrails.maxAutoDiscountPercent}%)`
      );
    }
    if (hasNegativeMargin) {
      guardrailsTriggered.push(
        "Terdapat SKU dengan harga jual diskon di bawah Harga Pokok Pembelian (potensi jual rugi)"
      );
    }
    if (db.guardrails.requireApprovalForExternalWebhook) {
      guardrailsTriggered.push(
        "Perubahan harga katalog & pengiriman siaran promo melalui Email Resend wajib otorisasi pemilik"
      );
    }
    if (guardrailsTriggered.length === 0) {
      guardrailsTriggered.push(
        "Perubahan harga jual katalog wajib verifikasi manusia"
      );
    }

    const pending = addPendingApproval({
      actionType: "APPLY_DEADSTOCK_DISCOUNT",
      riskLevel: hasNegativeMargin ? "CRITICAL" : "HIGH",
      title: `${campaignName} (${plans.length} SKU - Maks Diskon ${maxProposedPct}%)`,
      agentReasoning: reasoning,
      guardrailsTriggered,
      financialImpact: {
        totalSpendRp: 0,
        cashBeforeRp: db.store.cashBalanceRp,
        cashAfterRp: db.store.cashBalanceRp,
        projectedRevenueRp: projectedCashRecoveryRp,
      },
      payload: {
        kind: "APPLY_DEADSTOCK_DISCOUNT",
        campaignName,
        recipientEmail: db.guardrails.alertRecipientEmail,
        broadcastMessage,
        items: plans,
      },
    });

    return {
      triggeredApproval: pending,
      result: {
        status: "PAUSED_AT_HUMAN_IN_THE_LOOP_GATE",
        approvalId: pending.id,
        campaignName,
        maxProposedPct,
        projectedCashRecoveryRp,
        guardrailsTriggered,
        instructionToAgent:
          "Perubahan diskon katalog & email siaran promo ditahan di gerbang Human-in-the-Loop. Jelaskan estimasi pencairan modal kerja dan minta persetujuan pemilik toko.",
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

export interface ResolveApprovalInput {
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
}

export async function resolvePendingApproval(
  input: ResolveApprovalInput
): Promise<{
  approval: PendingApproval;
  createdPo?: PurchaseOrder;
  emailDispatch?: EmailDispatchRecord;
}> {
  await loadDatabase();
  const db = getDatabase();
  const approval = db.pendingApprovals.find((a) => a.id === input.approvalId);
  if (!approval) {
    throw new Error("Data persetujuan tidak ditemukan.");
  }
  if (approval.status !== "PENDING") {
    throw new Error("Aksi ini sudah diproses sebelumnya.");
  }

  const now = new Date().toISOString();

  if (input.decision === "REJECT") {
    approval.status = "REJECTED";
    approval.resolvedAt = now;
    approval.resolvedBy = db.store.ownerName;
    approval.resolutionNote =
      input.resolutionNote?.trim() ||
      "Ditolak oleh pemilik toko pada gerbang HITL.";
    saveDatabase(db);

    appendAuditLog({
      actor: "HUMAN_OWNER",
      actorLabel: db.store.ownerName,
      eventType: "HITL_ACTION_REJECTED",
      summary: `Menolak eksekusi: ${approval.title}`,
      details: `Catatan manusia: ${approval.resolutionNote}`,
      badge: "REJECTED",
    });

    await flushDatabaseToCloud();
    return { approval };
  }

  // 1. APPROVE PURCHASE ORDER -> Resend Email + Update Cash & Stock
  if (approval.payload.kind === "CREATE_AND_SEND_PO") {
    let wasEdited = false;
    const updatedItems: PurchaseOrderItem[] = approval.payload.items.map(
      (orig) => {
        const override = input.editedPoItems?.find(
          (e) => e.productId === orig.productId
        );
        if (
          override &&
          override.quantity > 0 &&
          override.quantity !== orig.quantity
        ) {
          wasEdited = true;
          const qty = Math.round(override.quantity);
          return {
            ...orig,
            quantity: qty,
            subtotalRp: qty * orig.unitPriceRp,
          };
        }
        return orig;
      }
    );

    const finalNotes =
      input.editedPoNotes !== undefined &&
      input.editedPoNotes.trim() !== approval.payload.notes
        ? ((wasEdited = true), input.editedPoNotes.trim())
        : approval.payload.notes;

    const finalEmail =
      input.editedRecipientEmail?.trim() &&
      input.editedRecipientEmail.trim() !== approval.payload.supplierEmail
        ? ((wasEdited = true), input.editedRecipientEmail.trim())
        : approval.payload.supplierEmail;

    const totalRp = updatedItems.reduce((acc, i) => acc + i.subtotalRp, 0);
    const liveCashBeforeRp = db.store.cashBalanceRp;

    if (totalRp > liveCashBeforeRp) {
      throw new Error(
        `Saldo kas aktif saat ini (Rp${liveCashBeforeRp.toLocaleString("id-ID")}) tidak mencukupi untuk total PO Rp${totalRp.toLocaleString("id-ID")}. Klik 'Ubah Angka' untuk mengurangi kuantitas pesanan.`
      );
    }

    const lines = updatedItems
      .map(
        (i, idx) =>
          `${idx + 1}. ${i.productName} (${i.sku}) - ${i.quantity} pcs x Rp${i.unitPriceRp.toLocaleString("id-ID")} = Rp${i.subtotalRp.toLocaleString("id-ID")}`
      )
      .join("\n");

    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const nextPoPreviewNumber = `PO-${datePart}-${String(
      db.purchaseOrders.length + 1
    ).padStart(3, "0")}`;

    const messageText = [
      `PURCHASE ORDER RESMI (${nextPoPreviewNumber}) - ${db.store.storeName}`,
      `Kepada: ${approval.payload.supplierName} (${approval.payload.supplierCity})`,
      `Email Pemasok: ${finalEmail}`,
      `----------------------------------------`,
      lines,
      `----------------------------------------`,
      `Total Nilai PO: Rp${totalRp.toLocaleString("id-ID")}`,
      `Estimasi Lead Time: ${approval.payload.leadTimeDays} hari`,
      `Catatan: ${finalNotes}`,
      `Otorisasi HITL: ${db.store.ownerName} (${wasEdited ? "Diedit & Disetujui" : "Disetujui"})`,
    ].join("\n");

    const emailDispatch = await sendResendEmail({
      to: finalEmail,
      subject: `[Purchase Order ${nextPoPreviewNumber}] Pesanan Restock dari ${db.store.storeName}`,
      html: buildPurchaseOrderEmailHtml({
        poNumber: nextPoPreviewNumber,
        storeName: db.store.storeName,
        ownerName: db.store.ownerName,
        supplierName: approval.payload.supplierName,
        totalAmountRp: totalRp,
        notes: finalNotes,
        items: updatedItems,
      }),
      textPreview: messageText,
      category: "PURCHASE_ORDER",
    });

    recordEmailDispatch(emailDispatch);

    approval.payload.items = updatedItems;
    approval.payload.notes = finalNotes;
    approval.payload.supplierEmail = finalEmail;
    approval.financialImpact.cashBeforeRp = liveCashBeforeRp;
    approval.financialImpact.totalSpendRp = totalRp;
    approval.financialImpact.cashAfterRp = Math.max(
      0,
      liveCashBeforeRp - totalRp
    );
    approval.status = wasEdited ? "EDITED_AND_APPROVED" : "APPROVED";
    approval.resolvedAt = now;
    approval.resolvedBy = db.store.ownerName;
    approval.resolutionNote =
      input.resolutionNote?.trim() ||
      (wasEdited
        ? "Parameter kuantitas/email disesuaikan manusia lalu disetujui."
        : "Disetujui penuh oleh pemilik toko.");

    const po = finalizePurchaseOrderExecution({
      approval,
      finalItems: updatedItems,
      finalNotes,
      finalSupplierEmail: finalEmail,
      emailDelivered: emailDispatch.delivered,
      emailMode: emailDispatch.mode,
      emailMessageText: messageText,
      wasEdited,
    });

    approval.resultingPoId = po.id;
    saveDatabase(db);

    appendAuditLog({
      actor: "HUMAN_OWNER",
      actorLabel: db.store.ownerName,
      eventType: wasEdited
        ? "PO_EDITED_AND_EXECUTED"
        : "PO_APPROVED_AND_EXECUTED",
      summary: `Mengeksekusi ${po.poNumber} ke ${po.supplierName} senilai Rp${totalRp.toLocaleString("id-ID")}`,
      details: `Email Resend (${emailDispatch.mode}) ke ${emailDispatch.to}: ${emailDispatch.delivered ? "Terkirim" : "Gagal"} | Sisa Kas: Rp${db.store.cashBalanceRp.toLocaleString("id-ID")}`,
      badge: "APPROVED",
    });

    await flushDatabaseToCloud();
    return { approval, createdPo: po, emailDispatch };
  }

  // 2. APPROVE LOW-STOCK ALERT EMAIL VIA RESEND
  if (approval.payload.kind === "SEND_LOW_STOCK_EMAIL") {
    let wasEdited = false;
    const payload = approval.payload;
    const finalEmail =
      input.editedRecipientEmail?.trim() &&
      input.editedRecipientEmail.trim() !== payload.recipientEmail
        ? ((wasEdited = true), input.editedRecipientEmail.trim())
        : payload.recipientEmail;
    const finalSubject =
      input.editedAlertSubject?.trim() &&
      input.editedAlertSubject.trim() !== payload.subject
        ? ((wasEdited = true), input.editedAlertSubject.trim())
        : payload.subject;
    const finalBody =
      input.editedAlertBody?.trim() &&
      input.editedAlertBody.trim() !== payload.bodyNote
        ? ((wasEdited = true), input.editedAlertBody.trim())
        : payload.bodyNote;

    const textPreview = [
      finalSubject,
      finalBody,
      `----------------------------------------`,
      ...payload.items.map(
        (i) =>
          `• ${i.productName} (${i.sku}): Sisa ${i.currentStock} / min ${i.reorderPoint} (Est. habis ${i.estimatedDaysLeft} hr) - Pemasok: ${i.recommendedSupplier}`
      ),
    ].join("\n");

    const emailDispatch = await sendResendEmail({
      to: finalEmail,
      subject: finalSubject,
      html: buildLowStockAlertEmailHtml({
        storeName: db.store.storeName,
        subject: finalSubject,
        bodyNote: finalBody,
        items: payload.items,
      }),
      textPreview,
      category: "LOW_STOCK_ALERT",
    });

    recordEmailDispatch(emailDispatch);

    payload.recipientEmail = finalEmail;
    payload.subject = finalSubject;
    payload.bodyNote = finalBody;
    approval.status = wasEdited ? "EDITED_AND_APPROVED" : "APPROVED";
    approval.resolvedAt = now;
    approval.resolvedBy = db.store.ownerName;
    approval.resolutionNote =
      input.resolutionNote?.trim() || "Email peringatan stok menipis disetujui.";

    saveDatabase(db);
    appendAuditLog({
      actor: "HUMAN_OWNER",
      actorLabel: db.store.ownerName,
      eventType: "LOW_STOCK_EMAIL_SENT",
      summary: `Mengirim Email Peringatan Stok Menipis (${payload.items.length} SKU) ke ${emailDispatch.to}`,
      details: `Resend API (${emailDispatch.mode}): ${emailDispatch.delivered ? "Terkirim" : emailDispatch.errorDetail || "Gagal"}`,
      badge: "APPROVED",
    });

    await flushDatabaseToCloud();
    return { approval, emailDispatch };
  }

  // 3. APPROVE DEAD-STOCK DISCOUNT CAMPAIGN -> Catalog Update + Resend Email
  let wasEdited = false;
  const payload = approval.payload;
  const updatedPlans = payload.items.map((orig) => {
    const override = input.editedDiscounts?.find(
      (d) => d.productId === orig.productId
    );
    if (
      override &&
      override.discountPercent >= 0 &&
      override.discountPercent <= 70 &&
      override.discountPercent !== orig.proposedDiscountPercent
    ) {
      wasEdited = true;
      const pct = Math.round(override.discountPercent);
      const discountedPriceRp = Math.round(
        orig.originalPriceRp * (1 - pct / 100)
      );
      return {
        ...orig,
        proposedDiscountPercent: pct,
        discountedPriceRp,
        estimatedMarginPerUnitRp: discountedPriceRp - orig.costPriceRp,
      };
    }
    return orig;
  });

  const finalBroadcast =
    input.editedBroadcastMessage !== undefined &&
    input.editedBroadcastMessage.trim() !== payload.broadcastMessage
      ? ((wasEdited = true), input.editedBroadcastMessage.trim())
      : payload.broadcastMessage;

  const finalEmail =
    input.editedRecipientEmail?.trim() ||
    payload.recipientEmail ||
    db.guardrails.alertRecipientEmail;

  for (const plan of updatedPlans) {
    const prod = db.products.find((p) => p.id === plan.productId);
    if (prod) {
      prod.activeDiscountPercent = plan.proposedDiscountPercent;
    }
  }

  const promoText = [
    `KAMPANYE PROMO AKTIF - ${payload.campaignName}`,
    finalBroadcast,
    `----------------------------------------`,
    ...updatedPlans.map(
      (p) =>
        `• ${p.productName}: Diskon ${p.proposedDiscountPercent}% (Rp${p.originalPriceRp.toLocaleString("id-ID")} -> Rp${p.discountedPriceRp.toLocaleString("id-ID")})`
    ),
    `----------------------------------------`,
    `Disetujui oleh: ${db.store.ownerName}`,
  ].join("\n");

  const promoHtml = `
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:620px;margin:0 auto;border:1px solid #e4e4e7;border-radius:10px;overflow:hidden;">
      <div style="background:#1E3A8A;color:#fff;padding:20px 24px;">
        <div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#fde68a;font-weight:700;">Kampanye Cuci Gudang &bull; ${db.store.storeName}</div>
        <h2 style="margin:6px 0 0;font-size:19px;">${payload.campaignName}</h2>
      </div>
      <div style="padding:20px 24px;color:#18181b;font-size:13px;">
        <p style="margin:0 0 14px;">${finalBroadcast}</p>
        <ul style="padding-left:18px;line-height:1.7;">
          ${updatedPlans
            .map(
              (p) =>
                `<li><strong>${p.productName}</strong> - Diskon <strong>${p.proposedDiscountPercent}%</strong> (<s>Rp${p.originalPriceRp.toLocaleString("id-ID")}</s> &rarr; <strong style="color:#1e3a8a;">Rp${p.discountedPriceRp.toLocaleString("id-ID")}</strong>)</li>`
            )
            .join("")}
        </ul>
      </div>
    </div>`;

  const emailDispatch = await sendResendEmail({
    to: finalEmail,
    subject: `[Promo Aktif] ${payload.campaignName} - ${db.store.storeName}`,
    html: promoHtml,
    textPreview: promoText,
    category: "PROMO_CAMPAIGN",
  });

  recordEmailDispatch(emailDispatch);

  payload.items = updatedPlans;
  payload.broadcastMessage = finalBroadcast;
  payload.recipientEmail = finalEmail;
  approval.status = wasEdited ? "EDITED_AND_APPROVED" : "APPROVED";
  approval.resolvedAt = now;
  approval.resolvedBy = db.store.ownerName;
  approval.resolutionNote =
    input.resolutionNote?.trim() ||
    (wasEdited
      ? "Besaran diskon disesuaikan oleh pemilik toko lalu diaktifkan."
      : "Kampanye diskon disetujui dan disiarkan.");

  saveDatabase(db);

  appendAuditLog({
    actor: "HUMAN_OWNER",
    actorLabel: db.store.ownerName,
    eventType: "PROMO_APPROVED_AND_BROADCASTED",
    summary: `Mengaktifkan ${payload.campaignName} pada ${updatedPlans.length} SKU dead-stock`,
    details: `Email Resend (${emailDispatch.mode}) ke ${emailDispatch.to}: ${emailDispatch.delivered ? "Terkirim" : "Gagal"}`,
    badge: "APPROVED",
  });

  await flushDatabaseToCloud();
  return { approval, emailDispatch };
}
