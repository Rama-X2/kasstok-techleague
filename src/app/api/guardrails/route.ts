import { NextRequest, NextResponse } from "next/server";
import { getDatabase, updateGuardrails } from "@/lib/db/store";
import { GuardrailPolicy } from "@/types/kasstok";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest) {
  try {
    const patch = (await req.json()) as Partial<GuardrailPolicy>;
    const updated = await updateGuardrails({
      ...(typeof patch.maxAutoSpendRp === "number"
        ? { maxAutoSpendRp: Math.max(0, Math.round(patch.maxAutoSpendRp)) }
        : {}),
      ...(typeof patch.minSafeCashReserveRp === "number"
        ? {
            minSafeCashReserveRp: Math.max(
              0,
              Math.round(patch.minSafeCashReserveRp)
            ),
          }
        : {}),
      ...(typeof patch.maxAutoDiscountPercent === "number"
        ? {
            maxAutoDiscountPercent: Math.min(
              60,
              Math.max(0, Math.round(patch.maxAutoDiscountPercent))
            ),
          }
        : {}),
      ...(typeof patch.requireApprovalForExternalWebhook === "boolean"
        ? {
            requireApprovalForExternalWebhook:
              patch.requireApprovalForExternalWebhook,
          }
        : {}),
      ...(typeof patch.alertRecipientEmail === "string" &&
      patch.alertRecipientEmail.trim()
        ? { alertRecipientEmail: patch.alertRecipientEmail.trim() }
        : {}),
    });

    return NextResponse.json({
      guardrails: updated,
      db: getDatabase(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal memperbarui Policy Guardrails.",
      },
      { status: 400 }
    );
  }
}
