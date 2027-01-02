import { GeneratedReport, StoreProfile } from "@/types/kasstok";
import {
  escapeCsvCell,
  escapeHtml,
  formatJakartaDateTime,
  jakartaDateSlug,
} from "@/lib/validation";

function formatJakartaDateHyphen(dateInput?: string | Date): string {
  const slug = jakartaDateSlug(
    dateInput ? new Date(dateInput) : new Date()
  );
  return `${slug.slice(0, 4)}-${slug.slice(4, 6)}-${slug.slice(6, 8)}`;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function downloadBusinessReportCsv(report: GeneratedReport): void {
  const headerLines = [
    [report.title],
    [report.subtitle],
    [`Dibuat: ${formatJakartaDateTime(report.createdAt)}`],
    [],
    report.columns,
    ...report.rows,
  ];
  const csv = headerLines
    .map((row) => row.map((cell) => escapeCsvCell(cell)).join(","))
    .join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const slug = report.reportType.toLowerCase().replace(/_/g, "-");
  triggerBlobDownload(
    blob,
    `kasstok-laporan-${slug}-${formatJakartaDateHyphen(report.createdAt)}.csv`
  );
}

export async function downloadBusinessReportOffice(
  report: GeneratedReport,
  format: "xlsx" | "docx"
): Promise<void> {
  const res = await fetch("/api/reports/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      format,
      source: "REPORT",
      reportId: report.id,
      report,
    }),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(
      (errData as { error?: string }).error ||
        `Gagal mengunduh file ${format.toUpperCase()}.`
    );
  }
  const blob = await res.blob();
  const slug = report.reportType.toLowerCase().replace(/_/g, "-");
  const datePart = formatJakartaDateHyphen(report.createdAt);
  triggerBlobDownload(blob, `kasstok-laporan-${slug}-${datePart}.${format}`);
}

export async function downloadTableOffice(
  source: "INVENTORY" | "CASHFLOW" | "ORDERS" | "AUDIT" | "TEMPLATE_RECAP",
  format: "xlsx" | "docx" = "xlsx"
): Promise<void> {
  const res = await fetch("/api/reports/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ format, source }),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(
      (errData as { error?: string }).error ||
        `Gagal mengekspor ${format.toUpperCase()}.`
    );
  }
  const blob = await res.blob();
  const datePart = formatJakartaDateHyphen();
  const nameMap: Record<typeof source, string> = {
    INVENTORY: `kasstok-inventori-gudang-${datePart}.${format}`,
    CASHFLOW: `kasstok-buku-kas-${datePart}.${format}`,
    ORDERS: `kasstok-pesanan-pembeli-${datePart}.${format}`,
    AUDIT: `kasstok-audit-log-${datePart}.${format}`,
    TEMPLATE_RECAP: "kasstok-template-rekap-harian.xlsx",
  };
  triggerBlobDownload(blob, nameMap[source]);
}

export async function parseSpreadsheetFile(file: File): Promise<{
  csvText: string;
  fileName: string;
  rowCount: number;
  sourceFormat: "xlsx" | "csv";
}> {
  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch("/api/parse-spreadsheet", {
    method: "POST",
    body: fd,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || "Gagal membaca berkas Excel / CSV.");
  }
  return data;
}

export function openPrintableBusinessReport(
  report: GeneratedReport,
  store: StoreProfile
): { opened: boolean; reason?: string } {
  if (typeof window === "undefined") {
    return { opened: false, reason: "Pratinjau cetak hanya tersedia di peramban." };
  }
  const win = window.open("", "_blank", "width=960,height=780");
  if (!win) {
    return {
      opened: false,
      reason:
        "Pop-up pratinjau cetak diblokir oleh peramban. Izinkan pop-up untuk situs ini lalu klik Coba Buka Pratinjau Cetak Lagi.",
    };
  }

  const metricsHtml = report.summaryMetrics
    .map(
      (m) => `
      <div class="kpi">
        <div class="kpi-label">${escapeHtml(m.label)}</div>
        <div class="kpi-value">${escapeHtml(m.value)}</div>
        ${m.note ? `<div class="kpi-note">${escapeHtml(m.note)}</div>` : ""}
      </div>`
    )
    .join("");

  const headerCells = report.columns
    .map((c) => `<th>${escapeHtml(c)}</th>`)
    .join("");

  const bodyRows = report.rows
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`
    )
    .join("");

  const recHtml =
    report.recommendations.length > 0
      ? `
      <div class="rec-box">
        <div class="rec-title">RINGKASAN & REKOMENDASI OPERASIONAL</div>
        <ul>
          ${report.recommendations.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}
        </ul>
      </div>`
      : "";

  const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(report.title)} - KasStok</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #0F172A;
      max-width: 860px;
      margin: 24px auto;
      padding: 0 20px 32px;
      line-height: 1.5;
    }
    .toolbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: #F1F5F9;
      border: 1px solid #CBD5E1;
      border-radius: 10px;
      padding: 10px 14px;
      margin-bottom: 20px;
    }
    .print-btn {
      background: #2563EB;
      color: #FFFFFF;
      border: none;
      padding: 8px 16px;
      border-radius: 8px;
      font-weight: 700;
      font-size: 13px;
      cursor: pointer;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      border-bottom: 2px solid #0F172A;
      padding-bottom: 14px;
      margin-bottom: 18px;
    }
    .badge {
      display: inline-block;
      background: #EFF6FF;
      color: #1D4ED8;
      border: 1px solid #BFDBFE;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    h1 { font-size: 20px; margin: 8px 0 4px; color: #0F172A; }
    .sub { font-size: 12.5px; color: #475569; }
    .meta { text-align: right; font-size: 12px; color: #475569; }
    .meta strong { color: #0F172A; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
      margin-bottom: 18px;
    }
    .kpi {
      border: 1px solid #CBD5E1;
      border-radius: 10px;
      padding: 10px 12px;
      background: #F8FAFC;
    }
    .kpi-label {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      color: #64748B;
      letter-spacing: 0.03em;
    }
    .kpi-value {
      font-size: 15px;
      font-weight: 800;
      color: #0F172A;
      margin-top: 3px;
    }
    .kpi-note { font-size: 10.5px; color: #475569; margin-top: 2px; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11.5px;
      margin-top: 6px;
    }
    th {
      background: #0F172A;
      color: #FFFFFF;
      text-align: left;
      padding: 8px 9px;
      font-size: 10.5px;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    td {
      border-bottom: 1px solid #E2E8F0;
      padding: 7px 9px;
      color: #1E293B;
      vertical-align: top;
    }
    tr:nth-child(even) td { background: #F8FAFC; }
    .rec-box {
      margin-top: 18px;
      border: 1px solid #BFDBFE;
      background: #EFF6FF;
      border-radius: 10px;
      padding: 12px 16px;
      break-inside: avoid;
    }
    .rec-title {
      font-size: 11px;
      font-weight: 800;
      color: #1E40AF;
      letter-spacing: 0.04em;
      margin-bottom: 6px;
    }
    .rec-box ul { margin: 0; padding-left: 18px; font-size: 12px; color: #1E293B; }
    .rec-box li { margin: 4px 0; }
    .footer {
      margin-top: 26px;
      padding-top: 10px;
      border-top: 1px solid #CBD5E1;
      display: flex;
      justify-content: space-between;
      font-size: 11px;
      color: #64748B;
    }
    @media print {
      .toolbar { display: none !important; }
      body { margin: 0; padding: 0; max-width: 100%; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <span style="font-size:12px;font-weight:600;color:#334155;">Dokumen Laporan Resmi Siap Cetak / Simpan PDF (ID: ${escapeHtml(report.id)})</span>
    <button class="print-btn" onclick="window.print()">Cetak / Simpan sebagai PDF</button>
  </div>

  <div class="header">
    <div>
      <div class="badge">Dokumen Laporan Operasional - KasStok</div>
      <h1>${escapeHtml(report.title)}</h1>
      <div class="sub">${escapeHtml(report.subtitle)}</div>
    </div>
    <div class="meta">
      <div><strong>KasStok</strong></div>
      <div>${escapeHtml(store.storeName)}</div>
      <div>Dicetak: ${formatJakartaDateTime(report.createdAt)}</div>
      <div>Pemilik: ${escapeHtml(store.ownerName)}</div>
    </div>
  </div>

  <div class="kpi-grid">${metricsHtml}</div>

  <table>
    <thead><tr>${headerCells}</tr></thead>
    <tbody>${bodyRows}</tbody>
  </table>

  ${recHtml}

  <div class="footer">
    <div>KasStok Operations - Data Sintetis Demo Tech League 2026</div>
    <div>ID Laporan: <strong>${escapeHtml(report.id)}</strong></div>
  </div>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
  return { opened: true };
}
