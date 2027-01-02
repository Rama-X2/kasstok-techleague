"use client";

import React from "react";
import { Boxes, ShieldAlert, ShoppingBag, Wallet } from "lucide-react";
import { formatRp } from "@/lib/pdf-po";

interface SummaryMetricsProps {
  cashBalanceRp: number;
  minSafeCashReserveRp: number;
  pendingPayablesRp: number;
  safeSpendableRp: number;
  reserveBreached: boolean;
  reserveDeficitRp: number;
  reserveRatioPercent: number;
  criticalCount: number;
  lowCount: number;
  deadStockCount: number;
  deadStockLockedCapitalRp: number;
  totalOrdersCount: number;
  uniqueBuyersCount: number;
  totalOrdersRevenueRp: number;
  pendingApprovalsCount: number;
  purchaseOrdersCount: number;
  emailDispatchesCount: number;
}

export function SummaryMetrics({
  cashBalanceRp,
  minSafeCashReserveRp,
  pendingPayablesRp,
  safeSpendableRp,
  reserveBreached,
  reserveDeficitRp,
  reserveRatioPercent,
  criticalCount,
  lowCount,
  deadStockCount,
  deadStockLockedCapitalRp,
  totalOrdersCount,
  uniqueBuyersCount,
  totalOrdersRevenueRp,
  pendingApprovalsCount,
  purchaseOrdersCount,
  emailDispatchesCount,
}: SummaryMetricsProps) {
  const urgentTotal = criticalCount + lowCount;

  return (
    <section
      aria-label="Ringkasan metrik operasional toko"
      className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4"
    >
      {/* 1. Saldo Kas Aktif */}
      <div className="ks-card p-3.5 sm:p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#475569]">
            Saldo kas aktif
          </span>
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#1D4ED8]">
            <Wallet className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>
        <div className="mt-1.5 whitespace-nowrap text-lg font-bold leading-tight tracking-tight text-[#0F172A] tabular-nums sm:text-xl xl:text-[24px]">
          {formatRp(cashBalanceRp)}
        </div>
        <div className="mt-2">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
            <div
              className={`h-full rounded-full ${
                reserveBreached ? "bg-[#B91C1C]" : "bg-[#1D4ED8]"
              }`}
              style={{ width: `${reserveRatioPercent}%` }}
            />
          </div>
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs text-[#475569] tabular-nums">
            <span>Cadangan {formatRp(minSafeCashReserveRp)}</span>
            {reserveBreached ? (
              <span className="font-semibold text-[#B91C1C]">
                Defisit {formatRp(reserveDeficitRp)}
              </span>
            ) : (
              <span className="font-semibold text-[#047857]">
                Ruang {formatRp(safeSpendableRp)}
              </span>
            )}
          </div>
          {pendingPayablesRp > 0 && (
            <div className="mt-1 text-xs text-[#475569] tabular-nums">
              Tagihan pemasok terpisah: {formatRp(pendingPayablesRp)} (belum
              dikurangkan)
            </div>
          )}
        </div>
      </div>

      {/* 2. Stok Perlu Perhatian */}
      <div className="ks-card p-3.5 sm:p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#475569]">
            Stok menipis
          </span>
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#FEF2F2] text-[#B91C1C]">
            <Boxes className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>
        <div className="mt-1.5 whitespace-nowrap text-lg font-bold leading-tight tracking-tight text-[#0F172A] tabular-nums sm:text-xl xl:text-[24px]">
          {urgentTotal}{" "}
          <span className="text-sm font-semibold text-[#475569]">SKU</span>
        </div>
        <div className="mt-2 text-xs leading-snug text-[#475569] tabular-nums">
          <strong className="font-semibold text-[#B91C1C]">
            {criticalCount} kritis
          </strong>
          {lowCount > 0 ? `, ${lowCount} menipis` : ""} &bull; {deadStockCount}{" "}
          stok mengendap ({formatRp(deadStockLockedCapitalRp)})
        </div>
      </div>

      {/* 3. Order & Pembeli Sintetis */}
      <div className="ks-card p-3.5 sm:p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#475569]">
            Pesanan sintetis
          </span>
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#1D4ED8]">
            <ShoppingBag className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>
        <div className="mt-1.5 whitespace-nowrap text-lg font-bold leading-tight tracking-tight text-[#0F172A] tabular-nums sm:text-xl xl:text-[24px]">
          {totalOrdersCount}{" "}
          <span className="text-sm font-semibold text-[#475569]">order</span>
        </div>
        <div className="mt-2 text-xs leading-snug text-[#475569] tabular-nums">
          <strong className="font-semibold text-[#0F172A]">
            {uniqueBuyersCount} kode pembeli
          </strong>{" "}
          &bull; {formatRp(totalOrdersRevenueRp)}
        </div>
      </div>

      {/* 4. Antrean Persetujuan */}
      <div className="ks-card p-3.5 sm:p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#475569]">
            Antrean persetujuan
          </span>
          <span
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
              pendingApprovalsCount > 0
                ? "bg-[#FEF3C7] text-[#92400E]"
                : "bg-[#F1F5F9] text-[#475569]"
            }`}
          >
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>
        <div className="mt-1.5 whitespace-nowrap text-lg font-bold leading-tight tracking-tight text-[#0F172A] tabular-nums sm:text-xl xl:text-[24px]">
          {pendingApprovalsCount}{" "}
          <span className="text-sm font-semibold text-[#475569]">draf</span>
        </div>
        <div className="mt-2 text-xs leading-snug text-[#475569] tabular-nums">
          <strong className="font-semibold text-[#0F172A]">
            {purchaseOrdersCount} PO
          </strong>{" "}
          &bull;{" "}
          <strong className="font-semibold text-[#0F172A]">
            {emailDispatchesCount} log email
          </strong>
        </div>
      </div>
    </section>
  );
}
