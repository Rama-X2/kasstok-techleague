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
      className={`overflow-hidden rounded-xl border border-stone-200 border-l-4 bg-white shadow-xs ${
        isCriticalStyle ? "border-l-rose-600" : "border-l-amber-600"
      }`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-stone-100 bg-stone-50/70 px-4 py-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${
                isCriticalStyle
                  ? "bg-rose-100 text-rose-800"
                  : "bg-amber-100 text-amber-900"
              }`}
            >
              Otorisasi Wajib &bull; Risiko{" "}
              {exceedsTotalCash ? "Over-Cash" : approval.riskLevel}
            </span>
            <span className="font-mono text-[11px] text-zinc-400">
              {approval.id}
            </span>
          </div>
          <h3 className="mt-1.5 text-sm font-bold leading-snug text-zinc-900">
            {approval.title}
          </h3>
        </div>

        <button
          type="button"
          onClick={() => setIsEditing((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
            isEditing
              ? "border-blue-900 bg-blue-900 text-white"
              : "border-stone-300 bg-white text-zinc-700 hover:bg-stone-100"
          }`}
        >
          <Edit3 className="h-3.5 w-3.5" />
          {isEditing ? "Selesai Edit" : "Ubah Detail"}
        </button>
      </div>

      <div className="p-4">
        {/* Policy Guardrail Notice */}
        <div className="rounded-lg border border-amber-200/80 bg-amber-50/50 px-3 py-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-amber-900">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" />
            Aturan Guardrail yang Terpicu
          </div>
          <ul className="mt-1 list-inside list-disc space-y-0.5 text-xs text-amber-950/85">
            {approval.guardrailsTriggered.map((reason, idx) => (
              <li key={idx}>{reason}</li>
            ))}
          </ul>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-zinc-600">
          <span className="font-semibold text-zinc-800">Dasar Analisis:</span>{" "}
          {approval.agentReasoning}
        </p>

        {/* Recipient Email Field (Always visible so user knows where Resend sends!) */}
        <div className="mt-3 rounded-lg border border-stone-200 bg-stone-50/70 px-3 py-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-700">
              <Mail className="h-3.5 w-3.5 text-[#1E3A8A]" />
              Email Tujuan (Resend API):
            </span>
            {!isEditing && (
              <span className="font-mono text-[11px] font-bold text-[#1E3A8A]">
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
              className="mt-1.5 w-full rounded-md border border-blue-700 bg-white px-2.5 py-1.5 font-mono text-xs text-zinc-900 focus:outline-none"
            />
          )}
        </div>

        {/* Payload View 1: CREATE_AND_SEND_PO */}
        {approval.payload.kind === "CREATE_AND_SEND_PO" && (
          <div className="mt-3.5 space-y-3">
            <div className="overflow-x-auto rounded-lg border border-stone-200">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-stone-200 bg-stone-50 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  <tr>
                    <th className="px-3 py-2">Produk</th>
                    <th className="px-3 py-2 text-right">Harga</th>
                    <th className="px-3 py-2 text-center">Qty</th>
                    <th className="px-3 py-2 text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 tabular-nums">
                  {approval.payload.items.map((item) => {
                    const qty = poQuantities[item.productId] ?? item.quantity;
                    return (
                      <tr key={item.productId}>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-zinc-900">
                            {item.productName}
                          </div>
                          <div className="font-mono text-[10px] text-zinc-400">
                            {item.sku}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right text-zinc-600">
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
                <label className="block text-[11px] font-semibold text-zinc-600">
                  Catatan pada Purchase Order:
                </label>
                <input
                  type="text"
                  value={poNotes}
                  onChange={(e) => setPoNotes(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-1.5 text-xs text-zinc-800 focus:border-blue-800 focus:outline-none"
                />
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="mb-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <span>Dampak Saldo Kas (Sebelum &rarr; Sesudah)</span>
                <span className="text-slate-600 tabular-nums">
                  Batas Aman: {formatRp(minSafeCashReserveRp)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
                <div>
                  <div className="text-[11px] text-slate-500">Kas Aktif</div>
                  <div className="text-xs font-bold text-slate-900">
                    {formatRp(currentCashBalanceRp)}
                  </div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                <div>
                  <div className="text-[11px] text-amber-800">Nilai PO</div>
                  <div className="text-xs font-extrabold text-amber-800">
                    -{formatRp(liveTotalSpendRp)}
                  </div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                <div className="text-right">
                  <div className="text-[11px] text-slate-500">Sisa Kas</div>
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
                Nilai PO melampaui saldo kas aktif ({formatRp(currentCashBalanceRp)}). Kurangi kuantitas atau pilih Revisi Ulang.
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
                  <label className="block text-[11px] font-semibold text-zinc-600">
                    Subjek Email:
                  </label>
                  <input
                    type="text"
                    value={alertSubject}
                    onChange={(e) => setAlertSubject(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-1.5 text-xs text-zinc-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-zinc-600">
                    Isi Catatan Email:
                  </label>
                  <textarea
                    rows={2}
                    value={alertBody}
                    onChange={(e) => setAlertBody(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-stone-300 p-2 text-xs text-zinc-900"
                  />
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-stone-200 bg-white px-3 py-2.5 text-xs">
                <div className="font-bold text-zinc-900">{alertSubject}</div>
                <p className="mt-1 text-zinc-600">{alertBody}</p>
              </div>
            )}

            <div className="overflow-x-auto rounded-lg border border-stone-200">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-stone-200 bg-stone-50 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  <tr>
                    <th className="px-3 py-2">SKU Menipis</th>
                    <th className="px-3 py-2 text-center">Sisa / Min</th>
                    <th className="px-3 py-2 text-right">Est. Habis</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 tabular-nums">
                  {approval.payload.items.map((item) => (
                    <tr key={item.productId}>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-zinc-900">
                          {item.productName}
                        </div>
                        <div className="font-mono text-[10px] text-zinc-400">
                          {item.sku} &bull; {item.recommendedSupplier}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-center font-mono font-bold text-rose-700">
                        {item.currentStock} / {item.reorderPoint}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-zinc-600">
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
            <div className="overflow-x-auto rounded-lg border border-stone-200">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-stone-200 bg-stone-50 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  <tr>
                    <th className="px-3 py-2">Produk Dead-Stock</th>
                    <th className="px-3 py-2 text-right">Sebelum</th>
                    <th className="px-3 py-2 text-center">Diskon</th>
                    <th className="px-3 py-2 text-right">Sesudah</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 tabular-nums">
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
                          <div className="font-semibold text-zinc-900">
                            {item.productName}
                          </div>
                          <div className="text-[10px] text-zinc-500">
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
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-900 tabular-nums">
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
                              margin >= 0 ? "text-zinc-500" : "text-rose-600"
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
                <label className="block text-[11px] font-semibold text-zinc-600">
                  Teks Siaran Promosi:
                </label>
                <textarea
                  rows={2}
                  value={broadcastMsg}
                  onChange={(e) => setBroadcastMsg(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-stone-300 p-2 text-xs text-zinc-800 focus:border-blue-800 focus:outline-none"
                />
              </div>
            )}
          </div>
        )}

        {/* Decision Controls */}
        <div className="mt-4 space-y-2.5 border-t border-stone-100 pt-3.5">
          <input
            type="text"
            placeholder="Catatan pemilik toko / instruksi revisi (opsional, tercatat di Audit Log)..."
            value={resolutionNote}
            onChange={(e) => setResolutionNote(e.target.value)}
            className="w-full rounded-lg border border-stone-200 bg-stone-50/70 px-3 py-2 text-xs text-zinc-800 placeholder:text-zinc-400 focus:border-blue-800 focus:bg-white focus:outline-none"
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isSubmitting || exceedsTotalCash}
              onClick={() => handleDecision("APPROVE", false)}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#1E3A8A] px-3.5 py-2.5 text-xs font-bold text-white transition hover:bg-[#172554] disabled:opacity-50"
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

            {approval.payload.kind !== "SEND_LOW_STOCK_EMAIL" && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => handleDecision("REJECT", true)}
                title="Tolak draf ini dan minta agen menyusun ulang rencana alternatif"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-2.5 text-xs font-semibold text-zinc-800 transition hover:bg-stone-100 disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5 text-amber-700" />
                Revisi Ulang
              </button>
            )}

            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => handleDecision("REJECT", false)}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" />
              Tolak
            </button>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <ShieldCheck className="h-3.5 w-3.5 text-blue-900" />
            Tidak ada email terkirim, saldo kas berkurang, atau harga berubah sebelum Anda menekan Setujui.
          </div>
        </div>
      </div>
    </div>
  );
}
