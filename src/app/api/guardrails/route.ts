import { NextRequest, NextResponse } from "next/server";
import {
  buildRuntimeInfo,
  sanitizeDatabaseForClient,
  updateGuardrailsInSession,
} from "@/lib/db/store";
import {
  attachSessionResponseHeaders,
  resolveSessionFromRequest,
} from "@/lib/session";
import {
  asOptionalVersion,
  assertSyntheticDemoEmail,
  asSafeInteger,
  readJsonBodyWithLimit,
  toSafeErrorPayload,
  ValidationError,
} from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const body = await readJsonBodyWithLimit(req, 32 * 1024);

    const patch: {
      maxAutoSpendRp?: number;
      minSafeCashReserveRp?: number;
      maxAutoDiscountPercent?: number;
      requireApprovalForExternalWebhook?: boolean;
      alertRecipientEmail?: string;
    } = {};

    if (body.maxAutoSpendRp !== undefined) {
      patch.maxAutoSpendRp = asSafeInteger(body.maxAutoSpendRp, {
        field: "maxAutoSpendRp",
        min: 0,
        max: 1_000_000_000,
      });
    }
    if (body.minSafeCashReserveRp !== undefined) {
      patch.minSafeCashReserveRp = asSafeInteger(body.minSafeCashReserveRp, {
        field: "minSafeCashReserveRp",
        min: 0,
        max: 1_000_000_000,
      });
    }
    if (body.maxAutoDiscountPercent !== undefined) {
      patch.maxAutoDiscountPercent = asSafeInteger(
        body.maxAutoDiscountPercent,
        {
          field: "maxAutoDiscountPercent",
          min: 0,
          max: 60,
        }
      );
    }
    if (body.requireApprovalForExternalWebhook !== undefined) {
      if (typeof body.requireApprovalForExternalWebhook !== "boolean") {
        throw new ValidationError(
          "Kolom requireApprovalForExternalWebhook harus berupa boolean."
        );
      }
      if (body.requireApprovalForExternalWebhook === false) {
        throw new ValidationError(
          "Pada mode demo, otorisasi Human-in-the-Loop untuk pengiriman surel eksternal bersifat wajib dan tidak dapat dinonaktifkan."
        );
      }
      patch.requireApprovalForExternalWebhook = true;
    }
    if (body.alertRecipientEmail !== undefined) {
      patch.alertRecipientEmail = assertSyntheticDemoEmail(
        body.alertRecipientEmail,
        "Email notifikasi"
      );
    }

    const expectedVersion = asOptionalVersion(body.expectedVersion);

    const { guardrails, snapshot } = await updateGuardrailsInSession(
      session.sessionId,
      patch,
      expectedVersion
    );

    const res = NextResponse.json({
      guardrails,
      db: sanitizeDatabaseForClient(snapshot.db),
      version: snapshot.version,
      runtimeInfo: buildRuntimeInfo(snapshot),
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
