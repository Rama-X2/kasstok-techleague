/**
 * Isolated HTTP Smoke Test across ALL 13 KasStok API routes & all supported methods.
 * Runs against a local test server with KASSTOK_DISABLE_CLOUD=1 and isolated temp data dir.
 * Never contacts live Supabase, live Gemini, or live Resend.
 */
import assert from "node:assert/strict";
import zlib from "node:zlib";
import ExcelJS from "exceljs";

const BASE_URL = process.env.KASSTOK_SMOKE_URL || "http://127.0.0.1:3099";

function extractDocxXmlText(zipBuf) {
  // Locate word/document.xml inside ZIP local/central directory and inflate to verify real Word content
  const sig = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  let offset = 0;
  while (offset + 30 < zipBuf.length) {
    const idx = zipBuf.indexOf(sig, offset);
    if (idx < 0) break;
    const method = zipBuf.readUInt16LE(idx + 8);
    const compSize = zipBuf.readUInt32LE(idx + 18);
    const nameLen = zipBuf.readUInt16LE(idx + 26);
    const extraLen = zipBuf.readUInt16LE(idx + 28);
    const name = zipBuf.toString("utf8", idx + 30, idx + 30 + nameLen);
    const dataStart = idx + 30 + nameLen + extraLen;
    if (name === "word/document.xml") {
      // Handle data descriptor (compSize == 0) by scanning next PK signature
      const nextPk = zipBuf.indexOf(Buffer.from([0x50, 0x4b]), dataStart);
      const slice =
        compSize > 0
          ? zipBuf.subarray(dataStart, dataStart + compSize)
          : zipBuf.subarray(dataStart, nextPk > dataStart ? nextPk : zipBuf.length);
      const xmlBuf = method === 8 ? zlib.inflateRawSync(slice) : slice;
      return xmlBuf.toString("utf8");
    }
    offset = dataStart + Math.max(1, compSize);
  }
  return "";
}

class CookieJar {
  constructor() {
    this.cookies = new Map();
  }
  capture(res) {
    const raw =
      typeof res.headers.getSetCookie === "function"
        ? res.headers.getSetCookie()
        : res.headers.get("set-cookie")
          ? [res.headers.get("set-cookie")]
          : [];
    for (const line of raw) {
      if (!line) continue;
      const first = line.split(";")[0];
      const eq = first.indexOf("=");
      if (eq > 0) {
        this.cookies.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
      }
    }
    return raw;
  }
  header() {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }
}

async function reqJson(jar, path, options = {}) {
  const headers = new Headers(options.headers || {});
  const cookieHeader = jar.header();
  if (cookieHeader) headers.set("cookie", cookieHeader);
  if (options.body && !(options.body instanceof FormData) && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers,
  });
  const setCookies = jar.capture(res);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { res, status: res.status, json, text, setCookies };
}

async function reqBuffer(jar, path, options = {}) {
  const headers = new Headers(options.headers || {});
  const cookieHeader = jar.header();
  if (cookieHeader) headers.set("cookie", cookieHeader);
  if (options.body && !(options.body instanceof FormData) && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers,
  });
  jar.capture(res);
  const buf = Buffer.from(await res.arrayBuffer());
  return { res, status: res.status, buf };
}

async function run() {
  const results = [];
  const check = async (name, fn) => {
    const t0 = Date.now();
    await fn();
    const ms = Date.now() - t0;
    results.push({ name, ms });
    console.log(`PASS [${ms}ms] ${name}`);
  };

  const jarA = new CookieJar();
  const jarB = new CookieJar();
  let verA = 0;

  // 1. GET /api/state + /icon.svg & /favicon.ico 200 OK
  await check("1. GET /api/state (cookie, Cache-Control, session isolation) & /favicon.ico 200", async () => {
    const iconRes = await fetch(`${BASE_URL}/icon.svg`);
    assert.equal(iconRes.status, 200);
    const favRes = await fetch(`${BASE_URL}/favicon.ico`);
    assert.equal(favRes.status, 200);

    const rA = await reqJson(jarA, "/api/state");
    assert.equal(rA.status, 200);
    assert.ok(rA.setCookies.some((c) => c.includes("kasstok_sid=ses_") && c.includes("HttpOnly")));
    assert.ok((rA.res.headers.get("cache-control") || "").includes("no-store"));
    assert.equal(rA.json.db.store.cashBalanceRp, 8_450_000);
    assert.equal(typeof rA.json.version, "number");
    assert.equal(rA.json.runtimeInfo.storageMode, "LOCAL_JSON");
    verA = rA.json.version;

    const rB = await reqJson(jarB, "/api/state");
    assert.equal(rB.status, 200);
    assert.notEqual(jarA.cookies.get("kasstok_sid"), jarB.cookies.get("kasstok_sid"));
  });

  // 2. /api/products (POST, PUT, PATCH valid/invalid/oversell, DELETE)
  let createdProductId = "";
  await check("2. /api/products (POST, PUT, PATCH, DELETE + 400 invalid mode + 422 oversell)", async () => {
    const post = await reqJson(jarA, "/api/products", {
      method: "POST",
      body: JSON.stringify({
        sku: "TST-SMOKE-01",
        name: "Produk Smoke Test",
        category: "Uji",
        currentStock: 5,
        reorderPoint: 3,
        optimalStock: 20,
        dailySalesVelocity: 1.5,
        costPriceRp: 20_000,
        sellingPriceRp: 45_000,
        unit: "pcs",
        expectedVersion: verA,
      }),
    });
    assert.equal(post.status, 200);
    createdProductId = post.json.product.id;
    verA = post.json.version;

    // Session B must NOT see Session A's product
    const stateB = await reqJson(jarB, "/api/state");
    assert.ok(!stateB.json.db.products.some((p) => p.sku === "TST-SMOKE-01"));

    // PUT update details
    const put = await reqJson(jarA, "/api/products", {
      method: "PUT",
      body: JSON.stringify({
        productId: createdProductId,
        name: "Produk Smoke Test Updated",
        sellingPriceRp: 50_000,
        expectedVersion: verA,
      }),
    });
    assert.equal(put.status, 200);
    assert.equal(put.json.product.name, "Produk Smoke Test Updated");
    verA = put.json.version;

    // PATCH invalid mode MUST be 400 (never silently SET_STOCK!)
    const badMode = await reqJson(jarA, "/api/products", {
      method: "PATCH",
      body: JSON.stringify({
        productId: createdProductId,
        mode: "UNKNOWN_MODE",
        quantity: 99,
      }),
    });
    assert.equal(badMode.status, 400);

    // PATCH oversell MUST be 422
    const oversell = await reqJson(jarA, "/api/products", {
      method: "PATCH",
      body: JSON.stringify({
        productId: createdProductId,
        mode: "RECORD_SALE",
        quantity: 10,
      }),
    });
    assert.equal(oversell.status, 422);

    // PATCH valid RECORD_SALE
    const sale = await reqJson(jarA, "/api/products", {
      method: "PATCH",
      body: JSON.stringify({
        productId: createdProductId,
        mode: "RECORD_SALE",
        quantity: 2,
        channel: "Shopee",
        expectedVersion: verA,
      }),
    });
    assert.equal(sale.status, 200);
    assert.equal(sale.json.product.currentStock, 3);
    verA = sale.json.version;

    // PATCH valid RESTOCK_MANUAL & SET_STOCK
    const restock = await reqJson(jarA, "/api/products", {
      method: "PATCH",
      body: JSON.stringify({
        productId: createdProductId,
        mode: "RESTOCK_MANUAL",
        quantity: 4,
      }),
    });
    assert.equal(restock.status, 200);
    assert.equal(restock.json.product.currentStock, 7);

    const setStock = await reqJson(jarA, "/api/products", {
      method: "PATCH",
      body: JSON.stringify({
        productId: createdProductId,
        mode: "SET_STOCK",
        quantity: 6,
      }),
    });
    assert.equal(setStock.status, 200);
    assert.equal(setStock.json.product.currentStock, 6);
    verA = setStock.json.version;

    // DELETE product
    const del = await reqJson(
      jarA,
      `/api/products?id=${encodeURIComponent(createdProductId)}&expectedVersion=${verA}`,
      { method: "DELETE" }
    );
    assert.equal(del.status, 200);
    assert.ok(!del.json.db.products.some((p) => p.id === createdProductId));
    verA = del.json.version;
  });

  // 3. /api/suppliers (POST, PUT, DELETE + non-synthetic email rejected 400)
  await check("3. /api/suppliers (POST, PUT, DELETE + 400 non-synthetic email)", async () => {
    const badEmail = await reqJson(jarA, "/api/suppliers", {
      method: "POST",
      body: JSON.stringify({
        name: "Pemasok Pribadi",
        email: "external.invalid@example.com",
      }),
    });
    assert.equal(badEmail.status, 400);

    const post = await reqJson(jarA, "/api/suppliers", {
      method: "POST",
      body: JSON.stringify({
        name: "PT Uji Grosir",
        city: "Semarang",
        email: "uji.grosir@demo.kasstok.id",
        leadTimeDays: 3,
        paymentTerms: "Transfer Lunas",
      }),
    });
    assert.equal(post.status, 200);
    const supId = post.json.supplier.id;

    const put = await reqJson(jarA, "/api/suppliers", {
      method: "PUT",
      body: JSON.stringify({
        supplierId: supId,
        city: "Yogyakarta",
        leadTimeDays: 2,
      }),
    });
    assert.equal(put.status, 200);
    assert.equal(put.json.supplier.city, "Yogyakarta");

    const del = await reqJson(jarA, `/api/suppliers?id=${encodeURIComponent(supId)}`, {
      method: "DELETE",
    });
    assert.equal(del.status, 200);
    verA = del.json.version;
  });

  // 4. /api/cashflow (IN, OUT, 422 overspend, 422 reserve breach without confirm, 200 with confirm)
  await check("4. /api/cashflow (IN, OUT, 422 overspend, reserve breach confirmation)", async () => {
    // Reset A first so exact seed cash Rp8.450.000
    const rst = await reqJson(jarA, "/api/reset", { method: "POST" });
    assert.equal(rst.status, 200);
    verA = rst.json.version;

    const overspend = await reqJson(jarA, "/api/cashflow", {
      method: "POST",
      body: JSON.stringify({
        type: "OUT",
        amountRp: 20_000_000,
        description: "Biaya melebihi saldo",
      }),
    });
    assert.equal(overspend.status, 422);

    const breachNoConfirm = await reqJson(jarA, "/api/cashflow", {
      method: "POST",
      body: JSON.stringify({
        type: "OUT",
        amountRp: 4_000_000,
        description: "Biaya menembus cadangan",
      }),
    });
    assert.equal(breachNoConfirm.status, 422);

    const breachConfirmed = await reqJson(jarA, "/api/cashflow", {
      method: "POST",
      body: JSON.stringify({
        type: "OUT",
        amountRp: 4_000_000,
        description: "Biaya darurat terkonfirmasi",
        confirmReserveBreach: true,
      }),
    });
    assert.equal(breachConfirmed.status, 200);
    assert.equal(breachConfirmed.json.db.store.cashBalanceRp, 4_450_000);

    const cashIn = await reqJson(jarA, "/api/cashflow", {
      method: "POST",
      body: JSON.stringify({
        type: "IN",
        amountRp: 4_000_000,
        description: "Pencairan marketplace",
      }),
    });
    assert.equal(cashIn.status, 200);
    assert.equal(cashIn.json.db.store.cashBalanceRp, 8_450_000);
    verA = cashIn.json.version;
  });

  // 5. /api/daily-recap + /api/reports/export (TEMPLATE_RECAP) + /api/parse-spreadsheet
  await check("5. /api/reports/export (TEMPLATE_RECAP) -> /api/parse-spreadsheet -> /api/daily-recap (preview, commit, idempotency)", async () => {
    const tpl = await reqBuffer(jarA, "/api/reports/export", {
      method: "POST",
      body: JSON.stringify({ source: "TEMPLATE_RECAP", format: "xlsx" }),
    });
    assert.equal(tpl.status, 200);
    assert.ok(tpl.buf.length > 1000);

    // Upload valid XLSX to /api/parse-spreadsheet
    const form = new FormData();
    form.append(
      "file",
      new Blob([tpl.buf], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
      "template-rekap.xlsx"
    );
    const parsed = await reqJson(jarA, "/api/parse-spreadsheet", {
      method: "POST",
      body: form,
    });
    assert.equal(parsed.status, 200);
    assert.ok(parsed.json.csvText.includes("FAS-Koko-L"));
    assert.ok(parsed.json.csvText.includes("EXPENSE"));

    // Reject unsupported extension (.exe)
    const badForm = new FormData();
    badForm.append("file", new Blob(["MZ\x90\x00"], { type: "application/octet-stream" }), "bad.exe");
    const badFile = await reqJson(jarA, "/api/parse-spreadsheet", {
      method: "POST",
      body: badForm,
    });
    assert.equal(badFile.status, 400);

    // Reject >3MB file with 413
    const bigForm = new FormData();
    bigForm.append("file", new Blob([Buffer.alloc(3_200_000, "a")], { type: "text/csv" }), "huge.csv");
    const bigFile = await reqJson(jarA, "/api/parse-spreadsheet", {
      method: "POST",
      body: bigForm,
    });
    assert.equal(bigFile.status, 413);

    // Preview unified sample (commit: false) with idempotencyKey -> does NOT change DB or consume idempotencyKey!
    const idemKey = "smoke-recap-key-001";
    const preview = await reqJson(jarA, "/api/daily-recap", {
      method: "POST",
      body: JSON.stringify({
        csvContent: parsed.json.csvText,
        commit: false,
        idempotencyKey: idemKey,
      }),
    });
    assert.equal(preview.status, 200);
    assert.equal(preview.json.summary.isValid, true);
    assert.equal(preview.json.summary.totalUnitsSold, 17);
    assert.equal(preview.json.summary.grossRevenueRp, 1_298_000);
    assert.equal(preview.json.summary.totalCogsRp, 682_000);
    assert.equal(preview.json.summary.grossProfitRp, 616_000);
    assert.equal(preview.json.summary.grossMarginPercent, 47.5);
    assert.equal(preview.json.summary.netCashflowRp, 1_173_000);
    assert.equal(preview.json.summary.projectedCashAfterRp, 9_623_000);
    assert.equal(preview.json.summary.breachesReserve, false);

    // Commit once with the SAME idempotencyKey -> cashBalanceRp becomes 9_623_000
    const commit1 = await reqJson(jarA, "/api/daily-recap", {
      method: "POST",
      body: JSON.stringify({
        csvContent: parsed.json.csvText,
        commit: true,
        idempotencyKey: idemKey,
        expectedVersion: verA,
      }),
    });
    assert.equal(commit1.status, 200);
    assert.equal(commit1.json.committed, true);
    assert.equal(commit1.json.db.store.cashBalanceRp, 9_623_000);

    // Replay same idempotencyKey -> NO double booking!
    const commit2 = await reqJson(jarA, "/api/daily-recap", {
      method: "POST",
      body: JSON.stringify({
        csvContent: parsed.json.csvText,
        commit: true,
        idempotencyKey: idemKey,
      }),
    });
    assert.equal(commit2.status, 200);
    assert.equal(commit2.json.alreadyBooked, true);
    assert.equal(commit2.json.db.store.cashBalanceRp, 9_623_000);
    verA = commit2.json.version;
  });

  // 6. /api/reports & /api/reports/export (REPORT by session reportId, INVENTORY, CASHFLOW, ORDERS, AUDIT in xlsx & docx)
  await check("6. /api/reports & /api/reports/export (xlsx + docx + reportId verification)", async () => {
    const gen = await reqJson(jarA, "/api/reports", {
      method: "POST",
      body: JSON.stringify({ reportType: "SALES_ORDERS" }),
    });
    assert.equal(gen.status, 200);
    const reportId = gen.json.report.id;

    // Valid session reportId -> open real xlsx & docx contents to verify rows & columns!
    const xlsxRes = await reqBuffer(jarA, "/api/reports/export", {
      method: "POST",
      body: JSON.stringify({ source: "REPORT", format: "xlsx", reportId }),
    });
    assert.equal(xlsxRes.status, 200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxRes.buf);
    const ws = wb.worksheets[0];
    assert.ok(ws && ws.rowCount >= 5, "Exported XLSX must contain real worksheet rows");
    const sheetDump = [];
    ws.eachRow((row) => sheetDump.push(row.values.join(" ")));
    const sheetJoined = sheetDump.join("\n").toLowerCase();
    assert.ok(sheetJoined.includes("laporan penjualan"), "XLSX must include report title");
    assert.ok(sheetJoined.includes("shopee"), "XLSX must include actual order channel rows");
    assert.ok(sheetJoined.includes("toko berkah nusantara"), "XLSX must include store name");

    const docxRes = await reqBuffer(jarA, "/api/reports/export", {
      method: "POST",
      body: JSON.stringify({ source: "REPORT", format: "docx", reportId }),
    });
    assert.equal(docxRes.status, 200);
    const docxXml = extractDocxXmlText(docxRes.buf).toLowerCase();
    assert.ok(docxXml.includes("laporan penjualan"), "DOCX word/document.xml must include report title");
    assert.ok(docxXml.includes("toko berkah nusantara"), "DOCX must include store name");

    // Unknown reportId -> 400
    const badRep = await reqJson(jarA, "/api/reports/export", {
      method: "POST",
      body: JSON.stringify({ source: "REPORT", format: "xlsx", reportId: "RPT-DOES-NOT-EXIST" }),
    });
    assert.equal(badRep.status, 400);

    // Table exports
    for (const source of ["INVENTORY", "CASHFLOW", "ORDERS", "AUDIT"]) {
      const r = await reqBuffer(jarA, "/api/reports/export", {
        method: "POST",
        body: JSON.stringify({ source, format: "xlsx" }),
      });
      assert.equal(r.status, 200);
      assert.ok(r.buf.length > 500);
    }
  });

  // 7. /api/guardrails & /api/email-test
  await check("7. /api/guardrails (PATCH + 400 rules) & /api/email-test (confirm required + SIMULATED)", async () => {
    const disableHitl = await reqJson(jarA, "/api/guardrails", {
      method: "PATCH",
      body: JSON.stringify({ requireApprovalForExternalWebhook: false }),
    });
    assert.equal(disableHitl.status, 400);

    const badEmail = await reqJson(jarA, "/api/guardrails", {
      method: "PATCH",
      body: JSON.stringify({ alertRecipientEmail: "external.invalid@example.com" }),
    });
    assert.equal(badEmail.status, 400);

    const patchOk = await reqJson(jarA, "/api/guardrails", {
      method: "PATCH",
      body: JSON.stringify({
        maxAutoSpendRp: 1_500_000,
        minSafeCashReserveRp: 5_000_000,
        maxAutoDiscountPercent: 20,
        alertRecipientEmail: "owner.demo@demo.kasstok.id",
      }),
    });
    assert.equal(patchOk.status, 200);

    const noConfirm = await reqJson(jarA, "/api/email-test", {
      method: "POST",
      body: JSON.stringify({}),
    });
    assert.equal(noConfirm.status, 400);

    const testEmailOk = await reqJson(jarA, "/api/email-test", {
      method: "POST",
      body: JSON.stringify({ confirmed: true }),
    });
    assert.equal(testEmailOk.status, 200);
    assert.equal(testEmailOk.json.dispatch.dispatchStatus, "SIMULATED");
  });

  // 8. /api/agent + /api/approvals (P1 supplier switch, parallel double approve, REJECT, DELETE, RETRY_EMAIL guard)
  await check("8. /api/agent (P1 500k->350k->300k + parallel double approve + REJECT + DELETE)", async () => {
    // Reset A to clean seed
    const rst = await reqJson(jarA, "/api/reset", { method: "POST" });
    assert.equal(rst.status, 200);

    // Check all 4 quick scenarios without Gemini key on fresh seed
    const qs3 = await reqJson(jarA, "/api/agent", {
      method: "POST",
      body: JSON.stringify({
        prompt:
          "Berapa orang yang sudah melakukan order saat ini? Tampilkan jumlah pembeli unik, total pesanan, dan sebaran omzet per kanal penjualan.",
        intent: "CUSTOMERS",
      }),
    });
    assert.equal(qs3.status, 200);
    assert.equal(qs3.json.newApprovals.length, 0);
    assert.ok(qs3.json.run.finalReply.includes("11"));
    assert.ok(qs3.json.run.finalReply.includes("14"));
    assert.ok(typeof qs3.json.run.durationMs === "number" && qs3.json.run.durationMs >= 1);

    const qs2 = await reqJson(jarA, "/api/agent", {
      method: "POST",
      body: JSON.stringify({
        prompt:
          "Buatkan dokumen laporan penjualan dan laporan stok barang lengkap siap unduh dalam format PDF, Excel (.xlsx), dan Word (.docx) dari data terbaru toko.",
        intent: "REPORT",
      }),
    });
    assert.equal(qs2.status, 200);
    assert.equal(qs2.json.newApprovals.length, 0);
    assert.deepEqual(
      qs2.json.generatedReports.map((r) => r.reportType).sort(),
      ["INVENTORY_STOCK", "SALES_ORDERS"]
    );

    // P1 step 1: 500k Bandung (verify NO cash/stock/email change while PENDING!)
    const ag1 = await reqJson(jarA, "/api/agent", {
      method: "POST",
      body: JSON.stringify({
        prompt: "Siapkan draf PO untuk FAS-Pash-Htm dengan plafon Rp500.000",
        intent: "RESTOCK",
        constraints: { maxBudgetRp: 500_000, productIds: ["PRD-002"] },
      }),
    });
    assert.equal(ag1.status, 200);
    assert.equal(ag1.json.newApprovals.length, 1);
    const apr1 = ag1.json.newApprovals[0];
    assert.equal(apr1.payload.supplierId, "SUP-BDG-01");
    assert.equal(apr1.payload.items[0].quantity, 25);
    assert.equal(ag1.json.db.store.cashBalanceRp, 8_450_000);
    assert.equal(ag1.json.db.products.find((p) => p.id === "PRD-002").currentStock, 6);
    assert.equal(ag1.json.db.emailDispatches.length, 0);

    // Test REJECT BEFORE revision on a separate draft (low stock alert)
    const alertDraft = await reqJson(jarA, "/api/agent", {
      method: "POST",
      body: JSON.stringify({
        prompt: "Kirim email peringatan stok menipis ke pemilik toko",
        intent: "LOW_STOCK_ALERT",
      }),
    });
    assert.equal(alertDraft.status, 200);
    assert.equal(alertDraft.json.newApprovals.length, 1);
    const rejBeforeRev = await reqJson(jarA, "/api/approvals", {
      method: "POST",
      body: JSON.stringify({
        approvalId: alertDraft.json.newApprovals[0].id,
        decision: "REJECT",
        note: "Tolak sebelum revisi",
      }),
    });
    assert.equal(rejBeforeRev.status, 200);
    assert.equal(rejBeforeRev.json.db.store.cashBalanceRp, 8_450_000);
    assert.equal(rejBeforeRev.json.db.emailDispatches.length, 0);

    // P1 step 2: revise to 350k -> Surabaya (and confirm old SUPERSEDED apr1 CANNOT be approved -> 409!)
    const ag2 = await reqJson(jarA, "/api/agent", {
      method: "POST",
      body: JSON.stringify({
        prompt: "Revisi ke Rp350.000",
        isAdaptiveReplan: true,
        replanOfApprovalId: apr1.id,
        replanReason: "Plafon revisi 350rb",
        constraints: { maxBudgetRp: 350_000, productIds: ["PRD-002"] },
      }),
    });
    assert.equal(ag2.status, 200);
    const apr2 = ag2.json.newApprovals[0];
    assert.equal(apr2.payload.supplierId, "SUP-SBY-03");
    assert.equal(apr2.payload.items[0].quantity, 17);
    assert.equal(apr2.payload.items[0].subtotalRp, 348_500);

    // Old SUPERSEDED draft MUST NOT be approvable (409)
    const approveOld = await reqJson(jarA, "/api/approvals", {
      method: "POST",
      body: JSON.stringify({
        approvalId: apr1.id,
        decision: "APPROVE",
        requestId: "approve-superseded-old",
      }),
    });
    assert.equal(approveOld.status, 409);

    // P1 step 3: 300k infeasible -> 0 new drafts, apr2 preserved PENDING
    const ag300 = await reqJson(jarA, "/api/agent", {
      method: "POST",
      body: JSON.stringify({
        prompt: "Revisi ke Rp300.000",
        isAdaptiveReplan: true,
        replanOfApprovalId: apr2.id,
        replanReason: "Coba 300rb",
        constraints: { maxBudgetRp: 300_000, productIds: ["PRD-002"] },
      }),
    });
    assert.equal(ag300.status, 200);
    assert.equal(ag300.json.newApprovals.length, 0);
    assert.equal(
      ag300.json.db.pendingApprovals.find((a) => a.id === apr2.id).status,
      "PENDING"
    );

    // Parallel double approval on apr2 with qty=15 (Rp307.500) -> ONLY 1 PO & 1 debit!
    const [res1, res2] = await Promise.all([
      reqJson(jarA, "/api/approvals", {
        method: "POST",
        body: JSON.stringify({
          approvalId: apr2.id,
          decision: "APPROVE",
          requestId: "http-par-1",
          editedPoItems: [{ productId: "PRD-002", quantity: 15 }],
        }),
      }),
      reqJson(jarA, "/api/approvals", {
        method: "POST",
        body: JSON.stringify({
          approvalId: apr2.id,
          decision: "APPROVE",
          requestId: "http-par-2",
          editedPoItems: [{ productId: "PRD-002", quantity: 15 }],
        }),
      }),
    ]);
    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
    const finalState = await reqJson(jarA, "/api/state");
    assert.equal(finalState.json.db.store.cashBalanceRp, 8_142_500);
    assert.equal(finalState.json.db.store.reservedCashRp, 0);
    const newPos = finalState.json.db.purchaseOrders.filter(
      (p) => p.approvalId === apr2.id
    );
    assert.equal(newPos.length, 1);

    // RETRY_EMAIL on already-SIMULATED approval -> 409 (nothing to retry)
    const retryNonFailed = await reqJson(jarA, "/api/approvals", {
      method: "POST",
      body: JSON.stringify({
        operation: "RETRY_EMAIL",
        approvalId: apr2.id,
        confirmed: true,
      }),
    });
    assert.equal(retryNonFailed.status, 409);

    // Create a discount draft -> revise to 10% -> test REJECT AFTER revision -> create another -> test DELETE /api/approvals
    const disc1 = await reqJson(jarA, "/api/agent", {
      method: "POST",
      body: JSON.stringify({
        prompt: "Audit produk dead-stock dan siapkan promo diskon",
        intent: "DISCOUNT",
      }),
    });
    assert.equal(disc1.status, 200);
    const discId1 = disc1.json.newApprovals[0].id;
    const discRev = await reqJson(jarA, "/api/agent", {
      method: "POST",
      body: JSON.stringify({
        prompt: "Revisi diskon promo jadi 10%",
        isAdaptiveReplan: true,
        replanOfApprovalId: discId1,
        replanReason: "Turunkan ke 10%",
        constraints: { maxDiscountPercent: 10 },
      }),
    });
    assert.equal(discRev.status, 200);
    const discRevId = discRev.json.newApprovals[0].id;
    const rej = await reqJson(jarA, "/api/approvals", {
      method: "POST",
      body: JSON.stringify({
        approvalId: discRevId,
        decision: "REJECT",
        note: "Tunda minggu depan (tolak pasca revisi)",
      }),
    });
    assert.equal(rej.status, 200);
    assert.equal(
      rej.json.db.pendingApprovals.find((a) => a.id === discRevId).status,
      "REJECTED"
    );

    const disc2 = await reqJson(jarA, "/api/agent", {
      method: "POST",
      body: JSON.stringify({
        prompt: "Audit produk dead-stock dan siapkan promo diskon",
        intent: "DISCOUNT",
      }),
    });
    const discId2 = disc2.json.newApprovals[0].id;
    const clearQueue = await reqJson(jarA, "/api/approvals", {
      method: "DELETE",
    });
    assert.equal(clearQueue.status, 200);
    // Must cancel with trace, NOT erase old approval history
    assert.equal(
      clearQueue.json.db.pendingApprovals.find((a) => a.id === discId2).status,
      "CANCELLED"
    );
    assert.ok(
      clearQueue.json.db.pendingApprovals.some((a) => a.id === discId1)
    );
  });

  // 9. /api/reset isolation check (Session B mutation survives Session A reset!)
  await check("9. /api/reset isolates Session A from Session B", async () => {
    const mutB = await reqJson(jarB, "/api/cashflow", {
      method: "POST",
      body: JSON.stringify({
        type: "IN",
        amountRp: 555_000,
        description: "Kas khusus sesi B",
      }),
    });
    assert.equal(mutB.status, 200);
    assert.equal(mutB.json.db.store.cashBalanceRp, 9_005_000);

    const rstA = await reqJson(jarA, "/api/reset", { method: "POST" });
    assert.equal(rstA.status, 200);
    assert.equal(rstA.json.db.store.cashBalanceRp, 8_450_000);

    const checkB = await reqJson(jarB, "/api/state");
    assert.equal(checkB.status, 200);
    assert.equal(checkB.json.db.store.cashBalanceRp, 9_005_000);
  });

  // 10. P0.2 Strict boolean flags (400 without mutation), CSV upload, & daily-recap reserve breach
  await check("10. P0.2 strict boolean flags (400), CSV upload, and daily-recap reserve breach confirmation", async () => {
    const rst = await reqJson(jarA, "/api/reset", { method: "POST" });
    assert.equal(rst.status, 200);
    const baseVer = rst.json.version;

    // Strict boolean rejections -> MUST be 400 and NEVER mutate state
    const badRecap1 = await reqJson(jarA, "/api/daily-recap", {
      method: "POST",
      body: JSON.stringify({ csvContent: "FAS-Pash-Htm,1", commit: "false" }),
    });
    assert.equal(badRecap1.status, 400);

    const badRecap2 = await reqJson(jarA, "/api/daily-recap", {
      method: "POST",
      body: JSON.stringify({ csvContent: "FAS-Pash-Htm,1", commit: true, confirmReserveBreach: "false" }),
    });
    assert.equal(badRecap2.status, 400);

    const badRecap3 = await reqJson(jarA, "/api/daily-recap", {
      method: "POST",
      body: JSON.stringify({ csvContent: "FAS-Pash-Htm,1", commit: 1 }),
    });
    assert.equal(badRecap3.status, 400);

    const badCash = await reqJson(jarA, "/api/cashflow", {
      method: "POST",
      body: JSON.stringify({
        type: "OUT",
        amountRp: 4_000_000,
        description: "Flag string ilegal",
        confirmReserveBreach: "false",
      }),
    });
    assert.equal(badCash.status, 400);

    const badAgent1 = await reqJson(jarA, "/api/agent", {
      method: "POST",
      body: JSON.stringify({ prompt: "Cek stok", startNewThread: "false" }),
    });
    assert.equal(badAgent1.status, 400);

    const badAgent2 = await reqJson(jarA, "/api/agent", {
      method: "POST",
      body: JSON.stringify({ prompt: "Cek stok", isAdaptiveReplan: {} }),
    });
    assert.equal(badAgent2.status, 400);

    const verifyUnchanged = await reqJson(jarA, "/api/state");
    assert.equal(verifyUnchanged.json.version, baseVer);
    assert.equal(verifyUnchanged.json.db.store.cashBalanceRp, 8_450_000);

    // Upload CSV to /api/parse-spreadsheet
    const csvForm = new FormData();
    const breachCsv = "SKU,QTY,KETERANGAN\nFAS-Pash-Htm,1,Shopee\nEXPENSE,4000000,Biaya darurat sewa";
    csvForm.append("file", new Blob([breachCsv], { type: "text/csv" }), "rekap-darurat.csv");
    const parsedCsv = await reqJson(jarA, "/api/parse-spreadsheet", {
      method: "POST",
      body: csvForm,
    });
    assert.equal(parsedCsv.status, 200);
    assert.ok(parsedCsv.json.csvText.includes("FAS-Pash-Htm"));

    // Preview with idempotencyKey -> projectedCashAfterRp = 8,450,000 + 45,000 - 4,000,000 = 4,495,000
    const reserveKey = "smoke-reserve-breach-key-01";
    const prevBreach = await reqJson(jarA, "/api/daily-recap", {
      method: "POST",
      body: JSON.stringify({
        csvContent: parsedCsv.json.csvText,
        commit: false,
        idempotencyKey: reserveKey,
      }),
    });
    assert.equal(prevBreach.status, 200);
    assert.equal(prevBreach.json.summary.projectedCashAfterRp, 4_495_000);
    assert.equal(prevBreach.json.summary.breachesReserve, true);
    assert.equal(prevBreach.json.summary.reserveDeficitRp, 505_000);

    // Commit WITHOUT confirmReserveBreach -> 422, zero partial mutation!
    const blockedCommit = await reqJson(jarA, "/api/daily-recap", {
      method: "POST",
      body: JSON.stringify({
        csvContent: parsedCsv.json.csvText,
        commit: true,
        idempotencyKey: reserveKey,
      }),
    });
    assert.equal(blockedCommit.status, 422);
    const afterBlocked = await reqJson(jarA, "/api/state");
    assert.equal(afterBlocked.json.db.store.cashBalanceRp, 8_450_000);
    assert.equal(afterBlocked.json.db.products.find((p) => p.id === "PRD-002").currentStock, 6);

    // Commit WITH confirmReserveBreach: true using SAME idempotencyKey -> 200
    const okCommit = await reqJson(jarA, "/api/daily-recap", {
      method: "POST",
      body: JSON.stringify({
        csvContent: parsedCsv.json.csvText,
        commit: true,
        confirmReserveBreach: true,
        idempotencyKey: reserveKey,
      }),
    });
    assert.equal(okCommit.status, 200);
    assert.equal(okCommit.json.committed, true);
    assert.equal(okCommit.json.db.store.cashBalanceRp, 4_495_000);
    assert.equal(okCommit.json.db.products.find((p) => p.id === "PRD-002").currentStock, 5);
    assert.ok(okCommit.json.reserveWarning);

    // Replay same idempotencyKey -> idempotent, no second debit
    const replayCommit = await reqJson(jarA, "/api/daily-recap", {
      method: "POST",
      body: JSON.stringify({
        csvContent: parsedCsv.json.csvText,
        commit: true,
        confirmReserveBreach: true,
        idempotencyKey: reserveKey,
      }),
    });
    assert.equal(replayCommit.status, 200);
    assert.equal(replayCommit.json.alreadyBooked, true);
    assert.equal(replayCommit.json.db.store.cashBalanceRp, 4_495_000);
  });

  // 11. P0.2 Active promo validation on product/guardrail edit + Read-only/negation queries preserving active draft
  await check("11. P0.2 active promo edit/guardrail blocks (FAS-Cardi-Rajut) & read-only queries preserve draft", async () => {
    const rst = await reqJson(jarA, "/api/reset", { method: "POST" });
    assert.equal(rst.status, 200);

    // Activate 15% promo on FAS-Cardi-Rajut (PRD-011, HPP 58000, selling 119000)
    const discDraft = await reqJson(jarA, "/api/agent", {
      method: "POST",
      body: JSON.stringify({
        prompt: "Siapkan promo diskon 15% untuk FAS-Cardi-Rajut",
        intent: "DISCOUNT",
        constraints: { maxDiscountPercent: 15, productIds: ["PRD-011"] },
      }),
    });
    assert.equal(discDraft.status, 200);
    assert.equal(discDraft.json.newApprovals.length, 1);
    const approvePromo = await reqJson(jarA, "/api/approvals", {
      method: "POST",
      body: JSON.stringify({
        approvalId: discDraft.json.newApprovals[0].id,
        decision: "APPROVE",
        requestId: "smoke-promo-cardi-15",
        editedDiscountItems: [{ productId: "PRD-011", discountPercent: 15 }],
      }),
    });
    assert.equal(approvePromo.status, 200);
    assert.equal(
      approvePromo.json.db.products.find((p) => p.id === "PRD-011").activeDiscountPercent,
      15
    );

    // Edit sellingPriceRp to 59000 -> promo price 50150 <= HPP 58000 -> 422, promo stays active!
    const badPrice = await reqJson(jarA, "/api/products", {
      method: "PUT",
      body: JSON.stringify({ productId: "PRD-011", sellingPriceRp: 59_000 }),
    });
    assert.equal(badPrice.status, 422);

    // Lowering guardrail discount cap below active 15% -> 422!
    const badCap = await reqJson(jarA, "/api/guardrails", {
      method: "PATCH",
      body: JSON.stringify({ maxAutoDiscountPercent: 10 }),
    });
    assert.equal(badCap.status, 422);

    // Explicit path: end active promo first, then update selling price -> 200
    const endPromo = await reqJson(jarA, "/api/products", {
      method: "PUT",
      body: JSON.stringify({ productId: "PRD-011", endActivePromo: true }),
    });
    assert.equal(endPromo.status, 200);
    assert.equal(
      endPromo.json.db.products.find((p) => p.id === "PRD-011").activeDiscountPercent,
      0
    );

    const okPrice = await reqJson(jarA, "/api/products", {
      method: "PUT",
      body: JSON.stringify({ productId: "PRD-011", sellingPriceRp: 59_000 }),
    });
    assert.equal(okPrice.status, 200);
    assert.equal(okPrice.json.product.sellingPriceRp, 59_000);

    // Reset and create Bandung draft WITHOUT constraints (tests server-side prompt normalization)
    await reqJson(jarA, "/api/reset", { method: "POST" });
    const naturalPo = await reqJson(jarA, "/api/agent", {
      method: "POST",
      body: JSON.stringify({
        prompt: "Siapkan draf PO untuk FAS-Pash-Htm dengan plafon Rp500.000",
      }),
    });
    assert.equal(naturalPo.status, 200);
    assert.equal(naturalPo.json.newApprovals.length, 1);
    const activeDraft = naturalPo.json.newApprovals[0];
    assert.equal(activeDraft.payload.supplierId, "SUP-BDG-01");
    assert.equal(activeDraft.payload.targetBudgetRp, 500_000);
    assert.equal(activeDraft.payload.items[0].quantity, 25);

    // Read-only, status, policy-limit, and negation prompts MUST NOT create/replace/cancel activeDraft
    for (const q of [
      "Bagaimana status purchase order terakhir?",
      "Jangan buat PO. Cek status pengadaan saja.",
      "Berapa batas diskon saya?",
    ]) {
      const r = await reqJson(jarA, "/api/agent", {
        method: "POST",
        body: JSON.stringify({ prompt: q }),
      });
      assert.equal(r.status, 200);
      assert.equal(r.json.newApprovals.length, 0, `Query "${q}" must not create drafts`);
      const sameDraft = r.json.db.pendingApprovals.find((a) => a.id === activeDraft.id);
      assert.equal(sameDraft.status, "PENDING", `Query "${q}" must keep active draft PENDING`);
    }
  });

  // 12. P0.1 Multi-supplier 3M plan ceiling, bound extra risk confirmation, & 409 conflict sync
  await check("12. P0.1 multi-supplier 3M plan, bound extra risk confirmation, and 409 version conflict sync", async () => {
    const rst = await reqJson(jarA, "/api/reset", { method: "POST" });
    assert.equal(rst.status, 200);

    const planRes = await reqJson(jarA, "/api/agent", {
      method: "POST",
      body: JSON.stringify({
        prompt: "Siapkan draf PO untuk stok menipis dengan plafon Rp3.000.000",
      }),
    });
    assert.equal(planRes.status, 200);
    assert.equal(planRes.json.newApprovals.length, 2);
    const sorted = [...planRes.json.newApprovals].sort(
      (a, b) => b.financialImpact.totalSpendRp - a.financialImpact.totalSpendRp
    );
    const bigDraft = sorted[0];
    const smallDraft = sorted[1];
    assert.equal(bigDraft.financialImpact.totalSpendRp, 2_436_000);
    assert.equal(smallDraft.financialImpact.totalSpendRp, 520_000);

    // Approving > maxAutoSpendRp (1M) WITHOUT riskEscalationConfirm -> 422
    const noRiskConfirm = await reqJson(jarA, "/api/approvals", {
      method: "POST",
      body: JSON.stringify({
        approvalId: bigDraft.id,
        decision: "APPROVE",
        requestId: "smoke-risk-missing",
      }),
    });
    assert.equal(noRiskConfirm.status, 422);

    // Approving WITH bound riskEscalationConfirm -> 200
    const withRiskConfirm = await reqJson(jarA, "/api/approvals", {
      method: "POST",
      body: JSON.stringify({
        approvalId: bigDraft.id,
        decision: "APPROVE",
        requestId: "smoke-risk-confirmed",
        riskEscalationConfirm: {
          confirmed: true,
          approvalId: bigDraft.id,
          draftVersion: bigDraft.draftVersion ?? 1,
          totalSpendRp: 2_436_000,
        },
      }),
    });
    assert.equal(withRiskConfirm.status, 200);

    // Editing smallDraft PRD-005 from 10 to 15 (780k -> plan total 3,216,000 > 3,000,000) -> 422
    const overPlan = await reqJson(jarA, "/api/approvals", {
      method: "POST",
      body: JSON.stringify({
        approvalId: smallDraft.id,
        decision: "APPROVE",
        requestId: "smoke-over-3m",
        editedPoItems: [{ productId: "PRD-005", quantity: 15 }],
      }),
    });
    assert.equal(overPlan.status, 422);

    // Approving smallDraft at 10 (520k -> plan total 2,956,000 <= 3,000,000) -> 200 (no double subtraction!)
    const okSecond = await reqJson(jarA, "/api/approvals", {
      method: "POST",
      body: JSON.stringify({
        approvalId: smallDraft.id,
        decision: "APPROVE",
        requestId: "smoke-ok-second",
      }),
    });
    assert.equal(okSecond.status, 200);
    assert.equal(okSecond.json.db.store.cashBalanceRp, 8_450_000 - 2_956_000);

    // Two-tab stale version conflict -> 409 with synced state & version!
    const staleVer = okSecond.json.version;
    await reqJson(jarA, "/api/reset", { method: "POST" });
    const conflictRes = await reqJson(jarA, "/api/cashflow", {
      method: "POST",
      body: JSON.stringify({
        type: "IN",
        amountRp: 100_000,
        description: "Tab usang setelah reset",
        expectedVersion: staleVer,
      }),
    });
    assert.equal(conflictRes.status, 409);
    assert.equal(conflictRes.json.code, "STATE_VERSION_CONFLICT");
    const syncedAfterConflict = await reqJson(jarA, "/api/state");
    assert.equal(syncedAfterConflict.status, 200);
    assert.equal(syncedAfterConflict.json.db.store.cashBalanceRp, 8_450_000);
  });

  console.log(`\nALL ${results.length} HTTP SMOKE GROUPS PASSED (13/13 routes verified).`);
}

run().catch((err) => {
  console.error("HTTP SMOKE FAILED:", err);
  process.exit(1);
});
