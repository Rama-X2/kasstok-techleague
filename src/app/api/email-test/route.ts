import { NextRequest, NextResponse } from "next/server";
import {
  buildLowStockAlertEmailHtml,
  sendResendEmail,
} from "@/lib/agent/email";
import {
  appendAuditLog,
  flushDatabaseToCloud,
  getDatabase,
  loadDatabase,
  recordEmailDispatch,
} from "@/lib/db/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  await loadDatabase();
  const db = getDatabase();
  const body = (await req.json().catch(() => ({}))) as { toEmail?: string };
  const targetEmail =
    body.toEmail?.trim() || db.guardrails.alertRecipientEmail;

  const urgentItems = db.products
    .filter((p) => p.status === "CRITICAL_LOW" || p.status === "LOW")
    .slice(0, 4)
    .map((p) => ({
      sku: p.sku,
      productName: p.name,
      currentStock: p.currentStock,
      reorderPoint: p.reorderPoint,
      estimatedDaysLeft:
        p.dailySalesVelocity > 0
          ? Number((p.currentStock / p.dailySalesVelocity).toFixed(1))
          : 99,
      recommendedSupplier: db.suppliers[0]?.name || "Mitra Grosir Utama",
    }));

  const subject = `[Uji Resend] Peringatan ${urgentItems.length} SKU Stok Menipis — ${db.store.storeName}`;
  const bodyNote =
    "Ini adalah email diagnostik dari KasStok untuk memastikan integrasi Resend Email API berjalan lancar saat stok barang menipis atau Purchase Order disetujui.";

  const html = buildLowStockAlertEmailHtml({
    storeName: db.store.storeName,
    subject,
    bodyNote,
    items: urgentItems,
  });

  const textPreview = [
    subject,
    bodyNote,
    ...urgentItems.map(
      (i) =>
        `- ${i.productName} (${i.sku}): Sisa ${i.currentStock} / min ${i.reorderPoint}`
    ),
  ].join("\n");

  const dispatch = await sendResendEmail({
    to: targetEmail,
    subject,
    html,
    textPreview,
    category: "TEST",
  });

  recordEmailDispatch(dispatch);
  appendAuditLog({
    actor: "HUMAN_OWNER",
    actorLabel: db.store.ownerName,
    eventType: "RESEND_EMAIL_TEST",
    summary: `Uji kirim Email Resend ke ${dispatch.to} (${dispatch.mode})`,
    details: dispatch.delivered
      ? `Email berhasil diproses${dispatch.resendMessageId ? ` (ID: ${dispatch.resendMessageId})` : ""}.`
      : `Gagal: ${dispatch.errorDetail || "Periksa RESEND_API_KEY di .env.local"}`,
    badge: dispatch.delivered ? "SAFE" : "REJECTED",
  });
  await flushDatabaseToCloud();

  return NextResponse.json({
    dispatch,
    db: getDatabase(),
  });
}
