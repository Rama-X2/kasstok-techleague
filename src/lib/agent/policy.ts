import {
  DiscountItemPlan,
  GuardrailPolicy,
  KasStokDatabase,
  Product,
  PurchaseOrderItem,
  StoreProfile,
  Supplier,
  SupplierAlternativeQuote,
} from "@/types/kasstok";

export interface CashPolicySnapshot {
  cashBalanceRp: number;
  minSafeCashReserveRp: number;
  spendableRoomRp: number;
  explicitCeilingRp: number | null;
  effectiveCeilingRp: number;
  maxAutoSpendRp: number;
  maxAutoDiscountPercent: number;
  reserveBreached: boolean;
  reserveDeficitRp: number;
  pendingPayablesRp: number;
  pendingPayablesNote: string;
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
  effectiveCeilingRp: number;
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
 * Zero ALWAYS stays zero - no artificial floors or non-zero fallbacks.
 */
export function computeCashPolicy(
  store: StoreProfile,
  guardrails: GuardrailPolicy,
  explicitCeilingRp?: number | null,
  planAlreadyCommittedRp = 0
): CashPolicySnapshot {
  const cashBalanceRp = safeRupiah(store.cashBalanceRp);
  const minSafeCashReserveRp = Math.max(
    0,
    safeRupiah(guardrails.minSafeCashReserveRp)
  );
  const spendableRoomRp = Math.max(0, cashBalanceRp - minSafeCashReserveRp);
  const committed = Math.max(0, safeRupiah(planAlreadyCommittedRp));
  const remainingRoomRp = Math.max(0, spendableRoomRp - committed);

  let normalizedExplicit: number | null = null;
  if (explicitCeilingRp !== undefined && explicitCeilingRp !== null) {
    normalizedExplicit = Math.max(0, safeRupiah(explicitCeilingRp));
  }

  const effectiveCeilingRp =
    normalizedExplicit !== null
      ? Math.max(0, Math.min(remainingRoomRp, normalizedExplicit - committed))
      : remainingRoomRp;

  const reserveBreached = cashBalanceRp < minSafeCashReserveRp;
  const reserveDeficitRp = reserveBreached
    ? minSafeCashReserveRp - cashBalanceRp
    : 0;

  return {
    cashBalanceRp,
    minSafeCashReserveRp,
    spendableRoomRp,
    explicitCeilingRp: normalizedExplicit,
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
}): RestockSimulationResult {
  const { db } = params;
  const cashPolicy = computeCashPolicy(
    db.store,
    db.guardrails,
    params.maxBudgetRp,
    params.planAlreadyCommittedRp ?? 0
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
  enforcePlanCeiling?: boolean;
}): PoPolicyEvaluation {
  const { db } = params;
  const errors: string[] = [];
  const cashPolicy = computeCashPolicy(
    db.store,
    db.guardrails,
    params.explicitCeilingRp,
    params.planAlreadyCommittedRp ?? 0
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
    errors.push(
      `Total PO (Rp${totalSpendRp.toLocaleString("id-ID")}) melebihi sisa plafon rencana (Rp${limitRp.toLocaleString("id-ID")}) sebesar Rp${shortfallRp.toLocaleString("id-ID")}.`
    );
  }

  const exceedsRiskEscalationThreshold =
    totalSpendRp > cashPolicy.maxAutoSpendRp;

  const guardrailsTriggered: string[] = [];
  if (exceedsRiskEscalationThreshold) {
    guardrailsTriggered.push(
      `Eskalasi Risiko: Nilai PO (Rp${totalSpendRp.toLocaleString("id-ID")}) melampaui ambang eskalasi risiko (Rp${cashPolicy.maxAutoSpendRp.toLocaleString("id-ID")}); konfirmasi ekstra pemilik wajib dilakukan.`
    );
  }
  if (cashAfterRp < cashPolicy.minSafeCashReserveRp) {
    guardrailsTriggered.push(
      `Pelanggaran Kebijakan Kas: Sisa kas (Rp${cashAfterRp.toLocaleString("id-ID")}) menembus Cadangan Kas Aman (Rp${cashPolicy.minSafeCashReserveRp.toLocaleString("id-ID")}).`
    );
  }
  guardrailsTriggered.push(
    `Otorisasi HITL wajib sebelum pencatatan PO dan pengiriman surel eksternal (${supplier?.email ?? "pemasok"}).`
  );

  const riskLevel: "MEDIUM" | "HIGH" | "CRITICAL" =
    cashAfterRp < cashPolicy.minSafeCashReserveRp
      ? "CRITICAL"
      : exceedsRiskEscalationThreshold
        ? "HIGH"
        : "MEDIUM";

  const safeActionHint =
    shortfallRp > 0
      ? "Kurangi kuantitas item hingga tidak melampaui ruang belanja aman, pilih pemasok dengan MOQ lebih rendah melalui Revisi Ulang, atau tambah kas masuk terlebih dahulu."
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
    effectiveCeilingRp: cashPolicy.effectiveCeilingRp,
    shortfallRp,
    exceedsRiskEscalationThreshold,
    guardrailsTriggered,
    riskLevel,
    safeActionHint,
  };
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
  | { status: "NONE" };

/**
 * Parses Indonesian Rupiah amounts cleanly:
 * Rp350.000, Rp 350.000, 350 ribu, 350rb, 350k, 0,35 juta, 1.5 jt, nol, Rp0.
 * Never parses numbers from a title when caller supplies explicit prompt/note only.
 */
export function parseIndonesianRupiah(text: string): ParsedRupiahResult {
  const clean = (text || "").trim();
  if (!clean) return { status: "NONE" };
  const lower = clean.toLowerCase();

  // Explicit zero budget
  if (
    /\b(nol|rp\.?\s*0|0\s*rupiah|anggaran\s*0|budget\s*0|plafon\s*0)\b/i.test(
      lower
    )
  ) {
    return { status: "FOUND", amountRp: 0 };
  }

  const matches: number[] = [];

  // 1) juta / jt (supports comma or dot decimal, e.g., 0,35 juta, 1.5 jt)
  for (const m of lower.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:juta|jt)\b/g)) {
    const val = parseFloat(m[1].replace(",", "."));
    if (Number.isFinite(val) && val >= 0) {
      matches.push(Math.round(val * 1_000_000));
    }
  }

  // 2) ribu / rb / k (e.g., 350 ribu, 350rb, 350k)
  for (const m of lower.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:ribu|rb|k)\b/g)) {
    const val = parseFloat(m[1].replace(",", "."));
    if (Number.isFinite(val) && val >= 0) {
      matches.push(Math.round(val * 1_000));
    }
  }

  // 3) Rp350.000 / Rp 350000 / Rp. 1.250.000
  for (const m of lower.matchAll(/rp\.?\s*(\d{1,3}(?:\.\d{3})+|\d+)(?!\s*(?:juta|jt|ribu|rb|k))/g)) {
    const digits = m[1].replace(/\./g, "");
    const val = Number(digits);
    if (Number.isSafeInteger(val) && val >= 0) {
      matches.push(val);
    }
  }

  // 4) Standalone thousands-dotted amount like "350.000" or bare large integer >= 10000
  if (matches.length === 0) {
    for (const m of lower.matchAll(/\b(\d{1,3}(?:\.\d{3})+)\b/g)) {
      const val = Number(m[1].replace(/\./g, ""));
      if (Number.isSafeInteger(val) && val >= 1_000) {
        matches.push(val);
      }
    }
  }

  if (matches.length === 0) {
    for (const m of lower.matchAll(/\b(\d{5,9})\b/g)) {
      const val = Number(m[1]);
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
      reason: `Ditemukan lebih dari satu nominal anggaran (${uniqueMatches
        .map((n) => `Rp${n.toLocaleString("id-ID")}`)
        .join(", ")}). Sebutkan satu angka anggaran pasti dalam Rupiah.`,
    };
  }
  return { status: "FOUND", amountRp: uniqueMatches[0] };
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
