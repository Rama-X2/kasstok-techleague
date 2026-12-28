import { isSupabaseConfigured, loadDatabase } from "@/lib/db/store";
import { KasStokWorkspace } from "@/components/KasStokWorkspace";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const initialDb = await loadDatabase();
  const geminiConfigured = Boolean(
    (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim()
  );
  const resendConfigured = Boolean(process.env.RESEND_API_KEY?.trim());

  return (
    <KasStokWorkspace
      initialDb={initialDb}
      runtimeInfo={{
        geminiConfigured,
        geminiModel: (process.env.GEMINI_MODEL || "gemini-helium").trim(),
        resendConfigured,
        supabaseConfigured: isSupabaseConfigured(),
      }}
    />
  );
}
