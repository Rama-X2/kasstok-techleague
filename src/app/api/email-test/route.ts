import { NextRequest, NextResponse } from "next/server";
import {
  buildLowStockAlertEmailHtml,
  sendResendEmail,
} from "@/lib/agent/email";
import { computeDaysOfCover } from "@/lib/agent/policy";
import {
  appendAuditLogToDraft,
  buildRuntimeInfo,
  commitSessionMutation,
  enforceRateLimit,
  loadSessionSnapshot,
  recordEmailDispatchToDraft,
  sanitizeDatabaseForClient,
} from "@/lib/db/store";
import {
  attachSessionResponseHeaders,
  resolveSessionFromRequest,
} from "@/lib/session";
import {
  assertSyntheticDemoEmail,
  makeUniqueId,
  readJsonBodyWithLimit,
  toSafeErrorPayload,
  ValidationError,
} from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const body = await readJsonBodyWithLimit(req, 32 * 1024);

    if (body.confirmed !== true) {
      throw new ValidationError(
        "Uji pengiriman surel Resend memerlukan konfirmasi eksplisit pemilik toko (confirmed: true)."
      );
    }

    await enforceRateLimit(session.sessionId, "EMAIL");

    const snapshot = await loadSessionSnapshot(session.sessionId);
    const db = snapshot.db;

    const rawTo =
      typeof body.toEmail === "string" && body.toEmail.trim()
        ? body.toEmail.trim()
        : db.guardrails.alertRecipientEmail;
    const displayEmail = assertSyntheticDemoEmail(rawTo, "Email tujuan uji");

    const urgentItems = db.products
      .filter((p) => p.status === "CRITICAL_LOW" || p.status === "LOW")
      .slice(0, 4)
      .map((p) => ({
        sku: p.sku,
        productName: p.name,
        currentStock: p.currentStock,
        reorderPoint: p.reorderPoint,
        estimatedDaysLeft: computeDaysOfCover(p),
        recommendedSupplier:
          db.suppliers.find((s) =>
            s.offers.some((o) => o.productId === p.id)
          )?.name || "Mitra Grosir Terdaftar",
      }));

    const subject = `[Uji Resend] Peringatan ${urgentItems.length} SKU Stok Menipis - ${db.store.storeName}`;
    const bodyNote =
      "Ini adalah surel diagnostik dari KasStok untuk memastikan integrasi Resend Email API berjalan aman menuju kotak uji organisasi yang dikendalikan server.";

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

    const dispatchId = makeUniqueId("DSP");
    const dispatch = await sendResendEmail({
      to: displayEmail,
      subject,
      html,
      textPreview,
      category: "TEST",
      dispatchId,
      idempotencyKey: `kasstok-test-${dispatchId}`,
    });

    const { snapshot: updatedSnapshot } = await commitSessionMutation({
      sessionId: session.sessionId,
      retryOnConflict: 2,
      mutate(draft) {
        recordEmailDispatchToDraft(draft, dispatch);
        appendAuditLogToDraft(draft, {
          actor: "HUMAN_OWNER",
          actorLabel: draft.store.ownerName,
          eventType: "RESEND_EMAIL_TEST",
          summary: `Uji surel Resend (tampilan ${dispatch.to}): ${dispatch.dispatchStatus}`,
          details:
            dispatch.dispatchStatus === "ACCEPTED"
              ? `Diterima penyedia Resend (ID: ${dispatch.resendMessageId || "-"}) melalui kotak uji terkendali server.`
              : dispatch.dispatchStatus === "SIMULATED"
                ? "Mode simulasi lokal (RESEND_API_KEY atau RESEND_TEST_TO_EMAIL belum ditetapkan di server)."
                : `Status ${dispatch.dispatchStatus}: ${dispatch.errorDetail || "Pengiriman gagal/tidak pasti."}`,
          badge:
            dispatch.dispatchStatus === "ACCEPTED" ||
            dispatch.dispatchStatus === "SIMULATED"
              ? "SAFE"
              : "REJECTED",
        });
        return true;
      },
    });

    const res = NextResponse.json({
      dispatch,
      db: sanitizeDatabaseForClient(updatedSnapshot.db),
      version: updatedSnapshot.version,
      runtimeInfo: buildRuntimeInfo(updatedSnapshot),
    });
    return attachSessionResponseHeaders(res, req, session);
  } catch (err) {
    const mapped = toSafeErrorPayload(err);
    const res = NextResponse.json(mapped.body, {
      status: mapped.status,
      headers: mapped.headers,
    });
    return attachSessionResponseHeaders(res, req, session);
  }
}
