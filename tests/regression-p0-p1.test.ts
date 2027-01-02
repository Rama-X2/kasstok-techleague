import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";

// Isolate test environment completely: NEVER touch production Supabase, Resend, or Gemini
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
delete process.env.RESEND_API_KEY;
delete process.env.RESEND_TEST_TO_EMAIL;
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;
process.env.KASSTOK_DISABLE_CLOUD = "1";

const testTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kasstok-reg-"));
process.env.KASSTOK_TEST_DATA_DIR = testTmpDir;

import {
  commitSessionMutation,
  deleteProductFromSession,
  deleteSupplierFromSession,
  loadSessionSnapshot,
  recordManualCashTransactionInSession,
  resetRateLimitBucketsForTests,
  resetSessionToSeed,
  sanitizeDatabaseForClient,
  setCloudAdapterForTests,
  updateProductStockOrRecordSaleInSession,
} from "@/lib/db/store";
import {
  AGENT_TOOL_DECLARATIONS,
  executeAgentTool,
  resolvePendingApprovalInSession,
  retryApprovalEmailInSession,
  TOOL_CATEGORIES,
} from "@/lib/agent/tools";
import {
  runKasStokAgent,
  setGeminiClientFactoryForTests,
} from "@/lib/agent/engine";
import {
  buildPromoCampaignEmailHtml,
  sendResendEmail,
  setEmailTransportForTests,
} from "@/lib/agent/email";
import {
  computeCashPolicy,
  evaluateDiscountPolicy,
  evaluatePoPolicy,
  parseIndonesianRupiah,
  simulateRestockPlanPure,
} from "@/lib/agent/policy";
import {
  calculateDailyCsvRecap,
  UNIFIED_SAMPLE_DAILY_CSV,
} from "@/lib/daily-recap";
import { parseUploadedSpreadsheetToCsv } from "@/lib/office-export";
import {
  BusinessRuleError,
  escapeCsvCell,
  StoreConflictError,
  StoreUnavailableError,
} from "@/lib/validation";

let sessionSeq = 1;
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

test("1. Tool catalog integrity: 12 declarations match TOOL_CATEGORIES and execute cleanly", async () => {
  const declNames = AGENT_TOOL_DECLARATIONS.map((d) => d.name).sort();
  const catNames = Object.keys(TOOL_CATEGORIES).sort();
  assert.equal(declNames.length, 12);
  assert.deepEqual(declNames, catNames);

  const sid = freshSessionId();
  const snap = await loadSessionSnapshot(sid);
  for (const name of declNames) {
    const args: Record<string, unknown> =
      name === "get_inventory_status"
        ? { filter: "ALL" }
        : name === "compare_supplier_offers"
          ? { product_ids: ["PRD-001"] }
          : name === "analyze_sales_csv_report"
            ? { csv_content: UNIFIED_SAMPLE_DAILY_CSV }
            : name === "simulate_restock_plan"
              ? { max_budget_rp: 500_000, product_ids: ["PRD-002"] }
              : name === "create_and_send_po"
                ? {
                    supplier_id: "SUP-BDG-01",
                    items: [{ product_id: "PRD-001", quantity: 12 }],
                    reasoning: "Uji kontrak tool",
                  }
                : name === "send_low_stock_alert_email"
                  ? {
                      subject: "Uji Alert",
                      body_note: "Catatan uji",
                      product_ids: ["PRD-001"],
                    }
                  : name === "apply_deadstock_discount"
                    ? {
                        campaign_name: "Uji Promo",
                        broadcast_message: "Promo hemat 10%",
                        reasoning: "Margin positif",
                        items: [{ product_id: "PRD-011", discount_percent: 10 }],
                      }
                    : name === "generate_business_report"
                      ? { report_type: "EXECUTIVE_SUMMARY" }
                      : {};
    const out = executeAgentTool(structuredClone(snap.db), name, args);
    assert.ok(out.result && typeof out.result === "object");
    assert.notEqual(out.result.status, "UNKNOWN_TOOL");
  }
});

test("2. P0-A: Concurrent double approval on 12 x Rp69.000 produces ONLY 1 PO, 1 debit, reservedCashRp=0, and idempotent replay", async () => {
  const sid = freshSessionId();
  let emailCalls = 0;
  process.env.RESEND_API_KEY = "re_test_mock";
  process.env.RESEND_TEST_TO_EMAIL = "qa.sandbox@example.com";
  setEmailTransportForTests(async (req) => {
    emailCalls += 1;
    // Verify visitor input is NEVER used as physical deliveryTarget
    assert.equal(req.to, "qa.sandbox@example.com");
    await new Promise((r) => setTimeout(r, 40));
    return { ok: true, status: 200, messageId: `re_msg_${emailCalls}` };
  });

  const created = await commitSessionMutation({
    sessionId: sid,
    mutate(draft) {
      const out = executeAgentTool(draft, "create_and_send_po", {
        supplier_id: "SUP-BDG-01",
        items: [{ product_id: "PRD-001", quantity: 12 }],
        reasoning: "Uji persetujuan paralel 12 x Rp69.000",
      });
      return out.triggeredApproval!;
    },
  });

  const approvalId = created.result.id;
  const initialPoCount = created.snapshot.db.purchaseOrders.length;
  const initialCash = created.snapshot.db.store.cashBalanceRp; // 8,450,000

  // Fire two parallel approvals with DIFFERENT requestIds on the exact same draft
  const [r1, r2] = await Promise.all([
    resolvePendingApprovalInSession(sid, {
      approvalId,
      decision: "APPROVE",
      requestId: "REQ-A",
    }),
    resolvePendingApprovalInSession(sid, {
      approvalId,
      decision: "APPROVE",
      requestId: "REQ-B",
    }),
  ]);

  const finalSnap = await loadSessionSnapshot(sid);
  assert.equal(
    finalSnap.db.purchaseOrders.length - initialPoCount,
    1,
    "Must create exactly 1 PO"
  );
  assert.equal(
    finalSnap.db.store.cashBalanceRp,
    initialCash - 12 * 69_000,
    "Must debit cash exactly once (Rp828.000)"
  );
  assert.equal(
    finalSnap.db.store.reservedCashRp,
    0,
    "Must NOT increment reservedCashRp when cash is already debited"
  );
  assert.equal(emailCalls, 1, "Only winning CAS writer may send email");
  assert.equal(r1.createdPo?.id, r2.createdPo?.id);

  // Different decision on already-approved draft MUST throw 409 conflict
  await assert.rejects(
    () =>
      resolvePendingApprovalInSession(sid, {
        approvalId,
        decision: "REJECT",
        requestId: "REQ-C",
      }),
    (err: unknown) => err instanceof StoreConflictError && err.status === 409
  );
});

test("3. P0-A: Two drafts against the same cash balance cannot breach cash reserve", async () => {
  const sid = freshSessionId();
  // Cash 8.45M, reserve 5M => spendable room 3.45M
  // Create draft 1 for SUP-BDG-01 (~2.07M) and draft 2 for SUP-JKT-02 (~2.125M) => total > 3.45M
  const { result: ids } = await commitSessionMutation({
    sessionId: sid,
    mutate(draft) {
      const a1 = executeAgentTool(draft, "create_and_send_po", {
        supplier_id: "SUP-BDG-01",
        items: [{ product_id: "PRD-001", quantity: 30 }], // 30 * 69k = 2,070,000
        reasoning: "Draf 1",
      }).triggeredApproval!;
      const a2 = executeAgentTool(draft, "create_and_send_po", {
        supplier_id: "SUP-JKT-02",
        items: [{ product_id: "PRD-004", quantity: 25 }], // 25 * 85k = 2,125,000
        reasoning: "Draf 2",
      }).triggeredApproval!;
      return { id1: a1.id, id2: a2.id };
    },
  });

  // First approval succeeds (with bound extra confirmation since 2.07M > 1M threshold):
  // cash becomes 8.45M - 2.07M = 6.38M (spendable room now 1.38M)
  await resolvePendingApprovalInSession(sid, {
    approvalId: ids.id1,
    decision: "APPROVE",
    riskEscalationConfirm: {
      confirmed: true,
      approvalId: ids.id1,
      draftVersion: 1,
      totalSpendRp: 2_070_000,
    },
  });

  // Second approval (2.125M) would push cash to 4.255M < 5M reserve -> MUST fail with 422 even WITH risk confirmation!
  await assert.rejects(
    () =>
      resolvePendingApprovalInSession(sid, {
        approvalId: ids.id2,
        decision: "APPROVE",
        riskEscalationConfirm: {
          confirmed: true,
          approvalId: ids.id2,
          draftVersion: 1,
          totalSpendRp: 2_125_000,
        },
      }),
    (err: unknown) => err instanceof BusinessRuleError && err.status === 422
  );
});

test("4. P0-A: Resend failure (FAILED) -> PO approved email failed -> RETRY_EMAIL succeeds without second debit/stock", async () => {
  const sid = freshSessionId();
  process.env.RESEND_API_KEY = "re_test_mock";
  process.env.RESEND_TEST_TO_EMAIL = "qa.sandbox@example.com";

  // 1st attempt fails with HTTP 500
  setEmailTransportForTests(async () => ({
    ok: false,
    status: 500,
    errorMessage: "Provider outage",
  }));

  const { result: draftApr } = await commitSessionMutation({
    sessionId: sid,
    mutate(draft) {
      return executeAgentTool(draft, "create_and_send_po", {
        supplier_id: "SUP-BDG-01",
        items: [{ product_id: "PRD-001", quantity: 12 }],
        reasoning: "Uji gagal kirim email",
      }).triggeredApproval!;
    },
  });

  const approved = await resolvePendingApprovalInSession(sid, {
    approvalId: draftApr.id,
    decision: "APPROVE",
  });

  assert.equal(approved.createdPo?.status, "APPROVED_EMAIL_FAILED");
  assert.equal(approved.createdPo?.dispatchStatus, "FAILED");
  assert.equal(approved.emailDispatch?.delivered, false);
  const cashAfterApprove = approved.snapshot.db.store.cashBalanceRp;
  const stockAfterApprove = approved.snapshot.db.products.find(
    (p) => p.id === "PRD-001"
  )!.currentStock;
  const trxCountAfterApprove = approved.snapshot.db.transactions.length;

  // Retry email only with mocked HTTP 200 -> ACCEPTED (never claims delivered, never debits again)
  setEmailTransportForTests(async () => ({
    ok: true,
    status: 200,
    messageId: "re_retry_ok_01",
  }));

  const retried = await retryApprovalEmailInSession(sid, {
    approvalId: draftApr.id,
    confirmed: true,
  });

  assert.equal(retried.emailDispatch.dispatchStatus, "ACCEPTED");
  assert.equal(retried.emailDispatch.delivered, false);
  assert.equal(retried.createdPo?.status, "APPROVED_SENT");
  assert.equal(retried.snapshot.db.store.cashBalanceRp, cashAfterApprove);
  assert.equal(
    retried.snapshot.db.products.find((p) => p.id === "PRD-001")!.currentStock,
    stockAfterApprove
  );
  assert.equal(retried.snapshot.db.transactions.length, trxCountAfterApprove);

  // Test UNKNOWN status on network timeout
  setEmailTransportForTests(async () => {
    const e = new Error("Aborted");
    e.name = "AbortError";
    throw e;
  });
  const unknownRes = await sendResendEmail({
    to: "owner.demo@demo.kasstok.id",
    subject: "Test Timeout",
    html: "<p>Test</p>",
    textPreview: "Test",
    category: "TEST",
    timeoutMs: 5000,
  });
  assert.equal(unknownRes.dispatchStatus, "UNKNOWN");
  assert.equal(unknownRes.delivered, false);
});

test("5. P0-A: Two sessions are strictly isolated, and configured cloud failure raises 503 without silent seed fallback", async () => {
  const sidA = freshSessionId();
  const sidB = freshSessionId();

  await recordManualCashTransactionInSession(sidA, {
    type: "IN",
    category: "Uji Isolasi",
    amountRp: 500_000,
    description: "Hanya untuk sesi A",
  });

  const snapA = await loadSessionSnapshot(sidA);
  const snapB = await loadSessionSnapshot(sidB);
  assert.equal(snapA.db.store.cashBalanceRp, 8_950_000);
  assert.equal(snapB.db.store.cashBalanceRp, 8_450_000);

  // Reset A does not touch B
  await resetSessionToSeed(sidA);
  const snapAAfterReset = await loadSessionSnapshot(sidA);
  assert.equal(snapAAfterReset.db.store.cashBalanceRp, 8_450_000);
  assert.equal(snapAAfterReset.db.sessionGeneration, 2);

  // Configured cloud failure must throw 503 StoreUnavailableError
  setCloudAdapterForTests({
    async selectRow() {
      throw new StoreUnavailableError("Cloud down");
    },
    async insertInitialRow() {
      throw new StoreUnavailableError("Cloud down");
    },
    async conditionalUpdateRow() {
      throw new StoreUnavailableError("Cloud down");
    },
  });
  await assert.rejects(
    () => loadSessionSnapshot(freshSessionId()),
    (err: unknown) => err instanceof StoreUnavailableError && err.status === 503
  );
});

test("6. P0-B: Zero cash room stays Rp0, promo policy blocks >cap & <=HPP, unknown supplier rejected, deletions mark drafts STALE", async () => {
  const sid = freshSessionId();
  const snap = await loadSessionSnapshot(sid);
  const db = structuredClone(snap.db);
  db.store.cashBalanceRp = 5_000_000;
  db.guardrails.minSafeCashReserveRp = 5_000_000;

  const cashPolicy = computeCashPolicy(db.store, db.guardrails);
  assert.equal(cashPolicy.spendableRoomRp, 0);
  assert.equal(cashPolicy.effectiveCeilingRp, 0);

  const sim = simulateRestockPlanPure({ db, maxBudgetRp: 0 });
  assert.equal(sim.feasible, false);
  assert.equal(sim.allocatedRp, 0);

  // Unknown supplier MUST be rejected, never fallback to suppliers[0]
  const unknownSupEval = evaluatePoPolicy({
    db: snap.db,
    supplierId: "SUP-UNKNOWN-999",
    items: [{ productId: "PRD-001", quantity: 12 }],
  });
  assert.equal(unknownSupEval.allowed, false);

  // Promo above hard demo cap (15%) rejected
  const overCapDiscount = evaluateDiscountPolicy({
    db: snap.db,
    items: [{ productId: "PRD-011", discountPercent: 25 }],
  });
  assert.equal(overCapDiscount.allowed, false);

  // Promo resulting <= HPP rejected (even if cap were raised to 60%)
  const dbHighCap = structuredClone(snap.db);
  dbHighCap.guardrails.maxAutoDiscountPercent = 60;
  const belowHppDiscount = evaluateDiscountPolicy({
    db: dbHighCap,
    items: [{ productId: "PRD-011", discountPercent: 55 }], // 119k * 0.45 = 53,550 <= HPP 58,000
  });
  assert.equal(belowHppDiscount.allowed, false);

  // Deleting product or supplier marks dependent pending drafts STALE
  await commitSessionMutation({
    sessionId: sid,
    mutate(draft) {
      executeAgentTool(draft, "create_and_send_po", {
        supplier_id: "SUP-BDG-01",
        items: [{ product_id: "PRD-001", quantity: 12 }],
        reasoning: "Uji hapus produk",
      });
    },
  });
  const delProd = await deleteProductFromSession(sid, "PRD-001");
  assert.equal(delProd.staleApprovalsCount, 1);

  await commitSessionMutation({
    sessionId: sid,
    mutate(draft) {
      executeAgentTool(draft, "create_and_send_po", {
        supplier_id: "SUP-JKT-02",
        items: [{ product_id: "PRD-004", quantity: 10 }],
        reasoning: "Uji hapus pemasok",
      });
    },
  });
  const delSup = await deleteSupplierFromSession(sid, "SUP-JKT-02");
  assert.equal(delSup.staleApprovalsCount, 1);

  // Manual sale oversell rejected (422)
  await assert.rejects(
    () =>
      updateProductStockOrRecordSaleInSession(sid, {
        productId: "PRD-002",
        mode: "RECORD_SALE",
        quantity: 999,
      }),
    (err: unknown) => err instanceof BusinessRuleError && err.status === 422
  );
});

test("7. P0-B: Unified daily recap math, cross-row oversell, expenses > cash, XLSX formula rejection, CSV injection & promo HTML escape", async () => {
  const sid = freshSessionId();
  const snap = await loadSessionSnapshot(sid);

  // Exact unified sample numbers on fresh seed
  const sampleRecap = calculateDailyCsvRecap(
    UNIFIED_SAMPLE_DAILY_CSV,
    snap.db.products,
    snap.db.store.cashBalanceRp
  );
  assert.equal(sampleRecap.isValid, true);
  assert.equal(sampleRecap.totalUnitsSold, 17);
  assert.equal(sampleRecap.grossRevenueRp, 1_298_000);
  assert.equal(sampleRecap.totalCogsRp, 682_000);
  assert.equal(sampleRecap.grossProfitRp, 616_000);
  assert.equal(sampleRecap.grossMarginPercent, 47.5);
  assert.equal(sampleRecap.totalExpensesRp, 125_000);
  assert.equal(sampleRecap.netCashflowRp, 1_173_000);
  assert.equal(sampleRecap.projectedCashAfterRp, 9_623_000);

  // Cross-row oversell (PRD-001 has stock 4; 3 + 3 = 6 > 4)
  const oversellRecap = calculateDailyCsvRecap(
    "sku,qty_sold,channel\nFAS-Koko-L,3,Shopee\nFAS-Koko-L,3,Tokopedia",
    snap.db.products,
    snap.db.store.cashBalanceRp
  );
  assert.equal(oversellRecap.isValid, false);
  assert.ok(oversellRecap.errors.some((e) => e.message.includes("melebihi stok")));

  // Expenses exceeding cash + sales
  const overExpenseRecap = calculateDailyCsvRecap(
    "sku,qty_sold,channel\nEXPENSE,50000000,Biaya melebihi saldo",
    snap.db.products,
    snap.db.store.cashBalanceRp
  );
  assert.equal(overExpenseRecap.isValid, false);
  assert.ok(
    overExpenseRecap.errors.some((e) => e.message.includes("melebihi saldo"))
  );

  // Quoted CSV with commas & BOM parses cleanly
  const quotedRecap = calculateDailyCsvRecap(
    '\uFEFFsku,qty_sold,channel\nFAS-Koko-L,1,"Shopee, Mall UMKM"\nEXPENSE,10000,"Iklan, packing, dan lakban"',
    snap.db.products,
    snap.db.store.cashBalanceRp
  );
  assert.equal(quotedRecap.isValid, true);
  assert.equal(quotedRecap.salesRows[0].channel, "Shopee, Mall UMKM");
  assert.equal(quotedRecap.expenseRows[0].description, "Iklan, packing, dan lakban");

  // Formula XLSX rejected explicitly
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet1");
  ws.getCell("A1").value = "sku";
  ws.getCell("B1").value = "qty_sold";
  ws.getCell("A2").value = "FAS-Koko-L";
  ws.getCell("B2").value = { formula: "1+1", result: 2 };
  const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());
  await assert.rejects(() =>
    parseUploadedSpreadsheetToCsv(xlsxBuf, "formula.xlsx")
  );

  // CSV cell neutralization preserves negative numbers while neutralizing formula strings
  assert.equal(escapeCsvCell(-125000), "-125000");
  assert.equal(escapeCsvCell("=CMD|' /C calc'!A0"), `"'=CMD|' /C calc'!A0"`);
  assert.equal(escapeCsvCell("+SUM(A1:A2)"), `"'+SUM(A1:A2)"`);

  // Promo HTML escapes untrusted text
  const html = buildPromoCampaignEmailHtml({
    storeName: "Toko <script>alert(1)</script>",
    campaignName: "Promo <b>XSS</b>",
    broadcastMessage: 'Diskon "hebat" & <img src=x onerror=alert(1)>',
    items: [
      {
        productName: "Produk <svg>",
        proposedDiscountPercent: 10,
        originalPriceRp: 100_000,
        discountedPriceRp: 90_000,
      },
    ],
  });
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<img "));
  assert.ok(html.includes("&lt;script&gt;"));
});

test("8. P0-C: Word-boundary report routing, 4 exact UI quick scenarios without key, mocked Gemini success/text-only/timeout/hybrid-after-tool-1, and reset conflict", async () => {
  const sid = freshSessionId();

  // Ensure no API key during local scenario checks
  delete process.env.GEMINI_API_KEY;
  setGeminiClientFactoryForTests(null);

  // Exact 4 quick scenario prompts from KasStokWorkspace.tsx WITHOUT Gemini key
  const qs1 = await runKasStokAgent({
    sessionId: freshSessionId(),
    userPrompt:
      "Cek barang yang stoknya kritis minggu ini, sesuaikan dengan batas aman saldo kas toko, bandingkan harga grosir supplier terbaik, lalu siapkan draf Purchase Order.",
  });
  assert.equal(qs1.run.actualExecutionMode, "LOCAL_DETERMINISTIC");
  assert.ok(qs1.newApprovals.length > 0);
  assert.ok(
    qs1.newApprovals.every((a) => a.payload.kind === "CREATE_AND_SEND_PO")
  );

  const qs2 = await runKasStokAgent({
    sessionId: freshSessionId(),
    userPrompt:
      "Buatkan dokumen laporan penjualan dan laporan stok barang lengkap siap unduh dalam format PDF, Excel (.xlsx), dan Word (.docx) dari data terbaru toko.",
  });
  assert.equal(qs2.newApprovals.length, 0);
  assert.deepEqual(
    qs2.generatedReports.map((r) => r.reportType).sort(),
    ["INVENTORY_STOCK", "SALES_ORDERS"]
  );

  const qs3 = await runKasStokAgent({
    sessionId: freshSessionId(),
    userPrompt:
      "Berapa orang yang sudah melakukan order saat ini? Tampilkan jumlah pembeli unik, total pesanan, dan sebaran omzet per kanal penjualan.",
  });
  assert.equal(qs3.newApprovals.length, 0);
  assert.ok(qs3.run.steps.some((s) => s.toolName === "get_customer_orders_summary"));

  const qs4 = await runKasStokAgent({
    sessionId: freshSessionId(),
    userPrompt:
      "Audit produk dead-stock yang mengendap lebih dari 35 hari di gudang, hitung diskon cuci gudang yang tetap aman di atas harga modal (HPP), dan siapkan kampanye promonya.",
  });
  assert.equal(qs4.newApprovals.length, 1);
  assert.equal(qs4.newApprovals[0].payload.kind, "APPLY_DEADSTOCK_DISCOUNT");

  // "laporan penjualan" must NOT trigger PROCUREMENT_PO
  const reportOnly = await runKasStokAgent({
    sessionId: sid,
    userPrompt: "Buatkan dokumen laporan penjualan hari ini",
  });
  assert.deepEqual(
    reportOnly.generatedReports.map((r) => r.reportType),
    ["SALES_ORDERS"]
  );

  // Ambiguous prompt must NOT default to creating PO
  const ambiguous = await runKasStokAgent({
    sessionId: sid,
    userPrompt: "Halo, tolong bantu saya sebentar ya",
  });
  assert.equal(ambiguous.newApprovals.length, 0);

  // Client-safe sanitization strips interactionId
  const sanitized = sanitizeDatabaseForClient(ambiguous.snapshot.db);
  assert.equal(sanitized.agentRuns[0].interactionId, undefined);

  try {
    // Mocked Gemini live success
    process.env.GEMINI_API_KEY = "mock-gemini-key";
    setGeminiClientFactoryForTests(() => ({
      interactions: {
        async create(params) {
          if (Array.isArray(params.input)) {
            return {
              id: "int_mock_2",
              output_text: "Ringkasan pembeli selesai dihitung dari basis data.",
              steps: [],
            };
          }
          return {
            id: "int_mock_1",
            steps: [
              {
                type: "function_call",
                id: "fc_1",
                name: "get_customer_orders_summary",
                arguments: { channel: "ALL", limit: 5 },
              },
            ],
          };
        },
      },
    }));
    const liveRun = await runKasStokAgent({
      sessionId: sid,
      userPrompt: "Berapa orang yang sudah order?",
      intent: "CUSTOMERS",
    });
    assert.equal(liveRun.run.actualExecutionMode, "LIVE_GEMINI");
    assert.ok(liveRun.run.steps.every((s) => !s.title.includes("Chain-of-Thought")));

    // Mocked Gemini returns text only without executing requested RESTOCK -> local continuation fills missing safe steps
    setGeminiClientFactoryForTests(() => ({
      interactions: {
        async create() {
          return {
            id: "int_text_only",
            output_text: "Baik, saya sarankan Anda memesan stok kembali.",
            steps: [],
          };
        },
      },
    }));
    const textOnlyRun = await runKasStokAgent({
      sessionId: freshSessionId(),
      userPrompt: "Siapkan draf PO stok kritis",
      intent: "RESTOCK",
    });
    assert.ok(textOnlyRun.newApprovals.length > 0);
    assert.notEqual(textOnlyRun.run.actualExecutionMode, "LIVE_GEMINI");

    // Mocked Gemini failure AFTER calling first read tool -> hybrid fallback completes without duplicating side effects
    let callIdx = 0;
    setGeminiClientFactoryForTests(() => ({
      interactions: {
        async create() {
          callIdx += 1;
          if (callIdx === 1) {
            return {
              id: "int_hybrid_1",
              steps: [
                {
                  type: "function_call",
                  id: "fc_h1",
                  name: "get_inventory_status",
                  arguments: { filter: "LOW_AND_CRITICAL" },
                },
              ],
            };
          }
          throw new Error("Simulated provider 503 on turn 2");
        },
      },
    }));
    const hybridRun = await runKasStokAgent({
      sessionId: freshSessionId(),
      userPrompt: "Audit stok kritis dan siapkan PO aman kas",
      intent: "RESTOCK",
    });
    assert.equal(hybridRun.run.actualExecutionMode, "HYBRID_GEMINI_LOCAL");
    assert.ok(hybridRun.run.steps.some((s) => s.origin === "GEMINI"));
    assert.ok(hybridRun.run.steps.some((s) => s.origin === "HYBRID"));
    assert.ok(hybridRun.newApprovals.length > 0);
    assert.ok(!hybridRun.run.finalReply.includes("Simulated provider 503"));

    // Mocked Gemini controlled timeout -> aborts and falls back cleanly within deadline
    setGeminiClientFactoryForTests(() => ({
      interactions: {
        create(_params, opts) {
          return new Promise((_resolve, reject) => {
            opts?.signal?.addEventListener("abort", () => {
              const err = new Error("Aborted");
              err.name = "AbortError";
              reject(err);
            });
          });
        },
      },
    }));
    const t0 = Date.now();
    const timeoutRun = await runKasStokAgent({
      sessionId: freshSessionId(),
      userPrompt: "Cek jumlah pembeli saat ini",
      intent: "CUSTOMERS",
      deadlineMsOverride: 4_000,
    });
    assert.equal(timeoutRun.run.actualExecutionMode, "LOCAL_DETERMINISTIC");
    assert.ok(Date.now() - t0 < 8_000);

    // Reset while agent is running -> stale run rejected with 409 SESSION_RESET_CONFLICT
    const sidResetRace = freshSessionId();
    await loadSessionSnapshot(sidResetRace);
    setGeminiClientFactoryForTests(() => ({
      interactions: {
        async create() {
          await resetSessionToSeed(sidResetRace);
          return { id: "int_late", output_text: "Jawaban telat", steps: [] };
        },
      },
    }));
    await assert.rejects(
      () =>
        runKasStokAgent({
          sessionId: sidResetRace,
          userPrompt: "Cek saldo kas",
          intent: "READ_ONLY",
        }),
      (err: unknown) =>
        err instanceof StoreConflictError && err.code === "SESSION_RESET_CONFLICT"
    );
  } finally {
    delete process.env.GEMINI_API_KEY;
    setGeminiClientFactoryForTests(null);
  }
});

test("9. P1: Single-SKU FAS-Pash-Htm supplier switching (500k Bandung -> 350k Surabaya -> edit 15 qty -> 300k infeasible) & promo 10% revision", async () => {
  const sid = freshSessionId();

  // Rupiah parser coverage
  assert.deepEqual(parseIndonesianRupiah("Rp350.000"), {
    status: "FOUND",
    amountRp: 350_000,
  });
  assert.deepEqual(parseIndonesianRupiah("350 ribu"), {
    status: "FOUND",
    amountRp: 350_000,
  });
  assert.deepEqual(parseIndonesianRupiah("350rb"), {
    status: "FOUND",
    amountRp: 350_000,
  });
  assert.deepEqual(parseIndonesianRupiah("0,35 juta"), {
    status: "FOUND",
    amountRp: 350_000,
  });
  assert.deepEqual(parseIndonesianRupiah("nol"), {
    status: "FOUND",
    amountRp: 0,
  });

  // Step 1: Initial plan for FAS-Pash-Htm with Rp500.000 ceiling
  const run1 = await runKasStokAgent({
    sessionId: sid,
    userPrompt: "Siapkan draf PO untuk FAS-Pash-Htm dengan plafon Rp500.000",
    intent: "RESTOCK",
    constraints: { maxBudgetRp: 500_000, productIds: ["PRD-002"] },
  });

  assert.equal(run1.newApprovals.length, 1);
  const apr1 = run1.newApprovals[0];
  assert.equal(apr1.payload.kind, "CREATE_AND_SEND_PO");
  if (apr1.payload.kind === "CREATE_AND_SEND_PO") {
    assert.equal(apr1.payload.supplierId, "SUP-BDG-01");
    assert.equal(apr1.payload.items[0].quantity, 25);
    assert.equal(apr1.payload.items[0].unitPriceRp, 19_500);
    assert.equal(apr1.payload.items[0].subtotalRp, 487_500);
  }

  // Step 2: Revise draft to Rp350.000 -> Bandung min Rp390.000 excluded -> Surabaya MOQ 15, 17 x Rp20.500 = Rp348.500
  const run2 = await runKasStokAgent({
    sessionId: sid,
    userPrompt: "Revisi anggaran ke Rp350.000",
    isAdaptiveReplan: true,
    replanOfApprovalId: apr1.id,
    replanReason: "Tekan plafon jadi 350rb",
    constraints: { maxBudgetRp: 350_000, productIds: ["PRD-002"] },
  });

  assert.equal(run2.newApprovals.length, 1);
  const apr2 = run2.newApprovals[0];
  assert.equal(apr2.supersedesApprovalId, apr1.id);
  assert.equal(apr2.payload.kind, "CREATE_AND_SEND_PO");
  if (apr2.payload.kind === "CREATE_AND_SEND_PO") {
    assert.equal(apr2.payload.supplierId, "SUP-SBY-03");
    assert.equal(apr2.payload.leadTimeDays, 4);
    assert.equal(apr2.payload.items[0].quantity, 17);
    assert.equal(apr2.payload.items[0].unitPriceRp, 20_500);
    assert.equal(apr2.payload.items[0].subtotalRp, 348_500);
    assert.equal(apr2.payload.daysOfCover, 0.83);
    assert.equal(apr2.payload.projectedGapDays, 3.17);
  }

  // Old draft must be SUPERSEDED (preserved in history, NOT deleted)
  const oldInDb = run2.snapshot.db.pendingApprovals.find(
    (a) => a.id === apr1.id
  );
  assert.equal(oldInDb?.status, "SUPERSEDED");
  assert.equal(oldInDb?.supersededByApprovalId, apr2.id);

  // Step 3: Revise attempt with Rp300.000 -> infeasible for BOTH suppliers -> preserves apr2 intact!
  const runInfeasible = await runKasStokAgent({
    sessionId: sid,
    userPrompt: "Revisi ke Rp300.000",
    isAdaptiveReplan: true,
    replanOfApprovalId: apr2.id,
    replanReason: "Coba plafon 300rb",
    constraints: { maxBudgetRp: 300_000, productIds: ["PRD-002"] },
  });
  assert.equal(runInfeasible.newApprovals.length, 0);
  const apr2StillPending = runInfeasible.snapshot.db.pendingApprovals.find(
    (a) => a.id === apr2.id
  );
  assert.equal(apr2StillPending?.status, "PENDING");

  // Step 4: Owner edits qty to 15 (15 x Rp20.500 = Rp307.500) and approves once
  const approved = await resolvePendingApprovalInSession(sid, {
    approvalId: apr2.id,
    decision: "APPROVE",
    editedPoItems: [{ productId: "PRD-002", quantity: 15 }],
  });

  assert.equal(approved.createdPo?.totalAmountRp, 307_500);
  assert.equal(approved.snapshot.db.store.cashBalanceRp, 8_142_500);
  assert.equal(approved.snapshot.db.store.reservedCashRp, 0);
  assert.equal(
    approved.snapshot.db.products.find((p) => p.id === "PRD-002")!.currentStock,
    21
  );

  // Step 5: Promo revision to 10% stays 10% (NEVER becomes 15%)
  const sidPromo = freshSessionId();
  const promo1 = await runKasStokAgent({
    sessionId: sidPromo,
    userPrompt: "Cairkan barang dead-stock dengan promo",
    intent: "DISCOUNT",
  });
  const promoDraft1 = promo1.newApprovals[0];
  const promo2 = await runKasStokAgent({
    sessionId: sidPromo,
    userPrompt: "Revisi diskon promo jadi 10%",
    isAdaptiveReplan: true,
    replanOfApprovalId: promoDraft1.id,
    replanReason: "Turunkan diskon jadi 10%",
  });
  assert.equal(promo2.newApprovals.length, 1);
  const promoDraft2 = promo2.newApprovals[0];
  assert.equal(promoDraft2.payload.kind, "APPLY_DEADSTOCK_DISCOUNT");
  if (promoDraft2.payload.kind === "APPLY_DEADSTOCK_DISCOUNT") {
    assert.ok(
      promoDraft2.payload.items.every((i) => i.proposedDiscountPercent === 10),
      "Promo revision 10% must stay 10%, never 15%"
    );
  }
});
