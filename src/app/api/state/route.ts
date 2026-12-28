import { NextResponse } from "next/server";
import { isSupabaseConfigured, loadDatabase } from "@/lib/db/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const db = await loadDatabase();
  const geminiConfigured = Boolean(
    (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim()
  );
  const resendConfigured = Boolean(process.env.RESEND_API_KEY?.trim());

  const configuredModel = (
    process.env.GEMINI_MODEL || "gemini-3.5-flash-lite"
  ).trim();
  const activeGeminiModel =
    process.env.VERCEL && configuredModel === "gemini-helium"
      ? "gemini-3.5-flash-lite"
      : configuredModel;

  return NextResponse.json({
    db,
    runtimeInfo: {
      geminiConfigured,
      geminiModel: activeGeminiModel,
      resendConfigured,
      supabaseConfigured: isSupabaseConfigured(),
    },
  });
}
