import { NextRequest, NextResponse } from "next/server";
import { executeAgentTool } from "@/lib/agent/tools";
import {
  flushDatabaseToCloud,
  getDatabase,
  loadDatabase,
} from "@/lib/db/store";
import { BusinessReportType } from "@/types/kasstok";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    await loadDatabase();
    const body = (await req.json()) as {
      reportType?: BusinessReportType;
      customTitle?: string;
    };

    const reportType = body.reportType || "EXECUTIVE_SUMMARY";
    const outcome = executeAgentTool("generate_business_report", {
      report_type: reportType,
      custom_title: body.customTitle,
    });

    await flushDatabaseToCloud();
    return NextResponse.json({
      report: outcome.generatedReport,
      db: getDatabase(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal menyusun dokumen laporan.",
      },
      { status: 400 }
    );
  }
}
