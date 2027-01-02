import { NextRequest, NextResponse } from "next/server";
import {
  buildRuntimeInfo,
  createProductInSession,
  deleteProductFromSession,
  sanitizeDatabaseForClient,
  updateProductDetailsInSession,
  updateProductStockOrRecordSaleInSession,
} from "@/lib/db/store";
import {
  attachSessionResponseHeaders,
  resolveSessionFromRequest,
} from "@/lib/session";
import {
  asBoundedString,
  asEnumValue,
  asFiniteNumber,
  asIdString,
  asOptionalBoolean,
  asOptionalVersion,
  asSafeInteger,
  readJsonBodyWithLimit,
  toSafeErrorPayload,
  ValidationError,
} from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const body = await readJsonBodyWithLimit(req, 64 * 1024);

    const sku = asBoundedString(body.sku, {
      field: "sku",
      required: true,
      minLen: 2,
      maxLen: 40,
    });
    if (!/^[A-Za-z0-9_.-]+$/.test(sku)) {
      throw new ValidationError(
        "Kode SKU hanya boleh berisi huruf, angka, titik, garis bawah, atau tanda hubung."
      );
    }

    const name = asBoundedString(body.name, {
      field: "name",
      required: true,
      minLen: 2,
      maxLen: 140,
    });
    const category =
      asBoundedString(body.category, {
        field: "category",
        required: false,
        maxLen: 60,
      }) || "Produk UMKM";
    const unit =
      asBoundedString(body.unit, {
        field: "unit",
        required: false,
        maxLen: 20,
      }) || "pcs";
    const currentStock = asSafeInteger(body.currentStock, {
      field: "currentStock",
      defaultValue: 10,
      min: 0,
      max: 100_000,
    });
    const reorderPoint = asSafeInteger(body.reorderPoint, {
      field: "reorderPoint",
      defaultValue: 15,
      min: 1,
      max: 100_000,
    });
    const optimalStock = asSafeInteger(body.optimalStock, {
      field: "optimalStock",
      defaultValue: Math.max(40, reorderPoint + 5),
      min: 1,
      max: 200_000,
    });
    const dailySalesVelocity = asFiniteNumber(body.dailySalesVelocity, {
      field: "dailySalesVelocity",
      defaultValue: 2,
      min: 0,
      max: 10_000,
    });
    const costPriceRp = asSafeInteger(body.costPriceRp, {
      field: "costPriceRp",
      defaultValue: 35_000,
      min: 1_000,
      max: 1_000_000_000,
    });
    const sellingPriceRp = asSafeInteger(body.sellingPriceRp, {
      field: "sellingPriceRp",
      defaultValue: 69_000,
      min: 1_000,
      max: 1_000_000_000,
    });
    const supplierId =
      body.supplierId !== undefined && body.supplierId !== ""
        ? asIdString(body.supplierId, "supplierId", false)
        : undefined;
    const expectedVersion = asOptionalVersion(body.expectedVersion);

    const { product, snapshot } = await createProductInSession(
      session.sessionId,
      {
        sku,
        name,
        category,
        currentStock,
        reorderPoint,
        optimalStock,
        dailySalesVelocity,
        costPriceRp,
        sellingPriceRp,
        unit,
        supplierId: supplierId || undefined,
        expectedVersion,
      }
    );

    const res = NextResponse.json({
      product,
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

export async function PATCH(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const body = await readJsonBodyWithLimit(req, 32 * 1024);

    const productId = asIdString(body.productId, "productId", true);
    // Strict enum validation: unknown mode MUST return 400 and NEVER become SET_STOCK!
    const mode = asEnumValue(
      body.mode,
      ["RECORD_SALE", "SET_STOCK", "RESTOCK_MANUAL"] as const,
      "mode",
      true
    )!;
    const quantity = asSafeInteger(body.quantity, {
      field: "quantity",
      required: true,
      min: mode === "SET_STOCK" ? 0 : 1,
      max: 100_000,
    });
    const channel = asBoundedString(body.channel, {
      field: "channel",
      required: false,
      maxLen: 80,
    });
    const expectedVersion = asOptionalVersion(body.expectedVersion);

    const result = await updateProductStockOrRecordSaleInSession(
      session.sessionId,
      {
        productId,
        mode,
        quantity,
        channel: channel || undefined,
        expectedVersion,
      }
    );

    const res = NextResponse.json({
      product: result.product,
      previousStatus: result.previousStatus,
      transitionedToWorseStatus: result.transitionedToWorseStatus,
      droppedIntoLowStock: result.droppedIntoLowStock,
      saleRevenueRp: result.saleRevenueRp,
      saleProfitRp: result.saleProfitRp,
      db: sanitizeDatabaseForClient(result.snapshot.db),
      version: result.snapshot.version,
      runtimeInfo: buildRuntimeInfo(result.snapshot),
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

export async function PUT(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const body = await readJsonBodyWithLimit(req, 64 * 1024);

    const productId = asIdString(body.productId, "productId", true);
    const name =
      body.name !== undefined
        ? asBoundedString(body.name, {
            field: "name",
            required: true,
            minLen: 2,
            maxLen: 140,
          })
        : undefined;
    const category =
      body.category !== undefined
        ? asBoundedString(body.category, {
            field: "category",
            required: true,
            maxLen: 60,
          })
        : undefined;
    const unit =
      body.unit !== undefined
        ? asBoundedString(body.unit, {
            field: "unit",
            required: true,
            maxLen: 20,
          })
        : undefined;
    const reorderPoint =
      body.reorderPoint !== undefined
        ? asSafeInteger(body.reorderPoint, {
            field: "reorderPoint",
            min: 1,
            max: 100_000,
          })
        : undefined;
    const optimalStock =
      body.optimalStock !== undefined
        ? asSafeInteger(body.optimalStock, {
            field: "optimalStock",
            min: 1,
            max: 200_000,
          })
        : undefined;
    const dailySalesVelocity =
      body.dailySalesVelocity !== undefined
        ? asFiniteNumber(body.dailySalesVelocity, {
            field: "dailySalesVelocity",
            min: 0,
            max: 10_000,
          })
        : undefined;
    const costPriceRp =
      body.costPriceRp !== undefined
        ? asSafeInteger(body.costPriceRp, {
            field: "costPriceRp",
            min: 1_000,
            max: 1_000_000_000,
          })
        : undefined;
    const sellingPriceRp =
      body.sellingPriceRp !== undefined
        ? asSafeInteger(body.sellingPriceRp, {
            field: "sellingPriceRp",
            min: 1_000,
            max: 1_000_000_000,
          })
        : undefined;
    const endActivePromo = asOptionalBoolean(
      body.endActivePromo,
      "endActivePromo",
      false
    );
    const expectedVersion = asOptionalVersion(body.expectedVersion);

    const { product, snapshot } = await updateProductDetailsInSession(
      session.sessionId,
      {
        productId,
        name,
        category,
        reorderPoint,
        optimalStock,
        dailySalesVelocity,
        costPriceRp,
        sellingPriceRp,
        unit,
        endActivePromo,
        expectedVersion,
      }
    );

    const res = NextResponse.json({
      product,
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

export async function DELETE(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const { searchParams } = new URL(req.url);
    const productId = asIdString(searchParams.get("id"), "id", true);
    const expectedVersionParam = searchParams.get("expectedVersion");
    const expectedVersion = expectedVersionParam
      ? asOptionalVersion(Number(expectedVersionParam))
      : undefined;

    const { staleApprovalsCount, snapshot } = await deleteProductFromSession(
      session.sessionId,
      productId,
      expectedVersion
    );

    const res = NextResponse.json({
      staleApprovalsCount,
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
