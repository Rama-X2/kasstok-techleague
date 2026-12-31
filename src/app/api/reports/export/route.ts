import { NextRequest, NextResponse } from "next/server";
import { loadDatabase } from "@/lib/db/store";
import {
  buildDailyRecapTemplateXlsx,
  buildExcelBuffer,
  buildWordDocxBuffer,
  OfficeExportPayload,
} from "@/lib/office-export";
import { GeneratedReport } from "@/types/kasstok";

export const dynamic = "force-dynamic";

const fmtRp = (v: number) => `Rp${Math.round(v).toLocaleString("id-ID")}`;

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      format?: "xlsx" | "docx";
      source?:
        | "REPORT"
        | "INVENTORY"
        | "CASHFLOW"
        | "ORDERS"
        | "AUDIT"
        | "TEMPLATE_RECAP";
      report?: GeneratedReport;
    };

    const format = body.format === "docx" ? "docx" : "xlsx";
    const source = body.source || "REPORT";

    if (source === "TEMPLATE_RECAP") {
      const buf = await buildDailyRecapTemplateXlsx();
      return new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition":
            'attachment; filename="kasstok-template-rekap-harian.xlsx"',
        },
      });
    }

    const db = await loadDatabase();
    const nowIso = new Date().toISOString();
    const dateSlug = nowIso.slice(0, 10);
    let payload: OfficeExportPayload;
    let fileBaseName = `kasstok-laporan-${dateSlug}`;

    if (source === "REPORT" && body.report) {
      payload = {
        reportId: body.report.id,
        title: body.report.title,
        subtitle: body.report.subtitle,
        createdAt: body.report.createdAt,
        store: db.store,
        summaryMetrics: body.report.summaryMetrics,
        columns: body.report.columns,
        rows: body.report.rows,
        recommendations: body.report.recommendations,
      };
      fileBaseName = `kasstok-${body.report.reportType.toLowerCase().replace(/_/g, "-")}-${dateSlug}`;
    } else if (source === "INVENTORY") {
      const urgentCount = db.products.filter(
        (p) => p.status === "CRITICAL_LOW" || p.status === "LOW"
      ).length;
      const deadCount = db.products.filter(
        (p) => p.status === "DEAD_STOCK"
      ).length;
      const totalAsset = db.products.reduce(
        (s, p) => s + p.currentStock * p.costPriceRp,
        0
      );

      payload = {
        reportId: `INV-${dateSlug}`,
        title: "Data Inventori Gudang & Katalog SKU",
        subtitle: `Ekspor lengkap seluruh SKU gudang ${db.store.storeName}.`,
        createdAt: nowIso,
        store: db.store,
        summaryMetrics: [
          { label: "Total SKU", value: `${db.products.length} SKU` },
          { label: "Perlu Restock", value: `${urgentCount} SKU` },
          { label: "Dead-Stock", value: `${deadCount} SKU` },
          { label: "Nilai Aset HPP", value: fmtRp(totalAsset) },
        ],
        columns: [
          "SKU",
          "Nama Produk",
          "Kategori",
          "Stok",
          "Min ROP",
          "Laju Jual",
          "HPP Modal",
          "Harga Jual",
          "Diskon",
          "Status",
        ],
        rows: db.products.map((p) => [
          p.sku,
          p.name,
          p.category,
          `${p.currentStock} ${p.unit}`,
          `${p.reorderPoint} ${p.unit}`,
          `${p.dailySalesVelocity}/hr`,
          fmtRp(p.costPriceRp),
          fmtRp(p.sellingPriceRp),
          p.activeDiscountPercent > 0 ? `${p.activeDiscountPercent}%` : "-",
          p.status,
        ]),
        recommendations: [
          `Terdapat ${urgentCount} SKU yang memerlukan pengadaan ulang agar tidak kehabisan stok.`,
          `Terdapat ${deadCount} SKU dead-stock yang dapat dicairkan melalui promo diskon di atas HPP.`,
        ],
      };
      fileBaseName = `kasstok-inventori-gudang-${dateSlug}`;
    } else if (source === "CASHFLOW") {
      const totalIn = db.transactions
        .filter((t) => t.type === "IN")
        .reduce((s, t) => s + t.amountRp, 0);
      const totalOut = db.transactions
        .filter((t) => t.type === "OUT")
        .reduce((s, t) => s + t.amountRp, 0);

      payload = {
        reportId: `KAS-${dateSlug}`,
        title: "Laporan Buku Kas Harian (In & Out)",
        subtitle: `Riwayat lengkap mutasi kas masuk dan kas keluar ${db.store.storeName}.`,
        createdAt: nowIso,
        store: db.store,
        summaryMetrics: [
          { label: "Saldo Kas Aktif", value: fmtRp(db.store.cashBalanceRp) },
          { label: "Total Kas Masuk", value: `+${fmtRp(totalIn)}` },
          { label: "Total Kas Keluar", value: `-${fmtRp(totalOut)}` },
          { label: "Arus Kas Bersih", value: fmtRp(totalIn - totalOut) },
        ],
        columns: [
          "ID",
          "Waktu",
          "Jenis",
          "Kategori",
          "Nominal",
          "Keterangan",
          "Referensi",
        ],
        rows: db.transactions.map((t) => [
          t.id,
          new Date(t.timestamp).toLocaleString("id-ID"),
          t.type === "IN" ? "KAS MASUK" : "KAS KELUAR",
          t.category,
          `${t.type === "IN" ? "+" : "-"}${fmtRp(t.amountRp)}`,
          t.description,
          t.referenceId || "-",
        ]),
        recommendations: [
          `Cadangan kas aman minimum saat ini ditetapkan sebesar ${fmtRp(db.guardrails.minSafeCashReserveRp)}.`,
        ],
      };
      fileBaseName = `kasstok-buku-kas-${dateSlug}`;
    } else if (source === "ORDERS") {
      const uniqueBuyers = new Set(
        db.customerOrders.map((o) => o.customerCode)
      ).size;
      const totalRev = db.customerOrders.reduce(
        (s, o) => s + o.totalAmountRp,
        0
      );
      payload = {
        reportId: `ORD-${dateSlug}`,
        title: "Daftar Pesanan Pembeli Omnichannel",
        subtitle: `Rekap pesanan pembeli sintetis ${db.store.storeName}.`,
        createdAt: nowIso,
        store: db.store,
        summaryMetrics: [
          { label: "Total Order", value: `${db.customerOrders.length} Order` },
          { label: "Pembeli Unik", value: `${uniqueBuyers} Pembeli` },
          { label: "Total Omzet", value: fmtRp(totalRev) },
          {
            label: "Total Unit",
            value: `${db.customerOrders.reduce((s, o) => s + o.quantity, 0)} unit`,
          },
        ],
        columns: [
          "No. Order",
          "Kode Pembeli",
          "Kanal",
          "Produk & SKU",
          "Qty",
          "Total",
          "Status",
        ],
        rows: db.customerOrders.map((o) => [
          o.orderNumber,
          `${o.customerCode} (${o.customerLabel})`,
          o.channel,
          `${o.productName} [${o.sku}]`,
          `${o.quantity}`,
          fmtRp(o.totalAmountRp),
          o.status,
        ]),
        recommendations: [],
      };
      fileBaseName = `kasstok-pesanan-pembeli-${dateSlug}`;
    } else {
      payload = {
        reportId: `AUD-${dateSlug}`,
        title: "Jejak Audit Kolaborasi (Immutable Audit Log)",
        subtitle: `Catatan seluruh keputusan manusia, aksi agen AI, dan guardrail ${db.store.storeName}.`,
        createdAt: nowIso,
        store: db.store,
        summaryMetrics: [
          { label: "Total Log Audit", value: `${db.auditLogs.length} Entri` },
          {
            label: "Aksi Disetujui",
            value: `${db.auditLogs.filter((l) => l.badge === "APPROVED").length}`,
          },
          {
            label: "Ditahan Guardrail",
            value: `${db.auditLogs.filter((l) => l.badge === "GUARDED").length}`,
          },
          { label: "Saldo Kas Aktif", value: fmtRp(db.store.cashBalanceRp) },
        ],
        columns: [
          "Waktu",
          "Aktor",
          "Nama Aktor",
          "Status",
          "Ringkasan",
          "Detail",
        ],
        rows: db.auditLogs.map((l) => [
          new Date(l.timestamp).toLocaleString("id-ID"),
          l.actor,
          l.actorLabel,
          l.badge,
          l.summary,
          l.details,
        ]),
        recommendations: [],
      };
      fileBaseName = `kasstok-audit-log-${dateSlug}`;
    }

    if (format === "docx") {
      const buf = await buildWordDocxBuffer(payload);
      return new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "Content-Disposition": `attachment; filename="${fileBaseName}.docx"`,
        },
      });
    }

    const buf = await buildExcelBuffer(payload);
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${fileBaseName}.xlsx"`,
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal mengekspor dokumen Office (.xlsx / .docx).",
      },
      { status: 400 }
    );
  }
}
