import { NextRequest, NextResponse } from "next/server";
import { executeAgentTool } from "@/lib/agent/tools";
import {
  buildRuntimeInfo,
  commitSessionMutation,
  sanitizeDatabaseForClient,
} from "@/lib/db/store";
import {
  attachSessionResponseHeaders,
  resolveSessionFromRequest,
} from "@/lib/session";
import {
  asBoundedString,
  asEnumValue,
  asOptionalVersion,
  readJsonBodyWithLimit,
  toSafeErrorPayload,
} from "@/lib/validation";
import { BusinessReportType } from "@/types/kasstok";

export const dynamic = "force-dynamic";

const VALID_REPORT_TYPES: readonly BusinessReportType[] = [
  "SALES_ORDERS",
  "INVENTORY_STOCK",
  "PROCUREMENT_PO",
  "EXECUTIVE_SUMMARY",
];

export async function POST(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const body = await readJsonBodyWithLimit(req, 32 * 1024);

    const reportType =
      asEnumValue(
        body.reportType,
        VALID_REPORT_TYPES,
        "reportType",
        false
      ) ?? "EXECUTIVE_SUMMARY";
    const customTitle = asBoundedString(body.customTitle, {
      field: "customTitle",
      required: false,
      maxLen: 140,
    });
    const expectedVersion = asOptionalVersion(body.expectedVersion);

    const { result, snapshot } = await commitSessionMutation({
      sessionId: session.sessionId,
      expectedVersion,
      mutate(draft) {
        const outcome = executeAgentTool(draft, "generate_business_report", {
          report_type: reportType,
          custom_title: customTitle || undefined,
        });
        return outcome.generatedReport;
      },
    });

    const res = NextResponse.json({
      report: result,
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
