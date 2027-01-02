import { NextRequest, NextResponse } from "next/server";
import {
  resolvePendingApprovalInSession,
  retryApprovalEmailInSession,
} from "@/lib/agent/tools";
import {
  buildRuntimeInfo,
  clearPendingApprovalsInSession,
  sanitizeDatabaseForClient,
} from "@/lib/db/store";
import {
  attachSessionResponseHeaders,
  resolveSessionFromRequest,
} from "@/lib/session";
import {
  asBoundedString,
  asEnumValue,
  asIdString,
  asOptionalBoolean,
  asOptionalVersion,
  asSafeInteger,
  isPlainObject,
  readJsonBodyWithLimit,
  toSafeErrorPayload,
  ValidationError,
} from "@/lib/validation";
import { RiskEscalationConfirmation } from "@/types/kasstok";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const body = await readJsonBodyWithLimit(req, 128 * 1024);

    const operation = asEnumValue(
      body.operation,
      ["RESOLVE", "RETRY_EMAIL"] as const,
      "operation",
      false
    );

    const approvalId = asIdString(body.approvalId, "approvalId", true);
    const expectedVersion = asOptionalVersion(body.expectedVersion);

    if (operation === "RETRY_EMAIL") {
      if (body.confirmed !== true) {
        throw new ValidationError(
          "Kirim ulang surel memerlukan konfirmasi eksplisit pemilik toko (confirmed: true)."
        );
      }
      const acknowledgeUnknownOutside24h = asOptionalBoolean(
        body.acknowledgeUnknownOutside24h,
        "acknowledgeUnknownOutside24h",
        false
      );
      const result = await retryApprovalEmailInSession(session.sessionId, {
        approvalId,
        confirmed: true,
        expectedVersion,
        acknowledgeUnknownOutside24h,
      });

      const res = NextResponse.json({
        approval: result.approval,
        createdPo: result.createdPo,
        emailDispatch: result.emailDispatch,
        db: sanitizeDatabaseForClient(result.snapshot.db),
        version: result.snapshot.version,
        runtimeInfo: buildRuntimeInfo(result.snapshot),
      });
      return attachSessionResponseHeaders(res, req, session);
    }

    const decision = asEnumValue(
      body.decision,
      ["APPROVE", "REJECT"] as const,
      "decision",
      true
    )!;

    const requestId =
      body.requestId !== undefined && body.requestId !== null
        ? asIdString(body.requestId, "requestId", false)
        : undefined;
    const draftVersion = asOptionalVersion(body.draftVersion, "draftVersion");
    const resolutionNote = asBoundedString(body.resolutionNote, {
      field: "resolutionNote",
      required: false,
      maxLen: 400,
    });
    const editedRecipientEmail = asBoundedString(body.editedRecipientEmail, {
      field: "editedRecipientEmail",
      required: false,
      maxLen: 100,
    });
    const editedPoNotes =
      body.editedPoNotes !== undefined
        ? asBoundedString(body.editedPoNotes, {
            field: "editedPoNotes",
            required: false,
            maxLen: 400,
          })
        : undefined;
    const editedBroadcastMessage =
      body.editedBroadcastMessage !== undefined
        ? asBoundedString(body.editedBroadcastMessage, {
            field: "editedBroadcastMessage",
            required: false,
            maxLen: 500,
          })
        : undefined;
    const editedAlertSubject =
      body.editedAlertSubject !== undefined
        ? asBoundedString(body.editedAlertSubject, {
            field: "editedAlertSubject",
            required: false,
            maxLen: 180,
          })
        : undefined;
    const editedAlertBody =
      body.editedAlertBody !== undefined
        ? asBoundedString(body.editedAlertBody, {
            field: "editedAlertBody",
            required: false,
            maxLen: 600,
          })
        : undefined;

    let editedPoItems: Array<{ productId: string; quantity: number }> | undefined;
    if (body.editedPoItems !== undefined) {
      if (
        !Array.isArray(body.editedPoItems) ||
        body.editedPoItems.length === 0 ||
        body.editedPoItems.length > 50
      ) {
        throw new ValidationError(
          "editedPoItems harus berupa array valid berisi 1 sampai 50 item."
        );
      }
      editedPoItems = body.editedPoItems.map((item, idx) => {
        if (!isPlainObject(item)) {
          throw new ValidationError(`editedPoItems[${idx}] harus berupa objek.`);
        }
        return {
          productId: asIdString(
            item.productId,
            `editedPoItems[${idx}].productId`,
            true
          ),
          quantity: asSafeInteger(item.quantity, {
            field: `editedPoItems[${idx}].quantity`,
            required: true,
            min: 1,
            max: 10_000,
          }),
        };
      });
    }

    let editedDiscounts:
      | Array<{ productId: string; discountPercent: number }>
      | undefined;
    if (body.editedDiscounts !== undefined) {
      if (
        !Array.isArray(body.editedDiscounts) ||
        body.editedDiscounts.length === 0 ||
        body.editedDiscounts.length > 50
      ) {
        throw new ValidationError(
          "editedDiscounts harus berupa array valid berisi 1 sampai 50 item."
        );
      }
      editedDiscounts = body.editedDiscounts.map((item, idx) => {
        if (!isPlainObject(item)) {
          throw new ValidationError(
            `editedDiscounts[${idx}] harus berupa objek.`
          );
        }
        return {
          productId: asIdString(
            item.productId,
            `editedDiscounts[${idx}].productId`,
            true
          ),
          discountPercent: asSafeInteger(item.discountPercent, {
            field: `editedDiscounts[${idx}].discountPercent`,
            required: true,
            min: 0,
            max: 100,
          }),
        };
      });
    }

    let riskEscalationConfirm: RiskEscalationConfirmation | undefined;
    if (
      body.riskEscalationConfirm !== undefined &&
      body.riskEscalationConfirm !== null
    ) {
      if (!isPlainObject(body.riskEscalationConfirm)) {
        throw new ValidationError(
          "Kolom riskEscalationConfirm harus berupa objek valid."
        );
      }
      const rc = body.riskEscalationConfirm;
      const confirmed = asOptionalBoolean(
        rc.confirmed,
        "riskEscalationConfirm.confirmed",
        false
      );
      const confirmApprovalId = asIdString(
        rc.approvalId,
        "riskEscalationConfirm.approvalId",
        true
      );
      const confirmDraftVersion = asSafeInteger(rc.draftVersion, {
        field: "riskEscalationConfirm.draftVersion",
        required: true,
        min: 1,
        max: 1_000_000,
      });
      const confirmTotalSpendRp = asSafeInteger(rc.totalSpendRp, {
        field: "riskEscalationConfirm.totalSpendRp",
        required: true,
        min: 0,
        max: 1_000_000_000_000,
      });
      riskEscalationConfirm = {
        confirmed,
        approvalId: confirmApprovalId,
        draftVersion: confirmDraftVersion,
        totalSpendRp: confirmTotalSpendRp,
      };
    }

    const result = await resolvePendingApprovalInSession(session.sessionId, {
      approvalId,
      decision,
      requestId: requestId || undefined,
      expectedVersion,
      draftVersion,
      resolutionNote: resolutionNote || undefined,
      editedRecipientEmail: editedRecipientEmail || undefined,
      editedPoItems,
      editedPoNotes,
      editedDiscounts,
      editedBroadcastMessage,
      editedAlertSubject,
      editedAlertBody,
      riskEscalationConfirm,
    });

    const res = NextResponse.json({
      approval: result.approval,
      createdPo: result.createdPo,
      emailDispatch: result.emailDispatch,
      alreadyProcessed: result.alreadyProcessed,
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

export async function DELETE(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const body = await readJsonBodyWithLimit(req, 16 * 1024);
    const reason = asBoundedString(body.reason, {
      field: "reason",
      required: false,
      maxLen: 300,
    });
    const expectedVersion = asOptionalVersion(body.expectedVersion);

    const { cancelledCount, snapshot } = await clearPendingApprovalsInSession(
      session.sessionId,
      reason || undefined,
      expectedVersion
    );

    const res = NextResponse.json({
      cancelledCount,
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
