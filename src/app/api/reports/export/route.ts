import { NextRequest, NextResponse } from "next/server";
import { loadSessionSnapshot } from "@/lib/db/store";
import {
  buildDailyRecapTemplateXlsx,
  buildExcelBuffer,
  buildWordDocxBuffer,
  OfficeExportPayload,
} from "@/lib/office-export";
import {
  attachSessionResponseHeaders,
  resolveSessionFromRequest,
} from "@/lib/session";
import {
  asBoundedString,
  asEnumValue,
  asIdString,
  formatJakartaDateTime,
  isPlainObject,
  jakartaDateSlug,
  readJsonBodyWithLimit,
  toSafeErrorPayload,
  ValidationError,
} from "@/lib/validation";
import { computeCashPolicy } from "@/lib/agent/policy";

export const dynamic = "force-dynamic";

const fmtRp = (v: number) => `Rp${Math.round(v).toLocaleString("id-ID")}`;

function validateCustomReportPayload(
  raw: unknown
): {
  id: string;
  reportType: string;
  title: string;
  subtitle: string;
  createdAt: string;
  summaryMetrics: Array<{ label: string; value: string; note?: string }>;
  columns: string[];
  rows: string[][];
  recommendations: string[];
} {
  if (!isPlainObject(raw)) {
    throw new ValidationError("Payload report tidak valid.");
  }
  const id = asIdString(raw.id, "report.id", true);
  const reportType = asBoundedString(raw.reportType, {
    field: "report.reportType",
    required: true,
    maxLen: 40,
  });
  const title = asBoundedString(raw.title, {
    field: "report.title",
    required: true,
    maxLen: 160,
  });
  const subtitle = asBoundedString(raw.subtitle, {
    field: "report.subtitle",
    required: false,
    maxLen: 300,
  });
  const createdAt =
    asBoundedString(raw.createdAt, {
      field: "report.createdAt",
      required: false,
      maxLen: 40,
    }) || new Date().toISOString();

  if (
    !Array.isArray(raw.columns) ||
    raw.columns.length === 0 ||
    raw.columns.length > 15
  ) {
    throw new ValidationError("Kolom laporan harus antara 1 sampai 15 kolom.");
  }
  const columns = raw.columns.map((c, idx) =>
    asBoundedString(c, { field: `report.columns[${idx}]`, required: true, maxLen: 80 })
  );

  if (!Array.isArray(raw.rows) || raw.rows.length > 500) {
    throw new ValidationError("Baris laporan maksimal 500 baris.");
  }
  const rows = raw.rows.map((r, rIdx) => {
    if (!Array.isArray(r) || r.length > 15) {
      throw new ValidationError(`Baris laporan ${rIdx + 1} tidak valid.`);
    }
    return r.map((cell) => String(cell ?? "").slice(0, 250));
  });

  const summaryMetrics = Array.isArray(raw.summaryMetrics)
    ? raw.summaryMetrics.slice(0, 10).map((m, idx) => {
        if (!isPlainObject(m)) {
          throw new ValidationError(`summaryMetrics[${idx}] tidak valid.`);
        }
        return {
          label: String(m.label ?? "").slice(0, 80),
          value: String(m.value ?? "").slice(0, 80),
          note: m.note !== undefined ? String(m.note).slice(0, 120) : undefined,
        };
      })
    : [];

  const recommendations = Array.isArray(raw.recommendations)
    ? raw.recommendations.slice(0, 20).map((r) => String(r ?? "").slice(0, 300))
    : [];

  return {
    id,
    reportType,
    title,
    subtitle,
    createdAt,
    summaryMetrics,
    columns,
    rows,
    recommendations,
  };
}

export async function POST(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const body = await readJsonBodyWithLimit(req, 256 * 1024);

    const format =
      asEnumValue(body.format, ["xlsx", "docx"] as const, "format", false) ??
      "xlsx";
    const source =
      asEnumValue(
        body.source,
        [
          "REPORT",
          "INVENTORY",
          "CASHFLOW",
          "ORDERS",
          "AUDIT",
          "TEMPLATE_RECAP",
        ] as const,
        "source",
        false
      ) ?? "REPORT";

    if (source === "TEMPLATE_RECAP") {
      const buf = await buildDailyRecapTemplateXlsx();
      const res = new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition":
            'attachment; filename="kasstok-template-rekap-harian.xlsx"',
        },
      });
      return attachSessionResponseHeaders(res, req, session);
    }

    const snapshot = await loadSessionSnapshot(session.sessionId);
    const db = snapshot.db;
    const cashPolicy = computeCashPolicy(db.store, db.guardrails);
    const nowIso = new Date().toISOString();
    const rawSlug = jakartaDateSlug();
    const dateSlug = `${rawSlug.slice(0, 4)}-${rawSlug.slice(4, 6)}-${rawSlug.slice(6, 8)}`;
    let payload: OfficeExportPayload;
    let fileBaseName = `kasstok-laporan-${dateSlug}`;

    if (source === "REPORT") {
      const requestedReportId =
        body.reportId !== undefined && body.reportId !== null
          ? asIdString(body.reportId, "reportId", true)
          : isPlainObject(body.report) && typeof body.report.id === "string"
            ? asIdString(body.report.id, "report.id", false)
            : "";

      // Verify reportId against THIS session's persisted reports first
      const sessionReport = requestedReportId
        ? db.generatedReports.find((r) => r.id === requestedReportId)
        : undefined;

      if (requestedReportId && !sessionReport && !body.report) {
        throw new ValidationError(
          `Laporan dengan ID "${requestedReportId}" tidak ditemukan pada sesi ini.`
        );
      }

      const resolvedReport = sessionReport
        ? sessionReport
        : body.report
          ? validateCustomReportPayload(body.report)
          : null;

      if (!resolvedReport) {
        throw new ValidationError(
          "Parameter reportId atau objek report wajib diisi untuk ekspor laporan."
        );
      }

      payload = {
        reportId: resolvedReport.id,
        title: resolvedReport.title,
        subtitle: resolvedReport.subtitle,
        createdAt: resolvedReport.createdAt,
        store: db.store,
        summaryMetrics: resolvedReport.summaryMetrics,
        columns: resolvedReport.columns,
        rows: resolvedReport.rows,
        recommendations: resolvedReport.recommendations,
      };
      fileBaseName = `kasstok-${resolvedReport.reportType
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")}-${dateSlug}`;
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
          "HPP Standar",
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
          `Terdapat ${urgentCount} SKU di bawah ambang ROP yang memerlukan rencana pengadaan sesuai ruang kas aman ${fmtRp(cashPolicy.spendableRoomRp)}.`,
          `Terdapat ${deadCount} SKU dead-stock yang dapat dicairkan melalui promo diskon dalam plafon ${cashPolicy.maxAutoDiscountPercent}% di atas HPP.`,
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
          { label: "Saldo Kas Aktif", value: fmtRp(cashPolicy.cashBalanceRp) },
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
          formatJakartaDateTime(t.timestamp),
          t.type === "IN" ? "KAS MASUK" : "KAS KELUAR",
          t.category,
          `${t.type === "IN" ? "+" : "-"}${fmtRp(t.amountRp)}`,
          t.description,
          t.referenceId || "-",
        ]),
        recommendations: [
          cashPolicy.reserveBreached
            ? `PERINGATAN: Saldo kas aktual berada di bawah cadangan aman ${fmtRp(cashPolicy.minSafeCashReserveRp)} sebesar ${fmtRp(cashPolicy.reserveDeficitRp)}.`
            : `Cadangan kas aman minimum saat ini ditetapkan sebesar ${fmtRp(cashPolicy.minSafeCashReserveRp)} (ruang belanja aman: ${fmtRp(cashPolicy.spendableRoomRp)}).`,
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
          { label: "Kode Pembeli Sintetis", value: `${uniqueBuyers} Kode` },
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
        recommendations: [
          "Asumsi demo: entri pesanan hasil rekap harian merepresentasikan baris kanal sintetis, bukan identitas pembeli unik nyata.",
        ],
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
          { label: "Saldo Kas Aktif", value: fmtRp(cashPolicy.cashBalanceRp) },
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
          formatJakartaDateTime(l.timestamp),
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
      const res = new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "Content-Disposition": `attachment; filename="${fileBaseName}.docx"`,
        },
      });
      return attachSessionResponseHeaders(res, req, session);
    }

    const buf = await buildExcelBuffer(payload);
    const res = new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${fileBaseName}.xlsx"`,
      },
    });
    return attachSessionResponseHeaders(res, req, session);
  } catch (err) {
    const mapped = toSafeErrorPayload(err);
    const res = NextResponse.json(mapped.body, {
      status: mapped.status,
      headers: mapped.headers,
    });
    return attachSessionResponseHeaders(res, req, session);
  }
}
