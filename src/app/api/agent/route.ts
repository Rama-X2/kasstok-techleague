import { NextRequest, NextResponse } from "next/server";
import { runKasStokAgent } from "@/lib/agent/engine";
import { getDatabase } from "@/lib/db/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      prompt?: string;
      previousInteractionId?: string;
      isAdaptiveReplan?: boolean;
      replanReason?: string;
    };
    const prompt = body.prompt?.trim();
    if (!prompt) {
      return NextResponse.json(
        { error: "Instruksi untuk agen tidak boleh kosong." },
        { status: 400 }
      );
    }

    const { run, newApprovals, generatedReports } = await runKasStokAgent({
      userPrompt: prompt,
      previousInteractionId: body.previousInteractionId,
      isAdaptiveReplan: body.isAdaptiveReplan,
      replanReason: body.replanReason,
    });

    return NextResponse.json({
      run,
      newApprovals,
      generatedReports,
      db: getDatabase(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Terjadi kesalahan saat mengeksekusi agen.",
      },
      { status: 500 }
    );
  }
}
