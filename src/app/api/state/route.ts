import { NextResponse } from "next/server";
import { isSupabaseConfigured, loadDatabase } from "@/lib/db/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const db = await loadDatabase();
  const geminiConfigured = Boolean(
    (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim()
  );
  const resendConfigured = Boolean(process.env.RESEND_API_KEY?.trim());

  return NextResponse.json({
    db,
    runtimeInfo: {
      geminiConfigured,
      geminiModel: (process.env.GEMINI_MODEL || "gemini-helium").trim(),
      resendConfigured,
      supabaseConfigured: isSupabaseConfigured(),
    },
  });
}
