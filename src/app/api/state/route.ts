import { NextRequest, NextResponse } from "next/server";
import {
  buildRuntimeInfo,
  loadSessionSnapshot,
  sanitizeDatabaseForClient,
} from "@/lib/db/store";
import {
  attachSessionResponseHeaders,
  resolveSessionFromRequest,
} from "@/lib/session";
import { toSafeErrorPayload } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = resolveSessionFromRequest(req);
  try {
    const snapshot = await loadSessionSnapshot(session.sessionId);
    const res = NextResponse.json({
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
