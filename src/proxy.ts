import { NextRequest, NextResponse } from "next/server";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function buildCsp(nonce: string): string {
  const isDev = process.env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    // React inline style attributes still require 'unsafe-inline' for styles (no script risk).
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

/** Host the browser addressed (honours one reverse-proxy hop via X-Forwarded-Host). */
function requestHost(req: NextRequest): string | null {
  const fwd = req.headers.get("x-forwarded-host");
  if (fwd) return fwd.split(",")[0]!.trim().toLowerCase();
  return req.headers.get("host")?.toLowerCase() ?? null;
}

/**
 * CSRF defence in depth for state-changing API calls (the session cookie is already SameSite=Lax):
 * a browser request whose Origin is another site, or that the browser marks cross-site, is refused.
 * Non-browser clients (no Origin, no Sec-Fetch-Site) are unaffected.
 */
function isCrossSiteMutation(req: NextRequest): boolean {
  if (SAFE_METHODS.has(req.method)) return false;
  const origin = req.headers.get("origin");
  if (origin && origin !== "null") {
    try {
      const host = requestHost(req);
      return !host || new URL(origin).host.toLowerCase() !== host;
    } catch {
      return true;
    }
  }
  if (origin === "null") return true;
  return req.headers.get("sec-fetch-site") === "cross-site";
}

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (pathname.startsWith("/api/")) {
    if (isCrossSiteMutation(req)) {
      return NextResponse.json(
        { error: "Yêu cầu bị từ chối: nguồn gửi không hợp lệ (CSRF).", code: "CSRF_ORIGIN_REJECTED" },
        { status: 403 }
      );
    }
    return NextResponse.next();
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = buildCsp(nonce);
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon.ico|.*\.(?:png|jpg|jpeg|svg|webp|ico)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
