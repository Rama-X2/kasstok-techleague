import { NextRequest, NextResponse } from "next/server";
import { calculateDailyCsvRecap } from "@/lib/daily-recap";
import {
  appendAuditLog,
  flushDatabaseToCloud,
  getDatabase,
  loadDatabase,
  recalculateAllProductStatuses,
  saveDatabase,
} from "@/lib/db/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    await loadDatabase();
    const db = getDatabase();
    const body = (await req.json()) as {
      csvContent?: string;
      commit?: boolean;
      label?: string;
    };

    const csvContent = body.csvContent?.trim() || "";
    if (!csvContent) {
      return NextResponse.json(
        { error: "Isi berkas CSV harian tidak boleh kosong." },
        { status: 400 }
      );
    }

    const summary = calculateDailyCsvRecap(csvContent, db.products);
    if (
      summary.salesRows.length === 0 &&
      summary.expenseRows.length === 0
    ) {
      return NextResponse.json(
        {
          error:
            "Tidak ada baris penjualan SKU atau biaya operasional yang cocok dengan katalog gudang. Gunakan format: sku,qty_sold,channel atau EXPENSE,nominal,keterangan.",
        },
        { status: 400 }
      );
    }

    if (!body.commit) {
      return NextResponse.json({ summary, committed: false });
    }

    const now = new Date().toISOString();
    const recapRef = `CSV-${now.slice(0, 10).replace(/-/g, "")}-${Date.now().toString().slice(-3)}`;

    // Deduct sold stock for each matched product & record synthetic customer orders
    let orderSeq = db.customerOrders.length;
    for (const row of summary.salesRows) {
      const prod = db.products.find((p) => p.id === row.productId);
      if (prod) {
        prod.currentStock = Math.max(0, prod.currentStock - row.qtySold);
        prod.daysSinceLastSale = 0;
        orderSeq += 1;
        db.customerOrders.unshift({
          id: `ORD-CSV-${Date.now().toString().slice(-4)}-${orderSeq}`,
          orderNumber: `ORD-CSV-${String(orderSeq).padStart(4, "0")}`,
          createdAt: now,
          customerCode: `CUST-${String(orderSeq).padStart(3, "0")}`,
          customerLabel: `Pembeli Sintetis #${String(orderSeq).padStart(3, "0")}`,
          channel: (row.channel || "Marketplace").replace(" Mall UMKM", ""),
          productId: prod.id,
          sku: prod.sku,
          productName: prod.name,
          quantity: row.qtySold,
          unitPriceRp: row.unitSellingPriceRp,
          totalAmountRp: row.revenueRp,
          profitRp: row.profitRp,
          status: "SELESAI",
        });
      }
    }
    recalculateAllProductStatuses(db);

    // Book gross sales cash IN
    if (summary.grossRevenueRp > 0) {
      db.store.cashBalanceRp += summary.grossRevenueRp;
      db.transactions.unshift({
        id: `TRX-${Date.now().toString().slice(-5)}-IN`,
        timestamp: now,
        type: "IN",
        category: "Rekap Penjualan Harian (CSV)",
        amountRp: summary.grossRevenueRp,
        description: `${body.label || "Upload CSV Harian"}: ${summary.totalUnitsSold} unit terjual pada ${summary.salesRows.length} SKU (Est. Laba Kotor Rp${summary.grossProfitRp.toLocaleString("id-ID")} / ${summary.grossMarginPercent}%)`,
        referenceId: recapRef,
      });
    }

    // Book operational expenses OUT
    for (const exp of summary.expenseRows) {
      db.store.cashBalanceRp = Math.max(0, db.store.cashBalanceRp - exp.amountRp);
      db.transactions.unshift({
        id: `TRX-${Date.now().toString().slice(-5)}-${Math.random().toString(36).slice(2, 4).toUpperCase()}`,
        timestamp: now,
        type: "OUT",
        category: exp.category,
        amountRp: exp.amountRp,
        description: exp.description,
        referenceId: recapRef,
      });
    }

    const newlyCriticalProducts = db.products.filter((p) =>
      summary.urgentProductIds.includes(p.id)
    );

    appendAuditLog({
      actor: "HUMAN_OWNER",
      actorLabel: db.store.ownerName,
      eventType: "DAILY_CSV_RECAP_BOOKED",
      summary: `Membukukan rekap CSV harian (${recapRef}): Omzet +Rp${summary.grossRevenueRp.toLocaleString("id-ID")}, Biaya -Rp${summary.totalExpensesRp.toLocaleString("id-ID")}`,
      details: `Unit terjual: ${summary.totalUnitsSold} | Laba kotor: Rp${summary.grossProfitRp.toLocaleString("id-ID")} (${summary.grossMarginPercent}%) | SKU kritis terdeteksi: ${newlyCriticalProducts.length}`,
      badge: newlyCriticalProducts.length > 0 ? "GUARDED" : "SAFE",
    });

    saveDatabase(db);
    await flushDatabaseToCloud();

    return NextResponse.json({
      committed: true,
      recapRef,
      summary,
      newlyCriticalProducts,
      db: getDatabase(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal memproses berkas CSV harian.",
      },
      { status: 400 }
    );
  }
}
