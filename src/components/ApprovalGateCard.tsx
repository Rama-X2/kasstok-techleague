"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Edit3,
  Mail,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from "lucide-react";
import { PendingApproval } from "@/types/kasstok";
import { formatRp } from "@/lib/pdf-po";

interface ApprovalGateCardProps {
  approval: PendingApproval;
  currentCashBalanceRp: number;
  minSafeCashReserveRp: number;
  onResolve: (
    payload: {
      approvalId: string;
      decision: "APPROVE" | "REJECT";
      resolutionNote?: string;
      editedRecipientEmail?: string;
      editedPoItems?: Array<{ productId: string; quantity: number }>;
      editedPoNotes?: string;
      editedDiscounts?: Array<{ productId: string; discountPercent: number }>;
      editedBroadcastMessage?: string;
      editedAlertSubject?: string;
      editedAlertBody?: string;
    },
    options?: { triggerAdaptiveReplan?: boolean; rejectedTitle?: string }
  ) => Promise<void>;
}

export function ApprovalGateCard({
  approval,
  currentCashBalanceRp,
  minSafeCashReserveRp,
  onResolve,
}: ApprovalGateCardProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [resolutionNote, setResolutionNote] = useState("");

  const [recipientEmail, setRecipientEmail] = useState(() => {
    if (approval.payload.kind === "CREATE_AND_SEND_PO") {
      return approval.payload.supplierEmail;
    }
    return approval.payload.recipientEmail;
  });

  const [poQuantities, setPoQuantities] = useState<Record<string, number>>(
    () => {
      if (approval.payload.kind !== "CREATE_AND_SEND_PO") return {};
      return Object.fromEntries(
        approval.payload.items.map((i) => [i.productId, i.quantity])
      );
    }
  );
  const [poNotes, setPoNotes] = useState(
    approval.payload.kind === "CREATE_AND_SEND_PO" ? approval.payload.notes : ""
  );

  const [discounts, setDiscounts] = useState<Record<string, number>>(() => {
    if (approval.payload.kind !== "APPLY_DEADSTOCK_DISCOUNT") return {};
    return Object.fromEntries(
      approval.payload.items.map((i) => [i.productId, i.proposedDiscountPercent])
    );
  });
  const [broadcastMsg, setBroadcastMsg] = useState(
    approval.payload.kind === "APPLY_DEADSTOCK_DISCOUNT"
      ? approval.payload.broadcastMessage
      : ""
  );

  const [alertSubject, setAlertSubject] = useState(
    approval.payload.kind === "SEND_LOW_STOCK_EMAIL"
      ? approval.payload.subject
      : ""
  );
  const [alertBody, setAlertBody] = useState(
    approval.payload.kind === "SEND_LOW_STOCK_EMAIL"
      ? approval.payload.bodyNote
      : ""
  );

  const liveTotalSpendRp =
    approval.payload.kind === "CREATE_AND_SEND_PO"
      ? approval.payload.items.reduce(
          (sum, item) =>
            sum +
            (poQuantities[item.productId] ?? item.quantity) * item.unitPriceRp,
          0
        )
      : 0;

  const liveCashAfterRp =
    approval.payload.kind === "CREATE_AND_SEND_PO"
      ? currentCashBalanceRp - liveTotalSpendRp
      : currentCashBalanceRp;

  const exceedsTotalCash =
    approval.payload.kind === "CREATE_AND_SEND_PO" &&
    liveTotalSpendRp > currentCashBalanceRp;

  const dipsBelowReserve =
    approval.payload.kind === "CREATE_AND_SEND_PO" &&
    liveCashAfterRp < minSafeCashReserveRp;

  const handleDecision = async (
    decision: "APPROVE" | "REJECT",
    triggerAdaptiveReplan = false
  ) => {
    setIsSubmitting(true);
    try {
      if (approval.payload.kind === "CREATE_AND_SEND_PO") {
        await onResolve(
          {
            approvalId: approval.id,
            decision,
            resolutionNote,
            editedRecipientEmail: recipientEmail,
            editedPoItems: approval.payload.items.map((i) => ({
              productId: i.productId,
              quantity: poQuantities[i.productId] ?? i.quantity,
            })),
            editedPoNotes: poNotes,
          },
          { triggerAdaptiveReplan, rejectedTitle: approval.title }
        );
      } else if (approval.payload.kind === "SEND_LOW_STOCK_EMAIL") {
        await onResolve(
          {
            approvalId: approval.id,
            decision,
            resolutionNote,
            editedRecipientEmail: recipientEmail,
            editedAlertSubject: alertSubject,
            editedAlertBody: alertBody,
          },
          { triggerAdaptiveReplan, rejectedTitle: approval.title }
        );
      } else {
        await onResolve(
          {
            approvalId: approval.id,
            decision,
            resolutionNote,
            editedRecipientEmail: recipientEmail,
            editedDiscounts: approval.payload.items.map((i) => ({
              productId: i.productId,
              discountPercent:
                discounts[i.productId] ?? i.proposedDiscountPercent,
            })),
            editedBroadcastMessage: broadcastMsg,
          },
          { triggerAdaptiveReplan, rejectedTitle: approval.title }
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const isCriticalStyle =
    approval.riskLevel === "CRITICAL" || exceedsTotalCash || dipsBelowReserve;

  return (
    <div
      className={`overflow-hidden rounded-2xl border border-slate-200 border-l-4 bg-white shadow-[0_2px_6px_rgba(15,23,42,0.06)] ${
        isCriticalStyle ? "border-l-rose-600" : "border-l-amber-500"
      }`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-slate-200/80 bg-slate-50/90 px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                isCriticalStyle
                  ? "border-rose-200 bg-rose-100 text-rose-800"
                  : "border-amber-200 bg-amber-100 text-amber-900"
              }`}
            >
              Otorisasi Wajib &bull; Risiko{" "}
              {exceedsTotalCash ? "Over-Cash" : approval.riskLevel}
            </span>
            <span className="font-mono text-[11px] text-slate-400">
              {approval.id}
            </span>
          </div>
          <h3 className="mt-1.5 text-sm font-bold leading-snug text-slate-900">
            {approval.title}
          </h3>
        </div>

        <button
          type="button"
          onClick={() => setIsEditing((v) => !v)}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
            isEditing
              ? "border-blue-600 bg-blue-600 text-white"
              : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
          }`}
        >
          <Edit3 className="h-3.5 w-3.5" />
          {isEditing ? "Selesai Edit" : "Ubah Detail"}
        </button>
      </div>

      <div className="p-4">
        {/* Policy Guardrail Notice */}
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-amber-900">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
            Aturan Guardrail yang Terpicu
          </div>
          <ul className="mt-1 list-inside list-disc space-y-0.5 text-xs text-amber-950/85">
            {approval.guardrailsTriggered.map((reason, idx) => (
              <li key={idx}>{reason}</li>
            ))}
          </ul>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-slate-600">
          <span className="font-semibold text-slate-800">Dasar Analisis:</span>{" "}
          {approval.agentReasoning}
        </p>

        {/* Recipient Email Field */}
        <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs">
          <div className="flex flex-col gap-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
              <Mail className="h-3.5 w-3.5 shrink-0 text-blue-600" />
              Email Tujuan (Resend API):
            </span>
            {!isEditing && (
              <span className="break-all font-mono text-[11.5px] font-bold text-blue-700">
                {recipientEmail}
              </span>
            )}
          </div>
          {isEditing && (
            <input
              type="email"
              value={recipientEmail}
              onChange={(e) => setRecipientEmail(e.target.value)}
              placeholder="nama@email.com"
              className="mt-1.5 w-full rounded-lg border border-blue-600 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:outline-none"
            />
          )}
        </div>

        {/* Payload View 1: CREATE_AND_SEND_PO */}
        {approval.payload.kind === "CREATE_AND_SEND_PO" && (
          <div className="mt-3.5 space-y-3">
            {/* Mobile Stacked Cards (Zero Horizontal Clipping) */}
            <div className="space-y-2.5 sm:hidden">
              {approval.payload.items.map((item) => {
                const qty = poQuantities[item.productId] ?? item.quantity;
                return (
                  <div
                    key={item.productId}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs tabular-nums"
                  >
                    <div className="font-semibold text-slate-900">
                      {item.productName}
                    </div>
                    <div className="mt-0.5 font-mono text-[10.5px] text-slate-500">
                      {item.sku} &bull; {formatRp(item.unitPriceRp)}/unit
                    </div>
                    <div className="mt-2.5 flex items-center justify-between border-t border-slate-200/80 pt-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-medium text-slate-500">
                          Qty:
                        </span>
                        {isEditing ? (
                          <input
                            type="number"
                            min={1}
                            max={500}
                            value={qty}
                            onChange={(e) =>
                              setPoQuantities((prev) => ({
                                ...prev,
                                [item.productId]: Math.max(
                                  1,
                                  Number(e.target.value || 1)
                                ),
                              }))
                            }
                            className="w-16 rounded-lg border border-blue-600 bg-white px-2 py-1 text-center text-xs font-bold text-slate-900 focus:outline-none"
                          />
                        ) : (
                          <span className="rounded-md bg-white px-2 py-0.5 font-bold text-slate-900 ring-1 ring-slate-200">
                            {qty} unit
                          </span>
                        )}
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] font-semibold uppercase text-slate-400">
                          Subtotal
                        </div>
                        <div className="font-bold text-slate-900">
                          {formatRp(qty * item.unitPriceRp)}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden overflow-x-auto rounded-xl border border-slate-200 sm:block">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Produk</th>
                    <th className="px-3 py-2 text-right">Harga</th>
                    <th className="px-3 py-2 text-center">Qty</th>
                    <th className="px-3 py-2 text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {approval.payload.items.map((item) => {
                    const qty = poQuantities[item.productId] ?? item.quantity;
                    return (
                      <tr key={item.productId}>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-900">
                            {item.productName}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {item.sku}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right text-slate-600">
                          {formatRp(item.unitPriceRp)}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          {isEditing ? (
                            <input
                              type="number"
                              min={1}
                              max={500}
                              value={qty}
                              onChange={(e) =>
                                setPoQuantities((prev) => ({
                                  ...prev,
                                  [item.productId]: Math.max(
                                    1,
                                    Number(e.target.value || 1)
                                  ),
                                }))
                              }
                              className="w-16 rounded-lg border border-blue-600 bg-white px-2 py-1 text-center text-xs font-bold text-slate-900 tabular-nums focus:outline-none"
                            />
                          ) : (
                            <span className="font-semibold text-slate-900 tabular-nums">
                              {qty}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-slate-900 tabular-nums">
                          {formatRp(qty * item.unitPriceRp)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {isEditing && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">
                  Catatan pada Purchase Order:
                </label>
                <input
                  type="text"
                  value={poNotes}
                  onChange={(e) => setPoNotes(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
                />
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <span>Dampak Saldo Kas</span>
                <span className="text-slate-600 tabular-nums">
                  Batas Aman: {formatRp(minSafeCashReserveRp)}
                </span>
              </div>
              <div className="grid grid-cols-3 items-center gap-2 tabular-nums">
                <div>
                  <div className="text-[10.5px] text-slate-500">Kas Aktif</div>
                  <div className="text-xs font-bold text-slate-900">
                    {formatRp(currentCashBalanceRp)}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[10.5px] text-amber-800">Nilai PO</div>
                  <div className="inline-flex items-center gap-0.5 text-xs font-extrabold text-amber-800">
                    -{formatRp(liveTotalSpendRp)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="inline-flex items-center gap-1 text-[10.5px] text-slate-500">
                    <ArrowRight className="hidden h-3 w-3 text-slate-400 sm:inline" />
                    Sisa Kas
                  </div>
                  <div
                    className={`text-xs font-extrabold ${
                      dipsBelowReserve ? "text-rose-700" : "text-blue-700"
                    }`}
                  >
                    {formatRp(liveCashAfterRp)}
                  </div>
                </div>
              </div>
            </div>

            {exceedsTotalCash && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-800">
                Nilai PO melampaui saldo kas aktif (
                {formatRp(currentCashBalanceRp)}). Kurangi kuantitas atau pilih
                Revisi Ulang.
              </div>
            )}
          </div>
        )}

        {/* Payload View 2: SEND_LOW_STOCK_EMAIL */}
        {approval.payload.kind === "SEND_LOW_STOCK_EMAIL" && (
          <div className="mt-3.5 space-y-3">
            {isEditing ? (
              <div className="space-y-2 text-xs">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Subjek Email:
                  </label>
                  <input
                    type="text"
                    value={alertSubject}
                    onChange={(e) => setAlertSubject(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Isi Catatan Email:
                  </label>
                  <textarea
                    rows={2}
                    value={alertBody}
                    onChange={(e) => setAlertBody(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-900"
                  />
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs">
                <div className="font-bold text-slate-900">{alertSubject}</div>
                <p className="mt-1 text-slate-600">{alertBody}</p>
              </div>
            )}

            {/* Mobile Stacked Cards */}
            <div className="space-y-2 sm:hidden">
              {approval.payload.items.map((item) => (
                <div
                  key={item.productId}
                  className="rounded-xl border border-slate-200 bg-white p-3 text-xs tabular-nums"
                >
                  <div className="font-semibold text-slate-900">
                    {item.productName}
                  </div>
                  <div className="mt-0.5 font-mono text-[10.5px] text-slate-500">
                    {item.sku} &bull; {item.recommendedSupplier}
                  </div>
                  <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2">
                    <span className="font-bold text-rose-700">
                      Sisa {item.currentStock} / min {item.reorderPoint}
                    </span>
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                      Est. ~{item.estimatedDaysLeft} hr
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden overflow-x-auto rounded-xl border border-slate-200 sm:block">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-3 py-2">SKU Menipis</th>
                    <th className="px-3 py-2 text-center">Sisa / Min</th>
                    <th className="px-3 py-2 text-right">Est. Habis</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {approval.payload.items.map((item) => (
                    <tr key={item.productId}>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900">
                          {item.productName}
                        </div>
                        <div className="font-mono text-[10px] text-slate-400">
                          {item.sku} &bull; {item.recommendedSupplier}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-center font-bold text-rose-700">
                        {item.currentStock} / {item.reorderPoint}
                      </td>
                      <td className="px-3 py-2 text-right text-slate-600">
                        ~{item.estimatedDaysLeft} hr
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Payload View 3: APPLY_DEADSTOCK_DISCOUNT */}
        {approval.payload.kind === "APPLY_DEADSTOCK_DISCOUNT" && (
          <div className="mt-3.5 space-y-3">
            {/* Mobile Stacked Cards (Fixes right-side Rp clipping on 390px!) */}
            <div className="space-y-2.5 sm:hidden">
              {approval.payload.items.map((item) => {
                const pct =
                  discounts[item.productId] ?? item.proposedDiscountPercent;
                const newPrice = Math.round(
                  item.originalPriceRp * (1 - pct / 100)
                );
                const margin = newPrice - item.costPriceRp;

                return (
                  <div
                    key={item.productId}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs tabular-nums"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold leading-snug text-slate-900">
                          {item.productName}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          Stok {item.currentStock} &bull; Modal{" "}
                          {formatRp(item.costPriceRp)}
                        </div>
                      </div>
                      {isEditing ? (
                        <input
                          type="number"
                          min={5}
                          max={70}
                          value={pct}
                          onChange={(e) =>
                            setDiscounts((prev) => ({
                              ...prev,
                              [item.productId]: Math.min(
                                70,
                                Math.max(0, Number(e.target.value || 0))
                              ),
                            }))
                          }
                          className="w-16 shrink-0 rounded-lg border border-blue-600 bg-white px-2 py-1 text-center text-xs font-bold"
                        />
                      ) : (
                        <span className="shrink-0 rounded-md border border-amber-200 bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                          -{pct}%
                        </span>
                      )}
                    </div>

                    <div className="mt-2.5 flex items-center justify-between border-t border-slate-200/80 pt-2">
                      <div>
                        <div className="text-[10px] font-semibold uppercase text-slate-400">
                          Harga Awal
                        </div>
                        <div className="text-slate-400 line-through">
                          {formatRp(item.originalPriceRp)}
                        </div>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                      <div className="text-right">
                        <div className="text-[10px] font-semibold uppercase text-blue-600">
                          Harga Promo
                        </div>
                        <div className="font-bold text-blue-700">
                          {formatRp(newPrice)}
                        </div>
                        <div
                          className={`text-[10.5px] font-semibold ${
                            margin >= 0 ? "text-slate-500" : "text-rose-600"
                          }`}
                        >
                          Laba {formatRp(margin)}/pcs
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden overflow-x-auto rounded-xl border border-slate-200 sm:block">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Produk Dead-Stock</th>
                    <th className="px-3 py-2 text-right">Sebelum</th>
                    <th className="px-3 py-2 text-center">Diskon</th>
                    <th className="px-3 py-2 text-right">Sesudah</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {approval.payload.items.map((item) => {
                    const pct =
                      discounts[item.productId] ?? item.proposedDiscountPercent;
                    const newPrice = Math.round(
                      item.originalPriceRp * (1 - pct / 100)
                    );
                    const margin = newPrice - item.costPriceRp;

                    return (
                      <tr key={item.productId}>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-900">
                            {item.productName}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Stok {item.currentStock} &bull; Modal{" "}
                            {formatRp(item.costPriceRp)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right text-slate-400 line-through tabular-nums">
                          {formatRp(item.originalPriceRp)}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          {isEditing ? (
                            <input
                              type="number"
                              min={5}
                              max={70}
                              value={pct}
                              onChange={(e) =>
                                setDiscounts((prev) => ({
                                  ...prev,
                                  [item.productId]: Math.min(
                                    70,
                                    Math.max(0, Number(e.target.value || 0))
                                  ),
                                }))
                              }
                              className="w-14 rounded-lg border border-blue-600 px-1.5 py-1 text-center text-xs font-bold tabular-nums"
                            />
                          ) : (
                            <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-900 tabular-nums">
                              -{pct}%
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="font-bold text-blue-700 tabular-nums">
                            {formatRp(newPrice)}
                          </div>
                          <div
                            className={`text-[10px] font-semibold ${
                              margin >= 0 ? "text-slate-500" : "text-rose-600"
                            }`}
                          >
                            Laba {formatRp(margin)}/pcs
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {isEditing && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">
                  Teks Siaran Promosi:
                </label>
                <textarea
                  rows={2}
                  value={broadcastMsg}
                  onChange={(e) => setBroadcastMsg(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
                />
              </div>
            )}
          </div>
        )}

        {/* Decision Controls */}
        <div className="mt-4 space-y-2.5 border-t border-slate-200/80 pt-3.5">
          <input
            type="text"
            placeholder="Catatan pemilik toko / instruksi revisi (opsional, tercatat di Audit Log)..."
            value={resolutionNote}
            onChange={(e) => setResolutionNote(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
          />

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <button
              type="button"
              disabled={isSubmitting || exceedsTotalCash}
              onClick={() => handleDecision("APPROVE", false)}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50 sm:flex-1"
            >
              {approval.payload.kind === "CREATE_AND_SEND_PO" ? (
                <>
                  <Send className="h-3.5 w-3.5" />
                  Setujui &amp; Kirim PO (Email)
                </>
              ) : approval.payload.kind === "SEND_LOW_STOCK_EMAIL" ? (
                <>
                  <Mail className="h-3.5 w-3.5" />
                  Setujui &amp; Kirim Email
                </>
              ) : (
                <>
                  <Check className="h-3.5 w-3.5" />
                  Setujui &amp; Terapkan
                </>
              )}
            </button>

            <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
              {approval.payload.kind !== "SEND_LOW_STOCK_EMAIL" && (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => handleDecision("REJECT", true)}
                  title="Tolak draf ini dan minta agen menyusun ulang rencana alternatif"
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-amber-600" />
                  Revisi Ulang
                </button>
              )}

              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => handleDecision("REJECT", false)}
                className={`inline-flex items-center justify-center gap-1 rounded-xl border border-rose-200 bg-white px-3 py-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50 ${
                  approval.payload.kind === "SEND_LOW_STOCK_EMAIL"
                    ? "col-span-2"
                    : ""
                }`}
              >
                <X className="h-3.5 w-3.5" />
                Tolak
              </button>
            </div>
          </div>

          <div className="flex items-start gap-1.5 text-[11px] text-slate-500">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600" />
            <span>
              Tidak ada email terkirim, saldo kas berkurang, atau harga berubah
              sebelum Anda menekan Setujui.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
