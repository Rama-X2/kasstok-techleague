import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import {
  AuditLogEntry,
  CashTransaction,
  CustomerOrder,
  EmailDispatchRecord,
  GeneratedReport,
  GuardrailPolicy,
  KasStokDatabase,
  PendingApproval,
  Product,
  PurchaseOrder,
  PurchaseOrderItem,
  Supplier,
} from "@/types/kasstok";
import {
  computeStockStatus,
  createDefaultSyntheticOrders,
  createInitialSeedDatabase,
} from "./seed-data";

const SUPABASE_STATE_ROW_ID = "default_demo_store";

function getSupabaseClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ""
  ).trim();
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      (
        process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
        ""
      ).trim()
  );
}

function resolveStoreFilePath(): string {
  const isServerless = Boolean(
    process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
  );
  const baseDir = isServerless
    ? path.join(os.tmpdir(), "kasstok-ai-data")
    : path.join(process.cwd(), ".data");

  if (!fs.existsSync(baseDir)) {
    fs.mkdirSync(baseDir, { recursive: true });
  }
  return path.join(baseDir, "kasstok-store-v1.json");
}

function normalizeDatabase(raw: KasStokDatabase): KasStokDatabase {
  const defaultEmail = "owner.demo@demo.kasstok.id";
  const serverSandboxEmail = process.env.RESEND_TEST_TO_EMAIL?.trim().toLowerCase();

  const scrubPersonalEmail = (email?: string, fallback = defaultEmail): string => {
    const clean = (email || "").trim();
    if (!clean) return fallback;
    if (serverSandboxEmail && clean.toLowerCase() === serverSandboxEmail) {
      return fallback;
    }
    return clean;
  };

  if (!raw.store.ownerName || raw.store.ownerName === "Ibu Sari Rahmawati") {
    raw.store.ownerName = "Pemilik Toko (Demo)";
  }
  raw.store.ownerEmail = scrubPersonalEmail(raw.store.ownerEmail, defaultEmail);
  raw.guardrails.alertRecipientEmail = scrubPersonalEmail(
    raw.guardrails.alertRecipientEmail,
    defaultEmail
  );

  if (!Array.isArray(raw.emailDispatches)) raw.emailDispatches = [];
  if (!Array.isArray(raw.customerOrders) || raw.customerOrders.length === 0) {
    raw.customerOrders = createDefaultSyntheticOrders();
  }
  if (!Array.isArray(raw.generatedReports)) raw.generatedReports = [];
  raw.emailDispatches = raw.emailDispatches.map((d) => ({
    ...d,
    to: scrubPersonalEmail(d.to, defaultEmail),
  }));

  raw.suppliers = raw.suppliers.map((s) => ({
    ...s,
    email: scrubPersonalEmail(
      s.email,
      `order.${s.id.toLowerCase().replace(/[^a-z0-9]/g, "")}@demo.kasstok.id`
    ),
  }));

  raw.purchaseOrders = raw.purchaseOrders.map((po) => ({
    ...po,
    approvedBy: po.approvedBy?.includes("Ibu Sari Rahmawati")
      ? "Pemilik Toko (Demo - HITL)"
      : po.approvedBy,
    supplierEmail: scrubPersonalEmail(po.supplierEmail, "supplier@demo.kasstok.id"),
    emailDelivered: po.emailDelivered ?? true,
    emailMode: po.emailMode ?? "SIMULATED_EMAIL",
  }));

  raw.auditLogs = raw.auditLogs.map((log) => ({
    ...log,
    actorLabel:
      log.actorLabel === "Ibu Sari Rahmawati"
        ? "Pemilik Toko (Demo)"
        : log.actorLabel,
    summary:
      serverSandboxEmail && log.summary.toLowerCase().includes(serverSandboxEmail)
        ? log.summary.replace(new RegExp(serverSandboxEmail, "gi"), defaultEmail)
        : log.summary,
    details:
      serverSandboxEmail && log.details.toLowerCase().includes(serverSandboxEmail)
        ? log.details.replace(new RegExp(serverSandboxEmail, "gi"), defaultEmail)
        : log.details,
  }));

  return raw;
}

let memoryCache: KasStokDatabase | null = null;

export async function loadDatabase(): Promise<KasStokDatabase> {
  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("kasstok_app_state")
        .select("state_json")
        .eq("id", SUPABASE_STATE_ROW_ID)
        .maybeSingle();

      if (!error && data?.state_json) {
        memoryCache = normalizeDatabase(data.state_json as KasStokDatabase);
        return memoryCache;
      }

      if (!error && !data) {
        const seeded = createInitialSeedDatabase();
        memoryCache = seeded;
        await supabase.from("kasstok_app_state").upsert({
          id: SUPABASE_STATE_ROW_ID,
          state_json: seeded,
          updated_at: new Date().toISOString(),
        });
        return seeded;
      }
    } catch {
      // Fallback to local file/memory store
    }
  }

  return getDatabase();
}

export async function flushDatabaseToCloud(): Promise<void> {
  if (!memoryCache) return;
  const supabase = getSupabaseClient();
  if (!supabase) return;
  try {
    await supabase.from("kasstok_app_state").upsert({
      id: SUPABASE_STATE_ROW_ID,
      state_json: memoryCache,
      updated_at: new Date().toISOString(),
    });
  } catch {
    // Keep local persistence intact
  }
}

export function getDatabase(): KasStokDatabase {
  if (memoryCache) {
    return memoryCache;
  }
  try {
    const filePath = resolveStoreFilePath();
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, "utf-8");
      memoryCache = normalizeDatabase(JSON.parse(raw) as KasStokDatabase);
      return memoryCache;
    }
  } catch {
    // Fallback to initial seed
  }
  const seeded = createInitialSeedDatabase();
  saveDatabase(seeded);
  return seeded;
}

export function saveDatabase(db: KasStokDatabase): void {
  memoryCache = db;
  try {
    const filePath = resolveStoreFilePath();
    fs.writeFileSync(filePath, JSON.stringify(db, null, 2), "utf-8");
  } catch {
    // Keep memoryCache active
  }
}

export async function resetDatabaseToSeed(): Promise<KasStokDatabase> {
  const seeded = createInitialSeedDatabase();
  seeded.auditLogs.unshift({
    id: `AUD-${Date.now()}`,
    timestamp: new Date().toISOString(),
    actor: "HUMAN_OWNER",
    actorLabel: "Reset Simulasi",
    eventType: "DEMO_DATA_RESET",
    summary: "Data simulasi toko dikembalikan ke kondisi awal pengujian.",
    details:
      "Saldo kas Rp8.450.000, 13 SKU produk, 3 pemasok B2B, dan antrean otorisasi dibersihkan.",
    badge: "SAFE",
  });
  saveDatabase(seeded);
  await flushDatabaseToCloud();
  return seeded;
}

export async function updateGuardrails(
  patch: Partial<GuardrailPolicy>
): Promise<GuardrailPolicy> {
  await loadDatabase();
  const db = getDatabase();
  db.guardrails = {
    ...db.guardrails,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  if (patch.alertRecipientEmail) {
    db.store.ownerEmail = patch.alertRecipientEmail.trim();
  }
  db.auditLogs.unshift({
    id: `AUD-${Date.now()}`,
    timestamp: new Date().toISOString(),
    actor: "HUMAN_OWNER",
    actorLabel: db.store.ownerName,
    eventType: "GUARDRAIL_UPDATED",
    summary: `Memperbarui batas kendali: Max Otomatis Rp${db.guardrails.maxAutoSpendRp.toLocaleString("id-ID")}, Cadangan Kas Rp${db.guardrails.minSafeCashReserveRp.toLocaleString("id-ID")}, Diskon ${db.guardrails.maxAutoDiscountPercent}%`,
    details: `Email notifikasi Resend: ${db.guardrails.alertRecipientEmail}`,
    badge: "GUARDED",
  });
  if (db.auditLogs.length > 100) {
    db.auditLogs = db.auditLogs.slice(0, 100);
  }
  saveDatabase(db);
  await flushDatabaseToCloud();
  return db.guardrails;
}

export function appendAuditLog(
  entry: Omit<AuditLogEntry, "id" | "timestamp">
): AuditLogEntry {
  const db = getDatabase();
  const created: AuditLogEntry = {
    ...entry,
    id: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    timestamp: new Date().toISOString(),
  };
  db.auditLogs.unshift(created);
  if (db.auditLogs.length > 100) {
    db.auditLogs = db.auditLogs.slice(0, 100);
  }
  saveDatabase(db);
  return created;
}

export function recordGeneratedReport(report: GeneratedReport): void {
  const db = getDatabase();
  db.generatedReports.unshift(report);
  db.generatedReports = db.generatedReports.slice(0, 20);
  saveDatabase(db);
}

export function recordEmailDispatch(record: EmailDispatchRecord): void {
  const db = getDatabase();
  db.emailDispatches.unshift(record);
  if (db.emailDispatches.length > 30) {
    db.emailDispatches = db.emailDispatches.slice(0, 30);
  }
  saveDatabase(db);
}

/**
 * Adds a pending HITL approval while automatically superseding stale duplicate PENDING
 * drafts for the same supplier or same action category so the approval queue stays clean.
 */
export function addPendingApproval(
  approval: Omit<PendingApproval, "id" | "createdAt" | "status">
): PendingApproval {
  const db = getDatabase();

  db.pendingApprovals = db.pendingApprovals.filter((existing) => {
    if (existing.status !== "PENDING") return true;
    if (
      approval.payload.kind === "CREATE_AND_SEND_PO" &&
      existing.payload.kind === "CREATE_AND_SEND_PO" &&
      existing.payload.supplierId === approval.payload.supplierId
    ) {
      return false; // Replace old pending draft for the same supplier
    }
    if (
      approval.payload.kind === "APPLY_DEADSTOCK_DISCOUNT" &&
      existing.payload.kind === "APPLY_DEADSTOCK_DISCOUNT"
    ) {
      return false;
    }
    if (
      approval.payload.kind === "SEND_LOW_STOCK_EMAIL" &&
      existing.payload.kind === "SEND_LOW_STOCK_EMAIL"
    ) {
      return false;
    }
    return true;
  });

  const created: PendingApproval = {
    ...approval,
    id: `APR-${Date.now().toString().slice(-5)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
    createdAt: new Date().toISOString(),
    status: "PENDING",
  };
  db.pendingApprovals.unshift(created);
  db.auditLogs.unshift({
    id: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
    timestamp: created.createdAt,
    actor: "SYSTEM_GUARDRAIL",
    actorLabel: "HITL Approval Gate",
    eventType: "ACTION_HELD_FOR_APPROVAL",
    summary: `Aksi kritis agen ditahan: ${created.title}`,
    details: `Alasan Guardrail: ${created.guardrailsTriggered.join(" | ")}`,
    badge: "GUARDED",
  });
  saveDatabase(db);
  return created;
}

export async function clearPendingApprovals(): Promise<KasStokDatabase> {
  await loadDatabase();
  const db = getDatabase();
  db.pendingApprovals = db.pendingApprovals.filter((a) => a.status !== "PENDING");
  saveDatabase(db);
  await flushDatabaseToCloud();
  return db;
}

export function recalculateAllProductStatuses(db: KasStokDatabase): void {
  db.products = db.products.map((p) => ({
    ...p,
    status: computeStockStatus(p),
  }));
}

export async function createProductInStore(input: {
  sku: string;
  name: string;
  category: string;
  currentStock: number;
  reorderPoint: number;
  optimalStock: number;
  dailySalesVelocity: number;
  costPriceRp: number;
  sellingPriceRp: number;
  unit: string;
  supplierId?: string;
}): Promise<{ product: Product; db: KasStokDatabase }> {
  await loadDatabase();
  const db = getDatabase();
  const normalizedSku = input.sku.trim().toUpperCase();
  const duplicateSku = db.products.find(
    (p) => p.sku.trim().toUpperCase() === normalizedSku
  );
  if (duplicateSku) {
    throw new Error(
      `Kode SKU "${normalizedSku}" sudah terdaftar di gudang (${duplicateSku.name}). Gunakan kode SKU yang unik.`
    );
  }

  const nextNum = String(db.products.length + 1).padStart(3, "0");
  const id = `PRD-${nextNum}-${Math.random().toString(36).slice(2, 4).toUpperCase()}`;

  const raw = {
    id,
    sku: normalizedSku,
    name: input.name.trim(),
    category: input.category.trim() || "Produk UMKM",
    currentStock: Math.max(0, Math.round(input.currentStock)),
    reorderPoint: Math.max(1, Math.round(input.reorderPoint)),
    optimalStock: Math.max(
      Math.round(input.reorderPoint) + 5,
      Math.round(input.optimalStock)
    ),
    dailySalesVelocity: Math.max(0, Number(input.dailySalesVelocity || 1)),
    daysSinceLastSale: 0,
    costPriceRp: Math.max(1000, Math.round(input.costPriceRp)),
    sellingPriceRp: Math.max(1000, Math.round(input.sellingPriceRp)),
    activeDiscountPercent: 0,
    unit: input.unit.trim() || "pcs",
  };

  const created: Product = {
    ...raw,
    status: computeStockStatus(raw),
  };

  db.products.unshift(created);

  // Link offer to chosen supplier (or default first supplier) so Agent can quote PO for new product immediately
  const targetSupplier =
    db.suppliers.find((s) => s.id === input.supplierId) ?? db.suppliers[0];
  if (targetSupplier) {
    targetSupplier.offers.push({
      productId: created.id,
      wholesalePriceRp: Math.round(created.costPriceRp * 0.96),
      moq: 10,
    });
  }

  appendAuditLog({
    actor: "HUMAN_OWNER",
    actorLabel: db.store.ownerName,
    eventType: "PRODUCT_ADDED",
    summary: `Menambahkan barang baru ke gudang: ${created.name} (${created.sku})`,
    details: `Stok awal: ${created.currentStock} ${created.unit} | Min ROP: ${created.reorderPoint} | Status: ${created.status}`,
    badge: created.status === "CRITICAL_LOW" ? "GUARDED" : "SAFE",
  });

  saveDatabase(db);
  await flushDatabaseToCloud();
  return { product: created, db };
}

export async function updateProductStockOrRecordSale(input: {
  productId: string;
  mode: "RECORD_SALE" | "SET_STOCK" | "RESTOCK_MANUAL";
  quantity: number;
  channel?: string;
}): Promise<{
  product: Product;
  droppedIntoLowStock: boolean;
  saleRevenueRp: number;
  db: KasStokDatabase;
}> {
  await loadDatabase();
  const db = getDatabase();
  const prod = db.products.find((p) => p.id === input.productId);
  if (!prod) {
    throw new Error("Produk tidak ditemukan di gudang.");
  }

  const prevStock = prod.currentStock;
  const qty = Math.max(0, Math.round(input.quantity));
  let saleRevenueRp = 0;

  if (input.mode === "RECORD_SALE") {
    const sold = Math.min(prod.currentStock, qty);
    if (sold <= 0) {
      throw new Error("Stok produk sudah habis (0).");
    }
    prod.currentStock -= sold;
    prod.daysSinceLastSale = 0;
    const effectivePrice = Math.round(
      prod.sellingPriceRp * (1 - prod.activeDiscountPercent / 100)
    );
    saleRevenueRp = sold * effectivePrice;
    db.store.cashBalanceRp += saleRevenueRp;

    const nowIso = new Date().toISOString();
    const nextOrderNum = db.customerOrders.length + 1;
    const customerIdx = nextOrderNum;
    const orderCode = `ORD-MAN-${String(nextOrderNum).padStart(4, "0")}`;
    const newOrder: CustomerOrder = {
      id: `ORD-${Date.now().toString().slice(-5)}`,
      orderNumber: orderCode,
      createdAt: nowIso,
      customerCode: `CUST-${String(customerIdx).padStart(3, "0")}`,
      customerLabel: `Pembeli Sintetis #${String(customerIdx).padStart(3, "0")}`,
      channel: (input.channel || "Toko Online").replace(" Mall UMKM", ""),
      productId: prod.id,
      sku: prod.sku,
      productName: prod.name,
      quantity: sold,
      unitPriceRp: effectivePrice,
      totalAmountRp: saleRevenueRp,
      profitRp: Math.max(0, (effectivePrice - prod.costPriceRp) * sold),
      status: "SELESAI",
    };
    db.customerOrders.unshift(newOrder);

    db.transactions.unshift({
      id: `TRX-${Date.now().toString().slice(-5)}`,
      timestamp: nowIso,
      type: "IN",
      category: `Penjualan (${input.channel || "Toko Online"})`,
      amountRp: saleRevenueRp,
      description: `Penjualan ${sold} ${prod.unit} ${prod.name} (${orderCode})`,
      referenceId: prod.sku,
    });
  } else if (input.mode === "RESTOCK_MANUAL") {
    prod.currentStock += qty;
  } else {
    prod.currentStock = qty;
  }

  prod.status = computeStockStatus(prod);
  const droppedIntoLowStock =
    prod.status === "CRITICAL_LOW" || prod.status === "LOW";

  appendAuditLog({
    actor: "HUMAN_OWNER",
    actorLabel: db.store.ownerName,
    eventType:
      input.mode === "RECORD_SALE" ? "MANUAL_SALE_RECORDED" : "STOCK_UPDATED",
    summary:
      input.mode === "RECORD_SALE"
        ? `Mencatat penjualan ${prevStock - prod.currentStock} ${prod.unit} ${prod.name} (+Rp${saleRevenueRp.toLocaleString("id-ID")})`
        : `Memperbarui stok ${prod.name}: ${prevStock} -> ${prod.currentStock} ${prod.unit}`,
    details: droppedIntoLowStock
      ? `PERINGATAN: Stok kini ${prod.currentStock} ${prod.unit} (<= batas min ${prod.reorderPoint}). Siap ditangani Agen AI.`
      : `Status stok: ${prod.status}`,
    badge: droppedIntoLowStock ? "GUARDED" : "SAFE",
  });

  saveDatabase(db);
  await flushDatabaseToCloud();
  return { product: prod, droppedIntoLowStock, saleRevenueRp, db };
}

export async function updateProductDetailsInStore(input: {
  productId: string;
  name?: string;
  category?: string;
  reorderPoint?: number;
  optimalStock?: number;
  dailySalesVelocity?: number;
  costPriceRp?: number;
  sellingPriceRp?: number;
  unit?: string;
}): Promise<{ product: Product; db: KasStokDatabase }> {
  await loadDatabase();
  const db = getDatabase();
  const prod = db.products.find((p) => p.id === input.productId);
  if (!prod) {
    throw new Error("Produk tidak ditemukan di gudang.");
  }

  if (input.name?.trim()) prod.name = input.name.trim();
  if (input.category?.trim()) prod.category = input.category.trim();
  if (typeof input.reorderPoint === "number" && !Number.isNaN(input.reorderPoint)) {
    prod.reorderPoint = Math.max(1, Math.round(input.reorderPoint));
  }
  if (typeof input.optimalStock === "number" && !Number.isNaN(input.optimalStock)) {
    prod.optimalStock = Math.max(prod.reorderPoint + 5, Math.round(input.optimalStock));
  }
  if (typeof input.dailySalesVelocity === "number" && !Number.isNaN(input.dailySalesVelocity)) {
    prod.dailySalesVelocity = Math.max(0, Number(input.dailySalesVelocity));
  }
  if (typeof input.costPriceRp === "number" && !Number.isNaN(input.costPriceRp)) {
    prod.costPriceRp = Math.max(1000, Math.round(input.costPriceRp));
  }
  if (typeof input.sellingPriceRp === "number" && !Number.isNaN(input.sellingPriceRp)) {
    prod.sellingPriceRp = Math.max(1000, Math.round(input.sellingPriceRp));
  }
  if (input.unit?.trim()) prod.unit = input.unit.trim();

  prod.status = computeStockStatus(prod);

  appendAuditLog({
    actor: "HUMAN_OWNER",
    actorLabel: db.store.ownerName,
    eventType: "PRODUCT_EDITED",
    summary: `Memperbarui detail SKU ${prod.sku} (${prod.name})`,
    details: `HPP: Rp${prod.costPriceRp.toLocaleString("id-ID")} | Harga Jual: Rp${prod.sellingPriceRp.toLocaleString("id-ID")} | Min ROP: ${prod.reorderPoint} ${prod.unit}`,
    badge: "SAFE",
  });

  saveDatabase(db);
  await flushDatabaseToCloud();
  return { product: prod, db };
}

export async function deleteProductFromStore(
  productId: string
): Promise<KasStokDatabase> {
  await loadDatabase();
  const db = getDatabase();
  const target = db.products.find((p) => p.id === productId);
  if (!target) throw new Error("Produk tidak ditemukan.");
  db.products = db.products.filter((p) => p.id !== productId);
  db.suppliers = db.suppliers.map((sup) => ({
    ...sup,
    offers: sup.offers.filter((offer) => offer.productId !== productId),
  }));
  appendAuditLog({
    actor: "HUMAN_OWNER",
    actorLabel: db.store.ownerName,
    eventType: "PRODUCT_DELETED",
    summary: `Menghapus produk dari katalog gudang: ${target.name} (${target.sku})`,
    details: "Data produk dihapus oleh pemilik toko.",
    badge: "SAFE",
  });
  saveDatabase(db);
  await flushDatabaseToCloud();
  return db;
}

export async function createSupplierInStore(input: {
  name: string;
  city: string;
  email: string;
  leadTimeDays: number;
  paymentTerms: string;
  productIds?: string[];
}): Promise<{ supplier: Supplier; db: KasStokDatabase }> {
  await loadDatabase();
  const db = getDatabase();
  const id = `SUP-${input.city.slice(0, 3).toUpperCase()}-${String(
    db.suppliers.length + 1
  ).padStart(2, "0")}`;

  const selectedIds =
    input.productIds && input.productIds.length > 0
      ? input.productIds
      : db.products.slice(0, 4).map((p) => p.id);

  const offers = selectedIds
    .map((pid) => {
      const prod = db.products.find((p) => p.id === pid);
      if (!prod) return null;
      return {
        productId: prod.id,
        wholesalePriceRp: Math.round(prod.costPriceRp * 0.95),
        moq: 10,
      };
    })
    .filter((o): o is { productId: string; wholesalePriceRp: number; moq: number } =>
      Boolean(o)
    );

  const supplier: Supplier = {
    id,
    name: input.name.trim(),
    city: input.city.trim() || "Indonesia",
    rating: 4.8,
    leadTimeDays: Math.max(1, Math.round(input.leadTimeDays || 2)),
    email: input.email.trim(),
    paymentTerms: input.paymentTerms.trim() || "Transfer Lunas",
    reliabilityScore: 94,
    offers,
  };

  db.suppliers.unshift(supplier);
  appendAuditLog({
    actor: "HUMAN_OWNER",
    actorLabel: db.store.ownerName,
    eventType: "SUPPLIER_ADDED",
    summary: `Menambahkan pemasok B2B baru: ${supplier.name} (${supplier.city})`,
    details: `Email PO: ${supplier.email} | Lead time: ${supplier.leadTimeDays} hari | Katalog: ${offers.length} SKU`,
    badge: "SAFE",
  });

  saveDatabase(db);
  await flushDatabaseToCloud();
  return { supplier, db };
}

export async function updateSupplierInStore(input: {
  supplierId: string;
  name?: string;
  city?: string;
  email?: string;
  leadTimeDays?: number;
  paymentTerms?: string;
}): Promise<{ supplier: Supplier; db: KasStokDatabase }> {
  await loadDatabase();
  const db = getDatabase();
  const sup = db.suppliers.find((s) => s.id === input.supplierId);
  if (!sup) {
    throw new Error("Mitra pemasok tidak ditemukan.");
  }

  if (input.name?.trim()) sup.name = input.name.trim();
  if (input.city?.trim()) sup.city = input.city.trim();
  if (input.email?.trim()) {
    if (!input.email.includes("@")) {
      throw new Error("Alamat email pemasok tidak valid.");
    }
    sup.email = input.email.trim();
  }
  if (typeof input.leadTimeDays === "number" && !Number.isNaN(input.leadTimeDays)) {
    sup.leadTimeDays = Math.min(30, Math.max(1, Math.round(input.leadTimeDays)));
  }
  if (input.paymentTerms?.trim()) sup.paymentTerms = input.paymentTerms.trim();

  appendAuditLog({
    actor: "HUMAN_OWNER",
    actorLabel: db.store.ownerName,
    eventType: "SUPPLIER_EDITED",
    summary: `Memperbarui data pemasok B2B: ${sup.name} (${sup.city})`,
    details: `Email PO: ${sup.email} | Lead time: ${sup.leadTimeDays} hari | Syarat: ${sup.paymentTerms}`,
    badge: "SAFE",
  });

  saveDatabase(db);
  await flushDatabaseToCloud();
  return { supplier: sup, db };
}

export async function deleteSupplierFromStore(
  supplierId: string
): Promise<KasStokDatabase> {
  await loadDatabase();
  const db = getDatabase();
  if (db.suppliers.length <= 1) {
    throw new Error("Minimal harus ada 1 mitra pemasok aktif di sistem.");
  }
  const target = db.suppliers.find((s) => s.id === supplierId);
  if (!target) {
    throw new Error("Mitra pemasok tidak ditemukan.");
  }
  db.suppliers = db.suppliers.filter((s) => s.id !== supplierId);
  appendAuditLog({
    actor: "HUMAN_OWNER",
    actorLabel: db.store.ownerName,
    eventType: "SUPPLIER_DELETED",
    summary: `Menghapus mitra pemasok B2B: ${target.name}`,
    details: `Email: ${target.email} dihapus oleh pemilik toko.`,
    badge: "SAFE",
  });
  saveDatabase(db);
  await flushDatabaseToCloud();
  return db;
}

export async function recordManualCashTransaction(input: {
  type: "IN" | "OUT";
  category: string;
  amountRp: number;
  description: string;
}): Promise<{ transaction: CashTransaction; db: KasStokDatabase }> {
  await loadDatabase();
  const db = getDatabase();
  const amount = Math.max(1000, Math.round(input.amountRp));
  if (input.type === "OUT" && amount > db.store.cashBalanceRp) {
    throw new Error("Nominal kas keluar melebihi saldo kas aktif saat ini.");
  }

  const trx: CashTransaction = {
    id: `TRX-${Date.now().toString().slice(-5)}`,
    timestamp: new Date().toISOString(),
    type: input.type,
    category: input.category.trim() || "Operasional Toko",
    amountRp: amount,
    description: input.description.trim() || "Pencatatan kas manual",
  };

  db.store.cashBalanceRp =
    input.type === "IN"
      ? db.store.cashBalanceRp + amount
      : db.store.cashBalanceRp - amount;

  db.transactions.unshift(trx);
  appendAuditLog({
    actor: "HUMAN_OWNER",
    actorLabel: db.store.ownerName,
    eventType: input.type === "IN" ? "CASH_IN_RECORDED" : "CASH_OUT_RECORDED",
    summary: `${input.type === "IN" ? "Kas Masuk" : "Kas Keluar"}: Rp${amount.toLocaleString("id-ID")} (${trx.category})`,
    details: `${trx.description} | Saldo kas terbaru: Rp${db.store.cashBalanceRp.toLocaleString("id-ID")}`,
    badge: "SAFE",
  });

  saveDatabase(db);
  await flushDatabaseToCloud();
  return { transaction: trx, db };
}

export function finalizePurchaseOrderExecution(params: {
  approval: PendingApproval;
  finalItems: PurchaseOrderItem[];
  finalNotes: string;
  finalSupplierEmail: string;
  emailDelivered: boolean;
  emailMode: "LIVE_RESEND_API" | "SIMULATED_EMAIL";
  emailMessageText: string;
  wasEdited: boolean;
}): PurchaseOrder {
  const db = getDatabase();
  if (params.approval.payload.kind !== "CREATE_AND_SEND_PO") {
    throw new Error("Invalid approval payload for PO execution");
  }

  const totalAmountRp = params.finalItems.reduce(
    (acc, item) => acc + item.subtotalRp,
    0
  );
  if (totalAmountRp > db.store.cashBalanceRp) {
    throw new Error(
      `Saldo kas aktif toko (Rp${db.store.cashBalanceRp.toLocaleString("id-ID")}) tidak mencukupi untuk total PO Rp${totalAmountRp.toLocaleString("id-ID")}. Kurangi kuantitas item atau tolak PO.`
    );
  }

  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const seq = String(db.purchaseOrders.length + 1).padStart(3, "0");
  const poNumber = `PO-${datePart}-${seq}`;

  const po: PurchaseOrder = {
    id: `PO-${Date.now().toString().slice(-6)}`,
    poNumber,
    createdAt: params.approval.createdAt,
    approvedAt: new Date().toISOString(),
    approvedBy: `${db.store.ownerName} (${params.wasEdited ? "Diedit & Disetujui" : "Disetujui"})`,
    supplierId: params.approval.payload.supplierId,
    supplierName: params.approval.payload.supplierName,
    supplierCity: params.approval.payload.supplierCity,
    supplierEmail: params.finalSupplierEmail,
    leadTimeDays: params.approval.payload.leadTimeDays,
    items: params.finalItems,
    totalAmountRp,
    status: "APPROVED_SENT",
    emailDelivered: params.emailDelivered,
    emailMode: params.emailMode,
    emailMessageText: params.emailMessageText,
    notes: params.finalNotes,
  };

  db.store.cashBalanceRp = Math.max(0, db.store.cashBalanceRp - totalAmountRp);
  db.store.reservedCashRp += totalAmountRp;

  db.transactions.unshift({
    id: `TRX-${Date.now().toString().slice(-5)}`,
    timestamp: po.approvedAt,
    type: "OUT",
    category: "Pengadaan Stok (PO Disetujui)",
    amountRp: totalAmountRp,
    description: `Pembayaran ${po.poNumber} ke ${po.supplierName} (${params.finalItems.length} SKU)`,
    referenceId: po.poNumber,
  });

  for (const item of params.finalItems) {
    const product = db.products.find((p) => p.id === item.productId);
    if (product) {
      product.currentStock += item.quantity;
    }
  }
  recalculateAllProductStatuses(db);

  db.purchaseOrders.unshift(po);
  saveDatabase(db);
  return po;
}
