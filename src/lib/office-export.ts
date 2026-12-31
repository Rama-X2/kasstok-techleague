import ExcelJS from "exceljs";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { StoreProfile } from "@/types/kasstok";

export interface OfficeExportPayload {
  reportId: string;
  title: string;
  subtitle: string;
  createdAt: string;
  store: StoreProfile;
  summaryMetrics: Array<{ label: string; value: string; note?: string }>;
  columns: string[];
  rows: string[][];
  recommendations: string[];
}

export async function buildExcelBuffer(
  payload: OfficeExportPayload
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "KasStok - Tim Malas Ngoding";
  wb.created = new Date(payload.createdAt);

  // Sheet 1: Primary Data Table
  const ws = wb.addWorksheet("Data Laporan", {
    views: [{ state: "frozen", ySplit: 5 }],
  });

  const colCount = Math.max(2, payload.columns.length);

  ws.mergeCells(1, 1, 1, colCount);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = `KASSTOK - ${payload.title.toUpperCase()}`;
  titleCell.font = { name: "Calibri", size: 14, bold: true, color: { argb: "FFFFFFFF" } };
  titleCell.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF1D4ED8" },
  };
  titleCell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  ws.getRow(1).height = 28;

  ws.mergeCells(2, 1, 2, colCount);
  const subCell = ws.getCell(2, 1);
  subCell.value = `${payload.store.storeName} | ${payload.subtitle}`;
  subCell.font = { name: "Calibri", size: 10, italic: true, color: { argb: "FF334155" } };
  subCell.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFEFF6FF" },
  };
  subCell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  ws.getRow(2).height = 20;

  ws.mergeCells(3, 1, 3, colCount);
  const metaCell = ws.getCell(3, 1);
  metaCell.value = `ID Dokumen: ${payload.reportId} | Pemilik: ${payload.store.ownerName} | Dicetak: ${new Date(payload.createdAt).toLocaleString("id-ID")} | Data Sintetis Demo`;
  metaCell.font = { name: "Calibri", size: 9.5, color: { argb: "FF64748B" } };
  metaCell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  ws.getRow(3).height = 18;

  ws.getRow(4).height = 8;

  // Header Row (Row 5)
  const headerRow = ws.getRow(5);
  headerRow.height = 24;
  payload.columns.forEach((col, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = col;
    cell.font = { name: "Calibri", size: 10.5, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF0F172A" },
    };
    cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    cell.border = {
      top: { style: "thin", color: { argb: "FF0F172A" } },
      bottom: { style: "thin", color: { argb: "FF0F172A" } },
      left: { style: "thin", color: { argb: "FF334155" } },
      right: { style: "thin", color: { argb: "FF334155" } },
    };
  });

  // Data Rows
  payload.rows.forEach((rowVals, rowIdx) => {
    const row = ws.getRow(6 + rowIdx);
    row.height = 20;
    const isEven = rowIdx % 2 === 1;
    rowVals.forEach((val, colIdx) => {
      const cell = row.getCell(colIdx + 1);
      cell.value = val;
      cell.font = { name: "Calibri", size: 10, color: { argb: "FF0F172A" } };
      if (isEven) {
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFF8FAFC" },
        };
      }
      cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
      cell.border = {
        top: { style: "thin", color: { argb: "FFE2E8F0" } },
        bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
        left: { style: "thin", color: { argb: "FFE2E8F0" } },
        right: { style: "thin", color: { argb: "FFE2E8F0" } },
      };
    });
  });

  // Auto-size columns cleanly
  payload.columns.forEach((col, colIdx) => {
    let maxLen = col.length + 4;
    for (const r of payload.rows) {
      const len = String(r[colIdx] ?? "").length + 3;
      if (len > maxLen) maxLen = len;
    }
    ws.getColumn(colIdx + 1).width = Math.min(44, Math.max(13, maxLen));
  });

  // Sheet 2: KPI Summary & Recommendations (if provided)
  if (payload.summaryMetrics.length > 0 || payload.recommendations.length > 0) {
    const wsSummary = wb.addWorksheet("Ringkasan & Rekomendasi");
    wsSummary.mergeCells("A1:C1");
    const sTitle = wsSummary.getCell("A1");
    sTitle.value = `RINGKASAN EKSEKUTIF - ${payload.title}`;
    sTitle.font = { name: "Calibri", size: 13, bold: true, color: { argb: "FFFFFFFF" } };
    sTitle.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF1D4ED8" },
    };
    sTitle.alignment = { vertical: "middle", indent: 1 };
    wsSummary.getRow(1).height = 26;

    const hdr = wsSummary.getRow(3);
    hdr.height = 22;
    ["Indikator Utama", "Nilai", "Keterangan"].forEach((label, idx) => {
      const c = hdr.getCell(idx + 1);
      c.value = label;
      c.font = { name: "Calibri", size: 10.5, bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F172A" } };
      c.alignment = { vertical: "middle", horizontal: "left" };
    });

    payload.summaryMetrics.forEach((m, i) => {
      const r = wsSummary.getRow(4 + i);
      r.height = 20;
      r.getCell(1).value = m.label;
      r.getCell(1).font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF334155" } };
      r.getCell(2).value = m.value;
      r.getCell(2).font = { name: "Calibri", size: 10.5, bold: true, color: { argb: "FF1D4ED8" } };
      r.getCell(3).value = m.note || "-";
      r.getCell(3).font = { name: "Calibri", size: 10, color: { argb: "FF475569" } };
      [1, 2, 3].forEach((ci) => {
        r.getCell(ci).border = {
          top: { style: "thin", color: { argb: "FFE2E8F0" } },
          bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
          left: { style: "thin", color: { argb: "FFE2E8F0" } },
          right: { style: "thin", color: { argb: "FFE2E8F0" } },
        };
      });
    });

    if (payload.recommendations.length > 0) {
      const startRec = 6 + payload.summaryMetrics.length;
      wsSummary.mergeCells(startRec, 1, startRec, 3);
      const recHeader = wsSummary.getCell(startRec, 1);
      recHeader.value = "REKOMENDASI OPERASIONAL";
      recHeader.font = { name: "Calibri", size: 11, bold: true, color: { argb: "FF1E40AF" } };
      recHeader.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF6FF" } };
      wsSummary.getRow(startRec).height = 22;

      payload.recommendations.forEach((rec, i) => {
        const rowNum = startRec + 1 + i;
        wsSummary.mergeCells(rowNum, 1, rowNum, 3);
        const rc = wsSummary.getCell(rowNum, 1);
        rc.value = `${i + 1}. ${rec}`;
        rc.font = { name: "Calibri", size: 10, color: { argb: "FF1E293B" } };
        rc.alignment = { vertical: "middle", wrapText: true };
        wsSummary.getRow(rowNum).height = 24;
      });
    }

    wsSummary.getColumn(1).width = 28;
    wsSummary.getColumn(2).width = 24;
    wsSummary.getColumn(3).width = 44;
  }

  const arr = await wb.xlsx.writeBuffer();
  return Buffer.from(arr);
}

export async function buildDailyRecapTemplateXlsx(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "KasStok";

  const ws = wb.addWorksheet("Rekap Harian");
  const header = ws.getRow(1);
  header.height = 22;
  ["sku", "qty_sold", "channel"].forEach((col, i) => {
    const c = header.getCell(i + 1);
    c.value = col;
    c.font = { name: "Calibri", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D4ED8" } };
  });

  const sampleRows: Array<[string, number, string]> = [
    ["FAS-Koko-L", 3, "Shopee Mall UMKM"],
    ["FAS-Pash-Htm", 7, "TikTok Shop"],
    ["HOM-LunchBox-3S", 5, "Tokopedia"],
    ["ELK-GaN-33W", 4, "Shopee Mall UMKM"],
    ["EXPENSE", 125000, "Biaya iklan Shopee Ads & packing harian"],
  ];

  sampleRows.forEach((vals, idx) => {
    const r = ws.getRow(2 + idx);
    r.getCell(1).value = vals[0];
    r.getCell(2).value = vals[1];
    r.getCell(3).value = vals[2];
  });

  ws.getColumn(1).width = 20;
  ws.getColumn(2).width = 14;
  ws.getColumn(3).width = 42;

  const wsHelp = wb.addWorksheet("Petunjuk");
  wsHelp.getCell("A1").value = "Panduan Pengisian Template Rekap Penjualan & Biaya Harian KasStok";
  wsHelp.getCell("A1").font = { name: "Calibri", size: 12, bold: true, color: { argb: "FF1D4ED8" } };
  wsHelp.getCell("A3").value = "1. Isi kolom sku dengan kode SKU produk di gudang KasStok (misal FAS-Koko-L), qty_sold dengan jumlah terjual, dan channel dengan nama kanal.";
  wsHelp.getCell("A4").value = "2. Untuk mencatat biaya operasional (iklan, packing, ongkir), isi kolom sku dengan kata EXPENSE, kolom qty_sold dengan nominal Rupiah (misal 125000), dan kolom channel dengan keterangan.";
  wsHelp.getCell("A5").value = "3. Simpan berkas .xlsx ini lalu unggah langsung di menu Buku Kas & Rekap atau Agen AI KasStok.";
  wsHelp.getColumn(1).width = 96;

  const arr = await wb.xlsx.writeBuffer();
  return Buffer.from(arr);
}

export async function buildWordDocxBuffer(
  payload: OfficeExportPayload
): Promise<Buffer> {
  const thinBorder = {
    style: BorderStyle.SINGLE,
    size: 4,
    color: "CBD5E1",
  };
  const cellBorders = {
    top: thinBorder,
    bottom: thinBorder,
    left: thinBorder,
    right: thinBorder,
  };

  const children: Array<Paragraph | Table> = [
    new Paragraph({
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: "KASSTOK - DOKUMEN LAPORAN OPERASIONAL UMKM",
          bold: true,
          size: 18,
          color: "1D4ED8",
          font: "Calibri",
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 80 },
      children: [
        new TextRun({
          text: payload.title,
          bold: true,
          size: 32,
          color: "0F172A",
          font: "Calibri",
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: payload.subtitle,
          size: 20,
          color: "475569",
          font: "Calibri",
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 220 },
      border: {
        bottom: { style: BorderStyle.SINGLE, size: 12, color: "0F172A" },
      },
      children: [
        new TextRun({
          text: `Toko: ${payload.store.storeName}  |  Pemilik: ${payload.store.ownerName}  |  ID: ${payload.reportId}  |  Dicetak: ${new Date(payload.createdAt).toLocaleString("id-ID")}`,
          size: 18,
          color: "64748B",
          font: "Calibri",
        }),
      ],
    }),
  ];

  // Summary KPI Table
  if (payload.summaryMetrics.length > 0) {
    children.push(
      new Paragraph({
        spacing: { before: 80, after: 100 },
        children: [
          new TextRun({
            text: "RINGKASAN INDIKATOR UTAMA (KPI)",
            bold: true,
            size: 22,
            color: "1E40AF",
            font: "Calibri",
          }),
        ],
      })
    );

    const kpiColWidth = Math.floor(100 / payload.summaryMetrics.length);
    const kpiTable = new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: payload.summaryMetrics.map(
            (m) =>
              new TableCell({
                width: { size: kpiColWidth, type: WidthType.PERCENTAGE },
                borders: cellBorders,
                shading: {
                  type: ShadingType.CLEAR,
                  fill: "EFF6FF",
                },
                margins: { top: 100, bottom: 100, left: 120, right: 120 },
                children: [
                  new Paragraph({
                    spacing: { after: 40 },
                    children: [
                      new TextRun({
                        text: m.label.toUpperCase(),
                        bold: true,
                        size: 16,
                        color: "475569",
                        font: "Calibri",
                      }),
                    ],
                  }),
                  new Paragraph({
                    spacing: { after: 20 },
                    children: [
                      new TextRun({
                        text: m.value,
                        bold: true,
                        size: 24,
                        color: "0F172A",
                        font: "Calibri",
                      }),
                    ],
                  }),
                  ...(m.note
                    ? [
                        new Paragraph({
                          children: [
                            new TextRun({
                              text: m.note,
                              size: 16,
                              color: "64748B",
                              font: "Calibri",
                            }),
                          ],
                        }),
                      ]
                    : []),
                ],
              })
          ),
        }),
      ],
    });
    children.push(kpiTable);
  }

  // Main Data Table
  children.push(
    new Paragraph({
      spacing: { before: 240, after: 100 },
      children: [
        new TextRun({
          text: `RINCIAN DATA (${payload.rows.length} BARIS)`,
          bold: true,
          size: 22,
          color: "1E40AF",
          font: "Calibri",
        }),
      ],
    })
  );

  const dataHeaderRow = new TableRow({
    tableHeader: true,
    children: payload.columns.map(
      (col) =>
        new TableCell({
          borders: cellBorders,
          shading: { type: ShadingType.CLEAR, fill: "0F172A" },
          margins: { top: 90, bottom: 90, left: 90, right: 90 },
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: col.toUpperCase(),
                  bold: true,
                  size: 17,
                  color: "FFFFFF",
                  font: "Calibri",
                }),
              ],
            }),
          ],
        })
    ),
  });

  const dataBodyRows = payload.rows.map(
    (row, idx) =>
      new TableRow({
        children: row.map(
          (val) =>
            new TableCell({
              borders: cellBorders,
              shading:
                idx % 2 === 1
                  ? { type: ShadingType.CLEAR, fill: "F8FAFC" }
                  : undefined,
              margins: { top: 75, bottom: 75, left: 90, right: 90 },
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: String(val ?? "-"),
                      size: 18,
                      color: "1E293B",
                      font: "Calibri",
                    }),
                  ],
                }),
              ],
            })
        ),
      })
  );

  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [dataHeaderRow, ...dataBodyRows],
    })
  );

  // Recommendations Section
  if (payload.recommendations.length > 0) {
    children.push(
      new Paragraph({
        spacing: { before: 240, after: 80 },
        children: [
          new TextRun({
            text: "RINGKASAN & REKOMENDASI OPERASIONAL",
            bold: true,
            size: 22,
            color: "1E40AF",
            font: "Calibri",
          }),
        ],
      })
    );

    payload.recommendations.forEach((rec, i) => {
      children.push(
        new Paragraph({
          spacing: { after: 60 },
          children: [
            new TextRun({
              text: `${i + 1}. `,
              bold: true,
              size: 19,
              color: "1D4ED8",
              font: "Calibri",
            }),
            new TextRun({
              text: rec,
              size: 19,
              color: "1E293B",
              font: "Calibri",
            }),
          ],
        })
      );
    });
  }

  // Footer note
  children.push(
    new Paragraph({
      spacing: { before: 300 },
      alignment: AlignmentType.RIGHT,
      border: {
        top: { style: BorderStyle.SINGLE, size: 6, color: "CBD5E1" },
      },
      children: [
        new TextRun({
          text: `KasStok Operations - Data Sintetis Demo Tech League 2026 | ID: ${payload.reportId}`,
          size: 16,
          italics: true,
          color: "64748B",
          font: "Calibri",
        }),
      ],
    })
  );

  const doc = new Document({
    creator: "KasStok - Tim Malas Ngoding",
    title: payload.title,
    sections: [
      {
        properties: {
          page: {
            margin: { top: 900, right: 900, bottom: 900, left: 900 },
          },
        },
        children,
      },
    ],
  });

  const buf = await Packer.toBuffer(doc);
  return Buffer.from(buf);
}

function cellValueToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
    return String(val).trim();
  }
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === "object") {
    if ("result" in val && val.result !== undefined && val.result !== null) {
      return String(val.result).trim();
    }
    if ("text" in val && typeof val.text === "string") {
      return val.text.trim();
    }
    if ("richText" in val && Array.isArray(val.richText)) {
      return val.richText.map((rt) => rt.text || "").join("").trim();
    }
  }
  return "";
}

export async function parseUploadedSpreadsheetToCsv(
  buffer: Buffer,
  fileName: string
): Promise<{
  csvText: string;
  rowCount: number;
  sourceFormat: "xlsx" | "csv";
}> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".xlsx")) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const sheet = wb.worksheets[0];
    if (!sheet) {
      throw new Error("Berkas Excel (.xlsx) tidak memiliki lembar kerja (sheet) yang valid.");
    }

    const lines: string[] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = [];
      for (let col = 1; col <= Math.max(3, row.cellCount); col++) {
        cells.push(cellValueToString(row.getCell(col).value));
      }
      while (cells.length > 0 && cells[cells.length - 1] === "") {
        cells.pop();
      }
      if (cells.length >= 2) {
        // Strip commas inside individual text descriptions so simple comma CSV parser reads cleanly
        const cleaned = cells.slice(0, 3).map((c, idx) =>
          idx === 1 ? c.replace(/[^\d.-]/g, "") || c : c.replace(/,/g, " ")
        );
        lines.push(cleaned.join(","));
      }
    });

    if (lines.length === 0) {
      throw new Error(
        "Tidak ditemukan baris data valid pada berkas Excel (.xlsx). Pastikan kolom berisi sku, qty_sold, channel."
      );
    }

    return {
      csvText: lines.join("\n"),
      rowCount: lines.length,
      sourceFormat: "xlsx",
    };
  }

  const text = buffer.toString("utf-8").replace(/^\uFEFF/, "").trim();
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    throw new Error("Isi berkas CSV kosong.");
  }

  return {
    csvText: lines.join("\n"),
    rowCount: lines.length,
    sourceFormat: "csv",
  };
}
