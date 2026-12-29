import { EmailDispatchRecord } from "@/types/kasstok";

export interface SendResendEmailParams {
  to: string;
  subject: string;
  html: string;
  textPreview: string;
  category: EmailDispatchRecord["category"];
}

export async function sendResendEmail(
  params: SendResendEmailParams
): Promise<EmailDispatchRecord> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail =
    process.env.RESEND_FROM_EMAIL?.trim() ||
    "KasStok <onboarding@resend.dev>";
  // Never expose server sandbox email in UI/DB; when using Resend's default onboarding@resend.dev sender,
  // Resend strictly allows delivery only to the verified account email (RESEND_TEST_TO_EMAIL).
  const displayRecipient = params.to.trim() || "owner.demo@demo.kasstok.id";
  const envOverrideTo = process.env.RESEND_TEST_TO_EMAIL?.trim();
  const isSandboxSender = fromEmail.toLowerCase().includes("@resend.dev");
  const isSyntheticDemoEmail = displayRecipient.endsWith("@demo.kasstok.id");
  const shouldRouteToSandbox =
    Boolean(envOverrideTo) && (isSandboxSender || isSyntheticDemoEmail);
  const deliveryTarget =
    shouldRouteToSandbox && envOverrideTo ? envOverrideTo : displayRecipient;
  const sandboxRouted =
    shouldRouteToSandbox &&
    Boolean(envOverrideTo) &&
    displayRecipient.toLowerCase() !== envOverrideTo!.toLowerCase();

  const baseRecord = {
    id: `EML-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
    sentAt: new Date().toISOString(),
    to: displayRecipient,
    subject: params.subject,
    category: params.category,
    textPreview: params.textPreview,
    sandboxRouted,
  };

  if (!apiKey) {
    return {
      ...baseRecord,
      delivered: true,
      mode: "SIMULATED_EMAIL",
    };
  }

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [deliveryTarget],
        subject: params.subject,
        html: params.html,
        text: params.textPreview,
      }),
    });

    const data = (await response.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
      name?: string;
    };

    if (!response.ok) {
      // Mask any sandbox email address if Resend mentions it in error message
      let cleanError = data.message || data.name || "Gagal mengirim email";
      if (envOverrideTo) {
        cleanError = cleanError.replace(
          new RegExp(envOverrideTo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"),
          "[sandbox-owner-email]"
        );
      }
      return {
        ...baseRecord,
        delivered: false,
        mode: "LIVE_RESEND_API",
        errorDetail: `Resend HTTP ${response.status}: ${cleanError}`,
      };
    }

    return {
      ...baseRecord,
      delivered: true,
      mode: "LIVE_RESEND_API",
      resendMessageId: data.id,
    };
  } catch (err) {
    return {
      ...baseRecord,
      delivered: false,
      mode: "LIVE_RESEND_API",
      errorDetail: err instanceof Error ? err.message : "Network error",
    };
  }
}

function escapeHtml(text: string): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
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
    estimatedDaysLeft: number;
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
        <td style="padding:8px 10px;border-bottom:1px solid #e4e4e7;text-align:center;">~${i.estimatedDaysLeft} hari</td>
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
              <th style="padding:8px 10px;text-align:center;">Estimasi Habis</th>
              <th style="padding:8px 10px;">Saran Pemasok</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
        <p style="margin:16px 0 0;font-size:11px;color:#71717a;">Dikirim otomatis melalui Resend Email API dari ${escapeHtml(params.storeName)} setelah otorisasi Human-in-the-Loop.</p>
      </div>
    </div>`;
}
