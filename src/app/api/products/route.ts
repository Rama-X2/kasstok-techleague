import { NextRequest, NextResponse } from "next/server";
import {
  createProductInStore,
  deleteProductFromStore,
  updateProductDetailsInStore,
  updateProductStockOrRecordSale,
} from "@/lib/db/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      sku?: string;
      name?: string;
      category?: string;
      currentStock?: number;
      reorderPoint?: number;
      optimalStock?: number;
      dailySalesVelocity?: number;
      costPriceRp?: number;
      sellingPriceRp?: number;
      unit?: string;
      supplierId?: string;
    };

    if (!body.sku?.trim() || !body.name?.trim()) {
      return NextResponse.json(
        { error: "SKU dan Nama Produk wajib diisi." },
        { status: 400 }
      );
    }

    const result = await createProductInStore({
      sku: body.sku,
      name: body.name,
      category: body.category || "Produk UMKM",
      currentStock: Number(body.currentStock ?? 10),
      reorderPoint: Number(body.reorderPoint ?? 15),
      optimalStock: Number(body.optimalStock ?? 40),
      dailySalesVelocity: Number(body.dailySalesVelocity ?? 2),
      costPriceRp: Number(body.costPriceRp ?? 35000),
      sellingPriceRp: Number(body.sellingPriceRp ?? 69000),
      unit: body.unit || "pcs",
      supplierId: body.supplierId,
    });

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Gagal menambahkan produk baru.",
      },
      { status: 400 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      productId?: string;
      mode?: "RECORD_SALE" | "SET_STOCK" | "RESTOCK_MANUAL";
      quantity?: number;
      channel?: string;
    };

    if (!body.productId || !body.mode) {
      return NextResponse.json(
        { error: "Parameter productId dan mode wajib diisi." },
        { status: 400 }
      );
    }

    const result = await updateProductStockOrRecordSale({
      productId: body.productId,
      mode: body.mode,
      quantity: Number(body.quantity ?? 1),
      channel: body.channel,
    });

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Gagal memperbarui stok produk.",
      },
      { status: 400 }
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      productId?: string;
      name?: string;
      category?: string;
      reorderPoint?: number;
      optimalStock?: number;
      dailySalesVelocity?: number;
      costPriceRp?: number;
      sellingPriceRp?: number;
      unit?: string;
    };

    if (!body.productId) {
      return NextResponse.json(
        { error: "Parameter productId wajib diisi." },
        { status: 400 }
      );
    }

    const result = await updateProductDetailsInStore({
      productId: body.productId,
      name: body.name,
      category: body.category,
      reorderPoint: body.reorderPoint !== undefined ? Number(body.reorderPoint) : undefined,
      optimalStock: body.optimalStock !== undefined ? Number(body.optimalStock) : undefined,
      dailySalesVelocity:
        body.dailySalesVelocity !== undefined
          ? Number(body.dailySalesVelocity)
          : undefined,
      costPriceRp: body.costPriceRp !== undefined ? Number(body.costPriceRp) : undefined,
      sellingPriceRp:
        body.sellingPriceRp !== undefined ? Number(body.sellingPriceRp) : undefined,
      unit: body.unit,
    });

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Gagal memperbarui detail produk.",
      },
      { status: 400 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const productId = searchParams.get("id");
    if (!productId) {
      return NextResponse.json(
        { error: "Parameter id produk wajib diisi." },
        { status: 400 }
      );
    }
    const db = await deleteProductFromStore(productId);
    return NextResponse.json({ db });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal menghapus produk." },
      { status: 400 }
    );
  }
}
