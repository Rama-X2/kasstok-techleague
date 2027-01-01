import crypto from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

export const SESSION_COOKIE_NAME = "kasstok_sid";
export const SESSION_HEADER_NAME = "x-kasstok-session-id";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

const SESSION_ID_RE = /^ses_[a-f0-9]{32}$/;

export function isValidSessionId(value: unknown): value is string {
  return typeof value === "string" && SESSION_ID_RE.test(value);
}

export function generateSessionId(): string {
  return `ses_${crypto.randomBytes(16).toString("hex")}`;
}

export function getSessionCookieOptions(isHttps: boolean) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isHttps,
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  };
}

export function isRequestHttps(req: NextRequest): boolean {
  const forwardedProto = req.headers.get("x-forwarded-proto");
  if (forwardedProto) {
    return forwardedProto.split(",")[0]?.trim().toLowerCase() === "https";
  }
  return req.nextUrl.protocol === "https:";
}

/**
 * Resolves the authenticated-anonymous demo session strictly from middleware-validated header
 * or HttpOnly cookie. NEVER reads store/session IDs from request query or body.
 */
export function resolveSessionFromRequest(req: NextRequest): {
  sessionId: string;
  isNew: boolean;
} {
  const fromHeader = req.headers.get(SESSION_HEADER_NAME);
  if (isValidSessionId(fromHeader)) {
    return { sessionId: fromHeader, isNew: false };
  }
  const fromCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (isValidSessionId(fromCookie)) {
    return { sessionId: fromCookie, isNew: false };
  }
  return { sessionId: generateSessionId(), isNew: true };
}

export function attachSessionResponseHeaders(
  res: NextResponse,
  req: NextRequest,
  session: { sessionId: string; isNew: boolean }
): NextResponse {
  res.headers.set("Cache-Control", "no-store, private, max-age=0");
  res.headers.set("Vary", "Cookie");
  if (session.isNew) {
    res.cookies.set(
      SESSION_COOKIE_NAME,
      session.sessionId,
      getSessionCookieOptions(isRequestHttps(req))
    );
  }
  return res;
}
