import { cookies, headers } from "next/headers";
import {
  buildRuntimeInfo,
  loadSessionSnapshot,
  sanitizeDatabaseForClient,
} from "@/lib/db/store";
import {
  generateSessionId,
  isValidSessionId,
  SESSION_COOKIE_NAME,
  SESSION_HEADER_NAME,
} from "@/lib/session";
import { StoreUnavailableError } from "@/lib/validation";
import { KasStokWorkspace } from "@/components/KasStokWorkspace";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const hdrs = await headers();
  const cookieStore = await cookies();

  const headerSid = hdrs.get(SESSION_HEADER_NAME);
  const cookieSid = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const sessionId = isValidSessionId(headerSid)
    ? headerSid
    : isValidSessionId(cookieSid)
      ? cookieSid
      : generateSessionId();

  try {
    const snapshot = await loadSessionSnapshot(sessionId);
    const clientDb = sanitizeDatabaseForClient(snapshot.db);
    const runtimeInfo = buildRuntimeInfo(snapshot);

    return <KasStokWorkspace initialDb={clientDb} runtimeInfo={runtimeInfo} />;
  } catch (err) {
    const message =
      err instanceof StoreUnavailableError
        ? err.message
        : "Layanan penyimpanan data sesi sementara tidak dapat diakses.";

    return (
      <main className="flex min-h-screen items-center justify-center bg-[#EEF2F7] p-6">
        <div className="max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-rose-50 font-mono text-sm font-bold text-rose-700">
            503
          </div>
          <h1 className="text-base font-bold text-slate-900">
            Penyimpanan Data Sementara Tidak Tersedia
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            {message}
          </p>
          <a
            href="/"
            className="mt-4 inline-flex items-center justify-center rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-blue-700"
          >
            Coba Lagi
          </a>
        </div>
      </main>
    );
  }
}
