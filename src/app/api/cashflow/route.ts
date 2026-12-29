import { NextRequest, NextResponse } from "next/server";
import { recordManualCashTransaction } from "@/lib/db/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      type?: "IN" | "OUT";
      category?: string;
      amountRp?: number;
      description?: string;
    };

    const amountRp = Number(body.amountRp);
    if (
      (body.type !== "IN" && body.type !== "OUT") ||
      !Number.isFinite(amountRp) ||
      amountRp < 1000
    ) {
      return NextResponse.json(
        {
          error:
            "Jenis transaksi harus IN/OUT dan nominal minimal Rp1.000 (tidak boleh negatif).",
        },
        { status: 400 }
      );
    }

    const result = await recordManualCashTransaction({
      type: body.type,
      category: body.category || "Operasional Toko",
      amountRp,
      description: body.description || "Pencatatan kas manual",
    });

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal mencatat transaksi kas.",
      },
      { status: 400 }
    );
  }
}
