"use client";

import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Edit3,
  Mail,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  KasStokDatabase,
  PendingApproval,
  RiskEscalationConfirmation,
} from "@/types/kasstok";
import {
  evaluateDiscountPolicy,
  evaluatePoPolicy,
  parseRevisionBudgetInput,
  resolvePlanApprovalContext,
  validateRiskEscalationConfirmation,
} from "@/lib/agent/policy";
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
  riskEscalationConfirm?: RiskEscalationConfirmation;
}

export interface ApprovalReviseRequest {
  approvalId: string;
  reason: string;
  maxBudgetRp?: number;
  maxDiscountPercent?: number;
  productIds?: string[];
}

interface ApprovalGateCardProps {
  db: KasStokDatabase;
  approval: PendingApproval;
  previousApproval?: PendingApproval;
  resendConfigured: boolean;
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

function formatSignedRpNoBreak(val: number): string {
  const rounded = Math.round(val);
  if (rounded < 0) return `-${formatRp(Math.abs(rounded))}`;
  return formatRp(rounded);
}

export function ApprovalGateCard({
  db,
  approval,
  previousApproval,
  resendConfigured,
  isBusyExternal = false,
  onResolve,
  onRevise,
}: ApprovalGateCardProps) {
  const currentCashBalanceRp = db.store.cashBalanceRp;
  const minSafeCashReserveRp = db.guardrails.minSafeCashReserveRp;
  const maxAutoSpendRp = db.guardrails.maxAutoSpendRp;
  const maxAutoDiscountPercent = db.guardrails.maxAutoDiscountPercent;
  const draftVersion = approval.draftVersion ?? 1;

  const [isEditing, setIsEditing] = useState(false);
  const [isRevisingPanelOpen, setIsRevisingPanelOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [resolutionNote, setResolutionNote] = useState("");
  const [reviseInputError, setReviseInputError] = useState<string | null>(null);
  const [riskConfirmState, setRiskConfirmState] =
    useState<RiskEscalationConfirmation | null>(null);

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
    return db.suppliers.find((s) => s.id === supId);
  }, [approval.payload, db.suppliers]);

  // Shared server/UI plan context and policy evaluation (single source of truth!)
  const planCtx = useMemo(
    () => resolvePlanApprovalContext(db, approval),
    [db, approval]
  );

  const poEvaluation = useMemo(() => {
    if (approval.payload.kind !== "CREATE_AND_SEND_PO") return null;
    return evaluatePoPolicy({
      db,
      supplierId: approval.payload.supplierId,
      items: approval.payload.items.map((item) => ({
        productId: item.productId,
        quantity: poQuantities[item.productId] ?? item.quantity,
      })),
      explicitCeilingRp: planCtx.planTargetBudgetRp,
      planPaidSpendRp: planCtx.planPaidSpendRp,
      draftCeilingRp: planCtx.draftCeilingRp,
      planAlreadyCommittedRp: 0,
      enforcePlanCeiling: true,
    });
  }, [db, approval.payload, poQuantities, planCtx]);

  const discountEvaluation = useMemo(() => {
    if (approval.payload.kind !== "APPLY_DEADSTOCK_DISCOUNT") return null;
    return evaluateDiscountPolicy({
      db,
      items: approval.payload.items.map((item) => ({
        productId: item.productId,
        discountPercent:
          discounts[item.productId] ?? item.proposedDiscountPercent,
      })),
    });
  }, [db, approval.payload, discounts]);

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

  const dipsBelowReserve =
    approval.payload.kind === "CREATE_AND_SEND_PO" &&
    liveCashAfterRp < minSafeCashReserveRp;

  // Active ceiling shown to owner (distinct from spendable room)
  const ownerCeilingRp =
    planCtx.draftCeilingRp ?? planCtx.planTargetBudgetRp ?? null;
  const effectiveApprovalLimitRp =
    poEvaluation?.effectiveCeilingRp ?? spendableRoomRp;
  const remainingCeilingAfterEditRp =
    ownerCeilingRp !== null
      ? effectiveApprovalLimitRp - liveTotalSpendRp
      : null;

  const emailInvalid = !/^[a-z0-9._+-]{1,48}@demo\.kasstok\.id$/i.test(
    recipientEmail.trim()
  );

  const blockingReasons: string[] = [];
  if (emailInvalid) {
    blockingReasons.push(
      "Alamat email tampilan harus memakai domain sintetis @demo.kasstok.id."
    );
  }
  if (planCtx.requiresRecalculation) {
    blockingReasons.push(
      planCtx.recalculationReason ||
        "Draf lama perlu dihitung ulang lewat Revisi Ulang sebelum disetujui."
    );
  }
  if (poEvaluation && !poEvaluation.allowed) {
    blockingReasons.push(...poEvaluation.errors);
  }
  if (discountEvaluation && !discountEvaluation.allowed) {
    blockingReasons.push(...discountEvaluation.errors);
  }

  // Risk escalation confirmation: bound strictly to (approval.id, draftVersion, liveTotalSpendRp)
  // Expires automatically after any edit because liveTotalSpendRp changes!
  const riskCheck = useMemo(() => {
    if (approval.payload.kind !== "CREATE_AND_SEND_PO") {
      return { required: false, valid: true };
    }
    return validateRiskEscalationConfirmation({
      approvalId: approval.id,
      draftVersion,
      totalSpendRp: liveTotalSpendRp,
      maxAutoSpendRp,
      confirmation: riskConfirmState,
    });
  }, [
    approval.payload.kind,
    approval.id,
    draftVersion,
    liveTotalSpendRp,
    maxAutoSpendRp,
    riskConfirmState,
  ]);

  const hardBlocked = blockingReasons.length > 0;
  const needsExtraRiskConfirm = !hardBlocked && riskCheck.required;
  const approveBlocked =
    isSubmitting ||
    isBusyExternal ||
    hardBlocked ||
    (riskCheck.required && !riskCheck.valid);

  const decisionHeadline = buildDecisionHeadline(approval, poQuantities);

  // Check if owner has edited PO quantities from the revised/current draft
  const hasOwnerQtyEdit =
    approval.payload.kind === "CREATE_AND_SEND_PO" &&
    approval.payload.items.some(
      (i) => (poQuantities[i.productId] ?? i.quantity) !== i.quantity
    );

  // P1 Structured comparison: Usulan awal -> Hasil revisi -> Edit pemilik
  const revisionComparison = useMemo(() => {
    if (approval.payload.kind !== "CREATE_AND_SEND_PO") {
      if (approval.revisionChanges && approval.revisionChanges.length > 0) {
        return {
          mode: "SIMPLE" as const,
          alasan:
            approval.revisionReason || approval.revisionChanges.join("; "),
        };
      }
      return null;
    }

    const curItems = approval.payload.items;
    const curUnits = curItems.reduce((s, i) => s + i.quantity, 0);
    const curVal = curItems.reduce((s, i) => s + i.subtotalRp, 0);
    const curMoqList = curItems
      .map((i) => {
        const off = supplierRecord?.offers.find(
          (o) => o.productId === i.productId
        );
        return off ? `${i.sku}: MOQ ${off.moq}` : null;
      })
      .filter(Boolean);

    const editedUnits = curItems.reduce(
      (s, i) => s + (poQuantities[i.productId] ?? i.quantity),
      0
    );

    if (!approval.supersedesApprovalId && !hasOwnerQtyEdit) {
      return null;
    }

    const prevPo =
      previousApproval?.payload.kind === "CREATE_AND_SEND_PO"
        ? previousApproval.payload
        : null;
    const prevSupplier = prevPo
      ? db.suppliers.find((s) => s.id === prevPo.supplierId)
      : undefined;
    const prevUnits = prevPo
      ? prevPo.items.reduce((s, i) => s + i.quantity, 0)
      : null;
    const prevVal = prevPo
      ? prevPo.items.reduce((s, i) => s + i.subtotalRp, 0)
      : null;
    const prevMoqList = prevPo
      ? prevPo.items
          .map((i) => {
            const off = prevSupplier?.offers.find(
              (o) => o.productId === i.productId
            );
            return off ? `${i.sku}: MOQ ${off.moq}` : null;
          })
          .filter(Boolean)
      : [];

    const prevCeiling = prevPo?.targetBudgetRp;
    const curCeiling = ownerCeilingRp;

    return {
      mode: "PO_COMPARE" as const,
      hasPrevious: Boolean(prevPo),
      plafon:
        prevCeiling !== undefined && curCeiling !== null
          ? `${formatRp(prevCeiling)} -> ${formatRp(curCeiling)}`
          : curCeiling !== null
            ? formatRp(curCeiling)
            : "Sesuai ruang kas",
      pemasok: prevPo
        ? `${prevPo.supplierName} (${prevPo.supplierCity}) -> ${approval.payload.supplierName} (${approval.payload.supplierCity})`
        : `${approval.payload.supplierName} (${approval.payload.supplierCity})`,
      moq:
        prevMoqList.length > 0 && curMoqList.length > 0
          ? `${prevMoqList.join(", ")} -> ${curMoqList.join(", ")}`
          : curMoqList.join(", ") || "-",
      unit: prevUnits !== null
        ? hasOwnerQtyEdit
          ? `${prevUnits} -> ${curUnits} -> ${editedUnits} unit (edit pemilik)`
          : `${prevUnits} unit -> ${curUnits} unit`
        : `${curUnits} unit -> ${editedUnits} unit (edit pemilik)`,
      nilai: prevVal !== null
        ? hasOwnerQtyEdit
          ? `${formatRp(prevVal)} -> ${formatRp(curVal)} -> ${formatRp(liveTotalSpendRp)}`
          : `${formatRp(prevVal)} -> ${formatRp(curVal)}`
        : `${formatRp(curVal)} -> ${formatRp(liveTotalSpendRp)}`,
      sisaPlafon:
        remainingCeilingAfterEditRp !== null
          ? remainingCeilingAfterEditRp >= 0
            ? formatRp(remainingCeilingAfterEditRp)
            : `Melampaui ${formatRp(Math.abs(remainingCeilingAfterEditRp))}`
          : "Tidak ditetapkan",
      hariKirim: prevPo
        ? `${prevPo.leadTimeDays} hari -> ${approval.payload.leadTimeDays} hari`
        : `${approval.payload.leadTimeDays} hari`,
      risikoJeda:
        approval.payload.projectedGapDays !== undefined &&
        approval.payload.projectedGapDays !== null
          ? `~${approval.payload.projectedGapDays} hari (cakupan ~${approval.payload.daysOfCover ?? "-"} hari)`
          : "-",
      alasan:
        approval.revisionReason ||
        approval.revisionChanges?.join("; ") ||
        "Penyesuaian kuantitas atau plafon oleh pemilik.",
    };
  }, [
    approval,
    previousApproval,
    supplierRecord,
    db.suppliers,
    poQuantities,
    hasOwnerQtyEdit,
    ownerCeilingRp,
    liveTotalSpendRp,
    remainingCeilingAfterEditRp,
  ]);

  const handleDecision = async (decision: "APPROVE" | "REJECT") => {
    if (isSubmitting || isBusyExternal) return;
    if (decision === "APPROVE" && approveBlocked) return;
    setIsSubmitting(true);
    const requestId = makeClientRequestId();
    try {
      if (approval.payload.kind === "CREATE_AND_SEND_PO") {
        await onResolve({
          approvalId: approval.id,
          decision,
          requestId,
          draftVersion,
          resolutionNote,
          editedRecipientEmail: recipientEmail,
          editedPoItems: approval.payload.items.map((i) => ({
            productId: i.productId,
            quantity: poQuantities[i.productId] ?? i.quantity,
          })),
          editedPoNotes: poNotes,
          riskEscalationConfirm:
            decision === "APPROVE" && riskCheck.required && riskCheck.valid
              ? {
                  confirmed: true,
                  approvalId: approval.id,
                  draftVersion,
                  totalSpendRp: liveTotalSpendRp,
                }
              : undefined,
        });
      } else if (approval.payload.kind === "SEND_LOW_STOCK_EMAIL") {
        await onResolve({
          approvalId: approval.id,
          decision,
          requestId,
          draftVersion,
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
          draftVersion,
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
    setReviseInputError(null);

    if (approval.payload.kind === "CREATE_AND_SEND_PO") {
      const parsed = parseRevisionBudgetInput(reviseBudgetRp);
      if (parsed.status === "INVALID") {
        setReviseInputError(parsed.reason);
        return;
      }
      if (parsed.status === "EMPTY" && !resolutionNote.trim()) {
        setReviseInputError(
          "Isi Anggaran Revisi (Rp) atau tuliskan nominal plafon pada catatan (misal 350000, 350rb, atau Rp0,35 juta)."
        );
        return;
      }

      const parsedBudget =
        parsed.status === "VALID" ? parsed.amountRp : undefined;
      setIsSubmitting(true);
      try {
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
      } finally {
        setIsSubmitting(false);
      }
    } else if (approval.payload.kind === "APPLY_DEADSTOCK_DISCOUNT") {
      const trimmed = reviseDiscountPct.trim();
      if (trimmed !== "") {
        const num = Number(trimmed);
        if (!Number.isInteger(num) || num < 1 || num > maxAutoDiscountPercent) {
          setReviseInputError(
            `Diskon revisi harus bilangan bulat antara 1% sampai ${maxAutoDiscountPercent}%.`
          );
          return;
        }
      }
      const parsedPct = trimmed !== "" ? Number(trimmed) : undefined;
      setIsSubmitting(true);
      try {
        await onRevise({
          approvalId: approval.id,
          reason:
            resolutionNote.trim() ||
            (parsedPct !== undefined
              ? `Revisi diskon promo menjadi ${parsedPct}%`
              : ""),
          maxDiscountPercent: parsedPct,
        });
      } finally {
        setIsSubmitting(false);
      }
    }
  };

  const isBlockedStyle =
    approval.riskLevel === "CRITICAL" || hardBlocked;
  const shortReason =
    approval.agentReasoning.length > 130
      ? `${approval.agentReasoning.slice(0, 127).trimEnd()}...`
      : approval.agentReasoning;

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
          <div className="flex flex-wrap items-center gap-1.5">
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
                {hardBlocked ? "Diblokir kebijakan" : "Menunggu persetujuan"}
              </span>
            </span>
            {approval.supersedesApprovalId && (
              <span className="rounded-md border border-blue-200 bg-[#EFF6FF] px-2 py-0.5 text-xs font-semibold text-[#1D4ED8]">
                Revisi #{approval.revisionCount ?? 1}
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
        {/* 2. P1 Comparison: Usulan awal -> Hasil revisi -> Edit pemilik */}
        {revisionComparison && revisionComparison.mode === "PO_COMPARE" && (
          <div className="rounded-xl border border-blue-200 bg-[#EFF6FF]/75 p-3 text-xs text-[#0F172A]">
            <div className="font-bold text-[#1D4ED8]">
              {revisionComparison.hasPrevious
                ? "Perbandingan usulan awal, revisi & edit pemilik"
                : "Ringkasan penyesuaian edit pemilik"}
            </div>
            <dl className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2 tabular-nums">
              <div>
                <dt className="font-semibold text-[#475569]">Plafon</dt>
                <dd className="font-medium text-[#0F172A]">
                  {revisionComparison.plafon}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#475569]">Sisa plafon</dt>
                <dd
                  className={`font-bold ${
                    remainingCeilingAfterEditRp !== null &&
                    remainingCeilingAfterEditRp < 0
                      ? "text-[#B91C1C]"
                      : "text-[#047857]"
                  }`}
                >
                  {revisionComparison.sisaPlafon}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="font-semibold text-[#475569]">Pemasok</dt>
                <dd className="font-medium text-[#0F172A]">
                  {revisionComparison.pemasok}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#475569]">Minimum pembelian</dt>
                <dd className="font-medium text-[#0F172A]">
                  {revisionComparison.moq}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#475569]">Hari kirim</dt>
                <dd className="font-medium text-[#0F172A]">
                  {revisionComparison.hariKirim}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#475569]">Unit</dt>
                <dd className="font-medium text-[#0F172A]">
                  {revisionComparison.unit}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#475569]">Nilai PO</dt>
                <dd className="font-bold text-[#1D4ED8]">
                  {revisionComparison.nilai}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="font-semibold text-[#475569]">Risiko jeda</dt>
                <dd className="font-medium text-[#0F172A]">
                  {revisionComparison.risikoJeda}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="font-semibold text-[#475569]">Alasan revisi</dt>
                <dd className="text-[#0F172A]">{revisionComparison.alasan}</dd>
              </div>
            </dl>
          </div>
        )}

        {revisionComparison && revisionComparison.mode === "SIMPLE" && (
          <div className="rounded-xl border border-blue-200 bg-[#EFF6FF]/75 p-3 text-xs text-[#0F172A]">
            <div className="font-bold text-[#1D4ED8]">
              Perubahan dari rencana sebelumnya
            </div>
            <p className="mt-1">{revisionComparison.alasan}</p>
          </div>
        )}

        {/* 3. Concise Selection Reason + Collapsible Full Reason & IDs (P2) */}
        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-xs leading-relaxed text-[#475569]">
          <div>
            <span className="font-semibold text-[#0F172A]">Alasan ringkas: </span>
            {shortReason}
          </div>
          <button
            type="button"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((v) => !v)}
            className="mt-1.5 inline-flex items-center gap-1 font-semibold text-[#1D4ED8] hover:underline"
          >
            {detailsOpen ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {detailsOpen
                ? "Sembunyikan rincian alasan & ID"
                : "Lihat rincian alasan & ID"}
            </span>
          </button>
          {detailsOpen && (
            <div className="mt-2 space-y-1.5 border-t border-[#D7E0EB] pt-2 text-xs text-[#0F172A]">
              <p className="text-[#475569]">{approval.agentReasoning}</p>
              <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-[#475569]">
                <span>ID draf: {approval.id} (v{draftVersion})</span>
                {approval.planId && <span>Rencana: {approval.planId}</span>}
                {approval.supersedesApprovalId && (
                  <span>Menggantikan: {approval.supersedesApprovalId}</span>
                )}
              </div>
            </div>
          )}
        </div>

        {approval.resolutionNote && approval.status === "PENDING" && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-[#92400E]">
            Catatan revisi sebelumnya: {approval.resolutionNote}
          </div>
        )}

        {/* 4. Cash & Ceiling Impact Box: Container-Query Responsive (1 -> 2 -> 4 cols ONLY when width fits!) */}
        {approval.payload.kind === "CREATE_AND_SEND_PO" && (
          <div className="@container rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs font-semibold text-[#475569] tabular-nums">
              <span>Dampak kas &amp; plafon</span>
              <span className="whitespace-nowrap text-[#047857]">
                Ruang kas: {formatRp(spendableRoomRp)}
              </span>
            </div>

            {ownerCeilingRp !== null && (
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-blue-200 bg-[#EFF6FF] px-2.5 py-2 text-xs tabular-nums">
                <div className="text-[#0F172A]">
                  Plafon pemilik:{" "}
                  <strong className="whitespace-nowrap text-[#1D4ED8]">
                    {formatRp(ownerCeilingRp)}
                  </strong>
                  {planCtx.planPaidSpendRp > 0 && (
                    <span className="ml-1.5 text-[#475569]">
                      (terpakai{" "}
                      <span className="whitespace-nowrap font-semibold">
                        {formatRp(planCtx.planPaidSpendRp)}
                      </span>
                      )
                    </span>
                  )}
                </div>
                <div
                  className={`whitespace-nowrap font-bold ${
                    remainingCeilingAfterEditRp !== null &&
                    remainingCeilingAfterEditRp < 0
                      ? "text-[#B91C1C]"
                      : "text-[#047857]"
                  }`}
                >
                  {remainingCeilingAfterEditRp !== null &&
                  remainingCeilingAfterEditRp < 0
                    ? `Melampaui ${formatRp(Math.abs(remainingCeilingAfterEditRp))}`
                    : `Sisa plafon: ${formatRp(Math.max(0, remainingCeilingAfterEditRp ?? 0))}`}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 @[250px]:grid-cols-2 @[600px]:grid-cols-4 tabular-nums">
              <div className="min-w-0 rounded-lg border border-[#D7E0EB] bg-white px-2.5 py-2">
                <div className="text-xs text-[#475569]">Kas sebelum</div>
                <div className="mt-0.5 whitespace-nowrap text-sm font-bold text-[#0F172A]">
                  {formatRp(currentCashBalanceRp)}
                </div>
              </div>
              <div className="min-w-0 rounded-lg border border-[#D7E0EB] bg-white px-2.5 py-2">
                <div className="text-xs text-[#475569]">Nominal PO</div>
                <div className="mt-0.5 whitespace-nowrap text-sm font-bold text-[#92400E]">
                  {formatSignedRpNoBreak(-liveTotalSpendRp)}
                </div>
              </div>
              <div className="min-w-0 rounded-lg border border-[#D7E0EB] bg-white px-2.5 py-2">
                <div className="text-xs text-[#475569]">Sisa kas</div>
                <div
                  className={`mt-0.5 whitespace-nowrap text-sm font-bold ${
                    dipsBelowReserve ? "text-[#B91C1C]" : "text-[#1D4ED8]"
                  }`}
                >
                  {formatRp(liveCashAfterRp)}
                </div>
              </div>
              <div className="min-w-0 rounded-lg border border-[#D7E0EB] bg-white px-2.5 py-2">
                <div className="text-xs text-[#475569]">Cadangan min.</div>
                <div className="mt-0.5 whitespace-nowrap text-sm font-bold text-[#0F172A]">
                  {formatRp(minSafeCashReserveRp)}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 5. Synthetic Recipient & Actual Delivery Mode */}
        <div className="rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] px-3 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <label
              htmlFor={`email-${approval.id}`}
              className="inline-flex items-center gap-1.5 font-semibold text-[#475569]"
            >
              <Mail className="h-3.5 w-3.5 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
              <span>Tujuan sintetis</span>
            </label>
            {!isEditing && (
              <span className="break-all font-mono text-xs font-semibold text-[#1D4ED8]">
                {recipientEmail}
              </span>
            )}
          </div>
          <div className="mt-1 text-[11px] text-[#475569]">
            Mode surel:{" "}
            <strong className="text-[#0F172A]">
              {resendConfigured
                ? "Kotak uji terkendali server (Resend)"
                : "Simulasi lokal (tidak dikirim ke alamat nyata)"}
            </strong>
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
                        <div className="whitespace-nowrap text-sm font-bold text-[#0F172A]">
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
                          onChange={(e) => {
                            const nextVal = Math.max(
                              0,
                              Math.round(Number(e.target.value || 0))
                            );
                            setPoQuantities((prev) => ({
                              ...prev,
                              [item.productId]: nextVal,
                            }));
                            // Expire any prior risk confirmation immediately on edit
                            setRiskConfirmState(null);
                          }}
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

        {/* Inline Blocking Policy Explanation (Hard Limits - cannot be bypassed by extra confirmation) */}
        {hardBlocked && (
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

        {/* Bound Extra Risk Escalation Confirmation (> maxAutoSpendRp, expires on edit!) */}
        {needsExtraRiskConfirm && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-[#92400E]">
            <input
              type="checkbox"
              checked={riskCheck.valid}
              onChange={(e) => {
                if (e.target.checked) {
                  setRiskConfirmState({
                    confirmed: true,
                    approvalId: approval.id,
                    draftVersion,
                    totalSpendRp: liveTotalSpendRp,
                  });
                } else {
                  setRiskConfirmState(null);
                }
              }}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#92400E]"
            />
            <span className="leading-relaxed">
              <strong>Konfirmasi ekstra eskalasi risiko:</strong> Nilai PO{" "}
              <strong className="whitespace-nowrap">
                {formatRp(liveTotalSpendRp)}
              </strong>{" "}
              melampaui ambang eskalasi{" "}
              <strong className="whitespace-nowrap">
                {formatRp(maxAutoSpendRp)}
              </strong>
              . Saya mengonfirmasi persetujuan draf{" "}
              <span className="font-mono">{approval.id}</span> (v{draftVersion})
              untuk nominal ini (konfirmasi kedaluwarsa otomatis bila jumlah
              diubah).
            </span>
          </label>
        )}

        {/* 7. Revision Inputs + Owner Note */}
        <div className="space-y-3 border-t border-[#D7E0EB] pt-3.5">
          {approval.payload.kind !== "SEND_LOW_STOCK_EMAIL" && (
            <div className="rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] p-3">
              {approval.payload.kind === "CREATE_AND_SEND_PO" ? (
                <div>
                  <label
                    htmlFor={`revise-budget-${approval.id}`}
                    className="block text-xs font-semibold text-[#0F172A]"
                  >
                    Anggaran Revisi (Rp) - untuk Revisi Ulang eksplisit
                  </label>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <input
                      id={`revise-budget-${approval.id}`}
                      type="text"
                      inputMode="decimal"
                      value={reviseBudgetRp}
                      onChange={(e) => {
                        setReviseBudgetRp(e.target.value);
                        setReviseInputError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.preventDefault();
                      }}
                      placeholder="Contoh: 350000, 350rb, atau Rp0,35 juta"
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
                    onChange={(e) => {
                      setReviseDiscountPct(e.target.value);
                      setReviseInputError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.preventDefault();
                    }}
                    placeholder="Contoh: 10"
                    className="mt-1.5 min-h-[40px] w-full rounded-xl border border-[#D7E0EB] bg-white px-3 py-1.5 font-mono text-sm font-semibold text-[#0F172A] tabular-nums"
                  />
                </div>
              )}

              {reviseInputError && (
                <div
                  role="alert"
                  className="mt-2 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-[#B91C1C]"
                >
                  {reviseInputError}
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
                if (e.key === "Enter") {
                  e.preventDefault();
                }
              }}
              className="mt-1 min-h-[42px] w-full rounded-xl border border-[#D7E0EB] bg-white px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#475569]/70"
            />
          </div>

          {/* 8. Distinct Action Buttons */}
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
                  <span>Setujui PO &amp; Proses Surel</span>
                </>
              ) : approval.payload.kind === "SEND_LOW_STOCK_EMAIL" ? (
                <>
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  <span>Setujui &amp; Proses Surel</span>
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
              Draf ini belum memotong saldo kas, mengubah stok, atau memproses
              surel sampai Anda menekan tombol Setujui secara eksplisit.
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
        label: "Diterima penyedia Resend (kotak uji server)",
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
        label: "Status surel belum pasti (UNKNOWN)",
        toneClass: "border-amber-300 bg-amber-50 text-[#92400E]",
        icon: "warn",
      };
    case "FAILED":
      return {
        label: "PO disetujui, surel gagal",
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
