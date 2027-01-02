import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Isolate test environment completely: NEVER touch production Supabase, Resend, or Gemini
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
delete process.env.RESEND_API_KEY;
delete process.env.RESEND_TEST_TO_EMAIL;
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;
process.env.KASSTOK_DISABLE_CLOUD = "1";

const testTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kasstok-reg-p0p2-"));
process.env.KASSTOK_TEST_DATA_DIR = testTmpDir;

import {
  commitSessionMutation,
  loadSessionSnapshot,
  resetRateLimitBucketsForTests,
  setCloudAdapterForTests,
  updateGuardrailsInSession,
  updateProductDetailsInSession,
  updateProductStockOrRecordSaleInSession,
} from "@/lib/db/store";
import {
  resolvePendingApprovalInSession,
  retryApprovalEmailInSession,
} from "@/lib/agent/tools";
import {
  runKasStokAgent,
  setGeminiClientFactoryForTests,
} from "@/lib/agent/engine";
import { setEmailTransportForTests } from "@/lib/agent/email";
import {
  parseIndonesianRupiah,
  parseRevisionBudgetInput,
} from "@/lib/agent/policy";
import {
  calculateDailyCsvRecap,
  UNIFIED_SAMPLE_DAILY_CSV,
} from "@/lib/daily-recap";
import {
  asOptionalBoolean,
  BusinessRuleError,
  formatJakartaDate,
  formatJakartaDateTime,
  formatJakartaTime,
  StoreConflictError,
  ValidationError,
} from "@/lib/validation";

let sessionSeq = 500;
function freshSessionId(): string {
  const hex = String(sessionSeq++).padStart(32, "0");
  return `ses_${hex}`;
}

test.beforeEach(() => {
  setCloudAdapterForTests(null);
  setEmailTransportForTests(null);
  setGeminiClientFactoryForTests(null);
  resetRateLimitBucketsForTests();
  delete process.env.RESEND_API_KEY;
  delete process.env.RESEND_TEST_TO_EMAIL;
  delete process.env.GEMINI_API_KEY;
  process.env.KASSTOK_DISABLE_CLOUD = "1";
});

test("10. P0.1: Rupiah parser handles all 7 forms of 350000, zero, conflicts, negatives/decimals, and unknown SKU FAS-ZZZ-999", async () => {
  const forms350k = [
    "Rp350.000",
    "350000",
    "350rb",
    "Rp350rb",
    "Rp350 ribu",
    "0,35 juta",
    "Rp0,35 juta",
  ];
  for (const raw of forms350k) {
    const parsed = parseIndonesianRupiah(raw);
    assert.deepEqual(
      parsed,
      { status: "FOUND", amountRp: 350_000 },
      `Expected "${raw}" to parse as 350000, got ${JSON.stringify(parsed)}`
    );
  }

  for (const zeroForm of ["nol", "Rp0", "plafon 0", "0"]) {
    const parsed = parseIndonesianRupiah(zeroForm);
    assert.deepEqual(
      parsed,
      { status: "FOUND", amountRp: 0 },
      `Expected "${zeroForm}" to parse as 0`
    );
  }

  const conflict = parseIndonesianRupiah("plafon Rp500.000 atau Rp350.000");
  assert.equal(conflict.status, "AMBIGUOUS");

  const neg = parseIndonesianRupiah("plafon -350000");
  assert.notEqual(neg.status, "FOUND");

  const dec = parseIndonesianRupiah("plafon Rp350.5");
  assert.notEqual(dec.status, "FOUND");

  // Unknown SKU FAS-ZZZ-999 must request clarification without creating draft and preserve existing queue
  const sid = freshSessionId();
  const validRun = await runKasStokAgent({
    sessionId: sid,
    userPrompt: "Siapkan draf PO untuk FAS-Pash-Htm dengan plafon Rp500.000",
  });
  assert.equal(validRun.newApprovals.length, 1);
  const existingId = validRun.newApprovals[0].id;

  const unknownSkuRun = await runKasStokAgent({
    sessionId: sid,
    userPrompt: "Siapkan draf PO untuk FAS-ZZZ-999 dengan plafon Rp500.000",
  });
  assert.equal(
    unknownSkuRun.newApprovals.length,
    0,
    "Unknown SKU must NOT create a substitute draft"
  );
  const snapAfterUnknown = await loadSessionSnapshot(sid);
  const preserved = snapAfterUnknown.db.pendingApprovals.find(
    (a) => a.id === existingId
  );
  assert.equal(
    preserved?.status,
    "PENDING",
    "Existing queue must stay untouched after unknown SKU clarification"
  );

  // Conflicting budget prompt must also request clarification without creating draft
  const conflictRun = await runKasStokAgent({
    sessionId: sid,
    userPrompt:
      "Siapkan draf PO untuk FAS-Pash-Htm dengan plafon Rp500.000 atau Rp350.000",
  });
  assert.equal(conflictRun.newApprovals.length, 0);
  const snapAfterConflict = await loadSessionSnapshot(sid);
  assert.equal(
    snapAfterConflict.db.pendingApprovals.find((a) => a.id === existingId)
      ?.status,
    "PENDING"
  );
});

test("11. P0.1: FAS-Pash-Htm without constraints (local & mocked Gemini) binds ceiling 500k -> reject edit 30 -> revise 350k -> reject edit 18 -> approve 15 + retry", async () => {
  // --- Part A: Local path WITHOUT constraints ---
  const sid = freshSessionId();
  const r1 = await runKasStokAgent({
    sessionId: sid,
    userPrompt: "Siapkan draf PO untuk FAS-Pash-Htm dengan plafon Rp500.000",
  });
  assert.equal(r1.newApprovals.length, 1);
  const apr1 = r1.newApprovals[0];
  assert.equal(apr1.payload.kind, "CREATE_AND_SEND_PO");
  if (apr1.payload.kind === "CREATE_AND_SEND_PO") {
    assert.equal(apr1.payload.supplierId, "SUP-BDG-01");
    assert.equal(apr1.payload.items[0].quantity, 25);
    assert.equal(apr1.payload.items[0].subtotalRp, 487_500);
    assert.equal(apr1.payload.targetBudgetRp, 500_000);
  }

  // Edit 30 = 585,000 exceeds ceiling 500,000 -> MUST reject 422 with shortfall 85,000
  await assert.rejects(
    () =>
      resolvePendingApprovalInSession(sid, {
        approvalId: apr1.id,
        decision: "APPROVE",
        editedPoItems: [{ productId: "PRD-002", quantity: 30 }],
      }),
    (err: unknown) =>
      err instanceof BusinessRuleError &&
      err.status === 422 &&
      err.details?.shortfallRp === 85_000
  );

  // Revise to 350,000 using "Rp0,35 juta" without constraints -> Surabaya 17 x 20500 = 348,500
  const r2 = await runKasStokAgent({
    sessionId: sid,
    userPrompt: "Revisi ke Rp0,35 juta",
    isAdaptiveReplan: true,
    replanOfApprovalId: apr1.id,
    replanReason: "Revisi plafon Rp0,35 juta",
  });
  assert.equal(r2.newApprovals.length, 1);
  const apr2 = r2.newApprovals[0];
  assert.equal(apr2.supersedesApprovalId, apr1.id);
  assert.equal(apr2.payload.kind, "CREATE_AND_SEND_PO");
  if (apr2.payload.kind === "CREATE_AND_SEND_PO") {
    assert.equal(apr2.payload.supplierId, "SUP-SBY-03");
    assert.equal(apr2.payload.items[0].quantity, 17);
    assert.equal(apr2.payload.items[0].subtotalRp, 348_500);
    assert.equal(apr2.payload.targetBudgetRp, 350_000);
  }

  // Old Bandung draft CANNOT be approved (409)
  await assert.rejects(
    () =>
      resolvePendingApprovalInSession(sid, {
        approvalId: apr1.id,
        decision: "APPROVE",
      }),
    (err: unknown) => err instanceof StoreConflictError && err.status === 409
  );

  // Revise to 300,000 -> infeasible, preserves Surabaya draft
  const r300 = await runKasStokAgent({
    sessionId: sid,
    userPrompt: "Revisi ke Rp300.000",
    isAdaptiveReplan: true,
    replanOfApprovalId: apr2.id,
    replanReason: "Turunkan ke Rp300.000",
  });
  assert.equal(r300.newApprovals.length, 0);
  assert.equal(
    r300.snapshot.db.pendingApprovals.find((a) => a.id === apr2.id)?.status,
    "PENDING"
  );

  // Edit 18 = 369,000 exceeds 350,000 -> MUST reject 422 with shortfall 19,000
  await assert.rejects(
    () =>
      resolvePendingApprovalInSession(sid, {
        approvalId: apr2.id,
        decision: "APPROVE",
        editedPoItems: [{ productId: "PRD-002", quantity: 18 }],
      }),
    (err: unknown) =>
      err instanceof BusinessRuleError &&
      err.status === 422 &&
      err.details?.shortfallRp === 19_000
  );

  // Verify nothing mutated after rejected edit
  const snapBeforeApprove = await loadSessionSnapshot(sid);
  assert.equal(snapBeforeApprove.db.store.cashBalanceRp, 8_450_000);
  assert.equal(
    snapBeforeApprove.db.products.find((p) => p.id === "PRD-002")!.currentStock,
    6
  );

  // Approve 15 = 307,500 in parallel + initial email fail + RETRY_EMAIL -> 1 debit, cash 8,142,500, stock 21
  process.env.RESEND_API_KEY = "re_mock";
  process.env.RESEND_TEST_TO_EMAIL = "qa.sandbox@example.com";
  let sendCount = 0;
  setEmailTransportForTests(async () => {
    sendCount += 1;
    if (sendCount === 1) {
      return { ok: false, status: 500, errorMessage: "Mock fail" };
    }
    return { ok: true, status: 200, messageId: "re_ok_2" };
  });

  const [pA, pB] = await Promise.all([
    resolvePendingApprovalInSession(sid, {
      approvalId: apr2.id,
      decision: "APPROVE",
      requestId: "PAR-15-A",
      editedPoItems: [{ productId: "PRD-002", quantity: 15 }],
    }),
    resolvePendingApprovalInSession(sid, {
      approvalId: apr2.id,
      decision: "APPROVE",
      requestId: "PAR-15-B",
      editedPoItems: [{ productId: "PRD-002", quantity: 15 }],
    }),
  ]);
  assert.equal(pA.createdPo?.id, pB.createdPo?.id);
  assert.equal(sendCount, 1);

  const afterFail = await loadSessionSnapshot(sid);
  assert.equal(afterFail.db.store.cashBalanceRp, 8_142_500);
  assert.equal(
    afterFail.db.products.find((p) => p.id === "PRD-002")!.currentStock,
    21
  );
  assert.equal(afterFail.db.purchaseOrders.filter((p) => p.approvalId === apr2.id).length, 1);

  const retried = await retryApprovalEmailInSession(sid, {
    approvalId: apr2.id,
    confirmed: true,
  });
  assert.equal(retried.emailDispatch.dispatchStatus, "ACCEPTED");
  assert.equal(retried.snapshot.db.store.cashBalanceRp, 8_142_500);
  assert.equal(
    retried.snapshot.db.products.find((p) => p.id === "PRD-002")!.currentStock,
    21
  );

  // --- Part B: Mocked Gemini path WITHOUT constraints ---
  // 1) compare_supplier_offers alone MUST NOT satisfy prerequisite for create_and_send_po
  // 2) Model trying to raise budget to 1,500,000 or pick wrong SKU must be bounded to 500,000 & PRD-002
  delete process.env.RESEND_API_KEY;
  delete process.env.RESEND_TEST_TO_EMAIL;
  process.env.GEMINI_API_KEY = "mock-key";
  try {
    const sidG = freshSessionId();
    let turn = 0;
    const toolResultsSeen: Array<{ name: string; parsed: Record<string, unknown> }> = [];
    setGeminiClientFactoryForTests(() => ({
      interactions: {
        async create(params) {
          turn += 1;
          if (Array.isArray(params.input)) {
            for (const fr of params.input as Array<{ name: string; result: Array<{ text: string }> }>) {
              toolResultsSeen.push({
                name: fr.name,
                parsed: JSON.parse(fr.result[0].text),
              });
            }
          }
          if (turn === 1) {
            return {
              id: "int_g1",
              steps: [
                { type: "function_call", id: "c1", name: "get_cashflow_summary", arguments: {} },
                {
                  type: "function_call",
                  id: "c2",
                  name: "compare_supplier_offers",
                  arguments: { product_ids: ["PRD-002"] },
                },
                // Premature create_and_send_po WITHOUT simulate_restock_plan -> MUST be rejected!
                {
                  type: "function_call",
                  id: "c3",
                  name: "create_and_send_po",
                  arguments: {
                    supplier_id: "SUP-BDG-01",
                    items: [{ product_id: "PRD-002", quantity: 25 }],
                    reasoning: "Tanpa simulasi",
                  },
                },
              ],
            };
          }
          if (turn === 2) {
            // Model tries to pass higher max_budget_rp = 1,500,000 -> server MUST clamp to 500,000!
            return {
              id: "int_g2",
              steps: [
                {
                  type: "function_call",
                  id: "c4",
                  name: "simulate_restock_plan",
                  arguments: { max_budget_rp: 1_500_000, product_ids: ["PRD-002"] },
                },
              ],
            };
          }
          if (turn === 3) {
            return {
              id: "int_g3",
              steps: [
                {
                  type: "function_call",
                  id: "c5",
                  name: "create_and_send_po",
                  arguments: {
                    supplier_id: "SUP-BDG-01",
                    items: [{ product_id: "PRD-002", quantity: 25 }],
                    reasoning: "Sesuai plafon 500rb",
                  },
                },
              ],
            };
          }
          return {
            id: "int_g4",
            output_text: "Draf PO Bandung 25 pcs (Rp487.500) siap ditinjau.",
            steps: [],
          };
        },
      },
    }));

    const gRun = await runKasStokAgent({
      sessionId: sidG,
      userPrompt: "Siapkan draf PO untuk FAS-Pash-Htm dengan plafon Rp500.000",
    });

    const prematureRes = toolResultsSeen.find(
      (r) => r.name === "create_and_send_po" && r.parsed.status === "PREREQUISITE_REJECTED"
    );
    assert.ok(
      prematureRes,
      "create_and_send_po after compare_supplier_offers alone MUST be rejected as PREREQUISITE_REJECTED"
    );
    const simRes = toolResultsSeen.find((r) => r.name === "simulate_restock_plan");
    assert.equal(
      simRes?.parsed.maxBudgetRp,
      500_000,
      "Server must enforce normalized owner ceiling 500000 even if Gemini passes 1500000"
    );
    assert.equal(gRun.newApprovals.length, 1);
    const gApr = gRun.newApprovals[0];
    assert.equal(gApr.payload.kind, "CREATE_AND_SEND_PO");
    if (gApr.payload.kind === "CREATE_AND_SEND_PO") {
      assert.equal(
        gApr.payload.targetBudgetRp,
        500_000,
        "Gemini-created draft MUST store targetBudgetRp=500000, NEVER 3450000"
      );
    }
  } finally {
    delete process.env.GEMINI_API_KEY;
    setGeminiClientFactoryForTests(null);
  }
});

test("12. P0.1: Multi-supplier Rp3.000.000 plan (2.436M + 520k) allows 2.956M and blocks 3.216M in normal, reversed, revised, and parallel flows", async () => {
  const prompt3M = "Siapkan draf PO untuk stok menipis dengan plafon Rp3.000.000";

  // Helper to spawn fresh session with the 2 drafts (2,436,000 + 520,000)
  async function createTwoDraftPlan() {
    const sid = freshSessionId();
    const res = await runKasStokAgent({ sessionId: sid, userPrompt: prompt3M });
    assert.equal(res.newApprovals.length, 2, "Expected 2 local supplier drafts");
    const draftA = res.newApprovals.find(
      (a) => a.payload.kind === "CREATE_AND_SEND_PO" && a.payload.supplierId === "SUP-BDG-01"
    )!;
    const draftB = res.newApprovals.find(
      (a) => a.payload.kind === "CREATE_AND_SEND_PO" && a.payload.supplierId === "SUP-JKT-02"
    )!;
    assert.equal(draftA.financialImpact.totalSpendRp, 2_436_000);
    assert.equal(draftB.financialImpact.totalSpendRp, 520_000);
    assert.equal(draftA.planId, draftB.planId);
    return { sid, draftA, draftB };
  }

  // A) Valid total 2,956,000 MUST SUCCEED (no double subtraction!)
  {
    const { sid, draftA, draftB } = await createTwoDraftPlan();
    await resolvePendingApprovalInSession(sid, {
      approvalId: draftA.id,
      decision: "APPROVE",
      // Extra confirmation bound to draftA > 1,000,000 (added in implementation)
      ...({
        riskEscalationConfirm: {
          confirmed: true,
          approvalId: draftA.id,
          draftVersion: draftA.draftVersion ?? 1,
          totalSpendRp: 2_436_000,
        },
      } as Record<string, unknown>),
    });
    const resB = await resolvePendingApprovalInSession(sid, {
      approvalId: draftB.id,
      decision: "APPROVE",
    });
    assert.equal(resB.snapshot.db.store.cashBalanceRp, 8_450_000 - 2_956_000);
  }

  // B) Normal order: approve A (2,436,000), then edit B PRD-005 10->15 (780,000) -> BLOCKED 422 (excess 216,000)
  {
    const { sid, draftA, draftB } = await createTwoDraftPlan();
    await resolvePendingApprovalInSession(sid, {
      approvalId: draftA.id,
      decision: "APPROVE",
      ...({
        riskEscalationConfirm: {
          confirmed: true,
          approvalId: draftA.id,
          draftVersion: draftA.draftVersion ?? 1,
          totalSpendRp: 2_436_000,
        },
      } as Record<string, unknown>),
    });
    await assert.rejects(
      () =>
        resolvePendingApprovalInSession(sid, {
          approvalId: draftB.id,
          decision: "APPROVE",
          editedPoItems: [{ productId: "PRD-005", quantity: 15 }],
        }),
      (err: unknown) =>
        err instanceof BusinessRuleError &&
        err.status === 422 &&
        err.details?.shortfallRp === 216_000
    );
  }

  // C) REVERSED order: approve B edited to 15 (780,000) first, then approve A (2,436,000) -> BLOCKED 422!
  {
    const { sid, draftA, draftB } = await createTwoDraftPlan();
    await resolvePendingApprovalInSession(sid, {
      approvalId: draftB.id,
      decision: "APPROVE",
      editedPoItems: [{ productId: "PRD-005", quantity: 15 }],
    });
    await assert.rejects(
      () =>
        resolvePendingApprovalInSession(sid, {
          approvalId: draftA.id,
          decision: "APPROVE",
          ...({
            riskEscalationConfirm: {
              confirmed: true,
              approvalId: draftA.id,
              draftVersion: draftA.draftVersion ?? 1,
              totalSpendRp: 2_436_000,
            },
          } as Record<string, unknown>),
        }),
      (err: unknown) =>
        err instanceof BusinessRuleError &&
        err.status === 422 &&
        err.details?.shortfallRp === 216_000
    );
  }

  // D) Parallel approval of A (2,436,000) and B edited to 15 (780,000) -> total spend MUST NEVER exceed 3,000,000!
  {
    const { sid, draftA, draftB } = await createTwoDraftPlan();
    const settled = await Promise.allSettled([
      resolvePendingApprovalInSession(sid, {
        approvalId: draftA.id,
        decision: "APPROVE",
        ...({
          riskEscalationConfirm: {
            confirmed: true,
            approvalId: draftA.id,
            draftVersion: draftA.draftVersion ?? 1,
            totalSpendRp: 2_436_000,
          },
        } as Record<string, unknown>),
      }),
      resolvePendingApprovalInSession(sid, {
        approvalId: draftB.id,
        decision: "APPROVE",
        editedPoItems: [{ productId: "PRD-005", quantity: 15 }],
      }),
    ]);
    const okCount = settled.filter((s) => s.status === "fulfilled").length;
    assert.equal(okCount, 1, "At most ONE of the conflicting parallel approvals may succeed");
    const snap = await loadSessionSnapshot(sid);
    assert.ok(
      8_450_000 - snap.db.store.cashBalanceRp <= 3_000_000,
      "Total cash spent in plan must never exceed 3,000,000"
    );
  }

  // E) Revising Draft B inside 3M group preserves group plan ceiling 3,000,000
  {
    const { sid, draftA, draftB } = await createTwoDraftPlan();
    // Revise Draft B while Draft A is still PENDING -> revised B' keeps same planId
    const revB = await runKasStokAgent({
      sessionId: sid,
      userPrompt: "Revisi draf PRD-005 menjadi Rp800.000",
      isAdaptiveReplan: true,
      replanOfApprovalId: draftB.id,
      replanReason: "Ubah plafon ke Rp800.000",
    });
    assert.equal(revB.newApprovals.length, 1);
    const draftBRevised = revB.newApprovals[0];
    assert.equal(
      draftBRevised.planId,
      draftA.planId,
      "Revising one draft in a multi-supplier plan MUST preserve cross-supplier planId"
    );
    // Approve A (2,436,000) -> then approving draftBRevised (780,000) MUST be blocked 422!
    await resolvePendingApprovalInSession(sid, {
      approvalId: draftA.id,
      decision: "APPROVE",
      ...({
        riskEscalationConfirm: {
          confirmed: true,
          approvalId: draftA.id,
          draftVersion: draftA.draftVersion ?? 1,
          totalSpendRp: 2_436_000,
        },
      } as Record<string, unknown>),
    });
    await assert.rejects(
      () =>
        resolvePendingApprovalInSession(sid, {
          approvalId: draftBRevised.id,
          decision: "APPROVE",
        }),
      (err: unknown) => err instanceof BusinessRuleError && err.status === 422
    );
  }
});

test("13. P0.2: Status, policy-limit, and negation questions never create, replace, or cancel active Bandung draft", async () => {
  const sid = freshSessionId();
  const r0 = await runKasStokAgent({
    sessionId: sid,
    userPrompt: "Siapkan draf PO untuk FAS-Pash-Htm dengan plafon Rp500.000",
  });
  assert.equal(r0.newApprovals.length, 1);
  const beforeList = r0.snapshot.db.pendingApprovals.map((a) => ({
    id: a.id,
    status: a.status,
  }));

  const readPrompts = [
    "Bagaimana status purchase order terakhir?",
    "Jangan buat PO. Cek status pengadaan saja.",
    "Berapa batas diskon saya?",
  ];

  // Local path
  for (const p of readPrompts) {
    const out = await runKasStokAgent({ sessionId: sid, userPrompt: p });
    assert.equal(out.newApprovals.length, 0, `Prompt "${p}" must NOT create any draft`);
    const afterList = out.snapshot.db.pendingApprovals.map((a) => ({
      id: a.id,
      status: a.status,
    }));
    assert.deepEqual(
      afterList,
      beforeList,
      `Prompt "${p}" must keep approval IDs and statuses identical`
    );
  }

  // Mocked Gemini path where model erroneously proposes create_and_send_po / apply_deadstock_discount
  process.env.GEMINI_API_KEY = "mock-key";
  try {
    for (const p of readPrompts) {
      let step = 0;
      setGeminiClientFactoryForTests(() => ({
        interactions: {
          async create() {
            step += 1;
            if (step === 1) {
              return {
                id: `int_rogue_${step}`,
                steps: [
                  { type: "function_call", id: "rc1", name: "get_cashflow_summary", arguments: {} },
                  {
                    type: "function_call",
                    id: "rc2",
                    name: "create_and_send_po",
                    arguments: {
                      supplier_id: "SUP-BDG-01",
                      items: [{ product_id: "PRD-001", quantity: 12 }],
                      reasoning: "Rogue write attempt",
                    },
                  },
                ],
              };
            }
            return {
              id: `int_rogue_end`,
              output_text: "Berikut data status dan batas kebijakan Anda.",
              steps: [],
            };
          },
        },
      }));

      const out = await runKasStokAgent({ sessionId: sid, userPrompt: p });
      assert.equal(out.newApprovals.length, 0, `Gemini rogue write on "${p}" must be blocked`);
      const afterList = out.snapshot.db.pendingApprovals.map((a) => ({
        id: a.id,
        status: a.status,
      }));
      assert.deepEqual(afterList, beforeList);
    }
  } finally {
    delete process.env.GEMINI_API_KEY;
    setGeminiClientFactoryForTests(null);
  }
});

test("14. P0.2: Active promo validation on FAS-Cardi-Rajut price/HPP edit, equal-to-HPP, guardrail cap lowering, and sales/recap", async () => {
  const sid = freshSessionId();
  // Activate 15% promo on FAS-Cardi-Rajut (PRD-011, HPP 58000, selling 119000)
  await commitSessionMutation({
    sessionId: sid,
    mutate(draft) {
      const p = draft.products.find((x) => x.sku === "FAS-Cardi-Rajut")!;
      p.activeDiscountPercent = 15;
    },
  });

  // 1) Edit sellingPriceRp to 59,000 -> promo price 50,150 <= HPP 58,000 -> MUST reject 422 and keep promo active!
  await assert.rejects(
    () =>
      updateProductDetailsInSession(sid, {
        productId: "PRD-011",
        sellingPriceRp: 59_000,
      }),
    (err: unknown) => err instanceof BusinessRuleError && err.status === 422
  );
  let snap = await loadSessionSnapshot(sid);
  const cardi = snap.db.products.find((p) => p.id === "PRD-011")!;
  assert.equal(cardi.activeDiscountPercent, 15, "Promo must NOT be silently disabled");
  assert.equal(cardi.sellingPriceRp, 119_000, "Price must remain unchanged on rejection");

  // 2) Equal to HPP: selling 100,000 with 15% discount = 85,000 === HPP 85,000 -> MUST reject 422!
  await assert.rejects(
    () =>
      updateProductDetailsInSession(sid, {
        productId: "PRD-011",
        costPriceRp: 85_000,
        sellingPriceRp: 100_000,
      }),
    (err: unknown) => err instanceof BusinessRuleError && err.status === 422
  );

  // 3) Lowering guardrail maxAutoDiscountPercent from 15 to 10 while active 15% promo exists -> MUST reject 422!
  await assert.rejects(
    () =>
      updateGuardrailsInSession(sid, {
        maxAutoDiscountPercent: 10,
      }),
    (err: unknown) => err instanceof BusinessRuleError && err.status === 422
  );

  // 4) Explicitly end active promo first, then edit sellingPriceRp to 59,000 -> SUCCEEDS!
  await updateProductDetailsInSession(sid, {
    productId: "PRD-011",
    ...({ endActivePromo: true } as Record<string, unknown>),
  });
  const afterEnd = await updateProductDetailsInSession(sid, {
    productId: "PRD-011",
    sellingPriceRp: 59_000,
  });
  assert.equal(afterEnd.product.activeDiscountPercent, 0);
  assert.equal(afterEnd.product.sellingPriceRp, 59_000);

  // 5) Corrupted/legacy product with active promo violating HPP must NOT be bookable via sale or daily recap!
  await commitSessionMutation({
    sessionId: sid,
    mutate(draft) {
      const p = draft.products.find((x) => x.id === "PRD-011")!;
      p.activeDiscountPercent = 15; // 59000 * 0.85 = 50150 <= 58000!
    },
  });
  await assert.rejects(
    () =>
      updateProductStockOrRecordSaleInSession(sid, {
        productId: "PRD-011",
        mode: "RECORD_SALE",
        quantity: 1,
      }),
    (err: unknown) => err instanceof BusinessRuleError && err.status === 422
  );
  snap = await loadSessionSnapshot(sid);
  const badRecap = calculateDailyCsvRecap(
    "sku,qty_sold,channel\nFAS-Cardi-Rajut,1,Shopee",
    snap.db.products,
    snap.db.store.cashBalanceRp
  );
  assert.equal(badRecap.isValid, false, "Recap must reject sale of SKU with promo <= HPP");
});

test("15. P0.2: Daily recap projects cash & reserve delta (FAS-Pash-Htm 45k - 4M = 4,495,000) and keeps unified recap exact", async () => {
  const sid = freshSessionId();
  const snap = await loadSessionSnapshot(sid);

  // FAS-Pash-Htm 1 unit (45,000) + EXPENSE 4,000,000 -> projected 4,495,000 (< 5,000,000 reserve, deficit 505,000)
  const breachSummary = (
    calculateDailyCsvRecap as unknown as (
      csv: string,
      products: typeof snap.db.products,
      cash: number,
      opts?: { minSafeCashReserveRp?: number; maxAutoDiscountPercent?: number }
    ) => ReturnType<typeof calculateDailyCsvRecap> & {
      breachesReserve?: boolean;
      reserveDeficitRp?: number;
      reserveDeltaRp?: number | null;
    }
  )(
    "sku,qty_sold,channel\nFAS-Pash-Htm,1,TikTok Shop\nEXPENSE,4000000,Biaya darurat",
    snap.db.products,
    snap.db.store.cashBalanceRp,
    {
      minSafeCashReserveRp: snap.db.guardrails.minSafeCashReserveRp,
      maxAutoDiscountPercent: snap.db.guardrails.maxAutoDiscountPercent,
    }
  );

  assert.equal(breachSummary.isValid, true);
  assert.equal(breachSummary.projectedCashAfterRp, 4_495_000);
  assert.equal(breachSummary.breachesReserve, true);
  assert.equal(breachSummary.reserveDeficitRp, 505_000);
  assert.equal(breachSummary.reserveDeltaRp, -505_000);

  // Normal unified recap stays intact
  const normal = calculateDailyCsvRecap(
    UNIFIED_SAMPLE_DAILY_CSV,
    snap.db.products,
    snap.db.store.cashBalanceRp
  );
  assert.equal(normal.isValid, true);
  assert.equal(normal.totalUnitsSold, 17);
  assert.equal(normal.grossRevenueRp, 1_298_000);
  assert.equal(normal.totalCogsRp, 682_000);
  assert.equal(normal.grossProfitRp, 616_000);
  assert.equal(normal.grossMarginPercent, 47.5);
  assert.equal(normal.totalExpensesRp, 125_000);
  assert.equal(normal.netCashflowRp, 1_173_000);
  assert.equal(normal.projectedCashAfterRp, 9_623_000);
});

test("16. P0.1/P0.2/P0.3: Risk confirmation binding, legacy ambiguous draft recalc, revision validator, strict boolean flags, and deterministic Jakarta timestamps", async () => {
  assert.deepEqual(parseRevisionBudgetInput("350000"), { status: "VALID", amountRp: 350_000 });
  assert.deepEqual(parseRevisionBudgetInput("Rp0,35 juta"), { status: "VALID", amountRp: 350_000 });
  assert.deepEqual(parseRevisionBudgetInput("0"), { status: "VALID", amountRp: 0 });
  assert.equal(parseRevisionBudgetInput("-350000").status, "INVALID");
  assert.equal(parseRevisionBudgetInput("350.5").status, "INVALID");
  assert.equal(parseRevisionBudgetInput("350000,75").status, "INVALID");
  assert.equal(parseRevisionBudgetInput("abc").status, "INVALID");

  assert.equal(asOptionalBoolean(true, "commit"), true);
  assert.equal(asOptionalBoolean(false, "commit"), false);
  assert.equal(asOptionalBoolean(undefined, "commit"), false);
  for (const bad of ["false", "true", 1, 0, {}, [], null]) {
    assert.throws(
      () => asOptionalBoolean(bad, "commit"),
      (err: unknown) => err instanceof ValidationError && err.status === 400
    );
  }

  const sidRisk = freshSessionId();
  const r3m = await runKasStokAgent({
    sessionId: sidRisk,
    userPrompt: "Siapkan draf PO untuk stok menipis dengan plafon Rp3.000.000",
  });
  const bigDraft = r3m.newApprovals.find(
    (a) => a.financialImpact.totalSpendRp === 2_436_000
  )!;
  await assert.rejects(
    () =>
      resolvePendingApprovalInSession(sidRisk, {
        approvalId: bigDraft.id,
        decision: "APPROVE",
      }),
    (err: unknown) =>
      err instanceof BusinessRuleError &&
      err.details?.requiresRiskEscalationConfirmation === true
  );
  await assert.rejects(
    () =>
      resolvePendingApprovalInSession(sidRisk, {
        approvalId: bigDraft.id,
        decision: "APPROVE",
        editedPoItems: [
          { productId: "PRD-002", quantity: 30 },
          { productId: "PRD-001", quantity: 24 },
        ],
        riskEscalationConfirm: {
          confirmed: true,
          approvalId: bigDraft.id,
          draftVersion: 1,
          totalSpendRp: 2_436_000,
        },
      }),
    (err: unknown) =>
      err instanceof BusinessRuleError &&
      err.details?.requiresRiskEscalationConfirmation === true
  );

  const sidLegacy = freshSessionId();
  const legacyId = "APR-LEGACY0001";
  await commitSessionMutation({
    sessionId: sidLegacy,
    mutate(draft) {
      draft.pendingApprovals.unshift({
        id: legacyId,
        draftVersion: 1,
        createdAt: new Date().toISOString(),
        actionType: "CREATE_AND_SEND_PO",
        status: "PENDING",
        riskLevel: "MEDIUM",
        title: "Legacy ambiguous draft",
        agentReasoning: "Old pre-patch draft",
        guardrailsTriggered: [],
        financialImpact: {
          totalSpendRp: 487_500,
          cashBeforeRp: 8_450_000,
          cashAfterRp: 7_962_500,
          projectedRevenueRp: 1_125_000,
        },
        payload: {
          kind: "CREATE_AND_SEND_PO",
          supplierId: "SUP-BDG-01",
          supplierName: "CV Sandang Jaya Konveksi",
          supplierCity: "Bandung",
          supplierEmail: "order.sandangjaya@demo.kasstok.id",
          leadTimeDays: 2,
          items: [
            {
              productId: "PRD-002",
              sku: "FAS-Pash-Htm",
              productName: "Hijab Pashmina Ceruty Babydoll (Hitam)",
              quantity: 25,
              unitPriceRp: 19_500,
              subtotalRp: 487_500,
            },
          ],
          notes: "Legacy note",
          targetBudgetRp: 3_450_000,
        },
      });
    },
  });
  await assert.rejects(
    () =>
      resolvePendingApprovalInSession(sidLegacy, {
        approvalId: legacyId,
        decision: "APPROVE",
      }),
    (err: unknown) =>
      err instanceof BusinessRuleError &&
      err.status === 422 &&
      err.details?.requiresRecalculation === true
  );

  const sampleIso = "2027-01-01T20:15:00.000Z";
  assert.equal(formatJakartaTime(sampleIso), "03.15 WIB");
  assert.equal(formatJakartaDate(sampleIso), "02/01/2027");
  assert.equal(formatJakartaDateTime(sampleIso), "02/01/2027, 03.15 WIB");
});
