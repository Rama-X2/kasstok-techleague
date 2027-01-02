import {
  AgentIntent,
  DiscountItemPlan,
  GuardrailPolicy,
  KasStokDatabase,
  PendingApproval,
  ProcurementPlanRecord,
  Product,
  PurchaseOrderItem,
  RiskEscalationConfirmation,
  StoreProfile,
  Supplier,
  SupplierAlternativeQuote,
} from "@/types/kasstok";

export interface CashPolicySnapshot {
  cashBalanceRp: number;
  minSafeCashReserveRp: number;
  spendableRoomRp: number;
  explicitCeilingRp: number | null;
  planPaidSpendRp: number;
  planRemainingCeilingRp: number | null;
  draftCeilingRp: number | null;
  effectiveCeilingRp: number;
  maxAutoSpendRp: number;
  maxAutoDiscountPercent: number;
  reserveBreached: boolean;
  reserveDeficitRp: number;
  pendingPayablesRp: number;
  pendingPayablesNote: string;
}

export interface PlanApprovalContext {
  plan?: ProcurementPlanRecord;
  planId?: string;
  rootPlanId?: string;
  planTargetBudgetRp: number | null;
  draftCeilingRp: number | null;
  planPaidSpendRp: number;
  ceilingSource?: "EXPLICIT_OWNER" | "CASH_ROOM";
  requiresRecalculation: boolean;
  recalculationReason?: string;
  scopeProductIds: string[];
}

export interface UnitEconomicsResult {
  unitSellingPriceRp: number;
  unitCostPriceRp: number;
  revenueRp: number;
  cogsRp: number;
  grossProfitRp: number;
  grossMarginPercent: number;
  costBasisNote: string;
}

export interface PoEvaluationItemInput {
  productId: string;
  quantity: number;
}

export interface PoPolicyEvaluation {
  allowed: boolean;
  errors: string[];
  supplier?: Supplier;
  items: PurchaseOrderItem[];
  totalSpendRp: number;
  projectedRevenueRp: number;
  cashBeforeRp: number;
  cashAfterRp: number;
  spendableRoomRp: number;
  explicitCeilingRp: number | null;
  planPaidSpendRp: number;
  planRemainingCeilingRp: number | null;
  draftCeilingRp: number | null;
  effectiveCeilingRp: number;
  remainingCeilingAfterProposalRp: number | null;
  shortfallRp: number;
  exceedsRiskEscalationThreshold: boolean;
  guardrailsTriggered: string[];
  riskLevel: "MEDIUM" | "HIGH" | "CRITICAL";
  safeActionHint?: string;
}

export interface DiscountPolicyEvaluation {
  allowed: boolean;
  errors: string[];
  items: DiscountItemPlan[];
  maxProposedPct: number;
  projectedCashRecoveryRp: number;
  guardrailsTriggered: string[];
  riskLevel: "MEDIUM" | "HIGH" | "CRITICAL";
}

export interface RestockSimulationAllocation {
  productId: string;
  sku: string;
  productName: string;
  supplierId: string;
  supplierName: string;
  supplierCity: string;
  recommendedQty: number;
  unitPriceRp: number;
  subtotalRp: number;
  projectedProfitRp: number;
  moq: number;
  daysOfCover: number | null;
  leadTimeDays: number;
  projectedGapDays: number | null;
  alternatives: SupplierAlternativeQuote[];
  excludedReasons: string[];
}

export interface RestockSimulationResult {
  feasible: boolean;
  selectionStrategy: string;
  supplierSelectionRule: string;
  cashPolicy: CashPolicySnapshot;
  maxBudgetRp: number;
  allocatedRp: number;
  remainingBudgetRp: number;
  cashAfterRestockRp: number;
  shortfallRp: number;
  safeActionHint?: string;
  daysOfCover: number | null;
  leadTimeDays: number | null;
  projectedGapDays: number | null;
  alternatives: SupplierAlternativeQuote[];
  excludedReasons: string[];
  allocations: RestockSimulationAllocation[];
  groupedBySupplier: Array<{
    supplierId: string;
    supplierName: string;
    supplierCity: string;
    supplierEmail: string;
    leadTimeDays: number;
    totalSupplierRp: number;
    items: RestockSimulationAllocation[];
  }>;
}

export function safeRupiah(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value);
}

/**
 * Single source of truth for spendable cash room and effective spending ceiling.
 * - Zero ALWAYS stays zero (no artificial floors or non-zero fallbacks).
 * - Live cashBalanceRp already reflects paid PO debits, so planPaidSpendRp is NEVER
 *   subtracted a second time from spendableRoomRp; it only reduces explicitCeilingRp.
 * - unpaidPlannedSpendRp represents sibling unpaid drafts being planned in the SAME run
 *   before any cash is debited, so it reduces both remaining cash room and plan ceiling.
 */
export function computeCashPolicy(
  store: StoreProfile,
  guardrails: GuardrailPolicy,
  explicitCeilingRp?: number | null,
  unpaidPlannedSpendRp = 0,
  planPaidSpendRp = 0,
  draftCeilingRp?: number | null
): CashPolicySnapshot {
  const cashBalanceRp = safeRupiah(store.cashBalanceRp);
  const minSafeCashReserveRp = Math.max(
    0,
    safeRupiah(guardrails.minSafeCashReserveRp)
  );
  const spendableRoomRp = Math.max(0, cashBalanceRp - minSafeCashReserveRp);
  const unpaid = Math.max(0, safeRupiah(unpaidPlannedSpendRp));
  const paid = Math.max(0, safeRupiah(planPaidSpendRp));
  const remainingCashRoomRp = Math.max(0, spendableRoomRp - unpaid);

  let normalizedExplicit: number | null = null;
  if (explicitCeilingRp !== undefined && explicitCeilingRp !== null) {
    normalizedExplicit = Math.max(0, safeRupiah(explicitCeilingRp));
  }

  let normalizedDraftCeiling: number | null = null;
  if (draftCeilingRp !== undefined && draftCeilingRp !== null) {
    normalizedDraftCeiling = Math.max(0, safeRupiah(draftCeilingRp));
  }

  const planRemainingCeilingRp =
    normalizedExplicit !== null
      ? Math.max(0, normalizedExplicit - paid - unpaid)
      : null;

  const draftRemainingCeilingRp =
    normalizedDraftCeiling !== null
      ? Math.max(0, normalizedDraftCeiling - unpaid)
      : null;

  let effectiveCeilingRp = remainingCashRoomRp;
  if (planRemainingCeilingRp !== null) {
    effectiveCeilingRp = Math.min(effectiveCeilingRp, planRemainingCeilingRp);
  }
  if (draftRemainingCeilingRp !== null) {
    effectiveCeilingRp = Math.min(effectiveCeilingRp, draftRemainingCeilingRp);
  }
  effectiveCeilingRp = Math.max(0, effectiveCeilingRp);

  const reserveBreached = cashBalanceRp < minSafeCashReserveRp;
  const reserveDeficitRp = reserveBreached
    ? minSafeCashReserveRp - cashBalanceRp
    : 0;

  return {
    cashBalanceRp,
    minSafeCashReserveRp,
    spendableRoomRp,
    explicitCeilingRp: normalizedExplicit,
    planPaidSpendRp: paid,
    planRemainingCeilingRp,
    draftCeilingRp: normalizedDraftCeiling,
    effectiveCeilingRp,
    maxAutoSpendRp: Math.max(0, safeRupiah(guardrails.maxAutoSpendRp)),
    maxAutoDiscountPercent: Math.min(
      60,
      Math.max(0, safeRupiah(guardrails.maxAutoDiscountPercent))
    ),
    reserveBreached,
    reserveDeficitRp,
    pendingPayablesRp: Math.max(0, safeRupiah(store.pendingPayablesRp)),
    pendingPayablesNote:
      "Utang usaha tercatat terpisah sebagai informasi kewajiban mendatang dan belum dikurangkan dari saldo kas aktif.",
  };
}

/**
 * Resolves live plan ceiling, cumulative paid PO spend (never relying solely on prunable
 * pendingApprovals/agentRuns history), and legacy ambiguity status for a PO approval draft.
 */
export function resolvePlanApprovalContext(
  db: KasStokDatabase,
  approval: PendingApproval
): PlanApprovalContext {
  const planId = approval.planId;
  const plan = planId ? db.procurementPlans?.[planId] : undefined;
  const poPayload =
    approval.payload.kind === "CREATE_AND_SEND_PO" ? approval.payload : null;

  // Cross-check non-pruned plan ledger AND purchaseOrders table for cumulative paid spend
  const recordedPlanSpend = plan ? Math.max(0, safeRupiah(plan.committedSpendRp)) : 0;
  const paidPoSum = planId
    ? db.purchaseOrders
        .filter(
          (po) =>
            po.planId === planId &&
            po.status !== "CANCELLED"
        )
        .reduce((sum, po) => sum + safeRupiah(po.totalAmountRp), 0)
    : 0;
  const planPaidSpendRp = Math.max(recordedPlanSpend, paidPoSum);

  const ceilingSource =
    plan?.ceilingSource ??
    approval.ceilingSource ??
    poPayload?.ceilingSource;

  const isLegacyAmbiguous =
    approval.status === "PENDING" &&
    poPayload !== null &&
    !plan &&
    !ceilingSource;

  let planTargetBudgetRp: number | null = null;
  if (plan) {
    planTargetBudgetRp =
      plan.targetBudgetRp !== null && plan.targetBudgetRp !== undefined
        ? Math.max(0, safeRupiah(plan.targetBudgetRp))
        : null;
  } else if (
    ceilingSource === "EXPLICIT_OWNER" &&
    poPayload?.targetBudgetRp !== undefined &&
    poPayload.targetBudgetRp !== null
  ) {
    planTargetBudgetRp = Math.max(0, safeRupiah(poPayload.targetBudgetRp));
  }

  const draftCeilingRp =
    poPayload?.draftCeilingRp !== undefined && poPayload.draftCeilingRp !== null
      ? Math.max(0, safeRupiah(poPayload.draftCeilingRp))
      : null;

  const scopeProductIds =
    plan?.productIds && plan.productIds.length > 0
      ? plan.productIds
      : approval.scopeProductIds && approval.scopeProductIds.length > 0
        ? approval.scopeProductIds
        : poPayload?.productIds ?? [];

  return {
    plan,
    planId,
    rootPlanId: plan?.rootPlanId ?? approval.rootPlanId ?? planId,
    planTargetBudgetRp,
    draftCeilingRp,
    planPaidSpendRp,
    ceilingSource,
    requiresRecalculation: isLegacyAmbiguous,
    recalculationReason: isLegacyAmbiguous
      ? "Draf lama ini tidak memiliki asal plafon rencana yang pasti. Jalankan Revisi Ulang secara eksplisit agar plafon dan batas kas dihitung ulang sebelum persetujuan."
      : undefined,
    scopeProductIds,
  };
}

/**
 * Canonical unit economics used by manual sale, daily recap, and business reports.
 * Never clamps negative gross profit to zero and states standard product HPP clearly.
 */
export function computeUnitEconomics(params: {
  sellingPriceRp: number;
  activeDiscountPercent: number;
  costPriceRp: number;
  quantity: number;
}): UnitEconomicsResult {
  const qty = Math.max(0, Math.round(params.quantity));
  const discountPct = Math.min(
    100,
    Math.max(0, Number(params.activeDiscountPercent || 0))
  );
  const unitSellingPriceRp = Math.round(
    params.sellingPriceRp * (1 - discountPct / 100)
  );
  const unitCostPriceRp = Math.round(params.costPriceRp);
  const revenueRp = qty * unitSellingPriceRp;
  const cogsRp = qty * unitCostPriceRp;
  const grossProfitRp = revenueRp - cogsRp;
  const grossMarginPercent =
    revenueRp > 0
      ? Number(((grossProfitRp / revenueRp) * 100).toFixed(1))
      : 0;

  return {
    unitSellingPriceRp,
    unitCostPriceRp,
    revenueRp,
    cogsRp,
    grossProfitRp,
    grossMarginPercent,
    costBasisNote: "Dihitung menggunakan HPP standar produk pada katalog saat ini.",
  };
}

export function computeDaysOfCover(product: Pick<Product, "currentStock" | "dailySalesVelocity">): number | null {
  if (!Number.isFinite(product.dailySalesVelocity) || product.dailySalesVelocity <= 0) {
    return null;
  }
  return Number((product.currentStock / product.dailySalesVelocity).toFixed(2));
}

export function computeProjectedGapDays(
  daysOfCover: number | null,
  leadTimeDays: number
): number | null {
  if (daysOfCover === null) return null;
  const gap = leadTimeDays - daysOfCover;
  return Number(Math.max(0, gap).toFixed(2));
}

/**
 * Ranks eligible offers for a SKU: lowest unit price -> shortest lead time -> highest reliability -> supplierId.
 */
export const SUPPLIER_SELECTION_RULE_TEXT =
  "Saring penawaran sesuai MOQ dan sisa plafon kas terlebih dahulu, lalu urutkan penawaran layak berdasarkan biaya satuan terendah, waktu kirim tercepat, dan skor keandalan tertinggi.";

export function simulateRestockPlanPure(params: {
  db: KasStokDatabase;
  maxBudgetRp?: number | null;
  productIds?: string[];
  planAlreadyCommittedRp?: number;
  planPaidSpendRp?: number;
  draftCeilingRp?: number | null;
}): RestockSimulationResult {
  const { db } = params;
  const cashPolicy = computeCashPolicy(
    db.store,
    db.guardrails,
    params.maxBudgetRp,
    params.planAlreadyCommittedRp ?? 0,
    params.planPaidSpendRp ?? 0,
    params.draftCeilingRp ?? null
  );
  const maxBudgetRp = cashPolicy.effectiveCeilingRp;

  const requestedUniqueIds = Array.isArray(params.productIds)
    ? Array.from(
        new Set(params.productIds.map((id) => String(id).trim()).filter(Boolean))
      )
    : [];

  let targetProducts: Product[];
  const isSingleSkuMode = requestedUniqueIds.length === 1;

  if (requestedUniqueIds.length > 0) {
    targetProducts = requestedUniqueIds
      .map((id) =>
        db.products.find(
          (p) =>
            p.id === id || p.sku.toLowerCase() === id.toLowerCase()
        )
      )
      .filter((p): p is Product => Boolean(p));
  } else {
    targetProducts = db.products.filter(
      (p) => p.status === "CRITICAL_LOW" || p.status === "LOW"
    );
  }

  // Multi-SKU heuristic: sort by shortest days of cover (zero velocity / null goes last)
  const orderedProducts = [...targetProducts].sort((a, b) => {
    const covA = computeDaysOfCover(a);
    const covB = computeDaysOfCover(b);
    if (covA === null && covB === null) return a.currentStock - b.currentStock;
    if (covA === null) return 1;
    if (covB === null) return -1;
    if (covA !== covB) return covA - covB;
    return a.id.localeCompare(b.id);
  });

  let remainingBudgetRp = maxBudgetRp;
  const allocations: RestockSimulationAllocation[] = [];
  const globalAlternatives: SupplierAlternativeQuote[] = [];
  const globalExcludedReasons: string[] = [];
  let minRequiredShortfallRp = 0;

  if (maxBudgetRp <= 0) {
    const reason =
      cashPolicy.spendableRoomRp <= 0
        ? `Ruang belanja aman Rp0 (Saldo kas Rp${cashPolicy.cashBalanceRp.toLocaleString("id-ID")} terhadap cadangan kas minimum Rp${cashPolicy.minSafeCashReserveRp.toLocaleString("id-ID")}).`
        : "Plafon anggaran simulasi adalah Rp0 sehingga tidak ada pembelian yang dapat dialokasikan.";
    globalExcludedReasons.push(reason);
  }

  for (const prod of orderedProducts) {
    const daysOfCover = computeDaysOfCover(prod);
    const rawOffers = db.suppliers.flatMap((sup) => {
      const offer = sup.offers.find((o) => o.productId === prod.id);
      if (!offer) return [];
      const minOrderCostRp = offer.wholesalePriceRp * offer.moq;
      const eligible =
        remainingBudgetRp > 0 && minOrderCostRp <= remainingBudgetRp;
      const excludedReason = eligible
        ? undefined
        : `Pemasok ${sup.name} (${sup.city}) tidak layak: minimum MOQ ${offer.moq} unit x Rp${offer.wholesalePriceRp.toLocaleString("id-ID")} = Rp${minOrderCostRp.toLocaleString("id-ID")} melebihi sisa plafon Rp${remainingBudgetRp.toLocaleString("id-ID")} (kurang Rp${Math.max(0, minOrderCostRp - remainingBudgetRp).toLocaleString("id-ID")}).`;
      return [
        {
          supplier: sup,
          offer,
          quote: {
            supplierId: sup.id,
            supplierName: sup.name,
            city: sup.city,
            wholesalePriceRp: offer.wholesalePriceRp,
            moq: offer.moq,
            leadTimeDays: sup.leadTimeDays,
            reliabilityScore: sup.reliabilityScore,
            minOrderCostRp,
            eligible,
            excludedReason,
          } satisfies SupplierAlternativeQuote,
        },
      ];
    });

    // Sort all quotes consistently for transparent display
    rawOffers.sort((a, b) => {
      if (a.offer.wholesalePriceRp !== b.offer.wholesalePriceRp) {
        return a.offer.wholesalePriceRp - b.offer.wholesalePriceRp;
      }
      if (a.supplier.leadTimeDays !== b.supplier.leadTimeDays) {
        return a.supplier.leadTimeDays - b.supplier.leadTimeDays;
      }
      if (a.supplier.reliabilityScore !== b.supplier.reliabilityScore) {
        return b.supplier.reliabilityScore - a.supplier.reliabilityScore;
      }
      return a.supplier.id.localeCompare(b.supplier.id);
    });

    const skuAlternatives = rawOffers.map((r) => r.quote);
    const skuExcluded = rawOffers
      .filter((r) => !r.quote.eligible && r.quote.excludedReason)
      .map((r) => r.quote.excludedReason!);

    if (rawOffers.length === 0) {
      const noOfferMsg = `SKU ${prod.sku} (${prod.name}) belum memiliki penawaran pemasok terdaftar.`;
      skuExcluded.push(noOfferMsg);
      globalExcludedReasons.push(noOfferMsg);
      continue;
    }

    if (isSingleSkuMode) {
      globalAlternatives.push(...skuAlternatives);
      globalExcludedReasons.push(...skuExcluded);
    }

    // Filter MOQ & affordability BEFORE selecting winner
    const eligibleCandidates = rawOffers.filter((r) => r.quote.eligible);
    if (eligibleCandidates.length === 0) {
      const cheapestMinCost = Math.min(
        ...rawOffers.map((r) => r.quote.minOrderCostRp)
      );
      const neededMore = Math.max(0, cheapestMinCost - remainingBudgetRp);
      if (
        neededMore > 0 &&
        (minRequiredShortfallRp === 0 || neededMore < minRequiredShortfallRp)
      ) {
        minRequiredShortfallRp = neededMore;
      }
      if (!isSingleSkuMode) {
        globalExcludedReasons.push(
          `SKU ${prod.sku} dilewati: biaya minimum pemasok termurah Rp${cheapestMinCost.toLocaleString("id-ID")} melebihi sisa plafon Rp${remainingBudgetRp.toLocaleString("id-ID")}.`
        );
      }
      continue;
    }

    const winner = eligibleCandidates[0];
    const targetGap = Math.max(
      winner.offer.moq,
      prod.optimalStock - prod.currentStock
    );
    const desiredQty = isSingleSkuMode
      ? targetGap
      : Math.min(targetGap, winner.offer.moq * 2);
    const maxAffordableQty = Math.floor(
      remainingBudgetRp / winner.offer.wholesalePriceRp
    );
    if (maxAffordableQty < winner.offer.moq) {
      continue;
    }

    const recommendedQty = Math.min(desiredQty, maxAffordableQty);
    const subtotalRp = recommendedQty * winner.offer.wholesalePriceRp;
    remainingBudgetRp -= subtotalRp;

    const effectiveSellingPrice = Math.round(
      prod.sellingPriceRp * (1 - prod.activeDiscountPercent / 100)
    );
    const projectedGapDays = computeProjectedGapDays(
      daysOfCover,
      winner.supplier.leadTimeDays
    );

    allocations.push({
      productId: prod.id,
      sku: prod.sku,
      productName: prod.name,
      supplierId: winner.supplier.id,
      supplierName: winner.supplier.name,
      supplierCity: winner.supplier.city,
      recommendedQty,
      unitPriceRp: winner.offer.wholesalePriceRp,
      subtotalRp,
      projectedProfitRp:
        recommendedQty * (effectiveSellingPrice - winner.offer.wholesalePriceRp),
      moq: winner.offer.moq,
      daysOfCover,
      leadTimeDays: winner.supplier.leadTimeDays,
      projectedGapDays,
      alternatives: skuAlternatives,
      excludedReasons: skuExcluded,
    });
  }

  const groupedMap: Record<
    string,
    {
      supplierId: string;
      supplierName: string;
      supplierCity: string;
      supplierEmail: string;
      leadTimeDays: number;
      totalSupplierRp: number;
      items: RestockSimulationAllocation[];
    }
  > = {};

  for (const alloc of allocations) {
    const sup = db.suppliers.find((s) => s.id === alloc.supplierId);
    if (!groupedMap[alloc.supplierId]) {
      groupedMap[alloc.supplierId] = {
        supplierId: alloc.supplierId,
        supplierName: alloc.supplierName,
        supplierCity: alloc.supplierCity,
        supplierEmail: sup?.email ?? "supplier@demo.kasstok.id",
        leadTimeDays: alloc.leadTimeDays,
        totalSupplierRp: 0,
        items: [],
      };
    }
    groupedMap[alloc.supplierId].items.push(alloc);
    groupedMap[alloc.supplierId].totalSupplierRp += alloc.subtotalRp;
  }

  const allocatedRp = allocations.reduce((sum, a) => sum + a.subtotalRp, 0);
  const feasible = allocations.length > 0;
  const firstAlloc = allocations[0] ?? null;

  const topDaysOfCover =
    firstAlloc?.daysOfCover ??
    (orderedProducts.length === 1
      ? computeDaysOfCover(orderedProducts[0])
      : null);
  const topLeadTime = firstAlloc?.leadTimeDays ?? null;
  const topGapDays = firstAlloc?.projectedGapDays ?? null;

  const shortfallRp = feasible ? 0 : minRequiredShortfallRp;
  let safeActionHint: string | undefined;
  if (!feasible) {
    if (cashPolicy.spendableRoomRp <= 0) {
      safeActionHint =
        "Tambahkan pemasukan kas (rekap penjualan/pencairan marketplace) atau evaluasi cadangan kas aman secara hati-hati sebelum membuat draf PO baru.";
    } else if (shortfallRp > 0) {
      safeActionHint = `Plafon saat ini kurang Rp${shortfallRp.toLocaleString("id-ID")} untuk memenuhi MOQ pemasok paling terjangkau. Naikkan plafon minimal sebesar kekurangan tersebut atau pilih SKU lain yang sesuai anggaran.`;
    } else {
      safeActionHint =
        "Tidak ada SKU mendesak yang memenuhi kriteria pengadaan pada kondisi stok dan pemasok saat ini.";
    }
  }

  return {
    feasible,
    selectionStrategy: isSingleSkuMode
      ? "Seleksi pemasok tunggal SKU: saring MOQ & plafon, lalu urutkan berdasarkan biaya satuan, waktu kirim, dan keandalan."
      : "Heuristik prioritas multi-SKU: urutkan menurut estimasi hari cakupan stok terpendek dan kurangi sisa plafon pada setiap alokasi (bukan jaminan optimum global).",
    supplierSelectionRule: SUPPLIER_SELECTION_RULE_TEXT,
    cashPolicy,
    maxBudgetRp,
    allocatedRp,
    remainingBudgetRp,
    cashAfterRestockRp: cashPolicy.cashBalanceRp - allocatedRp,
    shortfallRp,
    safeActionHint,
    daysOfCover: topDaysOfCover,
    leadTimeDays: topLeadTime,
    projectedGapDays: topGapDays,
    alternatives:
      globalAlternatives.length > 0
        ? globalAlternatives
        : allocations.flatMap((a) => a.alternatives),
    excludedReasons: Array.from(new Set(globalExcludedReasons)),
    allocations,
    groupedBySupplier: Object.values(groupedMap),
  };
}

/**
 * Evaluates a PO draft or edited PO approval against live DB state and policy rules.
 * Never falls back to db.suppliers[0], always derives prices from server offers,
 * checks MOQ/duplicates/deleted references, and enforces reserve protection strictly.
 */
export function evaluatePoPolicy(params: {
  db: KasStokDatabase;
  supplierId: string;
  items: PoEvaluationItemInput[];
  explicitCeilingRp?: number | null;
  planAlreadyCommittedRp?: number;
  planPaidSpendRp?: number;
  draftCeilingRp?: number | null;
  enforcePlanCeiling?: boolean;
}): PoPolicyEvaluation {
  const { db } = params;
  const errors: string[] = [];
  const cashPolicy = computeCashPolicy(
    db.store,
    db.guardrails,
    params.explicitCeilingRp,
    params.planAlreadyCommittedRp ?? 0,
    params.planPaidSpendRp ?? 0,
    params.draftCeilingRp ?? null
  );

  const supplier = db.suppliers.find((s) => s.id === params.supplierId);
  if (!supplier) {
    errors.push(
      `Pemasok dengan ID "${params.supplierId}" tidak ditemukan atau telah dihapus.`
    );
  }

  if (!Array.isArray(params.items) || params.items.length === 0) {
    errors.push("Daftar item Purchase Order wajib berisi minimal 1 SKU.");
  }

  const seenProductIds = new Set<string>();
  const resolvedItems: PurchaseOrderItem[] = [];
  let projectedRevenueRp = 0;

  for (const entry of params.items ?? []) {
    const pid = String(entry.productId || "").trim();
    if (!pid) {
      errors.push("Terdapat item PO tanpa productId yang valid.");
      continue;
    }
    if (seenProductIds.has(pid)) {
      errors.push(`Item produk duplikat terdeteksi pada PO (${pid}).`);
      continue;
    }
    seenProductIds.add(pid);

    const product = db.products.find((p) => p.id === pid);
    if (!product) {
      errors.push(
        `Produk dengan ID "${pid}" tidak ditemukan atau sudah dihapus dari gudang.`
      );
      continue;
    }

    if (
      typeof entry.quantity !== "number" ||
      !Number.isFinite(entry.quantity) ||
      !Number.isInteger(entry.quantity) ||
      entry.quantity <= 0 ||
      entry.quantity > 10000
    ) {
      errors.push(
        `Kuantitas untuk ${product.sku} harus bilangan bulat positif antara 1 sampai 10.000.`
      );
      continue;
    }

    if (supplier) {
      const offer = supplier.offers.find((o) => o.productId === product.id);
      if (!offer) {
        errors.push(
          `Pemasok ${supplier.name} tidak memiliki penawaran resmi untuk SKU ${product.sku}.`
        );
        continue;
      }
      if (entry.quantity < offer.moq) {
        errors.push(
          `Kuantitas ${product.sku} (${entry.quantity}) lebih kecil dari MOQ pemasok ${supplier.name} (${offer.moq} ${product.unit}).`
        );
        continue;
      }

      const unitPriceRp = safeRupiah(offer.wholesalePriceRp);
      const subtotalRp = entry.quantity * unitPriceRp;
      resolvedItems.push({
        productId: product.id,
        sku: product.sku,
        productName: product.name,
        quantity: entry.quantity,
        unitPriceRp,
        subtotalRp,
      });

      const effectiveSellingPrice = Math.round(
        product.sellingPriceRp * (1 - product.activeDiscountPercent / 100)
      );
      projectedRevenueRp += entry.quantity * effectiveSellingPrice;
    }
  }

  const totalSpendRp = resolvedItems.reduce((sum, i) => sum + i.subtotalRp, 0);
  const cashBeforeRp = cashPolicy.cashBalanceRp;
  const cashAfterRp = cashBeforeRp - totalSpendRp;

  const limitRp = params.enforcePlanCeiling
    ? cashPolicy.effectiveCeilingRp
    : cashPolicy.spendableRoomRp;

  const remainingCeilingAfterProposalRp =
    params.enforcePlanCeiling &&
    (cashPolicy.planRemainingCeilingRp !== null ||
      cashPolicy.draftCeilingRp !== null)
      ? limitRp - totalSpendRp
      : null;

  let shortfallRp = 0;
  if (totalSpendRp > cashBeforeRp) {
    shortfallRp = totalSpendRp - cashBeforeRp;
    errors.push(
      `Total PO (Rp${totalSpendRp.toLocaleString("id-ID")}) melebihi saldo kas aktif toko (Rp${cashBeforeRp.toLocaleString("id-ID")}) sebesar Rp${shortfallRp.toLocaleString("id-ID")}.`
    );
  } else if (cashAfterRp < cashPolicy.minSafeCashReserveRp) {
    shortfallRp = cashPolicy.minSafeCashReserveRp - cashAfterRp;
    errors.push(
      `Pengeluaran PO (Rp${totalSpendRp.toLocaleString("id-ID")}) akan menurunkan sisa kas menjadi Rp${cashAfterRp.toLocaleString("id-ID")}, menembus Cadangan Kas Aman minimum (Rp${cashPolicy.minSafeCashReserveRp.toLocaleString("id-ID")}). Ruang belanja aman saat ini Rp${cashPolicy.spendableRoomRp.toLocaleString("id-ID")} (kekurangan Rp${shortfallRp.toLocaleString("id-ID")}).`
    );
  } else if (params.enforcePlanCeiling && totalSpendRp > limitRp) {
    shortfallRp = totalSpendRp - limitRp;
    const paidNote =
      cashPolicy.planPaidSpendRp > 0
        ? ` (sudah terpakai Rp${cashPolicy.planPaidSpendRp.toLocaleString("id-ID")} dari plafon rencana Rp${(cashPolicy.explicitCeilingRp ?? limitRp).toLocaleString("id-ID")})`
        : "";
    errors.push(
      `Total PO (Rp${totalSpendRp.toLocaleString("id-ID")}) melampaui sisa plafon yang diizinkan (Rp${limitRp.toLocaleString("id-ID")})${paidNote} sebesar Rp${shortfallRp.toLocaleString("id-ID")}.`
    );
  }

  const exceedsRiskEscalationThreshold =
    totalSpendRp > cashPolicy.maxAutoSpendRp;

  const guardrailsTriggered: string[] = [];
  if (exceedsRiskEscalationThreshold) {
    guardrailsTriggered.push(
      `Eskalasi Risiko: Nilai PO (Rp${totalSpendRp.toLocaleString("id-ID")}) melampaui ambang eskalasi risiko (Rp${cashPolicy.maxAutoSpendRp.toLocaleString("id-ID")}); konfirmasi ekstra pemilik yang terikat pada nilai, versi, dan draf wajib dilakukan.`
    );
  }
  if (cashAfterRp < cashPolicy.minSafeCashReserveRp) {
    guardrailsTriggered.push(
      `Pelanggaran Kebijakan Kas: Sisa kas (Rp${cashAfterRp.toLocaleString("id-ID")}) menembus Cadangan Kas Aman (Rp${cashPolicy.minSafeCashReserveRp.toLocaleString("id-ID")}).`
    );
  }
  if (params.enforcePlanCeiling && totalSpendRp > limitRp && cashAfterRp >= cashPolicy.minSafeCashReserveRp) {
    guardrailsTriggered.push(
      `Pelanggaran Plafon Rencana: Total PO (Rp${totalSpendRp.toLocaleString("id-ID")}) melampaui sisa plafon Rp${limitRp.toLocaleString("id-ID")} sebesar Rp${shortfallRp.toLocaleString("id-ID")}.`
    );
  }
  guardrailsTriggered.push(
    `Otorisasi HITL wajib sebelum pencatatan PO dan pemrosesan surel (${supplier?.email ?? "tujuan sintetis"}).`
  );

  const riskLevel: "MEDIUM" | "HIGH" | "CRITICAL" =
    cashAfterRp < cashPolicy.minSafeCashReserveRp ||
    (params.enforcePlanCeiling && totalSpendRp > limitRp)
      ? "CRITICAL"
      : exceedsRiskEscalationThreshold
        ? "HIGH"
        : "MEDIUM";

  const safeActionHint =
    shortfallRp > 0
      ? "Kurangi kuantitas item hingga tidak melampaui sisa plafon dan ruang belanja aman, atau gunakan Revisi Ulang secara eksplisit."
      : undefined;

  return {
    allowed: errors.length === 0 && resolvedItems.length > 0,
    errors,
    supplier,
    items: resolvedItems,
    totalSpendRp,
    projectedRevenueRp,
    cashBeforeRp,
    cashAfterRp,
    spendableRoomRp: cashPolicy.spendableRoomRp,
    explicitCeilingRp: cashPolicy.explicitCeilingRp,
    planPaidSpendRp: cashPolicy.planPaidSpendRp,
    planRemainingCeilingRp: cashPolicy.planRemainingCeilingRp,
    draftCeilingRp: cashPolicy.draftCeilingRp,
    effectiveCeilingRp: cashPolicy.effectiveCeilingRp,
    remainingCeilingAfterProposalRp,
    shortfallRp,
    exceedsRiskEscalationThreshold,
    guardrailsTriggered,
    riskLevel,
    safeActionHint,
  };
}

/**
 * Shared single rule for extra owner confirmation when PO total exceeds maxAutoSpendRp.
 * Bound strictly to (approvalId, draftVersion, totalSpendRp); expires on any edit.
 * Extra confirmation NEVER overrides hard cash reserve, MOQ, or plan ceiling limits.
 */
export function validateRiskEscalationConfirmation(params: {
  approvalId: string;
  draftVersion: number;
  totalSpendRp: number;
  maxAutoSpendRp: number;
  confirmation?: RiskEscalationConfirmation | null;
}): { required: boolean; valid: boolean; reason?: string } {
  const required = params.totalSpendRp > Math.max(0, safeRupiah(params.maxAutoSpendRp));
  if (!required) {
    return { required: false, valid: true };
  }
  const c = params.confirmation;
  if (
    !c ||
    c.confirmed !== true ||
    c.approvalId !== params.approvalId ||
    c.draftVersion !== params.draftVersion ||
    safeRupiah(c.totalSpendRp) !== safeRupiah(params.totalSpendRp)
  ) {
    return {
      required: true,
      valid: false,
      reason: `Nilai PO Rp${safeRupiah(params.totalSpendRp).toLocaleString("id-ID")} melampaui ambang eskalasi risiko Rp${Math.max(0, safeRupiah(params.maxAutoSpendRp)).toLocaleString("id-ID")}. Konfirmasi ekstra yang terikat pada draf ${params.approvalId} (v${params.draftVersion}) dan nominal aktual wajib dicentang ulang.`,
    };
  }
  return { required: true, valid: true };
}

/**
 * Validates whether a product's active promo discount remains compliant with HPP (> costPriceRp)
 * and the demo discount ceiling (<= maxAutoDiscountPercent).
 */
export function validateActivePromoForProduct(
  product: Pick<
    Product,
    "sku" | "name" | "costPriceRp" | "sellingPriceRp" | "activeDiscountPercent"
  >,
  maxAutoDiscountPercent?: number
): {
  valid: boolean;
  promoPriceRp: number;
  code?: "PROMO_BELOW_OR_EQUAL_HPP" | "PROMO_EXCEEDS_DISCOUNT_CAP";
  error?: string;
} {
  const discountPct = Number(product.activeDiscountPercent || 0);
  const promoPriceRp = Math.round(
    product.sellingPriceRp * (1 - Math.max(0, discountPct) / 100)
  );
  if (discountPct <= 0) {
    return { valid: true, promoPriceRp };
  }
  if (
    maxAutoDiscountPercent !== undefined &&
    discountPct > Math.max(0, safeRupiah(maxAutoDiscountPercent))
  ) {
    return {
      valid: false,
      promoPriceRp,
      code: "PROMO_EXCEEDS_DISCOUNT_CAP",
      error: `SKU ${product.sku} memiliki promo aktif ${discountPct}% yang melampaui batas diskon maksimal ${maxAutoDiscountPercent}%. Akhiri promo aktif secara eksplisit terlebih dahulu sebelum menurunkan batas diskon.`,
    };
  }
  if (promoPriceRp <= product.costPriceRp) {
    return {
      valid: false,
      promoPriceRp,
      code: "PROMO_BELOW_OR_EQUAL_HPP",
      error: `SKU ${product.sku} memiliki promo aktif ${discountPct}% sehingga harga promo menjadi Rp${promoPriceRp.toLocaleString("id-ID")}, yang kurang dari atau sama dengan HPP Rp${product.costPriceRp.toLocaleString("id-ID")}. Akhiri promo aktif secara eksplisit terlebih dahulu sebelum mengubah harga dasar atau HPP.`,
    };
  }
  return { valid: true, promoPriceRp };
}

/**
 * Evaluates dead-stock promo discount proposals against hard demo ceiling & strictly above-HPP rule.
 */
export function evaluateDiscountPolicy(params: {
  db: KasStokDatabase;
  items: Array<{ productId: string; discountPercent: number }>;
}): DiscountPolicyEvaluation {
  const { db } = params;
  const errors: string[] = [];
  const maxHardCapPct = Math.min(
    60,
    Math.max(0, safeRupiah(db.guardrails.maxAutoDiscountPercent))
  );

  if (!Array.isArray(params.items) || params.items.length === 0) {
    errors.push("Daftar produk promo wajib berisi minimal 1 SKU.");
  }

  const seen = new Set<string>();
  const plans: DiscountItemPlan[] = [];
  let projectedCashRecoveryRp = 0;

  for (const item of params.items ?? []) {
    const pid = String(item.productId || "").trim();
    if (!pid) {
      errors.push("Terdapat item diskon tanpa productId valid.");
      continue;
    }
    if (seen.has(pid)) {
      errors.push(`Produk duplikat terdeteksi pada draf promo (${pid}).`);
      continue;
    }
    seen.add(pid);

    const prod = db.products.find((p) => p.id === pid);
    if (!prod) {
      errors.push(
        `Produk "${pid}" tidak ditemukan atau telah dihapus dari gudang.`
      );
      continue;
    }
    if (prod.status !== "DEAD_STOCK") {
      errors.push(
        `SKU ${prod.sku} saat ini berstatus ${prod.status} (bukan DEAD_STOCK) sehingga tidak memenuhi syarat promo cuci gudang.`
      );
      continue;
    }

    if (
      typeof item.discountPercent !== "number" ||
      !Number.isFinite(item.discountPercent) ||
      !Number.isInteger(item.discountPercent)
    ) {
      errors.push(
        `Persentase diskon untuk ${prod.sku} harus berupa bilangan bulat.`
      );
      continue;
    }
    if (item.discountPercent < 1 || item.discountPercent > maxHardCapPct) {
      errors.push(
        `Diskon ${item.discountPercent}% untuk ${prod.sku} berada di luar plafon keras promo mode demo (1% s.d. ${maxHardCapPct}%).`
      );
      continue;
    }

    const discountedPriceRp = Math.round(
      prod.sellingPriceRp * (1 - item.discountPercent / 100)
    );
    const estimatedMarginPerUnitRp = discountedPriceRp - prod.costPriceRp;

    if (discountedPriceRp <= prod.costPriceRp) {
      errors.push(
        `Diskon ${item.discountPercent}% pada ${prod.sku} menghasilkan harga promo Rp${discountedPriceRp.toLocaleString("id-ID")} yang kurang dari atau sama dengan HPP Rp${prod.costPriceRp.toLocaleString("id-ID")}. Promo wajib tetap di atas HPP.`
      );
      continue;
    }

    plans.push({
      productId: prod.id,
      sku: prod.sku,
      productName: prod.name,
      currentStock: prod.currentStock,
      costPriceRp: prod.costPriceRp,
      originalPriceRp: prod.sellingPriceRp,
      proposedDiscountPercent: item.discountPercent,
      discountedPriceRp,
      estimatedMarginPerUnitRp,
    });
    projectedCashRecoveryRp += discountedPriceRp * prod.currentStock;
  }

  const maxProposedPct =
    plans.length > 0
      ? Math.max(...plans.map((p) => p.proposedDiscountPercent))
      : 0;

  const guardrailsTriggered = [
    `Plafon keras promo mode demo: maksimal ${maxHardCapPct}% dan harga promo wajib di atas HPP produk.`,
    "Perubahan harga katalog etalase & pengiriman siaran promo melalui Resend API wajib otorisasi HITL.",
  ];

  return {
    allowed: errors.length === 0 && plans.length > 0,
    errors,
    items: plans,
    maxProposedPct,
    projectedCashRecoveryRp,
    guardrailsTriggered,
    riskLevel: maxProposedPct >= Math.max(10, maxHardCapPct) ? "HIGH" : "MEDIUM",
  };
}

export type ParsedRupiahResult =
  | { status: "FOUND"; amountRp: number }
  | { status: "AMBIGUOUS"; reason: string }
  | { status: "INVALID"; reason: string }
  | { status: "NONE" };

const SKU_LIKE_MASK_RE = /\b(?!rp\b)[A-Za-z]{2,6}-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*\b/gi;

/**
 * Single-pass, non-overlapping Indonesian Rupiah parser:
 * - Reads "Rp350.000", "350000", "350rb", "Rp350rb", "Rp350 ribu", "0,35 juta", "Rp0,35 juta" as 350000.
 * - Never backtracks into prefix digits or splits one nominal into two.
 * - Zero stays zero ("nol", "Rp0", "plafon 0", "0").
 * - Rejects negative amounts and non-integer Rupiah decimals without multipliers.
 */
export function parseIndonesianRupiah(text: string): ParsedRupiahResult {
  const clean = (text || "").trim();
  if (!clean) return { status: "NONE" };

  // Mask SKU/system IDs (e.g. FAS-Pash-Htm, PRD-002, HOM-Tumbler-500) before numeric scanning
  const masked = clean.replace(SKU_LIKE_MASK_RE, " ");
  const lower = masked.toLowerCase().trim();
  if (!lower) return { status: "NONE" };

  // Exact standalone zero
  if (/^0+$/.test(lower)) {
    return { status: "FOUND", amountRp: 0 };
  }

  // Reject negative Rupiah / budget numbers explicitly (never strip minus signs!)
  if (
    /(?:rp\.?\s*-\s*\d|(?:^|[\s(:=])-\s*(?:rp\.?\s*)?\d[\d.,]*(?:\s*(?:juta|jt|ribu|rb|k|rupiah)\b)?)/i.test(
      lower
    )
  ) {
    return {
      status: "INVALID",
      reason:
        "Nominal anggaran tidak valid karena bernilai negatif. Masukkan angka Rupiah nol atau positif.",
    };
  }

  // Reject malformed decimals on Rp or budget keywords (e.g. "Rp350.5", "Rp350,5", "plafon 350.5")
  // Capture maximal numeric token + optional unit WITHOUT backtracking!
  const malformedRpRe = /rp\.?\s*(\d+(?:[.,]\d+)+)(?:\s*(juta|jt|ribu|rb|k)\b)?/gi;
  for (const m of lower.matchAll(malformedRpRe)) {
    const rawNum = m[1];
    const unit = m[2];
    if (unit) {
      // With multiplier unit, allow single decimal separator (e.g., 0,35 juta / 1.5 jt)
      if (!/^\d+(?:[.,]\d+)?$/.test(rawNum)) {
        return {
          status: "INVALID",
          reason: `Format nominal "Rp${rawNum} ${unit}" tidak valid.`,
        };
      }
      continue;
    }
    const validThousands = /^\d{1,3}(?:\.\d{3})+(?:,00)?$/.test(rawNum);
    const validZeroDecimals = /^\d+,00$/.test(rawNum);
    if (!validThousands && !validZeroDecimals) {
      return {
        status: "INVALID",
        reason: `Format nominal "Rp${rawNum}" tidak valid. Gunakan angka bulat Rupiah (misal Rp350.000, 350rb, atau Rp0,35 juta).`,
      };
    }
  }

  const malformedKeywordRe =
    /\b(?:plafon(?:\s+anggaran)?|anggaran|budget|batas(?:\s+anggaran)?)\s*(?:sebesar\s+|menjadi\s+|jadi\s+|ke\s+)?(?:rp\.?\s*)?(\d+(?:[.,]\d+)+)(?:\s*(juta|jt|ribu|rb|k|%|persen|hari|hr|unit|pcs|sku)\b)?/gi;
  for (const m of lower.matchAll(malformedKeywordRe)) {
    const rawNum = m[1];
    const unit = m[2];
    if (unit) {
      if (
        (unit === "juta" || unit === "jt" || unit === "ribu" || unit === "rb" || unit === "k") &&
        !/^\d+(?:[.,]\d+)?$/.test(rawNum)
      ) {
        return {
          status: "INVALID",
          reason: `Format nominal "${rawNum} ${unit}" tidak valid.`,
        };
      }
      continue;
    }
    const validThousands = /^\d{1,3}(?:\.\d{3})+(?:,00)?$/.test(rawNum);
    const validZeroDecimals = /^\d+,00$/.test(rawNum);
    if (!validThousands && !validZeroDecimals) {
      return {
        status: "INVALID",
        reason: `Format nominal "${rawNum}" tidak valid. Masukkan bilangan bulat Rupiah atau sertakan satuan (ribu/rb/juta).`,
      };
    }
  }

  // Standalone malformed decimal string (e.g. "350.5" or "350000,75" without multiplier)
  if (/^\d+[.,]\d+$/.test(lower) && !/^\d{1,3}(?:\.\d{3})+$/.test(lower)) {
    return {
      status: "INVALID",
      reason: `Nominal "${clean}" tidak valid karena berupa desimal tanpa satuan ribu/juta.`,
    };
  }

  // Single-pass combined token regex: longest & unit-bearing forms FIRST so each nominal is consumed ONCE.
  const tokenRe =
    /(?:rp\.?\s*)?(\d+(?:[.,]\d+)?)\s*(juta|jt|ribu|rb|k)\b|rp\.?\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,00)?(?![\d.,a-z])|\b(?:plafon(?:\s+anggaran)?|anggaran|budget|batas(?:\s+anggaran)?)\s*(?:sebesar\s+|menjadi\s+|jadi\s+|ke\s+)?(?:rp\.?\s*)?(\d{1,3}(?:\.\d{3})+|\d+)(?:,00)?(?![\d.,a-z])(?!\s*(?:%|persen\b|hari\b|hr\b|unit\b|pcs\b|sku\b|juta\b|jt\b|ribu\b|rb\b|k\b))|\b(nol(?:\s+rupiah)?|0\s*rupiah)\b|\b(\d{1,3}(?:\.\d{3})+)\b(?!\s*(?:%|persen\b|hari\b|hr\b|unit\b|pcs\b|sku\b|juta\b|jt\b|ribu\b|rb\b|k\b))|\b(\d{5,9})\b(?!\s*(?:%|persen\b|hari\b|hr\b|unit\b|pcs\b|sku\b|juta\b|jt\b|ribu\b|rb\b|k\b))/gi;

  const matches: number[] = [];
  for (const m of lower.matchAll(tokenRe)) {
    if (m[1] !== undefined && m[2] !== undefined) {
      // Unit multiplier form: 0,35 juta / Rp0,35 juta / 350rb / Rp350rb / Rp350 ribu
      const val = Number(m[1].replace(",", "."));
      const unit = m[2];
      const mult = unit === "juta" || unit === "jt" ? 1_000_000 : 1_000;
      if (Number.isFinite(val) && val >= 0) {
        matches.push(Math.round(val * mult));
      }
    } else if (m[3] !== undefined) {
      // Rp350.000 / Rp350000 / Rp0
      const val = Number(m[3].replace(/\./g, ""));
      if (Number.isSafeInteger(val) && val >= 0) {
        matches.push(val);
      }
    } else if (m[4] !== undefined) {
      // plafon 350000 / plafon 0 / anggaran 500.000
      const val = Number(m[4].replace(/\./g, ""));
      if (Number.isSafeInteger(val) && val >= 0) {
        matches.push(val);
      }
    } else if (m[5] !== undefined) {
      // nol / 0 rupiah
      matches.push(0);
    } else if (m[6] !== undefined) {
      // standalone 350.000
      const val = Number(m[6].replace(/\./g, ""));
      if (Number.isSafeInteger(val) && val >= 1_000) {
        matches.push(val);
      }
    } else if (m[7] !== undefined) {
      // bare 5-9 digit integer (e.g. 350000)
      const val = Number(m[7]);
      if (Number.isSafeInteger(val) && val >= 10_000) {
        matches.push(val);
      }
    }
  }

  const uniqueMatches = Array.from(new Set(matches));
  if (uniqueMatches.length === 0) {
    return { status: "NONE" };
  }
  if (uniqueMatches.length > 1) {
    return {
      status: "AMBIGUOUS",
      reason: `Ditemukan nominal anggaran yang bertentangan (${uniqueMatches
        .map((n) => `Rp${n.toLocaleString("id-ID")}`)
        .join(" vs ")}). Sebutkan satu angka plafon pasti dalam Rupiah.`,
    };
  }
  return { status: "FOUND", amountRp: uniqueMatches[0] };
}

/**
 * Strict validator for the UI revision budget input box (never strips non-digits blindly!).
 */
export function parseRevisionBudgetInput(
  raw: string
):
  | { status: "EMPTY" }
  | { status: "VALID"; amountRp: number }
  | { status: "INVALID"; reason: string } {
  const clean = (raw || "").trim();
  if (!clean) return { status: "EMPTY" };

  // Support exact non-negative small integer in the dedicated input box (e.g. "0", "500")
  if (/^\d+$/.test(clean)) {
    const num = Number(clean);
    if (!Number.isSafeInteger(num) || num < 0 || num > 1_000_000_000_000) {
      return {
        status: "INVALID",
        reason: "Nominal anggaran revisi di luar rentang yang sah.",
      };
    }
    return { status: "VALID", amountRp: num };
  }

  const parsed = parseIndonesianRupiah(clean);
  if (parsed.status === "FOUND") {
    return { status: "VALID", amountRp: parsed.amountRp };
  }
  if (parsed.status === "INVALID" || parsed.status === "AMBIGUOUS") {
    return { status: "INVALID", reason: parsed.reason };
  }
  return {
    status: "INVALID",
    reason:
      "Format anggaran revisi tidak valid. Masukkan angka bulat nol/positif atau format Rupiah (misal 350000, Rp350.000, 350rb, atau Rp0,35 juta).",
  };
}

/**
 * Parses an explicit discount percentage from Indonesian text (e.g. "10%", "10 persen").
 */
export function parseDiscountPercent(text: string): number | null {
  const m = (text || "").match(/(?:^|[^\d])(\d{1,2})\s*(?:%|persen\b)/i);
  if (!m) return null;
  const val = Number(m[1]);
  if (!Number.isInteger(val) || val < 0 || val > 100) return null;
  return val;
}

export type ResolvedAgentIntent =
  | "REPLAN_PO"
  | "REPLAN_DISCOUNT"
  | "REPLAN_ALERT"
  | "CSV_RESTOCK"
  | "REPORT"
  | "CUSTOMERS"
  | "RESTOCK"
  | "LOW_STOCK_ALERT"
  | "DISCOUNT"
  | "TRANSACTIONS"
  | "PO_STATUS"
  | "POLICY_INFO"
  | "READ_ONLY"
  | "AMBIGUOUS";

export const READ_ONLY_INTENTS: ReadonlySet<ResolvedAgentIntent> = new Set([
  "REPORT",
  "CUSTOMERS",
  "TRANSACTIONS",
  "PO_STATUS",
  "POLICY_INFO",
  "READ_ONLY",
  "AMBIGUOUS",
]);

/**
 * Canonical intent classifier prioritizing:
 * 1) Explicit replans & explicit UI intents
 * 2) Negations ("Jangan buat PO...", "tanpa buat PO", "cek ... saja")
 * 3) Status & policy-limit read questions ("Bagaimana status purchase order terakhir?", "Berapa batas diskon saya?")
 * 4) Explicit reports, procurement writes, low-stock alerts, dead-stock discounts, customers, transactions, read-only.
 */
export function classifyAgentIntent(params: {
  prompt: string;
  explicitIntent?: AgentIntent;
  hasCsv: boolean;
  sourceReplanApproval?: PendingApproval;
  isReplanFlag: boolean;
}): ResolvedAgentIntent {
  if (params.sourceReplanApproval) {
    if (params.sourceReplanApproval.payload.kind === "CREATE_AND_SEND_PO") {
      return "REPLAN_PO";
    }
    if (
      params.sourceReplanApproval.payload.kind === "APPLY_DEADSTOCK_DISCOUNT"
    ) {
      return "REPLAN_DISCOUNT";
    }
    return "REPLAN_ALERT";
  }

  if (params.explicitIntent) {
    switch (params.explicitIntent) {
      case "RESTOCK":
        return params.hasCsv ? "CSV_RESTOCK" : "RESTOCK";
      case "REPORT":
        return "REPORT";
      case "CUSTOMERS":
        return "CUSTOMERS";
      case "DISCOUNT":
        return "DISCOUNT";
      case "LOW_STOCK_ALERT":
        return "LOW_STOCK_ALERT";
      case "READ_ONLY":
        return "READ_ONLY";
    }
  }

  if (params.hasCsv) {
    return "CSV_RESTOCK";
  }

  const lower = params.prompt.toLowerCase();

  if (params.isReplanFlag) {
    if (/\b(diskon|promo|dead[-\s]?stock)\b/i.test(lower)) {
      return "REPLAN_DISCOUNT";
    }
    return "REPLAN_PO";
  }

  // 1. Explicit negation of write actions OR explicit read-only phrasing ("Jangan buat PO. Cek status pengadaan saja.")
  const hasWriteNegation =
    /\b(jangan|tidak\s+usah|tak\s+usah|tanpa|stop|hentikan)\s+(?:membuat|buat(?:kan)?|bikin|siapkan|ajukan|kirim|terapkan|susun|eksekusi|ubah)\b/i.test(
      lower
    ) ||
    /\b(hanya\s+(?:cek|lihat|tampilkan|info)|(?:cek|lihat|tampilkan)\s+[^.!?\n]{1,40}\s+saja|status\s+[^.!?\n]{1,30}\s+saja|tanya\s+saja)\b/i.test(
      lower
    );

  if (hasWriteNegation) {
    if (
      /\b(batas\s+diskon|plafon\s+diskon|batas\s+kendali|guardrail|cadangan\s+kas|ambang\s+(?:eskalasi|risiko)|kebijakan)\b/i.test(
        lower
      )
    ) {
      return "POLICY_INFO";
    }
    if (
      /\b(purchase\s+order|\bpo\b|pengadaan|antrean|email|surel|pemesanan)\b/i.test(
        lower
      )
    ) {
      return "PO_STATUS";
    }
    if (/\b(pembeli|pelanggan|customer|pesanan|\border\b)\b/i.test(lower)) {
      return "CUSTOMERS";
    }
    if (/\b(mutasi|transaksi|buku\s+kas|riwayat\s+kas)\b/i.test(lower)) {
      return "TRANSACTIONS";
    }
    return "READ_ONLY";
  }

  // 2. Policy / guardrail read questions ("Berapa batas diskon saya?", "Berapa cadangan kas minimal?")
  const hasExplicitPromoOrPoWriteVerb =
    /\b(buat(?:kan)?|siapkan|ajukan|kirim|terapkan|susun|aktifkan)\s+(?:draf\s+)?(?:po|purchase\s+order|pengadaan|restock|promo|diskon|kampanye|email|surel)\b/i.test(
      lower
    );

  const isPolicyLimitQuestion =
    /\b(berapa|apa|cek|lihat|tampilkan|info|jelaskan)\b[^.!?\n]*\b(batas\s+diskon|plafon\s+diskon|batas\s+kendali|guardrail|cadangan\s+kas|ambang\s+(?:eskalasi|risiko)|batas\s+belanja|kebijakan\s+(?:diskon|kas|promo))\b/i.test(
      lower
    ) ||
    /\b(batas\s+diskon|plafon\s+diskon|batas\s+kendali|guardrail|cadangan\s+kas)\s+(?:saya|toko|saat\s+ini|berapa|apa)\b/i.test(
      lower
    );

  if (isPolicyLimitQuestion && !hasExplicitPromoOrPoWriteVerb) {
    return "POLICY_INFO";
  }

  // 3. PO / procurement / email status read questions ("Bagaimana status purchase order terakhir?")
  const isPoStatusQuestion =
    /\b(bagaimana|apa|cek|lihat|tampilkan|info)\b[^.!?\n]*\b(status\s+(?:po|purchase\s+order|pengadaan|email|surel|antrean)|(?:po|purchase\s+order|email|surel)\s+terakhir|riwayat\s+(?:po|purchase\s+order|pengadaan|email|surel))\b/i.test(
      lower
    ) ||
    /\b(status\s+(?:po|purchase\s+order|pengadaan|email|surel|antrean)|(?:po|purchase\s+order|email|surel)\s+terakhir|riwayat\s+(?:po|purchase\s+order|pengadaan|email|surel))\b/i.test(
      lower
    );

  if (isPoStatusQuestion && !hasExplicitPromoOrPoWriteVerb) {
    return "PO_STATUS";
  }

  // 4. Report document requests (using word boundaries, NOT substring matching)
  const hasDocKeyword =
    /\b(dokumen|laporan|pdf|excel|xlsx|word|docx|unduh|ekspor|cetak)\b/i.test(
      lower
    );
  const hasPoActionVerb =
    /\b(buatkan|siapkan|ajukan|kirim|susun)\s+(draf\s+)?(po|purchase\s+order|pengadaan|restock)\b/i.test(
      lower
    );
  if (hasDocKeyword && !hasPoActionVerb) {
    return "REPORT";
  }

  // 5. Explicit procurement action phrases prioritized BEFORE generic customer "order"
  const hasProcurementAction =
    /\b(draf\s+po|buat(?:kan)?\s+(?:draf\s+)?(?:po|purchase\s+order)|siapkan\s+(?:draf\s+)?(?:po|purchase\s+order)|ajukan\s+(?:draf\s+)?(?:po|purchase\s+order)|susun\s+(?:draf\s+)?(?:po|purchase\s+order)|pengadaan|restock|beli\s+stok|pesan\s+ke\s+pemasok|pesan\s+stok|purchase\s+order)\b/i.test(
      lower
    );
  if (hasProcurementAction) {
    return "RESTOCK";
  }

  // 6. Low-stock alert email intent
  const hasAlertEmail =
    /\b(peringatan\s+stok|email\s+peringatan|notif(?:ikasi)?\s+stok|alert\s+stok|kirim\s+email.*stok)\b/i.test(
      lower
    );
  if (hasAlertEmail) {
    return "LOW_STOCK_ALERT";
  }

  // 7. Dead-stock discount campaign
  const hasDiscountIntent =
    /\b(dead[-\s]?stock|mengendap|diskon|promo|cuci\s+gudang)\b/i.test(lower);
  if (hasDiscountIntent) {
    return "DISCOUNT";
  }

  // 8. Customer orders inquiry (after procurement phrases are ruled out)
  const hasCustomerOrdersIntent =
    /\b(berapa\s+orang|pembeli|pelanggan|customer|pesanan|\border\b)\b/i.test(
      lower
    );
  if (hasCustomerOrdersIntent) {
    return "CUSTOMERS";
  }

  // 9. Transaction / cashbook history read-only
  if (/\b(mutasi|transaksi|buku\s+kas|riwayat\s+kas)\b/i.test(lower)) {
    return "TRANSACTIONS";
  }

  // 10. Balance / stock summary read-only
  if (
    /\b(ringkasan|cek\s+kas|cek\s+saldo|saldo|cek\s+stok|stok\s+barang|status|audit|halo|hai)\b/i.test(
      lower
    )
  ) {
    return "READ_ONLY";
  }

  // 11. Ambiguous -> NEVER default to creating a PO!
  return "AMBIGUOUS";
}

const SYSTEM_ID_PREFIXES = new Set([
  "PO",
  "ORD",
  "APR",
  "SUP",
  "TRX",
  "AUD",
  "RUN",
  "PLN",
  "RPT",
  "DSP",
  "CUST",
  "CSV",
  "REQ",
  "RCP",
  "STP",
]);

/**
 * Extracts both known catalog productIds and unknown SKU/PRD tokens referenced in prompt or constraints.
 */
export function resolveScopedProductsAndUnknownSkus(params: {
  prompt: string;
  db: KasStokDatabase;
  constraintProductIds?: string[];
  sourceReplanApproval?: PendingApproval;
}): { productIds: string[]; unknownSkus: string[] } {
  const { db } = params;
  const knownIds: string[] = [];
  const unknownSkus: string[] = [];

  const resolveOne = (rawToken: string): Product | undefined => {
    const clean = rawToken.trim();
    if (!clean) return undefined;
    return db.products.find(
      (p) =>
        p.id.toLowerCase() === clean.toLowerCase() ||
        p.sku.toLowerCase() === clean.toLowerCase()
    );
  };

  // 1. Check explicit constraints.productIds first
  if (params.constraintProductIds && params.constraintProductIds.length > 0) {
    for (const raw of params.constraintProductIds) {
      const hit = resolveOne(raw);
      if (hit) knownIds.push(hit.id);
      else unknownSkus.push(raw.trim());
    }
  }

  // 2. Scan prompt for known SKUs/IDs
  const lower = params.prompt.toLowerCase();
  for (const p of db.products) {
    if (
      lower.includes(p.sku.toLowerCase()) ||
      lower.includes(p.id.toLowerCase())
    ) {
      knownIds.push(p.id);
    }
  }

  // 3. Detect unknown SKU-like codes in prompt (e.g. FAS-ZZZ-999, ELK-XXX-001, PRD-999)
  const prdMatches = params.prompt.matchAll(/\b(PRD-[A-Za-z0-9]+)\b/gi);
  for (const m of prdMatches) {
    const token = m[1];
    if (!resolveOne(token)) {
      unknownSkus.push(token);
    }
  }

  // Match uppercase-prefixed 3-segment SKU codes like FAS-ZZZ-999, HOM-ABC-123, UMK-999-A
  const skuMatches = params.prompt.matchAll(
    /\b([A-Z]{2,5}-[A-Za-z0-9]{2,}-[A-Za-z0-9]+)\b/g
  );
  for (const m of skuMatches) {
    const token = m[1];
    const prefix = token.split("-")[0].toUpperCase();
    if (SYSTEM_ID_PREFIXES.has(prefix)) continue;
    if (!resolveOne(token)) {
      unknownSkus.push(token);
    }
  }

  // 4. Fall back to sourceReplanApproval items if replanning and no explicit SKU override
  if (
    knownIds.length === 0 &&
    unknownSkus.length === 0 &&
    params.sourceReplanApproval?.payload.kind === "CREATE_AND_SEND_PO"
  ) {
    for (const item of params.sourceReplanApproval.payload.items) {
      knownIds.push(item.productId);
    }
  }

  return {
    productIds: Array.from(new Set(knownIds)),
    unknownSkus: Array.from(new Set(unknownSkus)),
  };
}

export interface NormalizedAgentRequest {
  resolvedIntent: ResolvedAgentIntent;
  requestedBudgetRp: number | null;
  requestedProductIds: string[];
  unknownSkus: string[];
  requestedDiscountPercent: number | null;
  clarificationError?: {
    message: string;
    recoveryHint: string;
  };
}

/**
 * Normalizes instruction, intent, SKU scope, and owner ceiling ONCE on the server
 * BEFORE Gemini / Local / Hybrid execution branching.
 */
export function normalizeAgentInstruction(params: {
  prompt: string;
  db: KasStokDatabase;
  explicitIntent?: AgentIntent;
  hasCsv: boolean;
  isAdaptiveReplan: boolean;
  sourceReplanApproval?: PendingApproval;
  replanReason?: string;
  constraints?: {
    maxBudgetRp?: number;
    productIds?: string[];
    maxDiscountPercent?: number;
  };
}): NormalizedAgentRequest {
  const resolvedIntent = classifyAgentIntent({
    prompt: params.prompt,
    explicitIntent: params.explicitIntent,
    hasCsv: params.hasCsv,
    sourceReplanApproval: params.sourceReplanApproval,
    isReplanFlag: params.isAdaptiveReplan,
  });

  const { productIds: requestedProductIds, unknownSkus } =
    resolveScopedProductsAndUnknownSkus({
      prompt: params.prompt,
      db: params.db,
      constraintProductIds: params.constraints?.productIds,
      sourceReplanApproval: params.sourceReplanApproval,
    });

  const requestedDiscountPercent =
    params.constraints?.maxDiscountPercent ??
    parseDiscountPercent(params.replanReason || "") ??
    parseDiscountPercent(params.prompt);

  const isProcurementOrReplan =
    resolvedIntent === "RESTOCK" ||
    resolvedIntent === "CSV_RESTOCK" ||
    resolvedIntent === "REPLAN_PO";

  // Parse budget once cleanly and detect conflicts/invalid formats
  let requestedBudgetRp: number | null = null;
  let clarificationError: { message: string; recoveryHint: string } | undefined;

  if (isProcurementOrReplan) {
    // 1) Unknown SKU check FIRST (never substitute another SKU or fall back to all stock!)
    if (unknownSkus.length > 0) {
      clarificationError = {
        message: `SKU atau kode produk tidak ditemukan pada katalog gudang: **${unknownSkus.join(", ")}**. Tidak ada draf PO baru yang dibuat dan antrean persetujuan sebelumnya tetap dipertahankan.`,
        recoveryHint:
          "Periksa kembali kode SKU pada tab Gudang & Etalase SKU (contoh: FAS-Pash-Htm atau FAS-Koko-L), lalu kirim instruksi ulang.",
      };
    }

    // 2) Ceiling parsing & conflict check
    const hasConstraintBudget =
      params.constraints?.maxBudgetRp !== undefined &&
      params.constraints?.maxBudgetRp !== null;
    const constraintBudget = hasConstraintBudget
      ? Math.max(0, safeRupiah(params.constraints!.maxBudgetRp!))
      : null;

    const reasonParsed = params.replanReason
      ? parseIndonesianRupiah(params.replanReason)
      : ({ status: "NONE" } as const);
    const promptParsed = parseIndonesianRupiah(params.prompt);

    if (!clarificationError) {
      if (reasonParsed.status === "INVALID") {
        clarificationError = {
          message: `Nominal plafon revisi tidak valid: ${reasonParsed.reason} Tidak ada draf baru yang dibuat dan antrean sebelumnya tetap dipertahankan.`,
          recoveryHint:
            "Masukkan satu nominal bulat nol/positif (contoh: Rp350.000, 350rb, atau Rp0,35 juta).",
        };
      } else if (reasonParsed.status === "AMBIGUOUS") {
        clarificationError = {
          message: `Nominal plafon revisi belum jelas: ${reasonParsed.reason} Tidak ada draf baru yang dibuat dan antrean sebelumnya tetap dipertahankan.`,
          recoveryHint: "Sebutkan tepat satu angka plafon anggaran dalam Rupiah.",
        };
      } else if (promptParsed.status === "INVALID") {
        clarificationError = {
          message: `Nominal plafon anggaran tidak valid: ${promptParsed.reason} Tidak ada draf baru yang dibuat dan antrean sebelumnya tetap dipertahankan.`,
          recoveryHint:
            "Masukkan satu nominal bulat nol/positif (contoh: Rp350.000, 350rb, atau Rp0,35 juta).",
        };
      } else if (promptParsed.status === "AMBIGUOUS") {
        clarificationError = {
          message: `Instruksi memiliki nominal anggaran bertentangan: ${promptParsed.reason} Tidak ada draf baru yang dibuat dan antrean sebelumnya tetap dipertahankan.`,
          recoveryHint: "Sebutkan tepat satu angka plafon anggaran dalam Rupiah.",
        };
      } else {
        const textBudget =
          reasonParsed.status === "FOUND"
            ? reasonParsed.amountRp
            : promptParsed.status === "FOUND"
              ? promptParsed.amountRp
              : null;

        if (
          reasonParsed.status === "FOUND" &&
          promptParsed.status === "FOUND" &&
          reasonParsed.amountRp !== promptParsed.amountRp
        ) {
          clarificationError = {
            message: `Terdapat dua nominal plafon bertentangan antara catatan revisi (Rp${reasonParsed.amountRp.toLocaleString("id-ID")}) dan instruksi (Rp${promptParsed.amountRp.toLocaleString("id-ID")}). Antrean sebelumnya tetap dipertahankan.`,
            recoveryHint: "Gunakan satu angka plafon revisi yang konsisten.",
          };
        } else if (
          constraintBudget !== null &&
          textBudget !== null &&
          constraintBudget !== textBudget
        ) {
          clarificationError = {
            message: `Plafon anggaran pada parameter (Rp${constraintBudget.toLocaleString("id-ID")}) bertentangan dengan teks instruksi (Rp${textBudget.toLocaleString("id-ID")}). Antrean sebelumnya tetap dipertahankan.`,
            recoveryHint: "Pastikan angka plafon pada kolom dan catatan sama.",
          };
        } else {
          requestedBudgetRp = constraintBudget ?? textBudget;
        }
      }
    }
  } else if (
    (resolvedIntent === "DISCOUNT" ||
      resolvedIntent === "REPLAN_DISCOUNT" ||
      resolvedIntent === "LOW_STOCK_ALERT") &&
    unknownSkus.length > 0
  ) {
    clarificationError = {
      message: `SKU tidak dikenali pada katalog gudang: **${unknownSkus.join(", ")}**. Antrean sebelumnya tetap dipertahankan tanpa perubahan.`,
      recoveryHint: "Periksa kode SKU yang tersedia di tab Gudang & Etalase SKU.",
    };
  }

  return {
    resolvedIntent,
    requestedBudgetRp,
    requestedProductIds,
    unknownSkus,
    requestedDiscountPercent,
    clarificationError,
  };
}
