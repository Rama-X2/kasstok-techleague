import { NextRequest, NextResponse } from "next/server";
import {
  createSupplierInStore,
  deleteSupplierFromStore,
  updateSupplierInStore,
} from "@/lib/db/store";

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

    if (!body.name?.trim() || !body.email?.trim() || !body.email.includes("@")) {
      return NextResponse.json(
        { error: "Nama pemasok dan alamat Email pemasok valid wajib diisi." },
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

export async function PUT(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      supplierId?: string;
      name?: string;
      city?: string;
      email?: string;
      leadTimeDays?: number;
      paymentTerms?: string;
    };

    if (!body.supplierId) {
      return NextResponse.json(
        { error: "Parameter supplierId wajib diisi." },
        { status: 400 }
      );
    }

    const result = await updateSupplierInStore({
      supplierId: body.supplierId,
      name: body.name,
      city: body.city,
      email: body.email,
      leadTimeDays:
        body.leadTimeDays !== undefined ? Number(body.leadTimeDays) : undefined,
      paymentTerms: body.paymentTerms,
    });

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Gagal memperbarui data pemasok.",
      },
      { status: 400 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const supplierId = searchParams.get("id");
    if (!supplierId) {
      return NextResponse.json(
        { error: "Parameter id pemasok wajib diisi." },
        { status: 400 }
      );
    }

    const db = await deleteSupplierFromStore(supplierId);
    return NextResponse.json({ db });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Gagal menghapus pemasok.",
      },
      { status: 400 }
    );
  }
}
