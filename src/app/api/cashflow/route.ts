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

    if (!body.type || !body.amountRp) {
      return NextResponse.json(
        { error: "Jenis transaksi dan nominal Rupiah wajib diisi." },
        { status: 400 }
      );
    }

    const result = await recordManualCashTransaction({
      type: body.type,
      category: body.category || "Operasional Toko",
      amountRp: Number(body.amountRp),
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
