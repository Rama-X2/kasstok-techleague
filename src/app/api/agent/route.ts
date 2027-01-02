import { NextRequest, NextResponse } from "next/server";
import { AgentConstraintsInput, runKasStokAgent } from "@/lib/agent/engine";
import {
  buildRuntimeInfo,
  enforceRateLimit,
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
import { AgentIntent } from "@/types/kasstok";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const VALID_INTENTS: readonly AgentIntent[] = [
  "RESTOCK",
  "REPORT",
  "CUSTOMERS",
  "DISCOUNT",
  "LOW_STOCK_ALERT",
  "READ_ONLY",
];

export async function POST(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const body = await readJsonBodyWithLimit(req, 512 * 1024);

    const prompt = asBoundedString(body.prompt, {
      field: "prompt",
      required: true,
      maxLen: 8_000,
    });

    const intent = asEnumValue(body.intent, VALID_INTENTS, "intent", false);
    const previousInteractionId = asBoundedString(body.previousInteractionId, {
      field: "previousInteractionId",
      required: false,
      maxLen: 200,
    });
    const startNewThread = asOptionalBoolean(
      body.startNewThread,
      "startNewThread",
      false
    );
    const isAdaptiveReplan = asOptionalBoolean(
      body.isAdaptiveReplan,
      "isAdaptiveReplan",
      false
    );
    const replanOfApprovalId =
      body.replanOfApprovalId !== undefined && body.replanOfApprovalId !== null
        ? asIdString(body.replanOfApprovalId, "replanOfApprovalId", true)
        : undefined;
    const replanReason = asBoundedString(body.replanReason, {
      field: "replanReason",
      required: false,
      maxLen: 500,
    });
    const csvContent = asBoundedString(body.csvContent, {
      field: "csvContent",
      required: false,
      maxLen: 350_000,
    });
    const csvFileName = asBoundedString(body.csvFileName, {
      field: "csvFileName",
      required: false,
      maxLen: 120,
    });
    const expectedVersion = asOptionalVersion(body.expectedVersion);

    let constraints: AgentConstraintsInput | undefined;
    if (body.constraints !== undefined && body.constraints !== null) {
      if (!isPlainObject(body.constraints)) {
        throw new ValidationError("Kolom constraints harus berupa objek.");
      }
      constraints = {};
      if (
        body.constraints.maxBudgetRp !== undefined &&
        body.constraints.maxBudgetRp !== null
      ) {
        constraints.maxBudgetRp = asSafeInteger(body.constraints.maxBudgetRp, {
          field: "constraints.maxBudgetRp",
          min: 0,
          max: 1_000_000_000_000,
        });
      }
      if (
        body.constraints.maxDiscountPercent !== undefined &&
        body.constraints.maxDiscountPercent !== null
      ) {
        constraints.maxDiscountPercent = asSafeInteger(
          body.constraints.maxDiscountPercent,
          {
            field: "constraints.maxDiscountPercent",
            min: 0,
            max: 100,
          }
        );
      }
      if (body.constraints.productIds !== undefined) {
        if (
          !Array.isArray(body.constraints.productIds) ||
          body.constraints.productIds.length > 50
        ) {
          throw new ValidationError(
            "Kolom constraints.productIds harus berupa daftar maksimal 50 SKU/ID."
          );
        }
        constraints.productIds = body.constraints.productIds.map((id, idx) =>
          asIdString(id, `constraints.productIds[${idx}]`, true)
        );
      }
    }

    await enforceRateLimit(session.sessionId, "AGENT");

    const { run, planId, newApprovals, generatedReports, snapshot } =
      await runKasStokAgent({
        sessionId: session.sessionId,
        userPrompt: prompt,
        intent,
        previousInteractionId: previousInteractionId || undefined,
        startNewThread,
        isAdaptiveReplan,
        replanOfApprovalId,
        replanReason: replanReason || undefined,
        constraints,
        csvContent: csvContent || undefined,
        csvFileName: csvFileName || undefined,
        expectedVersion,
      });

    const { interactionId: _omitInteractionId, ...clientSafeRun } = run;
    void _omitInteractionId;

    const res = NextResponse.json({
      run: clientSafeRun,
      runId: run.id,
      planId,
      newApprovals,
      generatedReports,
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
