import { NextRequest, NextResponse } from "next/server";
import {
  resolvePendingApproval,
  ResolveApprovalInput,
} from "@/lib/agent/tools";
import { clearPendingApprovals, getDatabase } from "@/lib/db/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as ResolveApprovalInput;
    if (!body.approvalId || !body.decision) {
      return NextResponse.json(
        { error: "Parameter approvalId dan decision wajib diisi." },
        { status: 400 }
      );
    }

    const result = await resolvePendingApproval(body);
    return NextResponse.json({
      ...result,
      db: getDatabase(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal memproses keputusan Human-in-the-Loop.",
      },
      { status: 400 }
    );
  }
}

export async function DELETE() {
  const db = await clearPendingApprovals();
  return NextResponse.json({ db });
}
