import { Product } from "@/types/kasstok";

export interface DailyRecapSaleRow {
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
  category: string;
  amountRp: number;
  description: string;
}

export interface DailyRecapSummary {
  salesRows: DailyRecapSaleRow[];
  expenseRows: DailyRecapExpenseRow[];
  totalUnitsSold: number;
  grossRevenueRp: number;
  totalCogsRp: number;
  grossProfitRp: number;
  grossMarginPercent: number;
  totalExpensesRp: number;
  netCashflowRp: number;
  urgentProductIds: string[];
  unmatchedLines: string[];
}

export function calculateDailyCsvRecap(
  rawCsv: string,
  products: Product[]
): DailyRecapSummary {
  const lines = rawCsv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const salesRows: DailyRecapSaleRow[] = [];
  const expenseRows: DailyRecapExpenseRow[] = [];
  const unmatchedLines: string[] = [];

  for (const line of lines) {
    const lower = line.toLowerCase();
    if (
      lower.startsWith("sku,") ||
      lower.startsWith("tipe,") ||
      lower.startsWith("#")
    ) {
      continue;
    }

    const parts = line.split(",").map((c) => c.trim());
    if (parts.length < 2) {
      unmatchedLines.push(line);
      continue;
    }

    const [col1, col2, col3] = parts;

    // Support operational expense rows: EXPENSE,150000,Biaya iklan Shopee Ads
    if (col1.toUpperCase() === "EXPENSE" || col1.toUpperCase() === "BIAYA") {
      const amount = Math.max(0, Math.round(Number(col2.replace(/\./g, "") || 0)));
      if (amount > 0) {
        expenseRows.push({
          category: "Biaya Operasional (CSV Harian)",
          amountRp: amount,
          description: col3 || "Pengeluaran operasional harian",
        });
      }
      continue;
    }

    const qtySold = Math.max(0, Math.round(Number(col2 || 0)));
    if (!qtySold) {
      unmatchedLines.push(line);
      continue;
    }

    const product = products.find(
      (p) =>
        p.sku.toLowerCase() === col1.toLowerCase() ||
        p.id.toLowerCase() === col1.toLowerCase()
    );

    if (!product) {
      unmatchedLines.push(line);
      continue;
    }

    const effectivePrice = Math.round(
      product.sellingPriceRp * (1 - product.activeDiscountPercent / 100)
    );
    const revenueRp = qtySold * effectivePrice;
    const cogsRp = qtySold * product.costPriceRp;
    const profitRp = revenueRp - cogsRp;
    const projectedStockAfter = Math.max(0, product.currentStock - qtySold);

    salesRows.push({
      productId: product.id,
      sku: product.sku,
      productName: product.name,
      qtySold,
      channel: col3 || "Omnichannel",
      unitSellingPriceRp: effectivePrice,
      unitCostPriceRp: product.costPriceRp,
      revenueRp,
      cogsRp,
      profitRp,
      stockBefore: product.currentStock,
      projectedStockAfter,
      reorderPoint: product.reorderPoint,
      becomesUrgent: projectedStockAfter <= product.reorderPoint,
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
  const urgentProductIds = Array.from(
    new Set(salesRows.filter((r) => r.becomesUrgent).map((r) => r.productId))
  );

  return {
    salesRows,
    expenseRows,
    totalUnitsSold,
    grossRevenueRp,
    totalCogsRp,
    grossProfitRp,
    grossMarginPercent,
    totalExpensesRp,
    netCashflowRp,
    urgentProductIds,
    unmatchedLines,
  };
}
