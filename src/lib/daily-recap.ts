import { Product } from "@/types/kasstok";
import {
  computeUnitEconomics,
  validateActivePromoForProduct,
} from "@/lib/agent/policy";

export const UNIFIED_SAMPLE_DAILY_ROWS: Array<[string, number, string]> = [
  ["FAS-Koko-L", 3, "Shopee Mall UMKM"],
  ["FAS-Pash-Htm", 5, "TikTok Shop"],
  ["HOM-LunchBox-3S", 5, "Tokopedia"],
  ["ELK-GaN-33W", 4, "Shopee Mall UMKM"],
  ["EXPENSE", 125000, "Biaya iklan Shopee Ads & packing harian"],
];

export const UNIFIED_SAMPLE_DAILY_CSV = [
  "sku,qty_sold,channel",
  ...UNIFIED_SAMPLE_DAILY_ROWS.map(([a, b, c]) => `${a},${b},${c}`),
].join("\n");

export interface DailyRecapValidationError {
  lineNumber: number;
  rawLine: string;
  message: string;
}

export interface DailyRecapSaleRow {
  lineNumber: number;
  productId: string;
  sku: string;
  productName: string;
  qtySold: number;
  channel: string;
  unitSellingPriceRp: number;
  unitCostPriceRp: number;
  revenueRp: number;
  cogsRp: number;
  profitRp: number;
  stockBefore: number;
  projectedStockAfter: number;
  reorderPoint: number;
  becomesUrgent: boolean;
}

export interface DailyRecapExpenseRow {
  lineNumber: number;
  category: string;
  amountRp: number;
  description: string;
}

export interface DailyRecapSummary {
  isValid: boolean;
  errors: DailyRecapValidationError[];
  salesRows: DailyRecapSaleRow[];
  expenseRows: DailyRecapExpenseRow[];
  totalUnitsSold: number;
  grossRevenueRp: number;
  totalCogsRp: number;
  grossProfitRp: number;
  grossMarginPercent: number;
  totalExpensesRp: number;
  netCashflowRp: number;
  projectedCashAfterRp: number | null;
  minSafeCashReserveRp: number | null;
  reserveDeltaRp: number | null;
  breachesReserve: boolean;
  reserveDeficitRp: number;
  urgentProductIds: string[];
  unmatchedLines: string[];
  syntheticBuyerAssumptionNote: string;
  costBasisNote: string;
}

/**
 * RFC-4180 aware single-line CSV parser supporting UTF-8 BOM, quoted fields with commas,
 * and escaped double quotes (""). Rejects unclosed quotes or malformed quoting explicitly.
 */
export function parseCsvRowStrict(
  rawLine: string
): { ok: true; fields: string[] } | { ok: false; error: string } {
  const fields: string[] = [];
  let i = 0;
  const len = rawLine.length;

  while (i <= len) {
    if (i === len) {
      if (fields.length > 0 && rawLine[len - 1] === ",") {
        fields.push("");
      }
      break;
    }

    if (rawLine[i] === '"') {
      i += 1;
      let val = "";
      let closed = false;
      while (i < len) {
        const ch = rawLine[i];
        if (ch === '"') {
          if (i + 1 < len && rawLine[i + 1] === '"') {
            val += '"';
            i += 2;
            continue;
          }
          closed = true;
          i += 1;
          break;
        }
        val += ch;
        i += 1;
      }
      if (!closed) {
        return {
          ok: false,
          error: "Tanda kutip pembuka tidak ditutup dengan benar.",
        };
      }
      // Skip optional spaces before comma or EOL
      while (i < len && rawLine[i] === " ") i += 1;
      if (i < len && rawLine[i] !== ",") {
        return {
          ok: false,
          error: "Karakter tidak valid setelah tanda kutip penutup sel CSV.",
        };
      }
      fields.push(val.trim());
      if (i < len && rawLine[i] === ",") {
        i += 1;
        if (i === len) fields.push("");
      }
    } else {
      let val = "";
      while (i < len && rawLine[i] !== ",") {
        if (rawLine[i] === '"') {
          return {
            ok: false,
            error: "Tanda kutip muncul di tengah sel tanpa penutup yang sah.",
          };
        }
        val += rawLine[i];
        i += 1;
      }
      fields.push(val.trim());
      if (i < len && rawLine[i] === ",") {
        i += 1;
        if (i === len) fields.push("");
      }
    }
  }

  return { ok: true, fields };
}

function parseStrictPositiveInt(raw: string): number | null {
  const clean = raw.trim();
  if (!clean) return null;
  // Support pure digits or Indonesian thousands-dotted integer (e.g. 125.000)
  if (/^\d+$/.test(clean)) {
    const n = Number(clean);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  if (/^\d{1,3}(?:\.\d{3})+$/.test(clean)) {
    const n = Number(clean.replace(/\./g, ""));
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
}

export function calculateDailyCsvRecap(
  rawCsv: string,
  products: Product[],
  currentCashBalanceRp?: number,
  options?: {
    minSafeCashReserveRp?: number;
    maxAutoDiscountPercent?: number;
  }
): DailyRecapSummary {
  const cleanedRaw = rawCsv.replace(/^\uFEFF/, "");
  const rawLines = cleanedRaw.split(/\r?\n/);

  const errors: DailyRecapValidationError[] = [];
  const parsedSales: Array<{
    lineNumber: number;
    rawLine: string;
    product: Product;
    qtySold: number;
    channel: string;
  }> = [];
  const expenseRows: DailyRecapExpenseRow[] = [];
  const unmatchedLines: string[] = [];

  const MAX_ROWS = 500;
  let nonEmptyCount = 0;

  for (let idx = 0; idx < rawLines.length; idx++) {
    const lineNumber = idx + 1;
    const line = rawLines[idx].trim();
    if (!line) continue;

    nonEmptyCount += 1;
    if (nonEmptyCount > MAX_ROWS) {
      errors.push({
        lineNumber,
        rawLine: line.slice(0, 80),
        message: `Jumlah baris melebihi batas maksimal ${MAX_ROWS} baris per unggahan.`,
      });
      break;
    }

    const lower = line.toLowerCase();
    if (lower.startsWith("#")) {
      continue;
    }

    const parsed = parseCsvRowStrict(line);
    if (!parsed.ok) {
      errors.push({ lineNumber, rawLine: line, message: parsed.error });
      unmatchedLines.push(`Baris ${lineNumber}: ${line}`);
      continue;
    }

    const parts = parsed.fields;
    if (
      parts.length >= 2 &&
      (parts[0].toLowerCase() === "sku" || parts[0].toLowerCase() === "tipe")
    ) {
      continue;
    }

    if (parts.length < 2 || parts.length > 5) {
      errors.push({
        lineNumber,
        rawLine: line,
        message:
          "Format kolom tidak sesuai. Gunakan format: sku,qty_sold,channel atau EXPENSE,nominal,keterangan.",
      });
      unmatchedLines.push(`Baris ${lineNumber}: ${line}`);
      continue;
    }

    const [col1, col2, col3] = parts;

    if (col1.toUpperCase() === "EXPENSE" || col1.toUpperCase() === "BIAYA") {
      const amount = parseStrictPositiveInt(col2);
      if (amount === null || amount > 1_000_000_000) {
        errors.push({
          lineNumber,
          rawLine: line,
          message: `Nominal biaya "${col2}" tidak valid (harus bilangan bulat positif dalam Rupiah).`,
        });
        unmatchedLines.push(`Baris ${lineNumber}: ${line}`);
        continue;
      }
      expenseRows.push({
        lineNumber,
        category: "Biaya Operasional (Rekap Harian)",
        amountRp: amount,
        description: (col3 || "Pengeluaran operasional harian").slice(0, 160),
      });
      continue;
    }

    const product = products.find(
      (p) =>
        p.sku.toLowerCase() === col1.toLowerCase() ||
        p.id.toLowerCase() === col1.toLowerCase()
    );
    if (!product) {
      errors.push({
        lineNumber,
        rawLine: line,
        message: `SKU "${col1}" tidak dikenali pada katalog gudang.`,
      });
      unmatchedLines.push(`Baris ${lineNumber}: ${line}`);
      continue;
    }

    const qtySold = parseStrictPositiveInt(col2);
    if (qtySold === null || qtySold > 10_000) {
      errors.push({
        lineNumber,
        rawLine: line,
        message: `Jumlah terjual "${col2}" untuk ${product.sku} harus bilangan bulat positif.`,
      });
      unmatchedLines.push(`Baris ${lineNumber}: ${line}`);
      continue;
    }

    parsedSales.push({
      lineNumber,
      rawLine: line,
      product,
      qtySold,
      channel: (col3 || "Omnichannel").slice(0, 80),
    });
  }

  // Aggregate demand per productId BEFORE validating stock across all rows
  const totalDemandByProduct = new Map<
    string,
    { product: Product; totalQty: number; lineNumbers: number[] }
  >();
  for (const row of parsedSales) {
    const entry = totalDemandByProduct.get(row.product.id) ?? {
      product: row.product,
      totalQty: 0,
      lineNumbers: [],
    };
    entry.totalQty += row.qtySold;
    entry.lineNumbers.push(row.lineNumber);
    totalDemandByProduct.set(row.product.id, entry);
  }

  for (const { product, totalQty, lineNumbers } of totalDemandByProduct.values()) {
    if (totalQty > product.currentStock) {
      errors.push({
        lineNumber: lineNumbers[0],
        rawLine: `${product.sku} (baris ${lineNumbers.join(", ")})`,
        message: `Penjualan kumulatif SKU ${product.sku} (${totalQty} ${product.unit} lintas baris ${lineNumbers.join(", ")}) melebihi stok gudang tersedia (${product.currentStock} ${product.unit}).`,
      });
    }
    const promoCheck = validateActivePromoForProduct(
      product,
      options?.maxAutoDiscountPercent
    );
    if (!promoCheck.valid) {
      errors.push({
        lineNumber: lineNumbers[0],
        rawLine: `${product.sku} (diskon ${product.activeDiscountPercent}%)`,
        message:
          promoCheck.error ||
          `SKU ${product.sku} memiliki diskon promo aktif yang melanggar aturan HPP atau batas diskon.`,
      });
    }
  }

  // Build per-channel breakdown with cumulative stock projection per productId
  const runningStock = new Map<string, number>();
  const salesRows: DailyRecapSaleRow[] = [];

  for (const row of parsedSales) {
    const stockBefore =
      runningStock.get(row.product.id) ?? row.product.currentStock;
    const projectedStockAfter = stockBefore - row.qtySold;
    runningStock.set(row.product.id, projectedStockAfter);

    const econ = computeUnitEconomics({
      sellingPriceRp: row.product.sellingPriceRp,
      activeDiscountPercent: row.product.activeDiscountPercent,
      costPriceRp: row.product.costPriceRp,
      quantity: row.qtySold,
    });

    salesRows.push({
      lineNumber: row.lineNumber,
      productId: row.product.id,
      sku: row.product.sku,
      productName: row.product.name,
      qtySold: row.qtySold,
      channel: row.channel,
      unitSellingPriceRp: econ.unitSellingPriceRp,
      unitCostPriceRp: econ.unitCostPriceRp,
      revenueRp: econ.revenueRp,
      cogsRp: econ.cogsRp,
      profitRp: econ.grossProfitRp,
      stockBefore,
      projectedStockAfter,
      reorderPoint: row.product.reorderPoint,
      becomesUrgent: projectedStockAfter <= row.product.reorderPoint,
    });
  }

  const totalUnitsSold = salesRows.reduce((s, r) => s + r.qtySold, 0);
  const grossRevenueRp = salesRows.reduce((s, r) => s + r.revenueRp, 0);
  const totalCogsRp = salesRows.reduce((s, r) => s + r.cogsRp, 0);
  const grossProfitRp = grossRevenueRp - totalCogsRp;
  const grossMarginPercent =
    grossRevenueRp > 0
      ? Number(((grossProfitRp / grossRevenueRp) * 100).toFixed(1))
      : 0;
  const totalExpensesRp = expenseRows.reduce((s, r) => s + r.amountRp, 0);
  const netCashflowRp = grossRevenueRp - totalExpensesRp;

  let projectedCashAfterRp: number | null = null;
  const minSafeCashReserveRp =
    typeof options?.minSafeCashReserveRp === "number" &&
    Number.isFinite(options.minSafeCashReserveRp)
      ? Math.max(0, Math.round(options.minSafeCashReserveRp))
      : null;
  let reserveDeltaRp: number | null = null;
  let breachesReserve = false;
  let reserveDeficitRp = 0;

  if (
    typeof currentCashBalanceRp === "number" &&
    Number.isFinite(currentCashBalanceRp)
  ) {
    const cashAfterSales = currentCashBalanceRp + grossRevenueRp;
    projectedCashAfterRp = cashAfterSales - totalExpensesRp;
    if (totalExpensesRp > cashAfterSales) {
      const firstExpLine = expenseRows[0]?.lineNumber ?? 1;
      errors.push({
        lineNumber: firstExpLine,
        rawLine: `Total EXPENSE Rp${totalExpensesRp.toLocaleString("id-ID")}`,
        message: `Total biaya operasional (Rp${totalExpensesRp.toLocaleString("id-ID")}) melebihi saldo kas setelah penjualan (Rp${cashAfterSales.toLocaleString("id-ID")}).`,
      });
    }
    if (minSafeCashReserveRp !== null) {
      reserveDeltaRp = projectedCashAfterRp - minSafeCashReserveRp;
      if (
        projectedCashAfterRp >= 0 &&
        projectedCashAfterRp < minSafeCashReserveRp &&
        projectedCashAfterRp < currentCashBalanceRp
      ) {
        breachesReserve = true;
        reserveDeficitRp = minSafeCashReserveRp - projectedCashAfterRp;
      }
    }
  }

  if (salesRows.length === 0 && expenseRows.length === 0 && errors.length === 0) {
    errors.push({
      lineNumber: 1,
      rawLine: "",
      message:
        "Tidak ada baris penjualan SKU atau biaya operasional valid. Gunakan format: sku,qty_sold,channel atau EXPENSE,nominal,keterangan.",
    });
  }

  const urgentProductIds = Array.from(
    new Set(salesRows.filter((r) => r.becomesUrgent).map((r) => r.productId))
  );

  return {
    isValid: errors.length === 0,
    errors,
    salesRows,
    expenseRows,
    totalUnitsSold,
    grossRevenueRp,
    totalCogsRp,
    grossProfitRp,
    grossMarginPercent,
    totalExpensesRp,
    netCashflowRp,
    projectedCashAfterRp,
    minSafeCashReserveRp,
    reserveDeltaRp,
    breachesReserve,
    reserveDeficitRp,
    urgentProductIds,
    unmatchedLines,
    syntheticBuyerAssumptionNote:
      "Asumsi demo: setiap baris penjualan pada rekap dicatat sebagai entri pesanan sintetis per kanal, bukan identitas pembeli unik nyata.",
    costBasisNote:
      "Laba kotor dihitung menggunakan HPP standar produk pada katalog saat ini (bukan HPP rata-rata bergerak).",
  };
}
