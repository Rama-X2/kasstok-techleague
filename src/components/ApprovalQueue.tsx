"use client";

import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Mail,
  Printer,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  EmailDispatchRecord,
  PendingApproval,
  PurchaseOrder,
  StoreProfile,
  Supplier,
} from "@/types/kasstok";
import { formatRp } from "@/lib/pdf-po";
import {
  ApprovalGateCard,
  ApprovalResolveRequest,
  ApprovalReviseRequest,
  buildShortPoBadgeLabel,
  DecisionStatusIcon,
} from "./ApprovalGateCard";

export interface DecisionProofRecord {
  kind: "PO_APPROVED" | "PROMO_APPROVED" | "ALERT_APPROVED" | "REJECTED";
  timestamp: string;
  approvalId: string;
  headline: string;
  po?: PurchaseOrder;
  cashBeforeRp: number;
  cashAfterRp: number;
  stockSummary?: string;
  emailDispatch?: EmailDispatchRecord;
}

interface ApprovalQueueProps {
  headingRef?: React.RefObject<HTMLHeadingElement | null>;
  allApprovals: PendingApproval[];
  pendingApprovals: PendingApproval[];
  suppliers: Supplier[];
  emailDispatches: EmailDispatchRecord[];
  store: StoreProfile;
  minSafeCashReserveRp: number;
  maxAutoSpendRp: number;
  maxAutoDiscountPercent: number;
  isBusyExternal: boolean;
  retryingEmailId: string | null;
  lastDecisionProof: DecisionProofRecord | null;
  popupBlockedNotice: {
    message: string;
    onRetry: () => void;
  } | null;
  onDismissPopupNotice: () => void;
  onResolve: (payload: ApprovalResolveRequest) => Promise<void>;
  onRevise: (payload: ApprovalReviseRequest) => Promise<void>;
  onClearQueue: () => Promise<void>;
  onRetryEmailOnly: (
    approvalId: string,
    label: string,
    isUnknownStatus?: boolean
  ) => Promise<void>;
  onPrintPo: (po: PurchaseOrder) => void;
  onOpenAuditTab: () => void;
  onOpenProcurementTab: () => void;
}

export function ApprovalQueue({
  headingRef,
  allApprovals,
  pendingApprovals,
  suppliers,
  emailDispatches,
  store,
  minSafeCashReserveRp,
  maxAutoSpendRp,
  maxAutoDiscountPercent,
  isBusyExternal,
  retryingEmailId,
  lastDecisionProof,
  popupBlockedNotice,
  onDismissPopupNotice,
  onResolve,
  onRevise,
  onClearQueue,
  onRetryEmailOnly,
  onPrintPo,
  onOpenAuditTab,
  onOpenProcurementTab,
}: ApprovalQueueProps) {
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null);
  const [otherDraftsOpen, setOtherDraftsOpen] = useState(false);

  const activeDraft = useMemo(() => {
    if (pendingApprovals.length === 0) return null;
    if (selectedDraftId) {
      const found = pendingApprovals.find((a) => a.id === selectedDraftId);
      if (found) return found;
    }
    return pendingApprovals[0];
  }, [pendingApprovals, selectedDraftId]);

  const otherDrafts = useMemo(() => {
    if (!activeDraft) return [];
    return pendingApprovals.filter((a) => a.id !== activeDraft.id);
  }, [pendingApprovals, activeDraft]);

  const previousApprovalForActive = useMemo(() => {
    if (!activeDraft?.supersedesApprovalId) return undefined;
    return allApprovals.find((a) => a.id === activeDraft.supersedesApprovalId);
  }, [activeDraft, allApprovals]);

  return (
    <div className="space-y-4">
      {/* Decision Proof Panel (shown right near the gate immediately after decision) */}
      {lastDecisionProof && (
        <section
          aria-label="Bukti keputusan terakhir"
          className={`ks-card overflow-hidden border-l-4 ${
            lastDecisionProof.kind === "REJECTED"
              ? "border-l-[#475569]"
              : lastDecisionProof.emailDispatch?.dispatchStatus === "FAILED" ||
                  lastDecisionProof.emailDispatch?.dispatchStatus === "UNKNOWN"
                ? "border-l-[#92400E]"
                : "border-l-[#047857]"
          }`}
        >
          <div className="border-b border-[#D7E0EB] bg-[#F8FAFC] px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                {lastDecisionProof.kind === "REJECTED" ? (
                  <XCircle className="h-4 w-4 text-[#475569]" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-[#047857]" aria-hidden="true" />
                )}
                <span>Bukti Keputusan Terbaru</span>
              </div>
              {lastDecisionProof.po && (
                <span className="rounded-md border border-blue-200 bg-[#EFF6FF] px-2 py-0.5 font-mono text-xs font-bold text-[#1D4ED8]">
                  {lastDecisionProof.po.poNumber}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[#475569]">
              {lastDecisionProof.headline}
            </p>
          </div>

          <div className="space-y-2.5 p-4 text-xs">
            <div className="grid grid-cols-2 gap-2.5 tabular-nums">
              <div className="rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] p-2.5">
                <div className="text-[#475569]">Perubahan saldo</div>
                <div className="mt-0.5 font-bold text-[#0F172A]">
                  {formatRp(lastDecisionProof.cashBeforeRp)} &rarr;{" "}
                  <span className="text-[#1D4ED8]">
                    {formatRp(lastDecisionProof.cashAfterRp)}
                  </span>
                </div>
              </div>
              <div className="rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] p-2.5">
                <div className="text-[#475569]">Stok simulasi</div>
                <div className="mt-0.5 font-semibold text-[#0F172A]">
                  {lastDecisionProof.stockSummary || "Tidak berubah"}
                </div>
              </div>
            </div>

            {lastDecisionProof.emailDispatch && (() => {
              const badge = buildShortPoBadgeLabel(
                lastDecisionProof.emailDispatch.dispatchStatus
              );
              const needsRetry =
                lastDecisionProof.emailDispatch.dispatchStatus === "FAILED" ||
                lastDecisionProof.emailDispatch.dispatchStatus === "UNKNOWN";
              return (
                <div className="rounded-xl border border-[#D7E0EB] bg-white p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#475569]">
                      Status surel aktual
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-semibold ${badge.toneClass}`}
                    >
                      <DecisionStatusIcon kind={badge.icon} />
                      <span>{badge.label}</span>
                    </span>
                  </div>
                  <div className="mt-1 break-all text-[#475569]">
                    Tampilan:{" "}
                    <span className="font-mono text-[#0F172A]">
                      {lastDecisionProof.emailDispatch.to}
                    </span>
                  </div>
                  {needsRetry && (
                    <button
                      type="button"
                      disabled={retryingEmailId !== null}
                      onClick={() =>
                        void onRetryEmailOnly(
                          lastDecisionProof.approvalId,
                          lastDecisionProof.po?.poNumber ||
                            lastDecisionProof.approvalId,
                          lastDecisionProof.emailDispatch?.dispatchStatus ===
                            "UNKNOWN"
                        )
                      }
                      className="mt-2 inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-[#92400E] hover:bg-amber-100 disabled:opacity-50"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {retryingEmailId === lastDecisionProof.approvalId
                          ? "Mengirim ulang..."
                          : "Kirim Ulang Email Saja"}
                      </span>
                    </button>
                  )}
                </div>
              );
            })()}

            {popupBlockedNotice && (
              <div
                role="alert"
                className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-[#92400E]"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div className="space-y-2">
                    <p>{popupBlockedNotice.message}</p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={popupBlockedNotice.onRetry}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 py-1.5 font-bold text-white hover:bg-[#1E40AF]"
                      >
                        <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Coba Buka Pratinjau Cetak Lagi</span>
                      </button>
                      <button
                        type="button"
                        onClick={onDismissPopupNotice}
                        className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 font-semibold text-[#92400E]"
                      >
                        Tutup
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {lastDecisionProof.po && (
                <button
                  type="button"
                  onClick={() => onPrintPo(lastDecisionProof.po!)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#1D4ED8] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#1E40AF]"
                >
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cetak / Pratinjau PDF PO</span>
                </button>
              )}
              <button
                type="button"
                onClick={onOpenAuditTab}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#D7E0EB] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F4F7FB]"
              >
                <ExternalLink className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                <span>Lihat Riwayat audit demo</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Main Approval Gate Container */}
      <section aria-labelledby="approval-gate-heading" className="ks-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D7E0EB] bg-[#F8FAFC] px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
            <div>
              <h2
                id="approval-gate-heading"
                ref={headingRef}
                tabIndex={-1}
                className="text-base font-bold text-[#0F172A] outline-none"
              >
                Gerbang Persetujuan (HITL)
              </h2>
              <p className="text-xs text-[#475569]">
                Otorisasi pemilik sebelum PO, diskon, atau surel dieksekusi.
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              className={`rounded-lg border px-2.5 py-1 text-xs font-bold tabular-nums ${
                pendingApprovals.length > 0
                  ? "border-amber-300 bg-amber-50 text-[#92400E]"
                  : "border-[#D7E0EB] bg-white text-[#475569]"
              }`}
            >
              {pendingApprovals.length} draf
            </span>
            {pendingApprovals.length > 0 && (
              <button
                type="button"
                onClick={() => void onClearQueue()}
                className="min-h-[34px] rounded-lg border border-[#D7E0EB] bg-white px-2.5 py-1 text-xs font-semibold text-[#475569] hover:bg-[#F4F7FB] hover:text-[#0F172A]"
              >
                Batalkan antrean
              </button>
            )}
          </div>
        </div>

        <div className="p-4">
          {!activeDraft ? (
            <div className="rounded-xl border border-dashed border-[#D7E0EB] bg-[#F8FAFC] px-4 py-6 text-center">
              <ShieldCheck
                className="mx-auto mb-2 h-7 w-7 text-[#047857]"
                aria-hidden="true"
              />
              <div className="text-sm font-bold text-[#0F172A]">
                Antrean persetujuan kosong
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#475569]">
                Draf <em>Purchase Order</em> pemasok, promo stok mengendap, dan
                surel peringatan stok menipis akan berhenti di sini untuk
                ditinjau.{" "}
                <strong className="text-[#0F172A]">
                  Belum ada uang kas yang keluar atau email dikirim.
                </strong>
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {/* 1 Active Card on Top */}
              <ApprovalGateCard
                key={activeDraft.id}
                approval={activeDraft}
                previousApproval={previousApprovalForActive}
                suppliers={suppliers}
                currentCashBalanceRp={store.cashBalanceRp}
                minSafeCashReserveRp={minSafeCashReserveRp}
                maxAutoSpendRp={maxAutoSpendRp}
                maxAutoDiscountPercent={maxAutoDiscountPercent}
                isBusyExternal={isBusyExternal}
                onResolve={onResolve}
                onRevise={onRevise}
              />

              {/* Additional Drafts in Collapsible Disclosure */}
              {otherDrafts.length > 0 && (
                <div className="rounded-xl border border-[#D7E0EB] bg-[#F8FAFC]">
                  <button
                    type="button"
                    aria-expanded={otherDraftsOpen}
                    onClick={() => setOtherDraftsOpen((v) => !v)}
                    className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-bold text-[#0F172A] hover:bg-slate-100/70"
                  >
                    <span>
                      {otherDrafts.length} draf lain menunggu persetujuan
                    </span>
                    {otherDraftsOpen ? (
                      <ChevronDown className="h-4 w-4 text-[#475569]" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-[#475569]" aria-hidden="true" />
                    )}
                  </button>
                  {otherDraftsOpen && (
                    <div className="divide-y divide-[#D7E0EB] border-t border-[#D7E0EB]">
                      {otherDrafts.map((d) => (
                        <div
                          key={d.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-[#0F172A]">
                              {d.title}
                            </div>
                            <div className="font-mono text-xs text-[#475569]">
                              {d.id} &bull;{" "}
                              {formatRp(d.financialImpact.totalSpendRp)}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDraftId(d.id);
                              setOtherDraftsOpen(false);
                            }}
                            className="min-h-[36px] shrink-0 rounded-lg border border-[#1D4ED8] bg-white px-3 py-1 font-bold text-[#1D4ED8] hover:bg-[#EFF6FF]"
                          >
                            Tinjau draf ini
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Compact Outgoing Email Log */}
      <section aria-label="Log surel keluar terbaru" className="ks-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#D7E0EB] bg-[#F8FAFC] px-4 py-3">
          <h3 className="flex items-center gap-1.5 text-xs font-bold text-[#0F172A]">
            <Mail className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            <span>Log surel keluar (Resend)</span>
          </h3>
          <button
            type="button"
            onClick={onOpenProcurementTab}
            className="text-xs font-semibold text-[#1D4ED8] hover:underline"
          >
            Semua PO &amp; surel &rarr;
          </button>
        </div>

        <div className="p-4">
          {emailDispatches.length === 0 ? (
            <p className="text-xs text-[#475569]">
              Belum ada surel keluar. Surel hanya dicatat atau dikirim sesudah
              Anda menyetujui draf di atas.
            </p>
          ) : (
            <div className="space-y-2.5">
              {emailDispatches.slice(0, 2).map((em) => {
                const badge = buildShortPoBadgeLabel(em.dispatchStatus);
                const canRetry =
                  Boolean(em.approvalId) &&
                  (em.dispatchStatus === "FAILED" ||
                    em.dispatchStatus === "UNKNOWN");
                return (
                  <div
                    key={em.id}
                    className="rounded-xl border border-[#D7E0EB] bg-[#F8FAFC] p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-mono font-semibold text-[#1D4ED8]">
                        {em.category}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-semibold ${badge.toneClass}`}
                      >
                        <DecisionStatusIcon kind={badge.icon} />
                        <span>{badge.label}</span>
                      </span>
                    </div>
                    <div className="mt-1 font-bold text-[#0F172A]">
                      {em.subject}
                    </div>
                    <div className="mt-0.5 break-all text-[#475569]">
                      Tampilan:{" "}
                      <span className="font-mono text-[#0F172A]">{em.to}</span>
                    </div>
                    {em.errorDetail && (
                      <div className="mt-1 text-[#B91C1C]">{em.errorDetail}</div>
                    )}
                    {canRetry && em.approvalId && (
                      <button
                        type="button"
                        disabled={retryingEmailId !== null}
                        onClick={() =>
                          void onRetryEmailOnly(
                            em.approvalId!,
                            em.subject,
                            em.dispatchStatus === "UNKNOWN"
                          )
                        }
                        className="mt-2 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1 font-bold text-[#92400E] hover:bg-amber-100 disabled:opacity-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {retryingEmailId === em.approvalId
                            ? "Mengirim ulang..."
                            : "Kirim Ulang Email Saja"}
                        </span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
