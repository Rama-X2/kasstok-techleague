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
import { UNIFIED_SAMPLE_DAILY_ROWS } from "@/lib/daily-recap";
import { formatJakartaDateTime, ValidationError } from "@/lib/validation";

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

const MAX_UPLOAD_ROWS = 500;
const MAX_UPLOAD_COLS = 10;
const MAX_CELL_CHARS = 250;
const MAX_XLSX_UNCOMPRESSED_BYTES = 15 * 1024 * 1024; // 15 MB zip-bomb ceiling
const MAX_XLSX_ENTRIES = 200;

function sanitizeSpreadsheetFormulaString(val: string): string {
  const s = String(val ?? "");
  const isPureNumber = /^-?\d+(?:\.\d+)?$/.test(s.trim());
  if (!isPureNumber && s.length > 0 && /^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

export async function buildExcelBuffer(
  payload: OfficeExportPayload
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "KasStok - Tim Malas Ngoding";
  wb.created = new Date(payload.createdAt);

  const ws = wb.addWorksheet("Data Laporan", {
    views: [{ state: "frozen", ySplit: 5 }],
  });

  const colCount = Math.max(2, payload.columns.length);

  ws.mergeCells(1, 1, 1, colCount);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = `KASSTOK - ${payload.title.toUpperCase()}`;
  titleCell.font = {
    name: "Calibri",
    size: 14,
    bold: true,
    color: { argb: "FFFFFFFF" },
  };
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
  subCell.font = {
    name: "Calibri",
    size: 10,
    italic: true,
    color: { argb: "FF334155" },
  };
  subCell.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFEFF6FF" },
  };
  subCell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  ws.getRow(2).height = 20;

  ws.mergeCells(3, 1, 3, colCount);
  const metaCell = ws.getCell(3, 1);
  metaCell.value = `ID Dokumen: ${payload.reportId} | Pemilik: ${payload.store.ownerName} | Dicetak: ${formatJakartaDateTime(payload.createdAt)} | Data Sintetis Demo`;
  metaCell.font = { name: "Calibri", size: 9.5, color: { argb: "FF64748B" } };
  metaCell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  ws.getRow(3).height = 18;

  ws.getRow(4).height = 8;

  const headerRow = ws.getRow(5);
  headerRow.height = 24;
  payload.columns.forEach((col, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = sanitizeSpreadsheetFormulaString(col);
    cell.font = {
      name: "Calibri",
      size: 10.5,
      bold: true,
      color: { argb: "FFFFFFFF" },
    };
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

  payload.rows.forEach((rowVals, rowIdx) => {
    const row = ws.getRow(6 + rowIdx);
    row.height = 20;
    const isEven = rowIdx % 2 === 1;
    rowVals.forEach((val, colIdx) => {
      const cell = row.getCell(colIdx + 1);
      cell.value = sanitizeSpreadsheetFormulaString(val);
      cell.font = { name: "Calibri", size: 10, color: { argb: "FF0F172A" } };
      if (isEven) {
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFF8FAFC" },
        };
      }
      cell.alignment = {
        vertical: "middle",
        horizontal: "left",
        wrapText: true,
      };
      cell.border = {
        top: { style: "thin", color: { argb: "FFE2E8F0" } },
        bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
        left: { style: "thin", color: { argb: "FFE2E8F0" } },
        right: { style: "thin", color: { argb: "FFE2E8F0" } },
      };
    });
  });

  payload.columns.forEach((col, colIdx) => {
    let maxLen = col.length + 4;
    for (const r of payload.rows) {
      const len = String(r[colIdx] ?? "").length + 3;
      if (len > maxLen) maxLen = len;
    }
    ws.getColumn(colIdx + 1).width = Math.min(44, Math.max(13, maxLen));
  });

  if (payload.summaryMetrics.length > 0 || payload.recommendations.length > 0) {
    const wsSummary = wb.addWorksheet("Ringkasan & Rekomendasi");
    wsSummary.mergeCells("A1:C1");
    const sTitle = wsSummary.getCell("A1");
    sTitle.value = `RINGKASAN EKSEKUTIF - ${payload.title}`;
    sTitle.font = {
      name: "Calibri",
      size: 13,
      bold: true,
      color: { argb: "FFFFFFFF" },
    };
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
      c.font = {
        name: "Calibri",
        size: 10.5,
        bold: true,
        color: { argb: "FFFFFFFF" },
      };
      c.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF0F172A" },
      };
      c.alignment = { vertical: "middle", horizontal: "left" };
    });

    payload.summaryMetrics.forEach((m, i) => {
      const r = wsSummary.getRow(4 + i);
      r.height = 20;
      r.getCell(1).value = sanitizeSpreadsheetFormulaString(m.label);
      r.getCell(1).font = {
        name: "Calibri",
        size: 10,
        bold: true,
        color: { argb: "FF334155" },
      };
      r.getCell(2).value = sanitizeSpreadsheetFormulaString(m.value);
      r.getCell(2).font = {
        name: "Calibri",
        size: 10.5,
        bold: true,
        color: { argb: "FF1D4ED8" },
      };
      r.getCell(3).value = sanitizeSpreadsheetFormulaString(m.note || "-");
      r.getCell(3).font = {
        name: "Calibri",
        size: 10,
        color: { argb: "FF475569" },
      };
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
      recHeader.font = {
        name: "Calibri",
        size: 11,
        bold: true,
        color: { argb: "FF1E40AF" },
      };
      recHeader.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFEFF6FF" },
      };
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
    c.font = {
      name: "Calibri",
      size: 11,
      bold: true,
      color: { argb: "FFFFFFFF" },
    };
    c.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF1D4ED8" },
    };
  });

  UNIFIED_SAMPLE_DAILY_ROWS.forEach((vals, idx) => {
    const r = ws.getRow(2 + idx);
    r.getCell(1).value = vals[0];
    r.getCell(2).value = vals[1];
    r.getCell(3).value = vals[2];
  });

  ws.getColumn(1).width = 20;
  ws.getColumn(2).width = 14;
  ws.getColumn(3).width = 42;

  const wsHelp = wb.addWorksheet("Petunjuk");
  wsHelp.getCell("A1").value =
    "Panduan Pengisian Template Rekap Penjualan & Biaya Harian KasStok";
  wsHelp.getCell("A1").font = {
    name: "Calibri",
    size: 12,
    bold: true,
    color: { argb: "FF1D4ED8" },
  };
  wsHelp.getCell("A3").value =
    "1. Isi kolom sku dengan kode SKU produk di gudang KasStok (misal FAS-Koko-L), qty_sold dengan jumlah terjual (bilangan bulat positif), dan channel dengan nama kanal.";
  wsHelp.getCell("A4").value =
    "2. Untuk mencatat biaya operasional (iklan, packing, ongkir), isi kolom sku dengan kata EXPENSE, kolom qty_sold dengan nominal Rupiah (misal 125000), dan kolom channel dengan keterangan.";
  wsHelp.getCell("A5").value =
    "3. Gunakan nilai statis (bukan rumus Excel) lalu unggah berkas .xlsx ini di menu Buku Kas & Rekap atau Agen AI KasStok.";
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
          text: `Toko: ${payload.store.storeName}  |  Pemilik: ${payload.store.ownerName}  |  ID: ${payload.reportId}  |  Dicetak: ${formatJakartaDateTime(payload.createdAt)}`,
          size: 18,
          color: "64748B",
          font: "Calibri",
        }),
      ],
    }),
  ];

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

/**
 * Inspects ZIP Central Directory of an uploaded XLSX BEFORE ExcelJS decompresses it.
 * Blocks disguised non-XLSX files, zip-bombs (>15MB uncompressed), and excessive entry counts.
 */
function verifyXlsxZipBounds(buffer: Buffer): void {
  if (
    buffer.length < 22 ||
    buffer[0] !== 0x50 ||
    buffer[1] !== 0x4b ||
    buffer[2] !== 0x03 ||
    buffer[3] !== 0x04
  ) {
    throw new ValidationError(
      "Isi berkas bukan arsip Microsoft Excel (.xlsx) yang valid."
    );
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from tail
  const minPos = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minPos; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new ValidationError(
      "Struktur arsip Excel (.xlsx) tidak lengkap atau rusak."
    );
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirSize = buffer.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries === 0 || totalEntries > MAX_XLSX_ENTRIES) {
    throw new ValidationError(
      `Jumlah entri berkas Excel (${totalEntries}) melebihi batas aman maksimal (${MAX_XLSX_ENTRIES}).`
    );
  }
  if (centralDirOffset + centralDirSize > buffer.length) {
    throw new ValidationError("Direktori arsip Excel (.xlsx) tidak valid.");
  }

  let cursor = centralDirOffset;
  let totalUncompressed = 0;
  let hasContentTypes = false;
  let hasXlPart = false;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > buffer.length) {
      throw new ValidationError("Entri arsip Excel (.xlsx) terpotong.");
    }
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new ValidationError("Header direktori Excel (.xlsx) tidak valid.");
    }
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_XLSX_UNCOMPRESSED_BYTES) {
      throw new ValidationError(
        `Ukuran terurai berkas Excel melebihi batas aman ${Math.round(
          MAX_XLSX_UNCOMPRESSED_BYTES / (1024 * 1024)
        )} MB.`
      );
    }

    const entryName = buffer
      .subarray(cursor + 46, cursor + 46 + nameLen)
      .toString("utf-8");
    if (entryName === "[Content_Types].xml") hasContentTypes = true;
    if (entryName.startsWith("xl/")) hasXlPart = true;

    cursor += 46 + nameLen + extraLen + commentLen;
  }

  if (!hasContentTypes || !hasXlPart) {
    throw new ValidationError(
      "Berkas ZIP yang diunggah bukan workbook Microsoft Excel (.xlsx) yang sah."
    );
  }
}

function isZipMagic(buffer: Buffer): boolean {
  return (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  );
}

function isLikelyBinaryContent(buffer: Buffer): boolean {
  const sampleLen = Math.min(buffer.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    const b = buffer[i];
    // Reject NUL bytes and non-whitespace ASCII control chars
    if (b === 0x00 || (b < 0x09 && b !== 0x00) || (b > 0x0d && b < 0x20)) {
      return true;
    }
  }
  return false;
}

function cellValueToStaticString(
  val: ExcelJS.CellValue,
  rowNumber: number,
  colNumber: number
): string {
  if (val === null || val === undefined) return "";
  if (
    typeof val === "string" ||
    typeof val === "number" ||
    typeof val === "boolean"
  ) {
    const s = String(val).trim();
    if (s.length > MAX_CELL_CHARS) {
      throw new ValidationError(
        `Sel baris ${rowNumber} kolom ${colNumber} melebihi batas ${MAX_CELL_CHARS} karakter.`
      );
    }
    return s;
  }
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === "object") {
    // NEVER trust cached formula results; reject formula cells explicitly
    if ("formula" in val || "sharedFormula" in val) {
      throw new ValidationError(
        `Sel baris ${rowNumber} kolom ${colNumber} berisi rumus Excel. Rumus tidak diizinkan; salin sebagai nilai statis terlebih dahulu.`
      );
    }
    if ("text" in val && typeof val.text === "string") {
      const s = val.text.trim();
      if (s.length > MAX_CELL_CHARS) {
        throw new ValidationError(
          `Sel baris ${rowNumber} kolom ${colNumber} melebihi batas ${MAX_CELL_CHARS} karakter.`
        );
      }
      return s;
    }
    if ("richText" in val && Array.isArray(val.richText)) {
      const s = val.richText
        .map((rt) => rt.text || "")
        .join("")
        .trim();
      if (s.length > MAX_CELL_CHARS) {
        throw new ValidationError(
          `Sel baris ${rowNumber} kolom ${colNumber} melebihi batas ${MAX_CELL_CHARS} karakter.`
        );
      }
      return s;
    }
  }
  return "";
}

function quoteCsvFieldForExport(val: string): string {
  if (/[",\r\n]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export async function parseUploadedSpreadsheetToCsv(
  buffer: Buffer,
  fileName: string
): Promise<{
  csvText: string;
  rowCount: number;
  sourceFormat: "xlsx" | "csv";
}> {
  if (!buffer || buffer.length === 0) {
    throw new ValidationError("Berkas yang diunggah kosong.");
  }

  const lower = fileName.toLowerCase();
  const hasZipSignature = isZipMagic(buffer);

  if (lower.endsWith(".xlsx") || hasZipSignature) {
    if (!lower.endsWith(".xlsx")) {
      throw new ValidationError(
        "Isi berkas terdeteksi sebagai arsip biner/ZIP, bukan berkas CSV teks biasa. Gunakan ekstensi .xlsx untuk Excel."
      );
    }
    verifyXlsxZipBounds(buffer);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const sheet = wb.worksheets[0];
    if (!sheet) {
      throw new ValidationError(
        "Berkas Excel (.xlsx) tidak memiliki lembar kerja (sheet) yang valid."
      );
    }

    if (sheet.columnCount > MAX_UPLOAD_COLS) {
      throw new ValidationError(
        `Jumlah kolom Excel (${sheet.columnCount}) melebihi batas maksimal ${MAX_UPLOAD_COLS} kolom.`
      );
    }

    const lines: string[] = [];
    let processedRows = 0;

    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      processedRows += 1;
      if (processedRows > MAX_UPLOAD_ROWS) {
        throw new ValidationError(
          `Jumlah baris Excel melebihi batas maksimal ${MAX_UPLOAD_ROWS} baris.`
        );
      }
      const colLimit = Math.min(MAX_UPLOAD_COLS, Math.max(3, row.cellCount));
      const cells: string[] = [];
      for (let col = 1; col <= colLimit; col++) {
        cells.push(
          cellValueToStaticString(row.getCell(col).value, rowNumber, col)
        );
      }
      while (cells.length > 0 && cells[cells.length - 1] === "") {
        cells.pop();
      }
      if (cells.length > 0) {
        lines.push(cells.slice(0, 3).map(quoteCsvFieldForExport).join(","));
      }
    });

    if (lines.length === 0) {
      throw new ValidationError(
        "Tidak ditemukan baris data valid pada berkas Excel (.xlsx). Pastikan kolom berisi sku, qty_sold, channel."
      );
    }

    return {
      csvText: lines.join("\n"),
      rowCount: lines.length,
      sourceFormat: "xlsx",
    };
  }

  // CSV / TXT branch: reject disguised binary content
  if (isLikelyBinaryContent(buffer)) {
    throw new ValidationError(
      "Format berkas tidak didukung (terdeteksi konten biner). Gunakan berkas teks CSV UTF-8 atau Microsoft Excel (.xlsx)."
    );
  }

  const text = buffer.toString("utf-8").replace(/^\uFEFF/, "").trim();
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new ValidationError("Isi berkas CSV kosong.");
  }
  if (lines.length > MAX_UPLOAD_ROWS) {
    throw new ValidationError(
      `Jumlah baris CSV (${lines.length}) melebihi batas maksimal ${MAX_UPLOAD_ROWS} baris.`
    );
  }
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].length > MAX_CELL_CHARS * 4) {
      throw new ValidationError(
        `Baris ${i + 1} pada berkas CSV terlalu panjang.`
      );
    }
  }

  return {
    csvText: lines.join("\n"),
    rowCount: lines.length,
    sourceFormat: "csv",
  };
}
