import { NextResponse, type NextRequest } from "next/server";
import { ZodError, type ZodTypeAny, type output } from "zod";
import { ApiError, badRequest, forbidden } from "./errors";
import { env } from "./env";

/**
 * Client IP for rate limiting and audit logs. The left-most X-Forwarded-For entry is
 * client-controlled, so we take the entry appended by our own trusted proxy:
 * TRUST_PROXY_HOPS=1 (default) means one reverse proxy/load balancer in front of the app.
 */
export function clientIp(req: NextRequest): string {
  const hops = Math.max(1, Number(process.env.TRUST_PROXY_HOPS ?? 1) || 1);
  const parts = (req.headers.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const ip = parts.length ? parts[Math.max(0, parts.length - hops)] : req.headers.get("x-real-ip");
  return (ip || "unknown").slice(0, 64);
}

/**
 * CSRF defence for cookie-authenticated mutations: the browser always sends
 * Origin on cross-site POST/PUT/PATCH/DELETE, so we require it to match our own
 * origin. Combined with SameSite=Lax cookies this blocks cross-site requests.
 */
export function assertSameOrigin(req: NextRequest) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return;
  const origin = req.headers.get("origin");
  const allowed = new Set([new URL(env().APP_URL).origin]);
  const host = req.headers.get("host");
  if (host) {
    allowed.add(`https://${host}`);
    if (env().NODE_ENV !== "production") allowed.add(`http://${host}`);
  }
  if (!origin || !allowed.has(origin)) throw forbidden("Cross-site request blocked");
}

export async function parseJson<S extends ZodTypeAny>(req: NextRequest, schema: S): Promise<output<S>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw badRequest("Request body must be valid JSON");
  }
  return schema.parse(body);
}

export function parseQuery<S extends ZodTypeAny>(req: NextRequest, schema: S): output<S> {
  return schema.parse(Object.fromEntries(req.nextUrl.searchParams.entries()));
}

/** BigInt-safe JSON response. */
export function json(data: unknown, init?: ResponseInit) {
  const body = JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? Number(v) : v));
  return new NextResponse(body, { ...init, headers: { "content-type": "application/json", "cache-control": "no-store", ...init?.headers } });
}

type Ctx<P> = { params: Promise<P> };

/** Wraps a route handler with CSRF checks and uniform, non-leaky error handling. */
export function handler<P = Record<string, string>>(
  fn: (req: NextRequest, params: P) => Promise<Response | unknown>,
) {
  return async (req: NextRequest, ctx: Ctx<P>): Promise<Response> => {
    try {
      assertSameOrigin(req);
      const params = ctx?.params ? await ctx.params : ({} as P);
      const result = await fn(req, params);
      if (result instanceof Response) return result;
      return json(result ?? { ok: true });
    } catch (err) {
      return errorResponse(err);
    }
  };
}

export function errorResponse(err: unknown): Response {
  if (err instanceof ApiError) {
    return json({ error: { code: err.code, message: err.message, details: err.details } }, { status: err.status });
  }
  if (err instanceof ZodError) {
    const message = err.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ");
    return json({ error: { code: "validation_error", message, details: err.issues } }, { status: 400 });
  }
  console.error("[api] unhandled error", err);
  return json({ error: { code: "internal_error", message: "Something went wrong. Please try again." } }, { status: 500 });
}
