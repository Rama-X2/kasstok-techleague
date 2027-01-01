import { NextRequest, NextResponse } from "next/server";
import {
  buildRuntimeInfo,
  createSupplierInSession,
  deleteSupplierFromSession,
  sanitizeDatabaseForClient,
  updateSupplierInSession,
} from "@/lib/db/store";
import {
  attachSessionResponseHeaders,
  resolveSessionFromRequest,
} from "@/lib/session";
import {
  asBoundedString,
  asIdString,
  asOptionalVersion,
  assertSyntheticDemoEmail,
  asSafeInteger,
  readJsonBodyWithLimit,
  toSafeErrorPayload,
  ValidationError,
} from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const body = await readJsonBodyWithLimit(req, 64 * 1024);

    const name = asBoundedString(body.name, {
      field: "name",
      required: true,
      minLen: 2,
      maxLen: 120,
    });
    const city =
      asBoundedString(body.city, {
        field: "city",
        required: false,
        maxLen: 60,
      }) || "Bandung";
    const email = assertSyntheticDemoEmail(body.email, "Email pemasok");
    const leadTimeDays = asSafeInteger(body.leadTimeDays, {
      field: "leadTimeDays",
      defaultValue: 2,
      min: 1,
      max: 30,
    });
    const paymentTerms =
      asBoundedString(body.paymentTerms, {
        field: "paymentTerms",
        required: false,
        maxLen: 100,
      }) || "Transfer Lunas";

    let productIds: string[] | undefined;
    if (body.productIds !== undefined) {
      if (!Array.isArray(body.productIds) || body.productIds.length > 50) {
        throw new ValidationError("Daftar productIds maksimal 50 item.");
      }
      productIds = body.productIds.map((id, idx) =>
        asIdString(id, `productIds[${idx}]`, true)
      );
    }

    const expectedVersion = asOptionalVersion(body.expectedVersion);

    const { supplier, snapshot } = await createSupplierInSession(
      session.sessionId,
      {
        name,
        city,
        email,
        leadTimeDays,
        paymentTerms,
        productIds,
        expectedVersion,
      }
    );

    const res = NextResponse.json({
      supplier,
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

export async function PUT(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const body = await readJsonBodyWithLimit(req, 64 * 1024);

    const supplierId = asIdString(body.supplierId, "supplierId", true);
    const name =
      body.name !== undefined
        ? asBoundedString(body.name, {
            field: "name",
            required: true,
            minLen: 2,
            maxLen: 120,
          })
        : undefined;
    const city =
      body.city !== undefined
        ? asBoundedString(body.city, {
            field: "city",
            required: true,
            maxLen: 60,
          })
        : undefined;
    const email =
      body.email !== undefined
        ? assertSyntheticDemoEmail(body.email, "Email pemasok")
        : undefined;
    const leadTimeDays =
      body.leadTimeDays !== undefined
        ? asSafeInteger(body.leadTimeDays, {
            field: "leadTimeDays",
            min: 1,
            max: 30,
          })
        : undefined;
    const paymentTerms =
      body.paymentTerms !== undefined
        ? asBoundedString(body.paymentTerms, {
            field: "paymentTerms",
            required: true,
            maxLen: 100,
          })
        : undefined;
    const expectedVersion = asOptionalVersion(body.expectedVersion);

    const { supplier, snapshot } = await updateSupplierInSession(
      session.sessionId,
      {
        supplierId,
        name,
        city,
        email,
        leadTimeDays,
        paymentTerms,
        expectedVersion,
      }
    );

    const res = NextResponse.json({
      supplier,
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

export async function DELETE(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const { searchParams } = new URL(req.url);
    const supplierId = asIdString(searchParams.get("id"), "id", true);
    const expectedVersionParam = searchParams.get("expectedVersion");
    const expectedVersion = expectedVersionParam
      ? asOptionalVersion(Number(expectedVersionParam))
      : undefined;

    const { staleApprovalsCount, snapshot } = await deleteSupplierFromSession(
      session.sessionId,
      supplierId,
      expectedVersion
    );

    const res = NextResponse.json({
      staleApprovalsCount,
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
