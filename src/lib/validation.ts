import type { NextRequest } from "next/server";

export class AppHttpError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "AppHttpError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppHttpError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(400, "VALIDATION_ERROR", message, details);
    this.name = "ValidationError";
  }
}

export class PayloadTooLargeError extends AppHttpError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(413, "PAYLOAD_TOO_LARGE", message, details);
    this.name = "PayloadTooLargeError";
  }
}

export class StoreConflictError extends AppHttpError {
  currentVersion?: number;

  constructor(
    code: string,
    message: string,
    currentVersion?: number,
    details?: Record<string, unknown>
  ) {
    super(409, code, message, {
      reloadRequired: true,
      ...(currentVersion !== undefined ? { currentVersion } : {}),
      ...details,
    });
    this.name = "StoreConflictError";
    this.currentVersion = currentVersion;
  }
}

export class BusinessRuleError extends AppHttpError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(422, "BUSINESS_RULE_VIOLATION", message, details);
    this.name = "BusinessRuleError";
  }
}

export class RateLimitError extends AppHttpError {
  retryAfterSeconds: number;

  constructor(message: string, retryAfterSeconds = 30) {
    super(429, "RATE_LIMIT_EXCEEDED", message, { retryAfterSeconds });
    this.name = "RateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class StoreUnavailableError extends AppHttpError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(503, "STORAGE_UNAVAILABLE", message, details);
    this.name = "StoreUnavailableError";
  }
}

/**
 * Generates a collision-resistant unique identifier with a readable prefix.
 * Never depends on array lengths or short timestamp slices.
 */
export function makeUniqueId(prefix: string): string {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  let rand = "";
  for (let i = 0; i < bytes.length; i++) {
    rand += bytes[i].toString(16).padStart(2, "0");
  }
  return `${prefix}-${rand.toUpperCase()}`;
}

/**
 * Returns YYYYMMDD in Asia/Jakarta business timezone.
 */
export function jakartaDateSlug(date: Date = new Date()): string {
  const formatted = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
  return formatted.replace(/-/g, "");
}

function getJakartaParts(value: string | Date): Record<string, string> | null {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const out: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      out[part.type] = part.value;
    }
  }
  if (out.hour === "24") out.hour = "00";
  return out;
}

/**
 * Deterministic id-ID Asia/Jakarta time (HH.mm WIB) identical in SSR and browser across any timezone.
 */
export function formatJakartaTime(value: string | Date): string {
  const p = getJakartaParts(value);
  if (!p) return "-";
  return `${p.hour}.${p.minute} WIB`;
}

/**
 * Deterministic id-ID Asia/Jakarta date (dd/mm/yyyy) identical in SSR and browser across any timezone.
 */
export function formatJakartaDate(value: string | Date): string {
  const p = getJakartaParts(value);
  if (!p) return "-";
  return `${p.day}/${p.month}/${p.year}`;
}

/**
 * Deterministic id-ID Asia/Jakarta date and time (dd/mm/yyyy, HH.mm WIB) identical in SSR and browser.
 */
export function formatJakartaDateTime(value: string | Date): string {
  const p = getJakartaParts(value);
  if (!p) return "-";
  return `${p.day}/${p.month}/${p.year}, ${p.hour}.${p.minute} WIB`;
}

/**
 * Canonical HTML escape helper shared by PO, alert, promo emails, and printable views.
 */
export function escapeHtml(text: unknown): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Escapes a CSV cell and neutralizes spreadsheet formula injection on text cells,
 * while keeping actual negative numbers (e.g., -125000, -45.5) unmutated as numeric values.
 */
export function escapeCsvCell(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  let str = String(value ?? "");
  const isPureNumeric = /^-?\d+(?:\.\d+)?$/.test(str.trim());
  if (
    !isPureNumeric &&
    str.length > 0 &&
    /^[=+\-@\t\r]/.test(str)
  ) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export const SYNTHETIC_EMAIL_DOMAIN = "@demo.kasstok.id";
const SYNTHETIC_EMAIL_RE = /^[a-z0-9._+-]{1,48}@demo\.kasstok\.id$/i;

export function isValidSyntheticDemoEmail(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const clean = value.trim();
  if (clean.length === 0 || clean.length > 100) return false;
  if (/[\r\n\0]/.test(clean)) return false;
  return SYNTHETIC_EMAIL_RE.test(clean);
}

export function assertSyntheticDemoEmail(
  value: unknown,
  fieldLabel = "Alamat email"
): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new ValidationError(`${fieldLabel} wajib diisi.`);
  }
  const clean = value.trim().toLowerCase();
  if (!isValidSyntheticDemoEmail(clean)) {
    throw new ValidationError(
      `${fieldLabel} harus menggunakan alamat sintetis valid berdomain ${SYNTHETIC_EMAIL_DOMAIN} (contoh: owner.demo${SYNTHETIC_EMAIL_DOMAIN}).`
    );
  }
  return clean;
}

export function isPlainObject(
  value: unknown
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

export function assertPlainObject(
  value: unknown,
  message = "Payload permintaan harus berupa objek JSON yang valid."
): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new ValidationError(message);
  }
  return value;
}

export function asBoundedString(
  value: unknown,
  opts: {
    field: string;
    required?: boolean;
    minLen?: number;
    maxLen: number;
  }
): string {
  if (value === undefined || value === null) {
    if (opts.required) {
      throw new ValidationError(`Kolom ${opts.field} wajib diisi.`);
    }
    return "";
  }
  if (typeof value !== "string") {
    throw new ValidationError(`Kolom ${opts.field} harus berupa teks.`);
  }
  const clean = value.replace(/\0/g, "").trim();
  if (opts.required && clean.length === 0) {
    throw new ValidationError(`Kolom ${opts.field} tidak boleh kosong.`);
  }
  if (opts.minLen !== undefined && clean.length > 0 && clean.length < opts.minLen) {
    throw new ValidationError(
      `Kolom ${opts.field} minimal ${opts.minLen} karakter.`
    );
  }
  if (clean.length > opts.maxLen) {
    throw new ValidationError(
      `Kolom ${opts.field} melebihi batas maksimal ${opts.maxLen} karakter.`
    );
  }
  return clean;
}

export function asIdString(
  value: unknown,
  field: string,
  required = true
): string {
  const s = asBoundedString(value, { field, required, maxLen: 80 });
  if (!s) return "";
  if (!/^[A-Za-z0-9_.-]{1,80}$/.test(s)) {
    throw new ValidationError(`Format ${field} tidak valid.`);
  }
  return s;
}

export function asSafeInteger(
  value: unknown,
  opts: {
    field: string;
    required?: boolean;
    min?: number;
    max?: number;
    defaultValue?: number;
  }
): number {
  if (value === undefined || value === null || value === "") {
    if (opts.required) {
      throw new ValidationError(`Kolom ${opts.field} wajib diisi.`);
    }
    if (opts.defaultValue !== undefined) return opts.defaultValue;
    throw new ValidationError(`Kolom ${opts.field} wajib diisi.`);
  }
  if (typeof value === "boolean") {
    throw new ValidationError(`Kolom ${opts.field} harus berupa bilangan bulat.`);
  }
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || !Number.isInteger(num) || !Number.isSafeInteger(num)) {
    throw new ValidationError(
      `Kolom ${opts.field} harus berupa bilangan bulat aman.`
    );
  }
  if (opts.min !== undefined && num < opts.min) {
    throw new ValidationError(
      `Kolom ${opts.field} minimal ${opts.min.toLocaleString("id-ID")}.`
    );
  }
  if (opts.max !== undefined && num > opts.max) {
    throw new ValidationError(
      `Kolom ${opts.field} maksimal ${opts.max.toLocaleString("id-ID")}.`
    );
  }
  return num;
}

export function asFiniteNumber(
  value: unknown,
  opts: {
    field: string;
    required?: boolean;
    min?: number;
    max?: number;
    defaultValue?: number;
  }
): number {
  if (value === undefined || value === null || value === "") {
    if (opts.required) {
      throw new ValidationError(`Kolom ${opts.field} wajib diisi.`);
    }
    if (opts.defaultValue !== undefined) return opts.defaultValue;
    throw new ValidationError(`Kolom ${opts.field} wajib diisi.`);
  }
  if (typeof value === "boolean") {
    throw new ValidationError(`Kolom ${opts.field} harus berupa angka.`);
  }
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) {
    throw new ValidationError(`Kolom ${opts.field} harus berupa angka valid.`);
  }
  if (opts.min !== undefined && num < opts.min) {
    throw new ValidationError(`Kolom ${opts.field} minimal ${opts.min}.`);
  }
  if (opts.max !== undefined && num > opts.max) {
    throw new ValidationError(`Kolom ${opts.field} maksimal ${opts.max}.`);
  }
  return num;
}

export function asEnumValue<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
  required = true
): T | undefined {
  if (value === undefined || value === null || value === "") {
    if (required) {
      throw new ValidationError(
        `Kolom ${field} wajib diisi (${allowed.join(", ")}).`
      );
    }
    return undefined;
  }
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new ValidationError(
      `Nilai ${field} tidak dikenali. Pilihan sah: ${allowed.join(", ")}.`
    );
  }
  return value as T;
}

export function asOptionalVersion(value: unknown, field = "expectedVersion"): number | undefined {
  if (value === undefined || value === null) return undefined;
  return asSafeInteger(value, { field, min: 0, max: Number.MAX_SAFE_INTEGER });
}

/**
 * Strict boolean validator for request flags:
 * - undefined -> defaultValue (false)
 * - boolean true/false -> returned as-is
 * - strings ("false", "true"), numbers (0, 1), null, objects, arrays -> HTTP 400 ValidationError
 */
export function asOptionalBoolean(
  value: unknown,
  field: string,
  defaultValue = false
): boolean {
  if (value === undefined) return defaultValue;
  if (typeof value !== "boolean") {
    throw new ValidationError(
      `Kolom ${field} harus berupa boolean (true atau false), bukan ${value === null ? "null" : typeof value}.`
    );
  }
  return value;
}

/**
 * Reads a JSON request body while strictly enforcing byte size limits BEFORE parsing.
 */
export async function readJsonBodyWithLimit(
  req: NextRequest,
  maxBytes = 256 * 1024
): Promise<Record<string, unknown>> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new PayloadTooLargeError(
        `Ukuran permintaan melebihi batas maksimal ${Math.round(maxBytes / 1024)} KB.`
      );
    }
  }

  let rawText = "";
  if (req.body) {
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new PayloadTooLargeError(
            `Ukuran permintaan melebihi batas maksimal ${Math.round(maxBytes / 1024)} KB.`
          );
        }
        chunks.push(value);
      }
    }
    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    rawText = new TextDecoder("utf-8", { fatal: false }).decode(merged);
  } else {
    rawText = await req.text();
    if (Buffer.byteLength(rawText, "utf-8") > maxBytes) {
      throw new PayloadTooLargeError(
        `Ukuran permintaan melebihi batas maksimal ${Math.round(maxBytes / 1024)} KB.`
      );
    }
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new ValidationError("Format body JSON tidak valid.");
  }

  return assertPlainObject(parsed);
}

/**
 * Maps typed errors cleanly to safe HTTP responses without leaking internal secrets or stack traces.
 */
export function toSafeErrorPayload(err: unknown): {
  status: number;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
} {
  if (err instanceof RateLimitError) {
    return {
      status: 429,
      body: {
        error: err.message,
        code: err.code,
        retryAfterSeconds: err.retryAfterSeconds,
      },
      headers: {
        "Retry-After": String(err.retryAfterSeconds),
      },
    };
  }
  if (err instanceof AppHttpError) {
    return {
      status: err.status,
      body: {
        error: err.message,
        code: err.code,
        ...(err.details ?? {}),
      },
    };
  }
  return {
    status: 500,
    body: {
      error: "Terjadi gangguan internal sementara. Silakan muat ulang dan coba lagi.",
      code: "INTERNAL_ERROR",
    },
  };
}
