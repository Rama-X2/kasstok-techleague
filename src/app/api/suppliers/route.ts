import { NextRequest, NextResponse } from "next/server";
import { createSupplierInStore } from "@/lib/db/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      name?: string;
      city?: string;
      email?: string;
      leadTimeDays?: number;
      paymentTerms?: string;
      productIds?: string[];
    };

    if (!body.name?.trim() || !body.email?.trim()) {
      return NextResponse.json(
        { error: "Nama pemasok dan alamat Email pemasok wajib diisi." },
        { status: 400 }
      );
    }

    const result = await createSupplierInStore({
      name: body.name,
      city: body.city || "Bandung",
      email: body.email,
      leadTimeDays: Number(body.leadTimeDays ?? 2),
      paymentTerms: body.paymentTerms || "Transfer Lunas",
      productIds: body.productIds,
    });

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Gagal menambahkan pemasok.",
      },
      { status: 400 }
    );
  }
}
