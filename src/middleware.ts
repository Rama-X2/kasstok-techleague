import { NextRequest, NextResponse } from "next/server";

const SESSION_COOKIE_NAME = "kasstok_sid";
const SESSION_HEADER_NAME = "x-kasstok-session-id";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;
const SESSION_ID_RE = /^ses_[a-f0-9]{32}$/;

function generateEdgeSessionId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    ""
  );
  return `ses_${hex}`;
}

export function middleware(req: NextRequest) {
  const existingCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const hasValidCookie =
    typeof existingCookie === "string" && SESSION_ID_RE.test(existingCookie);
  const sessionId = hasValidCookie ? existingCookie : generateEdgeSessionId();

  // Forward verified session ID to SSR and Route Handlers on the very first request
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set(SESSION_HEADER_NAME, sessionId);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  response.headers.set("Cache-Control", "no-store, private, max-age=0");
  response.headers.set("Vary", "Cookie");

  if (!hasValidCookie) {
    const forwardedProto = req.headers.get("x-forwarded-proto");
    const isHttps = forwardedProto
      ? forwardedProto.split(",")[0]?.trim().toLowerCase() === "https"
      : req.nextUrl.protocol === "https:";

    response.cookies.set(SESSION_COOKIE_NAME, sessionId, {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttps,
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
  }

  return response;
}

export const config = {
  matcher: ["/", "/api/:path*"],
};
