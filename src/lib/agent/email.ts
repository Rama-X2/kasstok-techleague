import { EmailDispatchRecord, EmailDispatchStatus } from "@/types/kasstok";
import {
  escapeHtml,
  isValidSyntheticDemoEmail,
  makeUniqueId,
} from "@/lib/validation";

export interface SendResendEmailParams {
  to: string;
  subject: string;
  html: string;
  textPreview: string;
  category: EmailDispatchRecord["category"];
  dispatchId?: string;
  idempotencyKey?: string;
  approvalId?: string;
  poId?: string;
  timeoutMs?: number;
}

export interface EmailTransportRequest {
  apiKey: string;
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
  signal: AbortSignal;
}

export interface EmailTransportResponse {
  ok: boolean;
  status: number;
  messageId?: string;
  errorMessage?: string;
}

export type EmailTransportFn = (
  req: EmailTransportRequest
) => Promise<EmailTransportResponse>;

let customEmailTransportForTests: EmailTransportFn | null = null;

export function setEmailTransportForTests(
  transport: EmailTransportFn | null
): void {
  customEmailTransportForTests = transport;
}

const defaultResendTransport: EmailTransportFn = async (req) => {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${req.apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": req.idempotencyKey,
    },
    body: JSON.stringify({
      from: req.from,
      to: [req.to],
      subject: req.subject,
      html: req.html,
      text: req.text,
    }),
    signal: req.signal,
  });

  const data = (await response.json().catch(() => ({}))) as {
    id?: string;
    message?: string;
    name?: string;
  };

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      errorMessage: data.message || data.name || "Gagal mengirim email",
    };
  }

  return {
    ok: true,
    status: response.status,
    messageId: typeof data.id === "string" && data.id.trim() ? data.id : undefined,
  };
};

/**
 * Dispatches transactional email via Resend REST API with strict safety guarantees:
 * 1. Public demo NEVER uses visitor input as physical deliveryTarget.
 *    Physical delivery goes ONLY to server-configured RESEND_TEST_TO_EMAIL.
 * 2. Without RESEND_API_KEY or RESEND_TEST_TO_EMAIL, explicitly returns SIMULATED.
 * 3. HTTP 2xx maps to ACCEPTED (provider accepted), NEVER claiming final inbox delivered.
 * 4. Enforces 5-8s timeout (default 7s) and returns UNKNOWN on network/timeout uncertainty.
 * 5. Sends stable Idempotency-Key per dispatch + fixed payload.
 */
export async function sendResendEmail(
  params: SendResendEmailParams
): Promise<EmailDispatchRecord> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail =
    process.env.RESEND_FROM_EMAIL?.trim() || "KasStok <onboarding@resend.dev>";
  const controlledServerTarget = process.env.RESEND_TEST_TO_EMAIL?.trim();

  const rawDisplayRecipient = params.to.trim().toLowerCase();
  const displayRecipient = isValidSyntheticDemoEmail(rawDisplayRecipient)
    ? rawDisplayRecipient
    : "owner.demo@demo.kasstok.id";

  const dispatchId = params.dispatchId || makeUniqueId("DSP");
  const idempotencyKey = (params.idempotencyKey || `kasstok-${dispatchId}`).slice(
    0,
    250
  );
  const nowIso = new Date().toISOString();

  const baseRecord = {
    id: dispatchId,
    dispatchId,
    idempotencyKey,
    sentAt: nowIso,
    attemptedAt: nowIso,
    to: displayRecipient,
    subject: params.subject,
    category: params.category,
    textPreview: params.textPreview,
    approvalId: params.approvalId,
    poId: params.poId,
  };

  // Without API key OR without a server-controlled safe target mailbox -> explicit SIMULATED
  if (!apiKey || !controlledServerTarget) {
    return {
      ...baseRecord,
      delivered: false,
      dispatchStatus: "SIMULATED" as EmailDispatchStatus,
      mode: "SIMULATED_EMAIL",
      sandboxRouted: false,
    };
  }

  // Strictly route physical email ONLY to controlled server test mailbox
  const deliveryTarget = controlledServerTarget;
  const sandboxRouted =
    displayRecipient.toLowerCase() !== deliveryTarget.toLowerCase();

  const timeoutMs = Math.min(8_000, Math.max(5_000, params.timeoutMs ?? 7_000));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const transport = customEmailTransportForTests ?? defaultResendTransport;

  try {
    const res = await transport({
      apiKey,
      from: fromEmail,
      to: deliveryTarget,
      subject: params.subject,
      html: params.html,
      text: params.textPreview,
      idempotencyKey,
      signal: controller.signal,
    });

    if (!res.ok) {
      let cleanError = res.errorMessage || "Penyedia email menolak permintaan";
      if (controlledServerTarget) {
        cleanError = cleanError.replace(
          new RegExp(
            controlledServerTarget.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
            "gi"
          ),
          "[server-test-mailbox]"
        );
      }
      return {
        ...baseRecord,
        delivered: false,
        dispatchStatus: "FAILED",
        mode: "LIVE_RESEND_API",
        sandboxRouted,
        errorDetail: `Resend HTTP ${res.status}: ${cleanError}`,
      };
    }

    if (!res.messageId) {
      return {
        ...baseRecord,
        delivered: false,
        dispatchStatus: "UNKNOWN",
        mode: "LIVE_RESEND_API",
        sandboxRouted,
        errorDetail:
          "Respons penyedia tidak menyertakan ID pesan. Periksa status sebelum mengirim ulang.",
      };
    }

    // HTTP 2xx with message ID means ACCEPTED by Resend provider (NOT guaranteed inbox delivery)
    return {
      ...baseRecord,
      delivered: false,
      dispatchStatus: "ACCEPTED",
      mode: "LIVE_RESEND_API",
      sandboxRouted,
      resendMessageId: res.messageId,
    };
  } catch (err) {
    const isAbort =
      err instanceof Error &&
      (err.name === "AbortError" ||
        err.message.toLowerCase().includes("abort"));
    return {
      ...baseRecord,
      delivered: false,
      dispatchStatus: "UNKNOWN",
      mode: "LIVE_RESEND_API",
      sandboxRouted,
      errorDetail: isAbort
        ? `Batas waktu koneksi penyedia email (${Math.round(timeoutMs / 1000)} detik) terlampaui; status akhir pengiriman belum pasti.`
        : "Koneksi ke penyedia email terputus sebelum respons diterima; status akhir pengiriman belum pasti.",
    };
  } finally {
    clearTimeout(timer);
  }
}

export function buildPurchaseOrderEmailHtml(params: {
  poNumber: string;
  storeName: string;
  ownerName: string;
  supplierName: string;
  totalAmountRp: number;
  notes: string;
  items: Array<{
    sku: string;
    productName: string;
    quantity: number;
    unitPriceRp: number;
    subtotalRp: number;
  }>;
}): string {
  const rows = params.items
    .map(
      (i) => `
      <tr>
        <td style="padding:8px 10px;border-bottom:1px solid #e4e4e7;font-family:monospace;font-size:12px;">${escapeHtml(i.sku)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e4e4e7;font-weight:600;">${escapeHtml(i.productName)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e4e4e7;text-align:right;">${i.quantity} pcs</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e4e4e7;text-align:right;">Rp${i.unitPriceRp.toLocaleString("id-ID")}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e4e4e7;text-align:right;font-weight:700;">Rp${i.subtotalRp.toLocaleString("id-ID")}</td>
      </tr>`
    )
    .join("");

  return `
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:640px;margin:0 auto;color:#18181b;border:1px solid #e4e4e7;border-radius:10px;overflow:hidden;">
      <div style="background:#12151C;color:#ffffff;padding:20px 24px;">
        <div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#93c5fd;font-weight:700;">KasStok AI &bull; Human-in-the-Loop Verified</div>
        <h2 style="margin:6px 0 0;font-size:20px;">Purchase Order Resmi: ${escapeHtml(params.poNumber)}</h2>
      </div>
      <div style="padding:22px 24px;">
        <p style="margin:0 0 14px;font-size:14px;">Kepada Yth. <strong>${escapeHtml(params.supplierName)}</strong>,</p>
        <p style="margin:0 0 16px;font-size:13px;color:#52525b;">Berikut adalah pesanan pengadaan stok dari <strong>${escapeHtml(params.storeName)}</strong> yang telah disusun oleh Agen AI KasStok dan diverifikasi langsung oleh <strong>${escapeHtml(params.ownerName)}</strong>:</p>
        <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:16px;">
          <thead>
            <tr style="background:#f4f4f5;text-align:left;font-size:11px;text-transform:uppercase;color:#52525b;">
              <th style="padding:8px 10px;">SKU</th>
              <th style="padding:8px 10px;">Produk</th>
              <th style="padding:8px 10px;text-align:right;">Qty</th>
              <th style="padding:8px 10px;text-align:right;">Harga</th>
              <th style="padding:8px 10px;text-align:right;">Subtotal</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
        <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:12px 16px;font-size:14px;display:flex;justify-content:space-between;">
          <strong>Total Nilai PO:</strong>
          <strong style="color:#1e3a8a;">Rp${params.totalAmountRp.toLocaleString("id-ID")}</strong>
        </div>
        <p style="margin:16px 0 0;font-size:12px;color:#52525b;"><strong>Catatan Pengiriman:</strong> ${escapeHtml(params.notes || "-")}</p>
        <p style="margin:10px 0 0;font-size:11px;color:#71717a;">Catatan mode demo: Pembelian dan penerimaan disimulasikan saat disetujui.</p>
      </div>
    </div>`;
}

export function buildLowStockAlertEmailHtml(params: {
  storeName: string;
  subject: string;
  bodyNote: string;
  items: Array<{
    sku: string;
    productName: string;
    currentStock: number;
    reorderPoint: number;
    estimatedDaysLeft: number | null;
    recommendedSupplier: string;
  }>;
}): string {
  const rows = params.items
    .map(
      (i) => `
      <tr>
        <td style="padding:8px 10px;border-bottom:1px solid #e4e4e7;font-family:monospace;font-size:12px;">${escapeHtml(i.sku)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e4e4e7;font-weight:600;">${escapeHtml(i.productName)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e4e4e7;text-align:center;color:#be123c;font-weight:700;">${i.currentStock} / min ${i.reorderPoint}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e4e4e7;text-align:center;">${i.estimatedDaysLeft !== null ? `~${i.estimatedDaysLeft} hari` : "Tidak tersedia"}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e4e4e7;">${escapeHtml(i.recommendedSupplier)}</td>
      </tr>`
    )
    .join("");

  return `
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:640px;margin:0 auto;color:#18181b;border:1px solid #e4e4e7;border-radius:10px;overflow:hidden;">
      <div style="background:#9a3412;color:#ffffff;padding:18px 24px;">
        <div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#fed7aa;font-weight:700;">Peringatan Stok Menipis &bull; KasStok AI</div>
        <h2 style="margin:6px 0 0;font-size:18px;">${escapeHtml(params.subject)}</h2>
      </div>
      <div style="padding:20px 24px;">
        <p style="margin:0 0 14px;font-size:13px;color:#3f3f46;">${escapeHtml(params.bodyNote)}</p>
        <table style="width:100%;border-collapse:collapse;font-size:12.5px;">
          <thead>
            <tr style="background:#f4f4f5;text-align:left;font-size:11px;text-transform:uppercase;color:#52525b;">
              <th style="padding:8px 10px;">SKU</th>
              <th style="padding:8px 10px;">Nama Produk</th>
              <th style="padding:8px 10px;text-align:center;">Sisa / Min</th>
              <th style="padding:8px 10px;text-align:center;">Estimasi Cakupan</th>
              <th style="padding:8px 10px;">Saran Pemasok</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
        <p style="margin:16px 0 0;font-size:11px;color:#71717a;">Dikirim melalui Resend Email API dari ${escapeHtml(params.storeName)} setelah otorisasi Human-in-the-Loop.</p>
      </div>
    </div>`;
}

export function buildPromoCampaignEmailHtml(params: {
  storeName: string;
  campaignName: string;
  broadcastMessage: string;
  items: Array<{
    productName: string;
    proposedDiscountPercent: number;
    originalPriceRp: number;
    discountedPriceRp: number;
  }>;
}): string {
  const listItems = params.items
    .map(
      (p) =>
        `<li><strong>${escapeHtml(p.productName)}</strong> - Diskon <strong>${p.proposedDiscountPercent}%</strong> (<s>Rp${p.originalPriceRp.toLocaleString("id-ID")}</s> &rarr; <strong style="color:#1e3a8a;">Rp${p.discountedPriceRp.toLocaleString("id-ID")}</strong>)</li>`
    )
    .join("");

  return `
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:620px;margin:0 auto;border:1px solid #e4e4e7;border-radius:10px;overflow:hidden;">
      <div style="background:#1E3A8A;color:#fff;padding:20px 24px;">
        <div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#fde68a;font-weight:700;">Kampanye Cuci Gudang &bull; ${escapeHtml(params.storeName)}</div>
        <h2 style="margin:6px 0 0;font-size:19px;">${escapeHtml(params.campaignName)}</h2>
      </div>
      <div style="padding:20px 24px;color:#18181b;font-size:13px;">
        <p style="margin:0 0 14px;">${escapeHtml(params.broadcastMessage)}</p>
        <ul style="padding-left:18px;line-height:1.7;">
          ${listItems}
        </ul>
      </div>
    </div>`;
}
