import { NextResponse, type NextRequest } from "next/server";

/**
 * - Strict, nonce-based Content Security Policy (blocks injected scripts / XSS).
 * - Fast redirect to /login for app pages without a session cookie. Real session
 *   validation always happens server-side in the app layout and API routes.
 */
const APP_PREFIXES = ["/dashboard", "/upload", "/library", "/ai", "/calendar", "/scheduled", "/queue", "/accounts", "/analytics", "/settings", "/notifications", "/bulk", "/admin"];

function storageOrigin(): string {
  const ep = process.env.S3_PUBLIC_ORIGIN || process.env.S3_ENDPOINT;
  if (process.env.STORAGE_DRIVER !== "s3" || !ep) return "";
  try {
    const u = new URL(ep);
    // R2/S3 presigned URLs use the bucket subdomain or path style on this host.
    return `${u.protocol}//${u.host} ${u.protocol}//*.${u.host}`;
  } catch {
    return "";
  }
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isApi = pathname.startsWith("/api/");

  if (!isApi && APP_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    const hasSession = req.cookies.has("__Host-sl_session") || req.cookies.has("sl_session");
    if (!hasSession) {
      const url = req.nextUrl.clone();
      url.pathname = "/login";
      url.search = `?next=${encodeURIComponent(pathname)}`;
      return NextResponse.redirect(url);
    }
  }
  if (isApi) return NextResponse.next();

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV !== "production";
  const store = storageOrigin();
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: https:`,
    `media-src 'self' blob: ${store}`.trim(),
    `connect-src 'self' ${store}${dev ? " ws:" : ""}`.trim(),
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(!dev && process.env.APP_URL?.startsWith("https:") ? ["upgrade-insecure-requests"] : []),
  ].join("; ");

  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("content-security-policy", csp);
  return res;
}

// API routes are excluded: middleware does nothing for them, and running it would make
// Next.js buffer (and cut off at 10 MB) request bodies such as video upload chunks.
export const config = {
  matcher: [{ source: "/((?!api/|_next/static|_next/image|favicon.ico|icon.svg).*)", missing: [{ type: "header", key: "next-router-prefetch" }] }],
};
