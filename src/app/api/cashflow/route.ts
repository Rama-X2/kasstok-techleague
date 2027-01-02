import { NextRequest, NextResponse } from "next/server";
import {
  buildRuntimeInfo,
  recordManualCashTransactionInSession,
  sanitizeDatabaseForClient,
} from "@/lib/db/store";
import {
  attachSessionResponseHeaders,
  resolveSessionFromRequest,
} from "@/lib/session";
import {
  asBoundedString,
  asEnumValue,
  asOptionalBoolean,
  asOptionalVersion,
  asSafeInteger,
  readJsonBodyWithLimit,
  toSafeErrorPayload,
} from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const body = await readJsonBodyWithLimit(req, 32 * 1024);

    const type = asEnumValue(body.type, ["IN", "OUT"] as const, "type", true)!;
    const amountRp = asSafeInteger(body.amountRp, {
      field: "amountRp",
      required: true,
      min: 1_000,
      max: 100_000_000_000,
    });
    const category =
      asBoundedString(body.category, {
        field: "category",
        required: false,
        maxLen: 80,
      }) || "Operasional Toko";
    const description =
      asBoundedString(body.description, {
        field: "description",
        required: false,
        maxLen: 300,
      }) || "Pencatatan kas manual";
    const confirmReserveBreach = asOptionalBoolean(
      body.confirmReserveBreach,
      "confirmReserveBreach",
      false
    );
    const expectedVersion = asOptionalVersion(body.expectedVersion);

    const result = await recordManualCashTransactionInSession(
      session.sessionId,
      {
        type,
        category,
        amountRp,
        description,
        confirmReserveBreach,
        expectedVersion,
      }
    );

    const res = NextResponse.json({
      transaction: result.transaction,
      reserveWarning: result.reserveWarning,
      cashStatus: result.cashStatus,
      db: sanitizeDatabaseForClient(result.snapshot.db),
      version: result.snapshot.version,
      runtimeInfo: buildRuntimeInfo(result.snapshot),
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
