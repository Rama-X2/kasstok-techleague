import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { calculateDailyCsvRecap } from "@/lib/daily-recap";
import {
  appendAuditLogToDraft,
  buildRuntimeInfo,
  commitSessionMutation,
  loadSessionSnapshot,
  recalculateAllProductStatuses,
  sanitizeDatabaseForClient,
} from "@/lib/db/store";
import {
  attachSessionResponseHeaders,
  resolveSessionFromRequest,
} from "@/lib/session";
import {
  asBoundedString,
  asIdString,
  asOptionalBoolean,
  asOptionalVersion,
  BusinessRuleError,
  jakartaDateSlug,
  makeUniqueId,
  readJsonBodyWithLimit,
  StoreConflictError,
  toSafeErrorPayload,
} from "@/lib/validation";
import { Product, StockHealthStatus } from "@/types/kasstok";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const body = await readJsonBodyWithLimit(req, 512 * 1024);

    const csvContent = asBoundedString(body.csvContent, {
      field: "csvContent",
      required: true,
      maxLen: 400_000,
    });
    const commit = asOptionalBoolean(body.commit, "commit", false);
    const confirmReserveBreach = asOptionalBoolean(
      body.confirmReserveBreach,
      "confirmReserveBreach",
      false
    );
    const label =
      asBoundedString(body.label, {
        field: "label",
        required: false,
        maxLen: 120,
      }) || "Rekap Harian";
    const expectedVersion = asOptionalVersion(body.expectedVersion);
    const idempotencyKey =
      body.idempotencyKey !== undefined && body.idempotencyKey !== null
        ? asIdString(body.idempotencyKey, "idempotencyKey", false)
        : undefined;

    // Preview mode (commit: false) is strictly read-only and returns all line-numbered errors
    if (!commit) {
      const snapshot = await loadSessionSnapshot(session.sessionId);
      const summary = calculateDailyCsvRecap(
        csvContent,
        snapshot.db.products,
        snapshot.db.store.cashBalanceRp,
        {
          minSafeCashReserveRp: snapshot.db.guardrails.minSafeCashReserveRp,
          maxAutoDiscountPercent: snapshot.db.guardrails.maxAutoDiscountPercent,
        }
      );
      const res = NextResponse.json({
        summary,
        committed: false,
        version: snapshot.version,
      });
      return attachSessionResponseHeaders(res, req, session);
    }

    const csvHash = crypto
      .createHash("sha256")
      .update(csvContent)
      .digest("hex")
      .slice(0, 24);
    const opKey = idempotencyKey
      ? `daily-recap:${idempotencyKey}`
      : undefined;

    const { result, snapshot } = await commitSessionMutation<{
      alreadyBooked: boolean;
      recapRef: string;
      summary: ReturnType<typeof calculateDailyCsvRecap>;
      reserveWarning?: string;
      newlyCriticalProducts: Product[];
      transitionedProducts: Array<{
        product: Product;
        previousStatus: StockHealthStatus;
      }>;
    }>({
      sessionId: session.sessionId,
      expectedVersion,
      mutate(draft, currentVersion) {
        if (opKey) {
          const existingOp = draft.meta?.processedOperations?.[opKey];
          if (existingOp) {
            if (existingOp.fingerprint === csvHash) {
              return {
                skipWrite: true,
                result: {
                  alreadyBooked: true,
                  recapRef: existingOp.resultRefId || "ALREADY_BOOKED",
                  summary: calculateDailyCsvRecap(
                    csvContent,
                    draft.products,
                    draft.store.cashBalanceRp,
                    {
                      minSafeCashReserveRp: draft.guardrails.minSafeCashReserveRp,
                      maxAutoDiscountPercent: draft.guardrails.maxAutoDiscountPercent,
                    }
                  ),
                  newlyCriticalProducts: [] as Product[],
                  transitionedProducts: [] as Array<{
                    product: Product;
                    previousStatus: StockHealthStatus;
                  }>,
                },
              };
            }
            throw new StoreConflictError(
              "RECAP_IDEMPOTENCY_CONFLICT",
              "Kunci pembukuan rekap ini sudah pernah digunakan untuk isi berkas berbeda.",
              currentVersion
            );
          }
        }

        // Recompute strictly from validated input on current live state (no partial commit!)
        const summary = calculateDailyCsvRecap(
          csvContent,
          draft.products,
          draft.store.cashBalanceRp,
          {
            minSafeCashReserveRp: draft.guardrails.minSafeCashReserveRp,
            maxAutoDiscountPercent: draft.guardrails.maxAutoDiscountPercent,
          }
        );
        if (!summary.isValid) {
          throw new BusinessRuleError(
            `Rekap harian gagal dibukukan karena terdapat ${summary.errors.length} kesalahan validasi. Tidak ada perubahan parsial yang disimpan.`,
            { errors: summary.errors, summary }
          );
        }

        if (summary.breachesReserve && !confirmReserveBreach) {
          throw new BusinessRuleError(
            `Pembukuan rekap ini menurunkan proyeksi saldo kas menjadi Rp${(summary.projectedCashAfterRp ?? 0).toLocaleString("id-ID")}, di bawah cadangan kas aman Rp${draft.guardrails.minSafeCashReserveRp.toLocaleString("id-ID")} (kurang Rp${summary.reserveDeficitRp.toLocaleString("id-ID")}). Beri konfirmasi eksplisit (confirmReserveBreach: true) sebelum membukukan.`,
            {
              requiresReserveBreachConfirmation: true,
              projectedCashAfterRp: summary.projectedCashAfterRp,
              minSafeCashReserveRp: draft.guardrails.minSafeCashReserveRp,
              reserveDeficitRp: summary.reserveDeficitRp,
              summary,
            }
          );
        }

        const beforeStatusByProductId = new Map<string, StockHealthStatus>(
          draft.products.map((p) => [p.id, p.status])
        );

        const now = new Date().toISOString();
        const recapRef = `CSV-${jakartaDateSlug()}-${makeUniqueId("R").slice(-4)}`;

        for (const row of summary.salesRows) {
          const prod = draft.products.find((p) => p.id === row.productId);
          if (!prod || prod.currentStock < row.qtySold) {
            throw new BusinessRuleError(
              `Stok ${row.sku} tidak cukup saat pembukuan. Tidak ada data yang diubah.`
            );
          }
          prod.currentStock -= row.qtySold;
          prod.daysSinceLastSale = 0;

          const orderId = makeUniqueId("ORD");
          const codeSuffix = orderId.slice(-4);
          draft.customerOrders.unshift({
            id: orderId,
            orderNumber: `ORD-CSV-${codeSuffix}`,
            createdAt: now,
            customerCode: `CUST-${codeSuffix}`,
            customerLabel: `Entri Kanal Sintetis #${codeSuffix}`,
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

        recalculateAllProductStatuses(draft);

        // Book gross sales cash IN
        if (summary.grossRevenueRp > 0) {
          draft.store.cashBalanceRp += summary.grossRevenueRp;
          draft.transactions.unshift({
            id: makeUniqueId("TRX"),
            timestamp: now,
            type: "IN",
            category: "Rekap Penjualan Harian (Excel/CSV)",
            amountRp: summary.grossRevenueRp,
            description: `${label}: ${summary.totalUnitsSold} unit terjual pada ${summary.salesRows.length} baris (HPP standar Rp${summary.totalCogsRp.toLocaleString("id-ID")}, Laba Kotor Rp${summary.grossProfitRp.toLocaleString("id-ID")} / ${summary.grossMarginPercent}%)`,
            referenceId: recapRef,
          });
        }

        // Book operational expenses OUT (never clamp balance - validated above!)
        for (const exp of summary.expenseRows) {
          if (draft.store.cashBalanceRp < exp.amountRp) {
            throw new BusinessRuleError(
              "Total biaya operasional melebihi saldo kas setelah penjualan."
            );
          }
          draft.store.cashBalanceRp -= exp.amountRp;
          draft.transactions.unshift({
            id: makeUniqueId("TRX"),
            timestamp: now,
            type: "OUT",
            category: exp.category,
            amountRp: exp.amountRp,
            description: exp.description,
            referenceId: recapRef,
          });
        }

        const transitionedProducts: Array<{
          product: Product;
          previousStatus: StockHealthStatus;
        }> = [];
        for (const pid of new Set(summary.salesRows.map((r) => r.productId))) {
          const prod = draft.products.find((p) => p.id === pid);
          const prev = beforeStatusByProductId.get(pid);
          if (!prod || !prev) continue;
          const worsened =
            (prev === "HEALTHY" &&
              (prod.status === "LOW" || prod.status === "CRITICAL_LOW")) ||
            (prev === "LOW" && prod.status === "CRITICAL_LOW");
          if (worsened) {
            transitionedProducts.push({
              product: structuredClone(prod),
              previousStatus: prev,
            });
          }
        }

        const newlyCriticalProducts = draft.products
          .filter((p) => summary.urgentProductIds.includes(p.id))
          .map((p) => structuredClone(p));

        if (opKey) {
          if (!draft.meta) draft.meta = {};
          if (!draft.meta.processedOperations) {
            draft.meta.processedOperations = {};
          }
          draft.meta.processedOperations[opKey] = {
            operation: "DAILY_RECAP_COMMIT",
            fingerprint: csvHash,
            createdAt: now,
            resultRefId: recapRef,
          };
        }

        const reserveWarning =
          draft.store.cashBalanceRp < draft.guardrails.minSafeCashReserveRp
            ? `PERINGATAN: Saldo kas setelah rekap (Rp${draft.store.cashBalanceRp.toLocaleString("id-ID")}) berada di bawah cadangan aman Rp${draft.guardrails.minSafeCashReserveRp.toLocaleString("id-ID")} (defisit Rp${(draft.guardrails.minSafeCashReserveRp - draft.store.cashBalanceRp).toLocaleString("id-ID")}).`
            : undefined;

        appendAuditLogToDraft(draft, {
          actor: "HUMAN_OWNER",
          actorLabel: draft.store.ownerName,
          eventType: "DAILY_CSV_RECAP_BOOKED",
          summary: `Membukukan rekap harian (${recapRef}): Omzet +Rp${summary.grossRevenueRp.toLocaleString("id-ID")}, Biaya -Rp${summary.totalExpensesRp.toLocaleString("id-ID")}`,
          details: `Unit terjual: ${summary.totalUnitsSold} | HPP standar: Rp${summary.totalCogsRp.toLocaleString("id-ID")} | Laba kotor: Rp${summary.grossProfitRp.toLocaleString("id-ID")} (${summary.grossMarginPercent}%) | Saldo akhir: Rp${draft.store.cashBalanceRp.toLocaleString("id-ID")}${reserveWarning ? ` | ${reserveWarning}` : ""}`,
          badge:
            transitionedProducts.length > 0 || reserveWarning
              ? "GUARDED"
              : "SAFE",
        });

        return {
          alreadyBooked: false,
          recapRef,
          summary,
          reserveWarning,
          newlyCriticalProducts,
          transitionedProducts,
        };
      },
    });

    const res = NextResponse.json({
      committed: true,
      alreadyBooked: result.alreadyBooked,
      recapRef: result.recapRef,
      summary: result.summary,
      reserveWarning: result.reserveWarning,
      newlyCriticalProducts: result.newlyCriticalProducts,
      transitionedProducts: result.transitionedProducts,
      db: sanitizeDatabaseForClient(snapshot.db),
      version: snapshot.version,
      runtimeInfo: buildRuntimeInfo(snapshot),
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
