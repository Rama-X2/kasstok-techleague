import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import {
  AuditLogEntry,
  CashTransaction,
  CustomerOrder,
  EmailDispatchRecord,
  EmailDispatchStatus,
  GeneratedReport,
  GuardrailPolicy,
  KasStokDatabase,
  PendingApproval,
  Product,
  PurchaseOrder,
  RuntimeInfo,
  StockHealthStatus,
  StorageMode,
  Supplier,
} from "@/types/kasstok";
import {
  computeStockStatus,
  createDefaultSyntheticOrders,
  createInitialSeedDatabase,
} from "./seed-data";
import {
  assertSyntheticDemoEmail,
  BusinessRuleError,
  isValidSyntheticDemoEmail,
  makeUniqueId,
  RateLimitError,
  StoreConflictError,
  StoreUnavailableError,
  ValidationError,
} from "@/lib/validation";
import {
  computeCashPolicy,
  computeUnitEconomics,
  validateActivePromoForProduct,
} from "@/lib/agent/policy";

const SESSION_TTL_DAYS = 14;
const LAZY_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;

export interface SessionSnapshot {
  sessionId: string;
  version: number;
  db: KasStokDatabase;
}

export interface CloudStorageAdapter {
  selectRow(
    id: string
  ): Promise<{ state_json: KasStokDatabase; version: number } | null>;
  insertInitialRow(
    id: string,
    state: KasStokDatabase,
    version: number,
    expiresAtIso: string
  ): Promise<{ inserted: boolean }>;
  conditionalUpdateRow(
    id: string,
    expectedVersion: number,
    nextVersion: number,
    state: KasStokDatabase,
    expiresAtIso: string
  ): Promise<{ updated: boolean }>;
  cleanupExpiredRows?(nowIso: string): Promise<void>;
}

let customCloudAdapterForTests: CloudStorageAdapter | null = null;
let lastLazyCleanupMs = 0;

// Per-session write mutex for local JSON store serialization
const localSessionLocks = new Map<string, Promise<unknown>>();

// Simple global in-process sliding window rate limiter (complementing per-session limits)
const globalRateWindows: { agent: number[]; email: number[] } = {
  agent: [],
  email: [],
};

export function setCloudAdapterForTests(
  adapter: CloudStorageAdapter | null
): void {
  customCloudAdapterForTests = adapter;
}

export function resetRateLimitBucketsForTests(): void {
  globalRateWindows.agent = [];
  globalRateWindows.email = [];
}

function getSupabaseServerClient(): SupabaseClient | null {
  if (process.env.KASSTOK_DISABLE_CLOUD === "1") return null;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  // Server-only key: NEVER fall back to NEXT_PUBLIC_SUPABASE_ANON_KEY for writes
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function isSupabaseConfigured(): boolean {
  if (customCloudAdapterForTests) return true;
  if (process.env.KASSTOK_DISABLE_CLOUD === "1") return false;
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  );
}

export function resolveStorageMode(): StorageMode {
  if (isSupabaseConfigured()) return "SUPABASE_CLOUD";
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return "VERCEL_EPHEMERAL_TMP";
  }
  return "LOCAL_JSON";
}

export function getStorageModeLabel(mode: StorageMode): string {
  switch (mode) {
    case "SUPABASE_CLOUD":
      return "Supabase Cloud (RLS + Version CAS)";
    case "VERCEL_EPHEMERAL_TMP":
      return "Demo Sementara Serverless (/tmp non-persisten)";
    case "LOCAL_JSON":
      return "Demo Lokal JSON (Per-Sesi)";
  }
}

function getCloudAdapter(): CloudStorageAdapter | null {
  if (customCloudAdapterForTests) return customCloudAdapterForTests;
  const supabase = getSupabaseServerClient();
  if (!supabase) return null;

  return {
    async selectRow(id) {
      const { data, error } = await supabase
        .from("kasstok_app_state")
        .select("state_json, version")
        .eq("id", id)
        .maybeSingle();

      if (error) {
        throw new StoreUnavailableError(
          "Penyimpanan cloud sedang tidak dapat diakses. Silakan klik Coba lagi.",
          { storageMode: "SUPABASE_CLOUD" }
        );
      }
      if (!data || !data.state_json) return null;
      return {
        state_json: data.state_json as KasStokDatabase,
        version: Number(data.version ?? 0),
      };
    },
    async insertInitialRow(id, state, version, expiresAtIso) {
      const { error } = await supabase.from("kasstok_app_state").insert({
        id,
        state_json: state,
        version,
        updated_at: new Date().toISOString(),
        expires_at: expiresAtIso,
      });

      if (!error) {
        return { inserted: true };
      }
      // Unique violation (23505) means a concurrent request initialized this session first
      if (error.code === "23505") {
        return { inserted: false };
      }
      throw new StoreUnavailableError(
        "Gagal menginisialisasi sesi pada penyimpanan cloud. Pastikan migrasi kolom version telah diterapkan.",
        { storageMode: "SUPABASE_CLOUD" }
      );
    },
    async conditionalUpdateRow(
      id,
      expectedVersion,
      nextVersion,
      state,
      expiresAtIso
    ) {
      const { data, error } = await supabase
        .from("kasstok_app_state")
        .update({
          state_json: state,
          version: nextVersion,
          updated_at: new Date().toISOString(),
          expires_at: expiresAtIso,
        })
        .eq("id", id)
        .eq("version", expectedVersion)
        .select("version");

      if (error) {
        throw new StoreUnavailableError(
          "Gagal menyimpan perubahan ke penyimpanan cloud. Data tidak diubah secara parsial; silakan klik Coba lagi.",
          { storageMode: "SUPABASE_CLOUD" }
        );
      }
      const updatedCount = Array.isArray(data) ? data.length : 0;
      return { updated: updatedCount === 1 };
    },
    async cleanupExpiredRows(nowIso) {
      await supabase
        .from("kasstok_app_state")
        .delete()
        .like("id", "ses_%")
        .lt("expires_at", nowIso);
    },
  };
}

function resolveSessionsDir(): string {
  if (process.env.KASSTOK_TEST_DATA_DIR?.trim()) {
    const dir = path.join(process.env.KASSTOK_TEST_DATA_DIR.trim(), "sessions");
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  }
  const isServerless = Boolean(
    process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
  );
  const baseDir = isServerless
    ? path.join(os.tmpdir(), "kasstok-ai-data", "sessions")
    : path.join(process.cwd(), ".data", "sessions");

  if (!fs.existsSync(baseDir)) {
    fs.mkdirSync(baseDir, { recursive: true });
  }
  return baseDir;
}

function safeSessionFilePath(sessionId: string): string {
  const clean = sessionId.trim();
  if (!/^[a-zA-Z0-9_-]{6,64}$/.test(clean)) {
    throw new ValidationError("Identitas sesi tidak valid.");
  }
  return path.join(resolveSessionsDir(), `${clean}.json`);
}

interface LocalSessionEnvelope {
  sessionId: string;
  version: number;
  updatedAt: string;
  expiresAt: string;
  state: KasStokDatabase;
}

function computeExpiryIso(): string {
  return new Date(
    Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();
}

function atomicWriteJson(filePath: string, data: LocalSessionEnvelope): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.tmp.${process.pid}.${makeUniqueId("W")}`;
  const serialized = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmpPath, serialized, "utf-8");

  let lastErr: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmpPath, filePath);
      return;
    } catch (err) {
      lastErr = err;
      // Brief synchronous retry for transient Windows rename lock
      const waitUntil = Date.now() + 15 * (attempt + 1);
      while (Date.now() < waitUntil) {
        // spin wait
      }
    }
  }
  try {
    fs.unlinkSync(tmpPath);
  } catch {
    // ignore
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error("Gagal menulis berkas sesi secara atomik.");
}

function maybeCleanupExpiredLocalFiles(): void {
  const now = Date.now();
  if (now - lastLazyCleanupMs < LAZY_CLEANUP_INTERVAL_MS) return;
  lastLazyCleanupMs = now;
  try {
    const dir = resolveSessionsDir();
    const files = fs.readdirSync(dir);
    for (const file of files) {
      if (!file.startsWith("ses_") || !file.endsWith(".json")) continue;
      const fullPath = path.join(dir, file);
      try {
        const stat = fs.statSync(fullPath);
        if (now - stat.mtimeMs > SESSION_TTL_DAYS * 24 * 60 * 60 * 1000) {
          fs.unlinkSync(fullPath);
        }
      } catch {
        // ignore individual file errors
      }
    }
  } catch {
    // ignore cleanup failures
  }
}

async function withLocalSessionLock<T>(
  sessionId: string,
  fn: () => Promise<T>
): Promise<T> {
  const prev = localSessionLocks.get(sessionId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => gate);
  localSessionLocks.set(sessionId, chained);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (localSessionLocks.get(sessionId) === chained) {
      localSessionLocks.delete(sessionId);
    }
  }
}

function inferLegacyDispatchStatus(record: {
  dispatchStatus?: EmailDispatchStatus;
  mode?: string;
  delivered?: boolean;
}): EmailDispatchStatus {
  if (record.dispatchStatus) return record.dispatchStatus;
  if (record.mode === "SIMULATED_EMAIL") return "SIMULATED";
  if (record.delivered) return "ACCEPTED";
  return "FAILED";
}

export function normalizeDatabase(
  rawInput: KasStokDatabase,
  versionOverride?: number
): KasStokDatabase {
  const raw = structuredClone(rawInput);
  const defaultEmail = "owner.demo@demo.kasstok.id";
  const serverSandboxEmail = process.env.RESEND_TEST_TO_EMAIL?.trim().toLowerCase();

  const scrubEmail = (email?: string, fallback = defaultEmail): string => {
    const clean = (email || "").trim().toLowerCase();
    if (!clean) return fallback;
    if (serverSandboxEmail && clean === serverSandboxEmail) {
      return fallback;
    }
    if (!isValidSyntheticDemoEmail(clean)) {
      return fallback;
    }
    return clean;
  };

  const scrubText = (text?: string): string => {
    if (!text) return "";
    if (serverSandboxEmail && text.toLowerCase().includes(serverSandboxEmail)) {
      return text.replace(
        new RegExp(
          serverSandboxEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
          "gi"
        ),
        defaultEmail
      );
    }
    return text;
  };

  raw.version = versionOverride ?? raw.version ?? 1;
  raw.sessionGeneration = raw.sessionGeneration ?? 1;
  raw.meta = {
    storageMode: resolveStorageMode(),
    lastResetAt: raw.meta?.lastResetAt,
    processedOperations: raw.meta?.processedOperations ?? {},
    rateLimits: {
      agentTimestamps: raw.meta?.rateLimits?.agentTimestamps ?? [],
      emailTimestamps: raw.meta?.rateLimits?.emailTimestamps ?? [],
    },
  };

  if (!raw.store.ownerName || raw.store.ownerName === "Ibu Sari Rahmawati") {
    raw.store.ownerName = "Pemilik Toko (Demo)";
  }
  raw.store.ownerEmail = scrubEmail(raw.store.ownerEmail, defaultEmail);
  raw.guardrails.alertRecipientEmail = scrubEmail(
    raw.guardrails.alertRecipientEmail,
    defaultEmail
  );
  // Mandatory HITL for external emails in demo mode
  raw.guardrails.requireApprovalForExternalWebhook = true;

  if (!Array.isArray(raw.emailDispatches)) raw.emailDispatches = [];
  if (!Array.isArray(raw.customerOrders) || raw.customerOrders.length === 0) {
    raw.customerOrders = createDefaultSyntheticOrders();
  }
  if (!Array.isArray(raw.generatedReports)) raw.generatedReports = [];
  if (!Array.isArray(raw.pendingApprovals)) raw.pendingApprovals = [];
  if (!raw.procurementPlans || typeof raw.procurementPlans !== "object") {
    raw.procurementPlans = {};
  }
  if (!Array.isArray(raw.purchaseOrders)) raw.purchaseOrders = [];
  if (!Array.isArray(raw.transactions)) raw.transactions = [];
  if (!Array.isArray(raw.auditLogs)) raw.auditLogs = [];
  if (!Array.isArray(raw.agentRuns)) raw.agentRuns = [];

  raw.emailDispatches = raw.emailDispatches.map((d) => ({
    ...d,
    to: scrubEmail(d.to, defaultEmail),
    dispatchStatus: inferLegacyDispatchStatus(d),
    dispatchId: d.dispatchId ?? d.id,
    errorDetail: d.errorDetail ? scrubText(d.errorDetail) : undefined,
  }));

  raw.suppliers = raw.suppliers.map((s) => ({
    ...s,
    email: scrubEmail(
      s.email,
      `order.${s.id.toLowerCase().replace(/[^a-z0-9]/g, "")}@demo.kasstok.id`
    ),
  }));

  raw.purchaseOrders = raw.purchaseOrders.map((po) => {
    const dispatchStatus = inferLegacyDispatchStatus({
      dispatchStatus: po.dispatchStatus,
      mode: po.emailMode,
      delivered: po.emailDelivered,
    });
    return {
      ...po,
      approvedBy: po.approvedBy?.includes("Ibu Sari Rahmawati")
        ? "Pemilik Toko (Demo - HITL)"
        : po.approvedBy,
      supplierEmail: scrubEmail(po.supplierEmail, "supplier@demo.kasstok.id"),
      dispatchStatus,
      stockReceiptNote:
        po.stockReceiptNote ??
        "Pembelian dan penerimaan disimulasikan saat disetujui",
      emailDelivered: po.emailDelivered ?? false,
      emailMode: po.emailMode ?? "SIMULATED_EMAIL",
    };
  });

  raw.pendingApprovals = raw.pendingApprovals.map((a) => ({
    ...a,
    draftVersion: a.draftVersion ?? 1,
  }));

  raw.auditLogs = raw.auditLogs.map((log) => ({
    ...log,
    actorLabel:
      log.actorLabel === "Ibu Sari Rahmawati"
        ? "Pemilik Toko (Demo)"
        : log.actorLabel,
    summary: scrubText(log.summary),
    details: scrubText(log.details),
  }));

  return raw;
}

/**
 * Produces a client-safe projection of the session database:
 * strips provider interaction IDs, internal idempotency/rate tables, and raw internal error traces.
 */
export function sanitizeDatabaseForClient(db: KasStokDatabase): KasStokDatabase {
  const clean = normalizeDatabase(db, db.version);
  clean.agentRuns = clean.agentRuns.map((run) => {
    const { interactionId: _omitInteractionId, ...rest } = run;
    void _omitInteractionId;
    return rest;
  });
  clean.meta = {
    storageMode: resolveStorageMode(),
    lastResetAt: clean.meta?.lastResetAt,
  };
  return clean;
}

export function buildRuntimeInfo(snapshot: SessionSnapshot): RuntimeInfo {
  const geminiConfigured = Boolean(
    (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim()
  );
  const resendKey = Boolean(process.env.RESEND_API_KEY?.trim());
  const resendTarget = Boolean(process.env.RESEND_TEST_TO_EMAIL?.trim());
  const resendConfigured = resendKey && resendTarget;

  const configuredModel = (
    process.env.GEMINI_MODEL || "gemini-3.5-flash-lite"
  ).trim();
  const activeGeminiModel =
    process.env.VERCEL && configuredModel === "gemini-helium"
      ? "gemini-3.5-flash-lite"
      : configuredModel;

  const storageMode = resolveStorageMode();
  return {
    geminiConfigured,
    geminiModel: activeGeminiModel,
    resendConfigured,
    resendDeliveryMode: resendConfigured
      ? "LIVE_SANDBOX_SERVER_TARGET"
      : "SIMULATED_ONLY",
    supabaseConfigured: isSupabaseConfigured(),
    storageMode,
    storageLabel: getStorageModeLabel(storageMode),
    version: snapshot.version,
    sessionGeneration: snapshot.db.sessionGeneration ?? 1,
  };
}

function createFreshSessionSeed(version = 1, generation = 1): KasStokDatabase {
  const seeded = createInitialSeedDatabase();
  seeded.version = version;
  seeded.sessionGeneration = generation;
  seeded.meta = {
    storageMode: resolveStorageMode(),
    processedOperations: {},
    rateLimits: {
      agentTimestamps: [],
      emailTimestamps: [],
    },
  };
  return normalizeDatabase(seeded, version);
}

/**
 * Loads an isolated private snapshot for a single session.
 * Never returns a shared mutable object across requests.
 */
export async function loadSessionSnapshot(
  sessionId: string
): Promise<SessionSnapshot> {
  const cloud = getCloudAdapter();
  if (cloud) {
    const existing = await cloud.selectRow(sessionId);
    if (existing) {
      return {
        sessionId,
        version: existing.version,
        db: normalizeDatabase(existing.state_json, existing.version),
      };
    }

    const seeded = createFreshSessionSeed(1, 1);
    const { inserted } = await cloud.insertInitialRow(
      sessionId,
      seeded,
      1,
      computeExpiryIso()
    );

    if (inserted) {
      // Opportunistic expired row cleanup without any external cron
      const now = Date.now();
      if (
        cloud.cleanupExpiredRows &&
        now - lastLazyCleanupMs >= LAZY_CLEANUP_INTERVAL_MS
      ) {
        lastLazyCleanupMs = now;
        void cloud
          .cleanupExpiredRows(new Date(now).toISOString())
          .catch(() => {});
      }
      return { sessionId, version: 1, db: structuredClone(seeded) };
    }

    // Concurrent request won the initial insert; re-read winner
    const winner = await cloud.selectRow(sessionId);
    if (!winner) {
      throw new StoreUnavailableError(
        "Gagal membaca sesi baru dari penyimpanan cloud. Silakan coba lagi."
      );
    }
    return {
      sessionId,
      version: winner.version,
      db: normalizeDatabase(winner.state_json, winner.version),
    };
  }

  // Local isolated per-session JSON file
  return withLocalSessionLock(sessionId, async () => {
    maybeCleanupExpiredLocalFiles();
    const filePath = safeSessionFilePath(sessionId);
    if (fs.existsSync(filePath)) {
      try {
        const raw = JSON.parse(
          fs.readFileSync(filePath, "utf-8")
        ) as LocalSessionEnvelope;
        const version = Number(raw.version ?? 1);
        return {
          sessionId,
          version,
          db: normalizeDatabase(raw.state, version),
        };
      } catch {
        throw new StoreUnavailableError(
          "Berkas sesi lokal rusak dan tidak dapat dibaca. Gunakan Reset Data Simulasi untuk memulihkan."
        );
      }
    }

    const seeded = createFreshSessionSeed(1, 1);
    atomicWriteJson(filePath, {
      sessionId,
      version: 1,
      updatedAt: new Date().toISOString(),
      expiresAt: computeExpiryIso(),
      state: seeded,
    });
    return { sessionId, version: 1, db: structuredClone(seeded) };
  });
}

/**
 * Executes a fast, pure mutation against a private copy of the session snapshot
 * and commits it with optimistic concurrency control (CAS on version).
 * NEVER hold external network calls (Gemini / Resend) inside mutate().
 */
export async function commitSessionMutation<T>(params: {
  sessionId: string;
  expectedVersion?: number;
  expectedGeneration?: number;
  retryOnConflict?: number;
  mutate: (
    draft: KasStokDatabase,
    currentVersion: number
  ) => T | { result: T; skipWrite?: boolean };
}): Promise<{ result: T; snapshot: SessionSnapshot; wrote: boolean }> {
  const maxRetries = Math.max(0, params.retryOnConflict ?? 0);

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const cloud = getCloudAdapter();

    if (cloud) {
      const current = await loadSessionSnapshot(params.sessionId);
      if (
        params.expectedVersion !== undefined &&
        current.version !== params.expectedVersion
      ) {
        throw new StoreConflictError(
          "STATE_VERSION_CONFLICT",
          "Data sesi telah berubah oleh operasi lain. Muat ulang data terbaru sebelum melanjutkan.",
          current.version
        );
      }
      if (
        params.expectedGeneration !== undefined &&
        (current.db.sessionGeneration ?? 1) !== params.expectedGeneration
      ) {
        throw new StoreConflictError(
          "SESSION_RESET_CONFLICT",
          "Sesi demo telah direset ke kondisi awal. Operasi lama dibatalkan agar tidak menimpa data baru.",
          current.version
        );
      }

      const draft = structuredClone(current.db);
      const outcome = params.mutate(draft, current.version);
      const isControlObj =
        typeof outcome === "object" &&
        outcome !== null &&
        "skipWrite" in outcome &&
        "result" in outcome;
      const result = isControlObj
        ? (outcome as { result: T; skipWrite?: boolean }).result
        : (outcome as T);
      const skipWrite = isControlObj
        ? Boolean((outcome as { result: T; skipWrite?: boolean }).skipWrite)
        : false;

      if (skipWrite) {
        return { result, snapshot: current, wrote: false };
      }

      const nextVersion = current.version + 1;
      draft.version = nextVersion;

      const { updated } = await cloud.conditionalUpdateRow(
        params.sessionId,
        current.version,
        nextVersion,
        draft,
        computeExpiryIso()
      );

      if (updated) {
        return {
          result,
          snapshot: {
            sessionId: params.sessionId,
            version: nextVersion,
            db: draft,
          },
          wrote: true,
        };
      }

      if (attempt < maxRetries && params.expectedVersion === undefined) {
        continue;
      }

      const latest = await loadSessionSnapshot(params.sessionId);
      throw new StoreConflictError(
        "STATE_VERSION_CONFLICT",
        "Terjadi benturan pembaruan bersamaan pada sesi ini. Muat ulang data terbaru untuk melihat status terkini.",
        latest.version
      );
    }

    // Local per-session serialized atomic CAS commit
    const localOutcome = await withLocalSessionLock(
      params.sessionId,
      async () => {
        const filePath = safeSessionFilePath(params.sessionId);
        let currentVersion = 1;
        let currentDb: KasStokDatabase;

        if (fs.existsSync(filePath)) {
          const env = JSON.parse(
            fs.readFileSync(filePath, "utf-8")
          ) as LocalSessionEnvelope;
          currentVersion = Number(env.version ?? 1);
          currentDb = normalizeDatabase(env.state, currentVersion);
        } else {
          currentDb = createFreshSessionSeed(1, 1);
          atomicWriteJson(filePath, {
            sessionId: params.sessionId,
            version: 1,
            updatedAt: new Date().toISOString(),
            expiresAt: computeExpiryIso(),
            state: currentDb,
          });
        }

        if (
          params.expectedVersion !== undefined &&
          currentVersion !== params.expectedVersion
        ) {
          throw new StoreConflictError(
            "STATE_VERSION_CONFLICT",
            "Data sesi telah berubah oleh operasi lain. Muat ulang data terbaru sebelum melanjutkan.",
            currentVersion
          );
        }
        if (
          params.expectedGeneration !== undefined &&
          (currentDb.sessionGeneration ?? 1) !== params.expectedGeneration
        ) {
          throw new StoreConflictError(
            "SESSION_RESET_CONFLICT",
            "Sesi demo telah direset ke kondisi awal. Operasi lama dibatalkan agar tidak menimpa data baru.",
            currentVersion
          );
        }

        const draft = structuredClone(currentDb);
        const outcome = params.mutate(draft, currentVersion);
        const isControlObj =
          typeof outcome === "object" &&
          outcome !== null &&
          "skipWrite" in outcome &&
          "result" in outcome;
        const result = isControlObj
          ? (outcome as { result: T; skipWrite?: boolean }).result
          : (outcome as T);
        const skipWrite = isControlObj
          ? Boolean((outcome as { result: T; skipWrite?: boolean }).skipWrite)
          : false;

        if (skipWrite) {
          return {
            result,
            snapshot: {
              sessionId: params.sessionId,
              version: currentVersion,
              db: currentDb,
            },
            wrote: false,
          };
        }

        const nextVersion = currentVersion + 1;
        draft.version = nextVersion;

        atomicWriteJson(filePath, {
          sessionId: params.sessionId,
          version: nextVersion,
          updatedAt: new Date().toISOString(),
          expiresAt: computeExpiryIso(),
          state: draft,
        });

        return {
          result,
          snapshot: {
            sessionId: params.sessionId,
            version: nextVersion,
            db: draft,
          },
          wrote: true,
        };
      }
    );

    return localOutcome;
  }

  throw new StoreConflictError(
    "STATE_VERSION_CONFLICT",
    "Gagal menyelesaikan pembaruan setelah percobaan ulang karena benturan data."
  );
}

/**
 * Enforces both per-session and process-wide sliding window rate limits
 * for agent execution and email dispatches without adding login friction.
 */
export async function enforceRateLimit(
  sessionId: string,
  bucket: "AGENT" | "EMAIL"
): Promise<void> {
  const windowMs = 60_000;
  const now = Date.now();
  const perSessionMax =
    bucket === "EMAIL"
      ? Number(process.env.KASSTOK_EMAIL_RATE_LIMIT_PER_MIN || 6)
      : Number(process.env.KASSTOK_AGENT_RATE_LIMIT_PER_MIN || 15);
  const globalMax =
    bucket === "EMAIL"
      ? Number(process.env.KASSTOK_EMAIL_GLOBAL_RATE_LIMIT_PER_MIN || 30)
      : Number(process.env.KASSTOK_AGENT_GLOBAL_RATE_LIMIT_PER_MIN || 90);

  const globalList =
    bucket === "EMAIL" ? globalRateWindows.email : globalRateWindows.agent;
  const recentGlobal = globalList.filter((t) => now - t < windowMs);
  if (recentGlobal.length >= globalMax) {
    throw new RateLimitError(
      bucket === "EMAIL"
        ? "Batas pengiriman surel global sementara tercapai. Coba kembali dalam 1 menit."
        : "Batas permintaan agen global sementara tercapai. Coba kembali sebentar lagi.",
      30
    );
  }

  await commitSessionMutation({
    sessionId,
    retryOnConflict: 2,
    mutate(draft) {
      if (!draft.meta) draft.meta = {};
      if (!draft.meta.rateLimits) {
        draft.meta.rateLimits = { agentTimestamps: [], emailTimestamps: [] };
      }
      const key = bucket === "EMAIL" ? "emailTimestamps" : "agentTimestamps";
      const recent = draft.meta.rateLimits[key].filter(
        (t) => now - t < windowMs
      );
      if (recent.length >= perSessionMax) {
        const oldest = recent[0] ?? now;
        const retryAfter = Math.max(
          5,
          Math.ceil((windowMs - (now - oldest)) / 1000)
        );
        throw new RateLimitError(
          bucket === "EMAIL"
            ? `Batas uji/pengiriman surel per sesi (${perSessionMax}x/menit) tercapai. Tunggu ${retryAfter} detik.`
            : `Batas eksekusi agen per sesi (${perSessionMax}x/menit) tercapai. Tunggu ${retryAfter} detik.`,
          retryAfter
        );
      }
      recent.push(now);
      draft.meta.rateLimits[key] = recent.slice(-50);
    },
  });

  recentGlobal.push(now);
  if (bucket === "EMAIL") {
    globalRateWindows.email = recentGlobal.slice(-200);
  } else {
    globalRateWindows.agent = recentGlobal.slice(-200);
  }
}

// ============================================================================
// Pure Draft-Level State Mutators (No Global State Access)
// ============================================================================

export function appendAuditLogToDraft(
  draft: KasStokDatabase,
  entry: Omit<AuditLogEntry, "id" | "timestamp">
): AuditLogEntry {
  const created: AuditLogEntry = {
    ...entry,
    id: makeUniqueId("AUD"),
    timestamp: new Date().toISOString(),
  };
  draft.auditLogs.unshift(created);
  if (draft.auditLogs.length > 120) {
    draft.auditLogs = draft.auditLogs.slice(0, 120);
  }
  return created;
}

export function recordGeneratedReportToDraft(
  draft: KasStokDatabase,
  report: GeneratedReport
): void {
  draft.generatedReports.unshift(report);
  draft.generatedReports = draft.generatedReports.slice(0, 25);
}

export function recordEmailDispatchToDraft(
  draft: KasStokDatabase,
  record: EmailDispatchRecord
): void {
  const existingIdx = draft.emailDispatches.findIndex(
    (e) => e.dispatchId && record.dispatchId && e.dispatchId === record.dispatchId
  );
  if (existingIdx >= 0) {
    draft.emailDispatches[existingIdx] = record;
  } else {
    draft.emailDispatches.unshift(record);
    if (draft.emailDispatches.length > 40) {
      draft.emailDispatches = draft.emailDispatches.slice(0, 40);
    }
  }
}

export function recalculateAllProductStatuses(draft: KasStokDatabase): void {
  draft.products = draft.products.map((p) => ({
    ...p,
    status: computeStockStatus(p),
  }));
}

/**
 * Adds a pending HITL approval while preserving full trace of superseded drafts
 * (marks old duplicate PENDING drafts as SUPERSEDED instead of erasing them).
 */
export function addPendingApprovalToDraft(
  draft: KasStokDatabase,
  approval: Omit<PendingApproval, "id" | "createdAt" | "status" | "draftVersion">,
  options?: { supersedeApprovalId?: string; revisionReason?: string }
): PendingApproval {
  const now = new Date().toISOString();
  const createdId = makeUniqueId("APR");
  const created: PendingApproval = {
    ...approval,
    id: createdId,
    draftVersion: 1,
    createdAt: now,
    status: "PENDING",
  };

  if (options?.supersedeApprovalId) {
    const oldTarget = draft.pendingApprovals.find(
      (a) => a.id === options.supersedeApprovalId && a.status === "PENDING"
    );
    if (oldTarget) {
      oldTarget.status = "SUPERSEDED";
      oldTarget.resolvedAt = now;
      oldTarget.resolvedBy = draft.store.ownerName;
      oldTarget.supersededByApprovalId = createdId;
      oldTarget.resolutionNote =
        options.revisionReason ||
        `Digantikan oleh draf revisi ${createdId}.`;
      created.supersedesApprovalId = oldTarget.id;
      created.revisionCount = (oldTarget.revisionCount ?? 0) + 1;
    }
  } else {
    for (const existing of draft.pendingApprovals) {
      if (existing.status !== "PENDING") continue;
      if (approval.planId && existing.planId === approval.planId) continue;
      const samePoSupplier =
        approval.payload.kind === "CREATE_AND_SEND_PO" &&
        existing.payload.kind === "CREATE_AND_SEND_PO" &&
        existing.payload.supplierId === approval.payload.supplierId;
      const sameDiscount =
        approval.payload.kind === "APPLY_DEADSTOCK_DISCOUNT" &&
        existing.payload.kind === "APPLY_DEADSTOCK_DISCOUNT";
      const sameAlert =
        approval.payload.kind === "SEND_LOW_STOCK_EMAIL" &&
        existing.payload.kind === "SEND_LOW_STOCK_EMAIL";

      if (samePoSupplier || sameDiscount || sameAlert) {
        existing.status = "SUPERSEDED";
        existing.resolvedAt = now;
        existing.resolvedBy = "System Draft Supersede";
        existing.supersededByApprovalId = createdId;
        existing.resolutionNote = `Digantikan draf baru ${createdId}.`;
      }
    }
  }

  draft.pendingApprovals.unshift(created);
  if (draft.pendingApprovals.length > 60) {
    // Keep all PENDING first, then most recent history
    const pending = draft.pendingApprovals.filter((a) => a.status === "PENDING");
    const resolved = draft.pendingApprovals
      .filter((a) => a.status !== "PENDING")
      .slice(0, Math.max(20, 60 - pending.length));
    draft.pendingApprovals = [...pending, ...resolved];
  }

  appendAuditLogToDraft(draft, {
    actor: "SYSTEM_GUARDRAIL",
    actorLabel: "HITL Approval Gate",
    eventType: "ACTION_HELD_FOR_APPROVAL",
    summary: `Aksi kritis agen ditahan: ${created.title}`,
    details: `Alasan Guardrail: ${created.guardrailsTriggered.join(" | ")}`,
    badge: "GUARDED",
  });

  return created;
}

export function markDependentPendingApprovalsStale(
  draft: KasStokDatabase,
  predicate: (approval: PendingApproval) => boolean,
  reason: string
): number {
  const now = new Date().toISOString();
  let count = 0;
  for (const apr of draft.pendingApprovals) {
    if (apr.status !== "PENDING") continue;
    if (predicate(apr)) {
      apr.status = "STALE";
      apr.resolvedAt = now;
      apr.resolvedBy = "System Integrity Guard";
      apr.resolutionNote = reason;
      count += 1;
    }
  }
  return count;
}

// ============================================================================
// High-Level Session-Scoped Store Operations
// ============================================================================

export async function resetSessionToSeed(
  sessionId: string
): Promise<SessionSnapshot> {
  const { snapshot } = await commitSessionMutation({
    sessionId,
    retryOnConflict: 2,
    mutate(draft, currentVersion) {
      const nextGen = (draft.sessionGeneration ?? 1) + 1;
      const fresh = createFreshSessionSeed(currentVersion + 1, nextGen);
      fresh.meta = {
        ...fresh.meta,
        lastResetAt: new Date().toISOString(),
        // Preserve recent rate limits across resets so reset cannot bypass rate limits
        rateLimits: draft.meta?.rateLimits ?? {
          agentTimestamps: [],
          emailTimestamps: [],
        },
      };
      appendAuditLogToDraft(fresh, {
        actor: "HUMAN_OWNER",
        actorLabel: "Reset Simulasi",
        eventType: "DEMO_DATA_RESET",
        summary: "Data simulasi sesi ini dikembalikan ke kondisi awal pengujian.",
        details:
          "Saldo kas Rp8.450.000, 13 SKU produk, 3 pemasok B2B, dan antrean otorisasi dibersihkan hanya pada sesi aktif.",
        badge: "SAFE",
      });
      Object.assign(draft, fresh);
      return true;
    },
  });
  return snapshot;
}

export async function updateGuardrailsInSession(
  sessionId: string,
  patch: Partial<GuardrailPolicy>,
  expectedVersion?: number
): Promise<{ guardrails: GuardrailPolicy; snapshot: SessionSnapshot }> {
  const { result, snapshot } = await commitSessionMutation({
    sessionId,
    expectedVersion,
    mutate(draft) {
      const nextEmail = patch.alertRecipientEmail
        ? assertSyntheticDemoEmail(
            patch.alertRecipientEmail,
            "Email notifikasi"
          )
        : draft.guardrails.alertRecipientEmail;

      // Validate active promos on catalog products before lowering maxAutoDiscountPercent
      if (patch.maxAutoDiscountPercent !== undefined) {
        const violatingProducts = draft.products
          .filter((p) => p.activeDiscountPercent > 0)
          .map((p) => ({
            product: p,
            check: validateActivePromoForProduct(
              p,
              patch.maxAutoDiscountPercent
            ),
          }))
          .filter((entry) => !entry.check.valid);

        if (violatingProducts.length > 0) {
          const skuSummary = violatingProducts
            .map(
              (v) =>
                `${v.product.sku} (diskon aktif ${v.product.activeDiscountPercent}%)`
            )
            .join(", ");
          throw new BusinessRuleError(
            `Tidak dapat menurunkan batas diskon menjadi ${patch.maxAutoDiscountPercent}% karena masih ada promo aktif yang melampaui batas: ${skuSummary}. Akhiri promo aktif pada produk terkait secara eksplisit terlebih dahulu.`,
            {
              requiresEndActivePromo: true,
              violatingSkus: violatingProducts.map((v) => v.product.sku),
              proposedMaxDiscountPercent: patch.maxAutoDiscountPercent,
            }
          );
        }
      }

      draft.guardrails = {
        ...draft.guardrails,
        ...(patch.maxAutoSpendRp !== undefined
          ? { maxAutoSpendRp: patch.maxAutoSpendRp }
          : {}),
        ...(patch.minSafeCashReserveRp !== undefined
          ? { minSafeCashReserveRp: patch.minSafeCashReserveRp }
          : {}),
        ...(patch.maxAutoDiscountPercent !== undefined
          ? { maxAutoDiscountPercent: patch.maxAutoDiscountPercent }
          : {}),
        // Mandatory HITL for external emails in demo mode
        requireApprovalForExternalWebhook: true,
        alertRecipientEmail: nextEmail,
        updatedAt: new Date().toISOString(),
      };
      draft.store.ownerEmail = nextEmail;

      appendAuditLogToDraft(draft, {
        actor: "HUMAN_OWNER",
        actorLabel: draft.store.ownerName,
        eventType: "GUARDRAIL_UPDATED",
        summary: `Memperbarui batas kendali: Eskalasi Risiko Rp${draft.guardrails.maxAutoSpendRp.toLocaleString("id-ID")}, Cadangan Kas Rp${draft.guardrails.minSafeCashReserveRp.toLocaleString("id-ID")}, Plafon Diskon Demo ${draft.guardrails.maxAutoDiscountPercent}%`,
        details: `Email tampilan notifikasi sintetis: ${draft.guardrails.alertRecipientEmail} | Otorisasi surel eksternal: Wajib aktif`,
        badge: "GUARDED",
      });

      return draft.guardrails;
    },
  });
  return { guardrails: result, snapshot };
}

export async function clearPendingApprovalsInSession(
  sessionId: string,
  reason?: string,
  expectedVersion?: number
): Promise<{ cancelledCount: number; snapshot: SessionSnapshot }> {
  const { result, snapshot } = await commitSessionMutation({
    sessionId,
    expectedVersion,
    mutate(draft) {
      const now = new Date().toISOString();
      const cancelReason =
        reason?.trim() || "Antrean draf dibatalkan pemilik toko sebelum komit.";
      let cancelledCount = 0;

      for (const apr of draft.pendingApprovals) {
        if (apr.status === "PENDING") {
          apr.status = "CANCELLED";
          apr.resolvedAt = now;
          apr.resolvedBy = draft.store.ownerName;
          apr.resolutionNote = cancelReason;
          cancelledCount += 1;
        }
      }

      if (cancelledCount > 0) {
        appendAuditLogToDraft(draft, {
          actor: "HUMAN_OWNER",
          actorLabel: draft.store.ownerName,
          eventType: "PENDING_QUEUE_CANCELLED",
          summary: `Membatalkan ${cancelledCount} draf pada antrean HITL`,
          details: `Alasan: ${cancelReason} | Tidak ada kas, stok, harga, atau surel yang diubah.`,
          badge: "REJECTED",
        });
      }

      return cancelledCount;
    },
  });
  return { cancelledCount: result, snapshot };
}

export async function createProductInSession(
  sessionId: string,
  input: {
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
    expectedVersion?: number;
  }
): Promise<{ product: Product; snapshot: SessionSnapshot }> {
  const { result, snapshot } = await commitSessionMutation({
    sessionId,
    expectedVersion: input.expectedVersion,
    mutate(draft) {
      const normalizedSku = input.sku.trim().toUpperCase();
      const duplicateSku = draft.products.find(
        (p) => p.sku.trim().toUpperCase() === normalizedSku
      );
      if (duplicateSku) {
        throw new BusinessRuleError(
          `Kode SKU "${normalizedSku}" sudah terdaftar di gudang (${duplicateSku.name}). Gunakan kode SKU yang unik.`
        );
      }

      let targetSupplier: Supplier | undefined;
      if (input.supplierId) {
        targetSupplier = draft.suppliers.find((s) => s.id === input.supplierId);
        if (!targetSupplier) {
          throw new ValidationError(
            `Pemasok dengan ID "${input.supplierId}" tidak ditemukan.`
          );
        }
      } else {
        targetSupplier = draft.suppliers[0];
      }

      const id = makeUniqueId("PRD");
      const raw = {
        id,
        sku: normalizedSku,
        name: input.name.trim(),
        category: input.category.trim() || "Produk UMKM",
        currentStock: input.currentStock,
        reorderPoint: input.reorderPoint,
        optimalStock: Math.max(input.reorderPoint + 5, input.optimalStock),
        dailySalesVelocity: input.dailySalesVelocity,
        daysSinceLastSale: 0,
        costPriceRp: input.costPriceRp,
        sellingPriceRp: input.sellingPriceRp,
        activeDiscountPercent: 0,
        unit: input.unit.trim() || "pcs",
      };

      const created: Product = {
        ...raw,
        status: computeStockStatus(raw),
      };

      draft.products.unshift(created);

      if (targetSupplier) {
        targetSupplier.offers.push({
          productId: created.id,
          wholesalePriceRp: Math.max(1000, Math.round(created.costPriceRp * 0.96)),
          moq: 10,
        });
      }

      appendAuditLogToDraft(draft, {
        actor: "HUMAN_OWNER",
        actorLabel: draft.store.ownerName,
        eventType: "PRODUCT_ADDED",
        summary: `Menambahkan barang baru ke gudang: ${created.name} (${created.sku})`,
        details: `Stok awal: ${created.currentStock} ${created.unit} | Min ROP: ${created.reorderPoint} | Status: ${created.status}`,
        badge: created.status === "CRITICAL_LOW" ? "GUARDED" : "SAFE",
      });

      return created;
    },
  });

  return { product: result, snapshot };
}

export async function updateProductStockOrRecordSaleInSession(
  sessionId: string,
  input: {
    productId: string;
    mode: "RECORD_SALE" | "SET_STOCK" | "RESTOCK_MANUAL";
    quantity: number;
    channel?: string;
    expectedVersion?: number;
  }
): Promise<{
  product: Product;
  previousStatus: StockHealthStatus;
  transitionedToWorseStatus: boolean;
  droppedIntoLowStock: boolean;
  saleRevenueRp: number;
  saleProfitRp: number;
  snapshot: SessionSnapshot;
}> {
  const { result, snapshot } = await commitSessionMutation({
    sessionId,
    expectedVersion: input.expectedVersion,
    mutate(draft) {
      const prod = draft.products.find((p) => p.id === input.productId);
      if (!prod) {
        throw new ValidationError("Produk tidak ditemukan di gudang.");
      }

      const prevStock = prod.currentStock;
      const previousStatus = prod.status;
      const qty = input.quantity;
      let saleRevenueRp = 0;
      let saleProfitRp = 0;

      if (input.mode === "RECORD_SALE") {
        if (qty <= 0) {
          throw new ValidationError("Jumlah penjualan harus minimal 1 unit.");
        }
        if (qty > prod.currentStock) {
          throw new BusinessRuleError(
            `Stok ${prod.sku} tidak mencukupi (tersedia ${prod.currentStock} ${prod.unit}, diminta terjual ${qty} ${prod.unit}). Penjualan melebihi stok ditolak.`
          );
        }

        const promoCheck = validateActivePromoForProduct(
          prod,
          draft.guardrails.maxAutoDiscountPercent
        );
        if (!promoCheck.valid) {
          throw new BusinessRuleError(
            promoCheck.error ||
              `Penjualan SKU ${prod.sku} diblokir karena promo aktif melanggar aturan HPP atau batas diskon.`,
            {
              requiresEndActivePromo: true,
              promoPriceRp: promoCheck.promoPriceRp,
              costPriceRp: prod.costPriceRp,
              activeDiscountPercent: prod.activeDiscountPercent,
            }
          );
        }

        prod.currentStock -= qty;
        prod.daysSinceLastSale = 0;
        const econ = computeUnitEconomics({
          sellingPriceRp: prod.sellingPriceRp,
          activeDiscountPercent: prod.activeDiscountPercent,
          costPriceRp: prod.costPriceRp,
          quantity: qty,
        });
        saleRevenueRp = econ.revenueRp;
        saleProfitRp = econ.grossProfitRp;
        draft.store.cashBalanceRp += saleRevenueRp;

        const nowIso = new Date().toISOString();
        const orderId = makeUniqueId("ORD");
        const orderCode = `ORD-MAN-${orderId.slice(-6)}`;
        const buyerCode = `CUST-${orderId.slice(-4)}`;
        const newOrder: CustomerOrder = {
          id: orderId,
          orderNumber: orderCode,
          createdAt: nowIso,
          customerCode: buyerCode,
          customerLabel: `Pembeli Sintetis #${buyerCode.slice(-4)}`,
          channel: (input.channel || "Toko Online").replace(" Mall UMKM", ""),
          productId: prod.id,
          sku: prod.sku,
          productName: prod.name,
          quantity: qty,
          unitPriceRp: econ.unitSellingPriceRp,
          totalAmountRp: econ.revenueRp,
          profitRp: econ.grossProfitRp,
          status: "SELESAI",
        };
        draft.customerOrders.unshift(newOrder);

        draft.transactions.unshift({
          id: makeUniqueId("TRX"),
          timestamp: nowIso,
          type: "IN",
          category: `Penjualan (${input.channel || "Toko Online"})`,
          amountRp: saleRevenueRp,
          description: `Penjualan ${qty} ${prod.unit} ${prod.name} (${orderCode}, HPP standar Rp${econ.cogsRp.toLocaleString("id-ID")}, laba kotor Rp${econ.grossProfitRp.toLocaleString("id-ID")})`,
          referenceId: prod.sku,
        });
      } else if (input.mode === "RESTOCK_MANUAL") {
        if (qty <= 0) {
          throw new ValidationError("Jumlah stok masuk harus minimal 1 unit.");
        }
        prod.currentStock += qty;
      } else if (input.mode === "SET_STOCK") {
        if (qty < 0) {
          throw new ValidationError("Stok tidak boleh bernilai negatif.");
        }
        prod.currentStock = qty;
      } else {
        throw new ValidationError("Mode pembaruan stok tidak dikenali.");
      }

      prod.status = computeStockStatus(prod);
      const transitionedToWorseStatus =
        (previousStatus === "HEALTHY" &&
          (prod.status === "LOW" || prod.status === "CRITICAL_LOW")) ||
        (previousStatus === "LOW" && prod.status === "CRITICAL_LOW");
      const droppedIntoLowStock =
        prod.status === "CRITICAL_LOW" || prod.status === "LOW";

      appendAuditLogToDraft(draft, {
        actor: "HUMAN_OWNER",
        actorLabel: draft.store.ownerName,
        eventType:
          input.mode === "RECORD_SALE" ? "MANUAL_SALE_RECORDED" : "STOCK_UPDATED",
        summary:
          input.mode === "RECORD_SALE"
            ? `Mencatat penjualan ${prevStock - prod.currentStock} ${prod.unit} ${prod.name} (+Rp${saleRevenueRp.toLocaleString("id-ID")})`
            : `Memperbarui stok ${prod.name}: ${prevStock} -> ${prod.currentStock} ${prod.unit}`,
        details: transitionedToWorseStatus
          ? `Transisi status stok ${previousStatus} -> ${prod.status} (sisa ${prod.currentStock} ${prod.unit}, ROP ${prod.reorderPoint}).`
          : `Status stok: ${prod.status}`,
        badge: droppedIntoLowStock ? "GUARDED" : "SAFE",
      });

      return {
        product: structuredClone(prod),
        previousStatus,
        transitionedToWorseStatus,
        droppedIntoLowStock,
        saleRevenueRp,
        saleProfitRp,
      };
    },
  });

  return { ...result, snapshot };
}

export async function updateProductDetailsInSession(
  sessionId: string,
  input: {
    productId: string;
    name?: string;
    category?: string;
    reorderPoint?: number;
    optimalStock?: number;
    dailySalesVelocity?: number;
    costPriceRp?: number;
    sellingPriceRp?: number;
    unit?: string;
    endActivePromo?: boolean;
    expectedVersion?: number;
  }
): Promise<{ product: Product; snapshot: SessionSnapshot }> {
  const { result, snapshot } = await commitSessionMutation({
    sessionId,
    expectedVersion: input.expectedVersion,
    mutate(draft) {
      const prod = draft.products.find((p) => p.id === input.productId);
      if (!prod) {
        throw new ValidationError("Produk tidak ditemukan di gudang.");
      }

      const nextCostPriceRp =
        input.costPriceRp !== undefined ? input.costPriceRp : prod.costPriceRp;
      const nextSellingPriceRp =
        input.sellingPriceRp !== undefined
          ? input.sellingPriceRp
          : prod.sellingPriceRp;
      const nextActiveDiscountPercent =
        input.endActivePromo === true ? 0 : prod.activeDiscountPercent;

      // Validate active promo against updated sellingPriceRp / costPriceRp & guardrail cap
      // NEVER silently turn off activeDiscountPercent without explicit endActivePromo === true!
      const promoCheck = validateActivePromoForProduct(
        {
          sku: prod.sku,
          name: input.name ?? prod.name,
          costPriceRp: nextCostPriceRp,
          sellingPriceRp: nextSellingPriceRp,
          activeDiscountPercent: nextActiveDiscountPercent,
        },
        draft.guardrails.maxAutoDiscountPercent
      );
      if (!promoCheck.valid) {
        throw new BusinessRuleError(
          promoCheck.error ||
            `Perubahan harga/HPP pada ${prod.sku} melanggar batas HPP promo aktif.`,
          {
            requiresEndActivePromo: true,
            promoPriceRp: promoCheck.promoPriceRp,
            costPriceRp: nextCostPriceRp,
            sellingPriceRp: nextSellingPriceRp,
            activeDiscountPercent: nextActiveDiscountPercent,
            safeActionHint:
              "Akhiri promo aktif secara eksplisit terlebih dahulu sebelum menyimpan perubahan harga dasar atau HPP.",
          }
        );
      }

      const promoWasEnded =
        input.endActivePromo === true && prod.activeDiscountPercent > 0;
      const previousDiscountPct = prod.activeDiscountPercent;

      if (input.name !== undefined) prod.name = input.name;
      if (input.category !== undefined) prod.category = input.category;
      if (input.reorderPoint !== undefined) prod.reorderPoint = input.reorderPoint;
      if (input.optimalStock !== undefined) {
        prod.optimalStock = Math.max(prod.reorderPoint + 5, input.optimalStock);
      }
      if (input.dailySalesVelocity !== undefined) {
        prod.dailySalesVelocity = input.dailySalesVelocity;
      }
      if (input.costPriceRp !== undefined) prod.costPriceRp = input.costPriceRp;
      if (input.sellingPriceRp !== undefined) {
        prod.sellingPriceRp = input.sellingPriceRp;
      }
      if (input.unit !== undefined) prod.unit = input.unit;
      if (promoWasEnded) {
        prod.activeDiscountPercent = 0;
      }

      prod.status = computeStockStatus(prod);

      appendAuditLogToDraft(draft, {
        actor: "HUMAN_OWNER",
        actorLabel: draft.store.ownerName,
        eventType: promoWasEnded ? "PRODUCT_PROMO_ENDED" : "PRODUCT_EDITED",
        summary: promoWasEnded
          ? `Mengakhiri promo aktif ${previousDiscountPct}% pada SKU ${prod.sku} (${prod.name})`
          : `Memperbarui detail SKU ${prod.sku} (${prod.name})`,
        details: `HPP: Rp${prod.costPriceRp.toLocaleString("id-ID")} | Harga Jual: Rp${prod.sellingPriceRp.toLocaleString("id-ID")} | Diskon Aktif: ${prod.activeDiscountPercent}% | Min ROP: ${prod.reorderPoint} ${prod.unit}`,
        badge: promoWasEnded ? "GUARDED" : "SAFE",
      });

      return structuredClone(prod);
    },
  });

  return { product: result, snapshot };
}

export async function deleteProductFromSession(
  sessionId: string,
  productId: string,
  expectedVersion?: number
): Promise<{ staleApprovalsCount: number; snapshot: SessionSnapshot }> {
  const { result, snapshot } = await commitSessionMutation({
    sessionId,
    expectedVersion,
    mutate(draft) {
      const target = draft.products.find((p) => p.id === productId);
      if (!target) {
        throw new ValidationError("Produk tidak ditemukan.");
      }
      draft.products = draft.products.filter((p) => p.id !== productId);
      draft.suppliers = draft.suppliers.map((sup) => ({
        ...sup,
        offers: sup.offers.filter((offer) => offer.productId !== productId),
      }));

      const staleCount = markDependentPendingApprovalsStale(
        draft,
        (apr) => {
          if (apr.payload.kind === "CREATE_AND_SEND_PO") {
            return apr.payload.items.some((i) => i.productId === productId);
          }
          if (apr.payload.kind === "APPLY_DEADSTOCK_DISCOUNT") {
            return apr.payload.items.some((i) => i.productId === productId);
          }
          return apr.payload.items.some((i) => i.productId === productId);
        },
        `Draf ditandai usang karena produk ${target.sku} telah dihapus dari gudang.`
      );

      appendAuditLogToDraft(draft, {
        actor: "HUMAN_OWNER",
        actorLabel: draft.store.ownerName,
        eventType: "PRODUCT_DELETED",
        summary: `Menghapus produk dari katalog gudang: ${target.name} (${target.sku})`,
        details:
          staleCount > 0
            ? `Data produk dihapus dan ${staleCount} draf tertunda terkait ditandai usang.`
            : "Data produk dihapus oleh pemilik toko.",
        badge: staleCount > 0 ? "GUARDED" : "SAFE",
      });

      return staleCount;
    },
  });

  return { staleApprovalsCount: result, snapshot };
}

export async function createSupplierInSession(
  sessionId: string,
  input: {
    name: string;
    city: string;
    email: string;
    leadTimeDays: number;
    paymentTerms: string;
    productIds?: string[];
    expectedVersion?: number;
  }
): Promise<{ supplier: Supplier; snapshot: SessionSnapshot }> {
  const { result, snapshot } = await commitSessionMutation({
    sessionId,
    expectedVersion: input.expectedVersion,
    mutate(draft) {
      const safeEmail = assertSyntheticDemoEmail(
        input.email,
        "Email pemasok"
      );
      const id = makeUniqueId("SUP");

      const selectedIds =
        input.productIds && input.productIds.length > 0
          ? input.productIds
          : draft.products.slice(0, 4).map((p) => p.id);

      const offers = selectedIds
        .map((pid) => {
          const prod = draft.products.find((p) => p.id === pid);
          if (!prod) return null;
          return {
            productId: prod.id,
            wholesalePriceRp: Math.max(
              1000,
              Math.round(prod.costPriceRp * 0.95)
            ),
            moq: 10,
          };
        })
        .filter(
          (o): o is { productId: string; wholesalePriceRp: number; moq: number } =>
            Boolean(o)
        );

      const supplier: Supplier = {
        id,
        name: input.name.trim(),
        city: input.city.trim() || "Indonesia",
        rating: 4.8,
        leadTimeDays: input.leadTimeDays,
        email: safeEmail,
        paymentTerms: input.paymentTerms.trim() || "Transfer Lunas",
        reliabilityScore: 94,
        offers,
      };

      draft.suppliers.unshift(supplier);
      appendAuditLogToDraft(draft, {
        actor: "HUMAN_OWNER",
        actorLabel: draft.store.ownerName,
        eventType: "SUPPLIER_ADDED",
        summary: `Menambahkan pemasok B2B baru: ${supplier.name} (${supplier.city})`,
        details: `Email tampilan sintetis PO: ${supplier.email} | Lead time: ${supplier.leadTimeDays} hari | Katalog: ${offers.length} SKU`,
        badge: "SAFE",
      });

      return structuredClone(supplier);
    },
  });

  return { supplier: result, snapshot };
}

export async function updateSupplierInSession(
  sessionId: string,
  input: {
    supplierId: string;
    name?: string;
    city?: string;
    email?: string;
    leadTimeDays?: number;
    paymentTerms?: string;
    expectedVersion?: number;
  }
): Promise<{ supplier: Supplier; snapshot: SessionSnapshot }> {
  const { result, snapshot } = await commitSessionMutation({
    sessionId,
    expectedVersion: input.expectedVersion,
    mutate(draft) {
      const sup = draft.suppliers.find((s) => s.id === input.supplierId);
      if (!sup) {
        throw new ValidationError("Mitra pemasok tidak ditemukan.");
      }

      if (input.name !== undefined) sup.name = input.name;
      if (input.city !== undefined) sup.city = input.city;
      if (input.email !== undefined) {
        sup.email = assertSyntheticDemoEmail(input.email, "Email pemasok");
      }
      if (input.leadTimeDays !== undefined) {
        sup.leadTimeDays = input.leadTimeDays;
      }
      if (input.paymentTerms !== undefined) {
        sup.paymentTerms = input.paymentTerms;
      }

      appendAuditLogToDraft(draft, {
        actor: "HUMAN_OWNER",
        actorLabel: draft.store.ownerName,
        eventType: "SUPPLIER_EDITED",
        summary: `Memperbarui data pemasok B2B: ${sup.name} (${sup.city})`,
        details: `Email PO: ${sup.email} | Lead time: ${sup.leadTimeDays} hari | Syarat: ${sup.paymentTerms}`,
        badge: "SAFE",
      });

      return structuredClone(sup);
    },
  });

  return { supplier: result, snapshot };
}

export async function deleteSupplierFromSession(
  sessionId: string,
  supplierId: string,
  expectedVersion?: number
): Promise<{ staleApprovalsCount: number; snapshot: SessionSnapshot }> {
  const { result, snapshot } = await commitSessionMutation({
    sessionId,
    expectedVersion,
    mutate(draft) {
      if (draft.suppliers.length <= 1) {
        throw new BusinessRuleError(
          "Minimal harus ada 1 mitra pemasok aktif di sistem."
        );
      }
      const target = draft.suppliers.find((s) => s.id === supplierId);
      if (!target) {
        throw new ValidationError("Mitra pemasok tidak ditemukan.");
      }
      draft.suppliers = draft.suppliers.filter((s) => s.id !== supplierId);

      const staleCount = markDependentPendingApprovalsStale(
        draft,
        (apr) =>
          apr.payload.kind === "CREATE_AND_SEND_PO" &&
          apr.payload.supplierId === supplierId,
        `Draf PO ditandai usang karena pemasok ${target.name} telah dihapus.`
      );

      appendAuditLogToDraft(draft, {
        actor: "HUMAN_OWNER",
        actorLabel: draft.store.ownerName,
        eventType: "SUPPLIER_DELETED",
        summary: `Menghapus mitra pemasok B2B: ${target.name}`,
        details:
          staleCount > 0
            ? `Pemasok dihapus dan ${staleCount} draf PO terkait ditandai usang.`
            : `Email: ${target.email} dihapus oleh pemilik toko.`,
        badge: staleCount > 0 ? "GUARDED" : "SAFE",
      });

      return staleCount;
    },
  });

  return { staleApprovalsCount: result, snapshot };
}

export async function recordManualCashTransactionInSession(
  sessionId: string,
  input: {
    type: "IN" | "OUT";
    category: string;
    amountRp: number;
    description: string;
    confirmReserveBreach?: boolean;
    expectedVersion?: number;
  }
): Promise<{
  transaction: CashTransaction;
  reserveWarning?: string;
  cashStatus: "SAFE" | "BELOW_RESERVE";
  snapshot: SessionSnapshot;
}> {
  const { result, snapshot } = await commitSessionMutation({
    sessionId,
    expectedVersion: input.expectedVersion,
    mutate(draft) {
      const amount = input.amountRp;
      if (input.type === "OUT" && amount > draft.store.cashBalanceRp) {
        throw new BusinessRuleError(
          `Nominal kas keluar (Rp${amount.toLocaleString("id-ID")}) melebihi saldo kas aktif saat ini (Rp${draft.store.cashBalanceRp.toLocaleString("id-ID")}).`
        );
      }

      const nextBalance =
        input.type === "IN"
          ? draft.store.cashBalanceRp + amount
          : draft.store.cashBalanceRp - amount;

      const breachesReserve =
        input.type === "OUT" &&
        nextBalance < draft.guardrails.minSafeCashReserveRp;

      if (breachesReserve && !input.confirmReserveBreach) {
        const deficit = draft.guardrails.minSafeCashReserveRp - nextBalance;
        throw new BusinessRuleError(
          `Pengeluaran manual ini akan menurunkan saldo menjadi Rp${nextBalance.toLocaleString("id-ID")}, di bawah cadangan kas aman Rp${draft.guardrails.minSafeCashReserveRp.toLocaleString("id-ID")} (kurang Rp${deficit.toLocaleString("id-ID")}). Beri konfirmasi eksplisit jika tetap ingin mencatat pengeluaran darurat.`,
          {
            requiresReserveBreachConfirmation: true,
            projectedBalanceRp: nextBalance,
            minSafeCashReserveRp: draft.guardrails.minSafeCashReserveRp,
            reserveDeficitRp: deficit,
          }
        );
      }

      const trx: CashTransaction = {
        id: makeUniqueId("TRX"),
        timestamp: new Date().toISOString(),
        type: input.type,
        category: input.category.trim() || "Operasional Toko",
        amountRp: amount,
        description: input.description.trim() || "Pencatatan kas manual",
      };

      draft.store.cashBalanceRp = nextBalance;
      draft.transactions.unshift(trx);

      const policyAfter = computeCashPolicy(draft.store, draft.guardrails);
      const reserveWarning = policyAfter.reserveBreached
        ? `PERINGATAN: Saldo kas aktual (Rp${nextBalance.toLocaleString("id-ID")}) berada di bawah cadangan kas aman Rp${policyAfter.minSafeCashReserveRp.toLocaleString("id-ID")} (defisit Rp${policyAfter.reserveDeficitRp.toLocaleString("id-ID")}).`
        : undefined;

      appendAuditLogToDraft(draft, {
        actor: "HUMAN_OWNER",
        actorLabel: draft.store.ownerName,
        eventType:
          input.type === "IN" ? "CASH_IN_RECORDED" : "CASH_OUT_RECORDED",
        summary: `${input.type === "IN" ? "Kas Masuk" : "Kas Keluar"}: Rp${amount.toLocaleString("id-ID")} (${trx.category})`,
        details: `${trx.description} | Saldo kas terbaru: Rp${nextBalance.toLocaleString("id-ID")}${reserveWarning ? ` | ${reserveWarning}` : ""}`,
        badge: policyAfter.reserveBreached ? "GUARDED" : "SAFE",
      });

      return {
        transaction: trx,
        reserveWarning,
        cashStatus: policyAfter.reserveBreached
          ? ("BELOW_RESERVE" as const)
          : ("SAFE" as const),
      };
    },
  });

  return { ...result, snapshot };
}
