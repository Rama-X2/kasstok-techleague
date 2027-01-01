"use client";

import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Edit3,
  Mail,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from "lucide-react";
import { PendingApproval, Supplier } from "@/types/kasstok";
import { formatRp } from "@/lib/pdf-po";

export interface ApprovalResolveRequest {
  approvalId: string;
  decision: "APPROVE" | "REJECT";
  requestId: string;
  draftVersion?: number;
  resolutionNote?: string;
  editedRecipientEmail?: string;
  editedPoItems?: Array<{ productId: string; quantity: number }>;
  editedPoNotes?: string;
  editedDiscounts?: Array<{ productId: string; discountPercent: number }>;
  editedBroadcastMessage?: string;
  editedAlertSubject?: string;
  editedAlertBody?: string;
}

export interface ApprovalReviseRequest {
  approvalId: string;
  reason: string;
  maxBudgetRp?: number;
  maxDiscountPercent?: number;
  productIds?: string[];
}

interface ApprovalGateCardProps {
  approval: PendingApproval;
  previousApproval?: PendingApproval;
  suppliers?: Supplier[];
  currentCashBalanceRp: number;
  minSafeCashReserveRp: number;
  maxAutoSpendRp: number;
  maxAutoDiscountPercent: number;
  isBusyExternal?: boolean;
  onResolve: (payload: ApprovalResolveRequest) => Promise<void>;
  onRevise: (payload: ApprovalReviseRequest) => Promise<void>;
}

function makeClientRequestId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `REQ-${crypto.randomUUID().slice(0, 12).toUpperCase()}`;
  }
  return `REQ-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

function buildDecisionHeadline(
  approval: PendingApproval,
  poQuantities: Record<string, number>
): string {
  if (approval.payload.kind === "CREATE_AND_SEND_PO") {
    const items = approval.payload.items;
    if (items.length === 1) {
      const it = items[0];
      const qty = poQuantities[it.productId] ?? it.quantity;
      const shortName = it.productName.split(" ").slice(0, 3).join(" ");
      return `Beli ${qty} ${shortName} dari ${approval.payload.supplierCity}`;
    }
    const totalUnits = items.reduce(
      (sum, it) => sum + (poQuantities[it.productId] ?? it.quantity),
      0
    );
    return `Beli ${items.length} SKU (${totalUnits} unit) dari ${approval.payload.supplierCity}`;
  }
  if (approval.payload.kind === "APPLY_DEADSTOCK_DISCOUNT") {
    return `Terapkan promo stok mengendap (${approval.payload.items.length} SKU)`;
  }
  return `Kirim peringatan stok menipis (${approval.payload.items.length} SKU)`;
}

export function ApprovalGateCard({
  approval,
  previousApproval,
  suppliers = [],
  currentCashBalanceRp,
  minSafeCashReserveRp,
  maxAutoSpendRp,
  maxAutoDiscountPercent,
  isBusyExternal = false,
  onResolve,
  onRevise,
}: ApprovalGateCardProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [isRevisingPanelOpen, setIsRevisingPanelOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [resolutionNote, setResolutionNote] = useState("");
  const [reviseBudgetRp, setReviseBudgetRp] = useState<string>(() => {
    if (approval.payload.kind === "CREATE_AND_SEND_PO") {
      const spend = approval.financialImpact.totalSpendRp;
      return spend > 350_000
        ? String(Math.max(350_000, Math.round(spend * 0.7)))
        : "";
    }
    return "";
  });
  const [reviseDiscountPct, setReviseDiscountPct] = useState<string>(() => {
    if (approval.payload.kind === "APPLY_DEADSTOCK_DISCOUNT") {
      return String(Math.min(10, maxAutoDiscountPercent));
    }
    return "";
  });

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

  const supplierRecord = useMemo(() => {
    if (approval.payload.kind !== "CREATE_AND_SEND_PO") return undefined;
    const supId = approval.payload.supplierId;
    return suppliers.find((s) => s.id === supId);
  }, [approval.payload, suppliers]);

  const spendableRoomRp = Math.max(
    0,
    currentCashBalanceRp - minSafeCashReserveRp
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

  const moqViolations = useMemo(() => {
    if (approval.payload.kind !== "CREATE_AND_SEND_PO" || !supplierRecord) {
      return [] as string[];
    }
    const msgs: string[] = [];
    for (const item of approval.payload.items) {
      const qty = poQuantities[item.productId] ?? item.quantity;
      const offer = supplierRecord.offers.find(
        (o) => o.productId === item.productId
      );
      if (offer && qty < offer.moq) {
        msgs.push(
          `${item.sku}: jumlah ${qty} di bawah MOQ pemasok (${offer.moq} unit).`
        );
      }
      if (!Number.isInteger(qty) || qty < 1) {
        msgs.push(`${item.sku}: jumlah wajib bilangan bulat minimal 1.`);
      }
    }
    return msgs;
  }, [approval.payload, poQuantities, supplierRecord]);

  const exceedsTotalCash =
    approval.payload.kind === "CREATE_AND_SEND_PO" &&
    liveTotalSpendRp > currentCashBalanceRp;

  const dipsBelowReserve =
    approval.payload.kind === "CREATE_AND_SEND_PO" &&
    liveCashAfterRp < minSafeCashReserveRp;

  const reserveShortfallRp = dipsBelowReserve
    ? minSafeCashReserveRp - liveCashAfterRp
    : 0;

  const exceedsRiskEscalation =
    approval.payload.kind === "CREATE_AND_SEND_PO" &&
    liveTotalSpendRp > maxAutoSpendRp;

  const discountViolations = useMemo(() => {
    if (approval.payload.kind !== "APPLY_DEADSTOCK_DISCOUNT") {
      return [] as string[];
    }
    const msgs: string[] = [];
    for (const item of approval.payload.items) {
      const pct = discounts[item.productId] ?? item.proposedDiscountPercent;
      const discounted = Math.round(item.originalPriceRp * (1 - pct / 100));
      if (pct < 1 || pct > maxAutoDiscountPercent) {
        msgs.push(
          `${item.sku}: diskon ${pct}% di luar plafon keras promo demo (1%-${maxAutoDiscountPercent}%).`
        );
      } else if (discounted <= item.costPriceRp) {
        msgs.push(
          `${item.sku}: harga promo ${formatRp(discounted)} tidak boleh <= HPP (${formatRp(item.costPriceRp)}).`
        );
      }
    }
    return msgs;
  }, [approval.payload, discounts, maxAutoDiscountPercent]);

  const emailInvalid = !/^[a-z0-9._%+-]+@demo\.kasstok\.id$/i.test(
    recipientEmail.trim()
  );

  const blockingReasons: string[] = [];
  if (emailInvalid) {
    blockingReasons.push(
      "Alamat email tampilan harus memakai domain sintetis @demo.kasstok.id."
    );
  }
  if (exceedsTotalCash) {
    blockingReasons.push(
      `Nilai PO (${formatRp(liveTotalSpendRp)}) melebihi saldo kas aktif (${formatRp(currentCashBalanceRp)}).`
    );
  } else if (dipsBelowReserve) {
    blockingReasons.push(
      `Sisa kas (${formatRp(liveCashAfterRp)}) menembus cadangan minimum (${formatRp(minSafeCashReserveRp)}) sebesar ${formatRp(reserveShortfallRp)}. Gunakan Revisi Ulang atau kurangi jumlah.`
    );
  }
  blockingReasons.push(...moqViolations, ...discountViolations);

  const approveBlocked =
    isSubmitting || isBusyExternal || blockingReasons.length > 0;

  const decisionHeadline = buildDecisionHeadline(approval, poQuantities);

  // Build structured revision comparison (plafon, pemasok, unit, nilai, hari kirim, alasan)
  const revisionComparison = useMemo(() => {
    if (!approval.supersedesApprovalId) return null;
    if (
      approval.payload.kind === "CREATE_AND_SEND_PO" &&
      previousApproval?.payload.kind === "CREATE_AND_SEND_PO"
    ) {
      const oldUnits = previousApproval.payload.items.reduce(
        (s, i) => s + i.quantity,
        0
      );
      const newUnits = approval.payload.items.reduce(
        (s, i) => s + i.quantity,
        0
      );
      const oldVal = previousApproval.payload.items.reduce(
        (s, i) => s + i.subtotalRp,
        0
      );
      const newVal = approval.payload.items.reduce(
        (s, i) => s + i.subtotalRp,
        0
      );
      return {
        plafon:
          previousApproval.payload.targetBudgetRp !== undefined &&
          approval.payload.targetBudgetRp !== undefined
            ? `${formatRp(previousApproval.payload.targetBudgetRp)} -> ${formatRp(approval.payload.targetBudgetRp)}`
            : approval.payload.targetBudgetRp !== undefined
              ? formatRp(approval.payload.targetBudgetRp)
              : "Sesuai ruang kas",
        pemasok: `${previousApproval.payload.supplierName} (${previousApproval.payload.supplierCity}) -> ${approval.payload.supplierName} (${approval.payload.supplierCity})`,
        unit: `${oldUnits} unit -> ${newUnits} unit`,
        nilai: `${formatRp(oldVal)} -> ${formatRp(newVal)}`,
        hariKirim: `${previousApproval.payload.leadTimeDays} hari -> ${approval.payload.leadTimeDays} hari`,
        alasan:
          approval.revisionReason ||
          approval.revisionChanges?.join("; ") ||
          "Penyesuaian plafon anggaran dan syarat MOQ.",
      };
    }
    if (approval.revisionChanges && approval.revisionChanges.length > 0) {
      return {
        plafon:
          approval.payload.kind === "CREATE_AND_SEND_PO" &&
          approval.payload.targetBudgetRp !== undefined
            ? formatRp(approval.payload.targetBudgetRp)
            : "-",
        pemasok:
          approval.payload.kind === "CREATE_AND_SEND_PO"
            ? `${approval.payload.supplierName} (${approval.payload.supplierCity})`
            : "-",
        unit:
          approval.payload.kind === "CREATE_AND_SEND_PO"
            ? `${approval.payload.items.reduce((s, i) => s + i.quantity, 0)} unit`
            : "-",
        nilai: formatRp(approval.financialImpact.totalSpendRp),
        hariKirim:
          approval.payload.kind === "CREATE_AND_SEND_PO"
            ? `${approval.payload.leadTimeDays} hari`
            : "-",
        alasan:
          approval.revisionReason || approval.revisionChanges.join("; "),
      };
    }
    return null;
  }, [approval, previousApproval]);

  const handleDecision = async (decision: "APPROVE" | "REJECT") => {
    if (isSubmitting || isBusyExternal) return;
    if (decision === "APPROVE" && blockingReasons.length > 0) return;
    setIsSubmitting(true);
    const requestId = makeClientRequestId();
    try {
      if (approval.payload.kind === "CREATE_AND_SEND_PO") {
        await onResolve({
          approvalId: approval.id,
          decision,
          requestId,
          draftVersion: approval.draftVersion ?? 1,
          resolutionNote,
          editedRecipientEmail: recipientEmail,
          editedPoItems: approval.payload.items.map((i) => ({
            productId: i.productId,
            quantity: poQuantities[i.productId] ?? i.quantity,
          })),
          editedPoNotes: poNotes,
        });
      } else if (approval.payload.kind === "SEND_LOW_STOCK_EMAIL") {
        await onResolve({
          approvalId: approval.id,
          decision,
          requestId,
          draftVersion: approval.draftVersion ?? 1,
          resolutionNote,
          editedRecipientEmail: recipientEmail,
          editedAlertSubject: alertSubject,
          editedAlertBody: alertBody,
        });
      } else {
        await onResolve({
          approvalId: approval.id,
          decision,
          requestId,
          draftVersion: approval.draftVersion ?? 1,
          resolutionNote,
          editedRecipientEmail: recipientEmail,
          editedDiscounts: approval.payload.items.map((i) => ({
            productId: i.productId,
            discountPercent:
              discounts[i.productId] ?? i.proposedDiscountPercent,
          })),
          editedBroadcastMessage: broadcastMsg,
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReviseClick = async () => {
    if (isSubmitting || isBusyExternal) return;
    setIsSubmitting(true);
    try {
      if (approval.payload.kind === "CREATE_AND_SEND_PO") {
        const cleanedDigits = reviseBudgetRp.replace(/[^\d]/g, "");
        const parsedBudget =
          cleanedDigits.length > 0 ? Number(cleanedDigits) : undefined;
        await onRevise({
          approvalId: approval.id,
          reason:
            resolutionNote.trim() ||
            (parsedBudget !== undefined
              ? `Revisi plafon anggaran menjadi Rp${parsedBudget.toLocaleString("id-ID")}`
              : ""),
          maxBudgetRp: parsedBudget,
          productIds: approval.payload.items.map((i) => i.productId),
        });
      } else if (approval.payload.kind === "APPLY_DEADSTOCK_DISCOUNT") {
        const parsedPct =
          reviseDiscountPct.trim() !== ""
            ? Math.round(Number(reviseDiscountPct))
            : undefined;
        await onRevise({
          approvalId: approval.id,
          reason:
            resolutionNote.trim() ||
            (parsedPct !== undefined
              ? `Revisi diskon promo menjadi ${parsedPct}%`
              : ""),
          maxDiscountPercent: parsedPct,
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const isBlockedStyle =
    approval.riskLevel === "CRITICAL" || blockingReasons.length > 0;

  return (
    <article
      aria-label={`Draf persetujuan ${decisionHeadline}`}
      className={`overflow-hidden rounded-[15px] border border-[#D7E0EB] border-l-4 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.06)] ${
        isBlockedStyle ? "border-l-[#B91C1C]" : "border-l-[#92400E]"
      }`}
    >
      {/* 1. Decision Headline & Draft Status */}
      <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-[#D7E0EB] bg-[#F8FAFC] px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold ${
                isBlockedStyle
                  ? "border-rose-300 bg-rose-50 text-[#B91C1C]"
                  : "border-amber-300 bg-amber-50 text-[#92400E]"
              }`}
            >
              {isBlockedStyle ? (
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {blockingReasons.length > 0
                  ? "Diblokir kebijakan"
                  : "Menunggu persetujuan"}
              </span>
            </span>
            <span className="font-mono text-xs text-[#475569]">
              {approval.id}
            </span>
            {approval.supersedesApprovalId && (
              <span className="rounded-md border border-blue-200 bg-[#EFF6FF] px-2 py-0.5 font-mono text-xs font-semibold text-[#1D4ED8]">
                Revisi dari {approval.supersedesApprovalId}
              </span>
            )}
          </div>
          <h3 className="mt-1.5 text-base font-bold leading-snug text-[#0F172A]">
            {decisionHeadline}
          </h3>
          {approval.payload.kind === "CREATE_AND_SEND_PO" && (
            <p className="mt-0.5 text-xs text-[#475569]">
              {approval.payload.supplierName} ({approval.payload.supplierCity})
              &bull; Estimasi kirim {approval.payload.leadTimeDays} hari
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => setIsEditing((v) => !v)}
          className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
            isEditing
              ? "border-[#1D4ED8] bg-[#1D4ED8] text-white"
              : "border-[#D7E0EB] bg-white text-[#0F172A] hover:bg-[#F4F7FB]"
          }`}
        >
          <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isEditing ? "Selesai edit" : "Ubah Detail"}</span>
        </button>
      </div>

      <div className="space-y-3.5 p-4">
        {/* 2. Revision Diff Summary (plafon, pemasok, unit, nilai, hari kirim, alasan) */}
        {revisionComparison && (
          <div className="rounded-xl border border-blue-200 bg-[#EFF6FF]/75 p-3 text-xs text-[#0F172A]">
            <div className="font-bold text-[#1D4ED8]">
              Perubahan dari rencana sebelumnya
            </div>
            <dl className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2 tabular-nums">
              <div>
                <dt className="font-semibold text-[#475569]">Plafon</dt>
                <dd className="font-medium text-[#0F172A]">
                  {revisionComparison.plafon}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#475569]">Hari kirim</dt>
                <dd className="font-medium text-[#0F172A]">
                  {revisionComparison.hariKirim}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="font-semibold text-[#475569]">Pemasok</dt>
                <dd className="font-medium text-[#0F172A]">
                  {revisionComparison.pemasok}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#475569]">Unit</dt>
                <dd className="font-medium text-[#0F172A]">
                  {revisionComparison.unit}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#475569]">Nilai</dt>
                <dd className="font-bold text-[#1D4ED8]">
                  {revisionComparison.nilai}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="font-semibold text-[#475569]">Alasan revisi</dt>
                <dd className="text-[#0F172A]">{revisionComparison.alasan}</dd>
              </div>
            </dl>
          </div>
        )}

        {/* 3. Concise Selection Reason (not repeated across panels) */}
        <div className="text-sm leading-relaxed text-[#475569]">
          <span className="font-semibold text-[#0F172A]">Alasan pemilihan: </span>
          {approval.agentReasoning}
        </div>

        {approval.resolutionNote && approval.status === "PENDING" && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-[#92400E]">
            Catatan revisi sebelumnya: {approval.resolutionNote}
          </div>
        )}

        {/* 4. Cash Impact Unified 4-Box View (Kas sebelum, Nominal, Sisa kas, Cadangan) */}
        {approval.payload.kind === "CREATE_AND_SEND_PO" && (
          <div className="rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-1 text-xs font-semibold text-[#475569]">
              <span>Dampak kas atas keputusan ini</span>
              <span className="tabular-nums text-[#047857]">
                Ruang belanja: {formatRp(spendableRoomRp)}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 tabular-nums">
              <div className="rounded-lg border border-[#D7E0EB] bg-white p-2">
                <div className="text-xs text-[#475569]">Kas sebelum</div>
                <div className="mt-0.5 text-sm font-bold text-[#0F172A]">
                  {formatRp(currentCashBalanceRp)}
                </div>
              </div>
              <div className="rounded-lg border border-[#D7E0EB] bg-white p-2">
                <div className="text-xs text-[#475569]">Nominal PO</div>
                <div className="mt-0.5 text-sm font-bold text-[#92400E]">
                  -{formatRp(liveTotalSpendRp)}
                </div>
              </div>
              <div className="rounded-lg border border-[#D7E0EB] bg-white p-2">
                <div className="text-xs text-[#475569]">Sisa kas</div>
                <div
                  className={`mt-0.5 text-sm font-bold ${
                    dipsBelowReserve ? "text-[#B91C1C]" : "text-[#1D4ED8]"
                  }`}
                >
                  {formatRp(liveCashAfterRp)}
                </div>
              </div>
              <div className="rounded-lg border border-[#D7E0EB] bg-white p-2">
                <div className="text-xs text-[#475569]">Cadangan min.</div>
                <div className="mt-0.5 text-sm font-bold text-[#0F172A]">
                  {formatRp(minSafeCashReserveRp)}
                </div>
              </div>
            </div>

            {exceedsRiskEscalation && !dipsBelowReserve && (
              <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-[#92400E]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Eskalasi risiko: nilai PO melampaui ambang eskalasi{" "}
                  <strong>{formatRp(maxAutoSpendRp)}</strong>. Periksa kembali
                  sebelum menyetujui.
                </span>
              </div>
            )}
          </div>
        )}

        {/* 5. Synthetic Recipient */}
        <div className="rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] px-3 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <label
              htmlFor={`email-${approval.id}`}
              className="inline-flex items-center gap-1.5 font-semibold text-[#475569]"
            >
              <Mail className="h-3.5 w-3.5 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
              <span>Penerima sintetis (Resend)</span>
            </label>
            {!isEditing && (
              <span className="break-all font-mono text-xs font-semibold text-[#1D4ED8]">
                {recipientEmail}
              </span>
            )}
          </div>
          {isEditing && (
            <input
              id={`email-${approval.id}`}
              type="email"
              value={recipientEmail}
              onChange={(e) => setRecipientEmail(e.target.value)}
              placeholder="nama@demo.kasstok.id"
              className="mt-1.5 min-h-[40px] w-full rounded-lg border border-[#1D4ED8] bg-white px-3 py-1.5 font-mono text-xs text-[#0F172A]"
            />
          )}
        </div>

        {/* 6. Payload Details (SKU/MOQ/Qty) */}
        {approval.payload.kind === "CREATE_AND_SEND_PO" && (
          <div className="space-y-3">
            {approval.payload.daysOfCover !== undefined &&
              approval.payload.daysOfCover !== null && (
                <div className="rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] px-3 py-2 text-xs text-[#0F172A] tabular-nums">
                  Cakupan stok saat ini:{" "}
                  <strong>~{approval.payload.daysOfCover} hari</strong> &bull;
                  Waktu kirim:{" "}
                  <strong>{approval.payload.leadTimeDays} hari</strong>
                  {approval.payload.projectedGapDays !== undefined &&
                    approval.payload.projectedGapDays !== null && (
                      <>
                        {" "}
                        &bull; Risiko jeda pasokan:{" "}
                        <strong
                          className={
                            approval.payload.projectedGapDays > 0
                              ? "text-[#92400E]"
                              : "text-[#047857]"
                          }
                        >
                          ~{approval.payload.projectedGapDays} hari
                        </strong>
                      </>
                    )}
                </div>
              )}

            <div className="space-y-2">
              {approval.payload.items.map((item) => {
                const qty = poQuantities[item.productId] ?? item.quantity;
                const offer = supplierRecord?.offers.find(
                  (o) => o.productId === item.productId
                );
                const itemMoqBad = offer ? qty < offer.moq : false;
                return (
                  <div
                    key={item.productId}
                    className={`rounded-xl border p-3 text-xs tabular-nums ${
                      itemMoqBad
                        ? "border-rose-300 bg-rose-50/50"
                        : "border-[#D7E0EB] bg-white"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-[#0F172A]">
                          {item.productName}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#475569]">
                          <span className="font-mono font-semibold text-[#0F172A]">
                            {item.sku}
                          </span>
                          <span>&bull; {formatRp(item.unitPriceRp)}/unit</span>
                          {offer && (
                            <span className="font-mono">
                              &bull; MOQ {offer.moq}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs text-[#475569]">Subtotal</div>
                        <div className="text-sm font-bold text-[#0F172A]">
                          {formatRp(qty * item.unitPriceRp)}
                        </div>
                      </div>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2">
                      <label
                        htmlFor={`qty-${approval.id}-${item.productId}`}
                        className="text-xs font-semibold text-[#475569]"
                      >
                        Jumlah pesanan (unit)
                      </label>
                      {isEditing ? (
                        <input
                          id={`qty-${approval.id}-${item.productId}`}
                          type="number"
                          min={1}
                          max={10000}
                          value={qty}
                          onChange={(e) =>
                            setPoQuantities((prev) => ({
                              ...prev,
                              [item.productId]: Math.max(
                                0,
                                Math.round(Number(e.target.value || 0))
                              ),
                            }))
                          }
                          className="min-h-[40px] w-24 rounded-lg border border-[#1D4ED8] bg-white px-2.5 py-1 text-center font-mono text-sm font-bold text-[#0F172A]"
                        />
                      ) : (
                        <span className="rounded-lg border border-[#D7E0EB] bg-[#F8FAFC] px-2.5 py-1 font-mono text-xs font-bold text-[#0F172A]">
                          {qty} unit
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {isEditing && (
              <div>
                <label
                  htmlFor={`po-notes-${approval.id}`}
                  className="block text-xs font-semibold text-[#475569]"
                >
                  Catatan pada Purchase Order
                </label>
                <input
                  id={`po-notes-${approval.id}`}
                  type="text"
                  value={poNotes}
                  onChange={(e) => setPoNotes(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.preventDefault();
                  }}
                  className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] bg-white px-3 py-1.5 text-sm text-[#0F172A]"
                />
              </div>
            )}

            <div className="rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] px-3 py-2 text-xs text-[#475569]">
              Mode demo:{" "}
              <strong className="text-[#0F172A]">
                Pembelian dan penerimaan disimulasikan saat disetujui
              </strong>{" "}
              (bukan klaim barang telah dikirim pemasok).
            </div>
          </div>
        )}

        {approval.payload.kind === "SEND_LOW_STOCK_EMAIL" && (
          <div className="space-y-2.5">
            {isEditing ? (
              <div className="space-y-2 text-xs">
                <div>
                  <label
                    htmlFor={`alert-sub-${approval.id}`}
                    className="block font-semibold text-[#475569]"
                  >
                    Subjek email peringatan
                  </label>
                  <input
                    id={`alert-sub-${approval.id}`}
                    type="text"
                    value={alertSubject}
                    onChange={(e) => setAlertSubject(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.preventDefault();
                    }}
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] px-3 py-1.5 text-sm text-[#0F172A]"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`alert-body-${approval.id}`}
                    className="block font-semibold text-[#475569]"
                  >
                    Catatan email
                  </label>
                  <textarea
                    id={`alert-body-${approval.id}`}
                    rows={2}
                    value={alertBody}
                    onChange={(e) => setAlertBody(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#D7E0EB] p-2.5 text-sm text-[#0F172A]"
                  />
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] px-3 py-2.5 text-xs">
                <div className="font-bold text-[#0F172A]">{alertSubject}</div>
                <p className="mt-1 text-[#475569]">{alertBody}</p>
              </div>
            )}

            <div className="space-y-2">
              {approval.payload.items.map((item) => (
                <div
                  key={item.productId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D7E0EB] bg-white px-3 py-2 text-xs tabular-nums"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[#0F172A]">
                      {item.productName}
                    </div>
                    <div className="font-mono text-xs text-[#475569]">
                      {item.sku} &bull; {item.recommendedSupplier}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-[#B91C1C]">
                      Sisa {item.currentStock} / min {item.reorderPoint}
                    </div>
                    <div className="text-xs text-[#475569]">
                      {item.estimatedDaysLeft !== null
                        ? `~${item.estimatedDaysLeft} hari`
                        : "Estimasi tidak tersedia"}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {approval.payload.kind === "APPLY_DEADSTOCK_DISCOUNT" && (
          <div className="space-y-2.5">
            <div className="space-y-2">
              {approval.payload.items.map((item) => {
                const pct =
                  discounts[item.productId] ?? item.proposedDiscountPercent;
                const newPrice = Math.round(
                  item.originalPriceRp * (1 - pct / 100)
                );
                const margin = newPrice - item.costPriceRp;
                const rowBad =
                  pct < 1 ||
                  pct > maxAutoDiscountPercent ||
                  newPrice <= item.costPriceRp;

                return (
                  <div
                    key={item.productId}
                    className={`rounded-xl border p-3 text-xs tabular-nums ${
                      rowBad
                        ? "border-rose-300 bg-rose-50/50"
                        : "border-[#D7E0EB] bg-white"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-[#0F172A]">
                          {item.productName}
                        </div>
                        <div className="mt-0.5 text-xs text-[#475569]">
                          <span className="font-mono">{item.sku}</span> &bull;
                          Stok {item.currentStock} &bull; HPP{" "}
                          {formatRp(item.costPriceRp)}
                        </div>
                      </div>
                      {isEditing ? (
                        <input
                          type="number"
                          aria-label={`Diskon persen untuk ${item.productName}`}
                          min={1}
                          max={maxAutoDiscountPercent}
                          value={pct}
                          onChange={(e) =>
                            setDiscounts((prev) => ({
                              ...prev,
                              [item.productId]: Math.max(
                                0,
                                Math.round(Number(e.target.value || 0))
                              ),
                            }))
                          }
                          className="min-h-[40px] w-20 rounded-lg border border-[#1D4ED8] bg-white px-2 py-1 text-center font-mono text-sm font-bold text-[#0F172A]"
                        />
                      ) : (
                        <span className="rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-xs font-bold text-[#92400E]">
                          -{pct}%
                        </span>
                      )}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2">
                      <span className="text-[#475569] line-through">
                        {formatRp(item.originalPriceRp)}
                      </span>
                      <span className="font-bold text-[#1D4ED8]">
                        {formatRp(newPrice)}{" "}
                        <span
                          className={`font-semibold ${
                            margin > 0 ? "text-[#047857]" : "text-[#B91C1C]"
                          }`}
                        >
                          (laba {formatRp(margin)}/pcs)
                        </span>
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {isEditing && (
              <div>
                <label
                  htmlFor={`broadcast-${approval.id}`}
                  className="block text-xs font-semibold text-[#475569]"
                >
                  Teks siaran promosi
                </label>
                <textarea
                  id={`broadcast-${approval.id}`}
                  rows={2}
                  value={broadcastMsg}
                  onChange={(e) => setBroadcastMsg(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#D7E0EB] p-2.5 text-sm text-[#0F172A]"
                />
              </div>
            )}
          </div>
        )}

        {/* Inline Blocking Policy Explanation right next to numbers & actions */}
        {blockingReasons.length > 0 && (
          <div
            role="alert"
            className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-[#B91C1C]"
          >
            <div className="flex items-center gap-1.5 font-bold">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Persetujuan diblokir aturan kebijakan</span>
            </div>
            <ul className="mt-1 list-inside list-disc space-y-0.5">
              {blockingReasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
            {approval.payload.kind !== "SEND_LOW_STOCK_EMAIL" && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={() => setIsRevisingPanelOpen(true)}
                  className="font-bold text-[#1D4ED8] underline underline-offset-2 hover:text-[#1E40AF]"
                >
                  Gunakan Revisi Ulang dengan plafon lebih sesuai
                </button>
              </div>
            )}
          </div>
        )}

        {/* 7. Revision Inputs (Expandable or visible when revising) + Owner Note */}
        <div className="space-y-3 border-t border-[#D7E0EB] pt-3.5">
          {approval.payload.kind !== "SEND_LOW_STOCK_EMAIL" && (
            <div className="rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] p-3">
              {approval.payload.kind === "CREATE_AND_SEND_PO" ? (
                <div>
                  <label
                    htmlFor={`revise-budget-${approval.id}`}
                    className="block text-xs font-semibold text-[#0F172A]"
                  >
                    Anggaran Revisi (Rp) - opsional untuk Revisi Ulang
                  </label>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <input
                      id={`revise-budget-${approval.id}`}
                      type="number"
                      min={0}
                      step={50000}
                      value={reviseBudgetRp}
                      onChange={(e) => setReviseBudgetRp(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.preventDefault();
                      }}
                      placeholder="Contoh: 350000"
                      className="min-h-[40px] flex-1 rounded-xl border border-[#D7E0EB] bg-white px-3 py-1.5 font-mono text-sm font-semibold text-[#0F172A] tabular-nums"
                    />
                    {isRevisingPanelOpen && (
                      <button
                        type="button"
                        disabled={isSubmitting || isBusyExternal}
                        onClick={handleReviseClick}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#92400E] px-3.5 py-2 text-xs font-bold text-white hover:bg-amber-900 disabled:opacity-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Proses Revisi</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div>
                  <label
                    htmlFor={`revise-discount-${approval.id}`}
                    className="block text-xs font-semibold text-[#0F172A]"
                  >
                    Target Diskon Revisi (%) - maks {maxAutoDiscountPercent}%
                  </label>
                  <input
                    id={`revise-discount-${approval.id}`}
                    type="number"
                    min={1}
                    max={maxAutoDiscountPercent}
                    value={reviseDiscountPct}
                    onChange={(e) => setReviseDiscountPct(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.preventDefault();
                    }}
                    placeholder="Contoh: 10"
                    className="mt-1.5 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] bg-white px-3 py-1.5 font-mono text-sm font-semibold text-[#0F172A] tabular-nums"
                  />
                </div>
              )}
            </div>
          )}

          <div>
            <label
              htmlFor={`owner-note-${approval.id}`}
              className="block text-xs font-semibold text-[#475569]"
            >
              Catatan pemilik toko (tercatat di Riwayat audit demo)
            </label>
            <input
              id={`owner-note-${approval.id}`}
              type="text"
              placeholder="Misal: Sesuaikan dengan anggaran minggu ini..."
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              onKeyDown={(e) => {
                // Never auto-approve or submit when pressing Enter inside note input!
                if (e.key === "Enter") {
                  e.preventDefault();
                }
              }}
              className="mt-1 min-h-[42px] w-full rounded-xl border border-[#D7E0EB] bg-white px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#475569]/70"
            />
          </div>

          {/* 8. Distinct Action Buttons (icons + labels, min-h 44px) */}
          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={approveBlocked}
              onClick={() => handleDecision("APPROVE")}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-4 py-2.5 text-sm font-bold text-white shadow-xs hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
            >
              {approval.payload.kind === "CREATE_AND_SEND_PO" ? (
                <>
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>Setujui &amp; Kirim PO (Email)</span>
                </>
              ) : approval.payload.kind === "SEND_LOW_STOCK_EMAIL" ? (
                <>
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  <span>Setujui &amp; Kirim Email</span>
                </>
              ) : (
                <>
                  <Check className="h-4 w-4" aria-hidden="true" />
                  <span>Setujui &amp; Terapkan Promo</span>
                </>
              )}
            </button>

            <div className="grid grid-cols-2 gap-2">
              {approval.payload.kind !== "SEND_LOW_STOCK_EMAIL" && (
                <button
                  type="button"
                  disabled={isSubmitting || isBusyExternal}
                  onClick={handleReviseClick}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50/70 px-3 py-2 text-xs font-bold text-[#92400E] hover:bg-amber-100/80 disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Revisi Ulang</span>
                </button>
              )}

              <button
                type="button"
                disabled={isSubmitting || isBusyExternal}
                onClick={() => handleDecision("REJECT")}
                className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs font-bold text-[#B91C1C] hover:bg-rose-50 disabled:opacity-50 ${
                  approval.payload.kind === "SEND_LOW_STOCK_EMAIL"
                    ? "col-span-2"
                    : ""
                }`}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tolak</span>
              </button>
            </div>
          </div>

          <div className="flex items-start gap-2 text-xs text-[#475569]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#047857]" aria-hidden="true" />
            <span>
              Belum ada uang keluar, stok berubah, atau email terkirim sebelum
              Anda menekan tombol Setujui secara eksplisit.
            </span>
          </div>
        </div>
      </div>
    </article>
  );
}

export function buildShortPoBadgeLabel(status?: string): {
  label: string;
  toneClass: string;
  icon: "ok" | "sim" | "warn" | "fail";
} {
  switch (status) {
    case "ACCEPTED":
      return {
        label: "Diterima penyedia Resend",
        toneClass: "border-emerald-300 bg-emerald-50 text-[#047857]",
        icon: "ok",
      };
    case "SIMULATED":
      return {
        label: "Simulasi lokal (belum dikirim ke surel nyata)",
        toneClass: "border-[#D7E0EB] bg-[#F4F7FB] text-[#0F172A]",
        icon: "sim",
      };
    case "UNKNOWN":
      return {
        label: "Status email belum pasti (UNKNOWN)",
        toneClass: "border-amber-300 bg-amber-50 text-[#92400E]",
        icon: "warn",
      };
    case "FAILED":
      return {
        label: "PO disetujui, email gagal",
        toneClass: "border-rose-300 bg-rose-50 text-[#B91C1C]",
        icon: "fail",
      };
    default:
      return {
        label: "Menunggu konfirmasi pengiriman",
        toneClass: "border-blue-200 bg-[#EFF6FF] text-[#1D4ED8]",
        icon: "sim",
      };
  }
}

export function DecisionStatusIcon({
  kind,
}: {
  kind: "ok" | "sim" | "warn" | "fail";
}) {
  if (kind === "ok") {
    return <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  }
  if (kind === "fail") {
    return <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  }
  return <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
}
