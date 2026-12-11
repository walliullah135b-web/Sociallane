import { PublishError, authError, permanent, rateLimited, transient } from "../publishing/errors";

export interface PlatformResponse<T = any> {
  status: number;
  headers: Headers;
  data: T;
}

export type Classifier = (status: number, data: any, headers: Headers) => PublishError | null;

/**
 * fetch wrapper for platform APIs: timeouts, JSON parsing, and conversion of
 * failures into classified PublishErrors. Platform-specific classifiers run
 * first; the generic HTTP-status rules are the fallback.
 */
export async function platformFetch<T = any>(
  url: string,
  init: RequestInit & { timeoutMs?: number; label: string; classify?: Classifier; okStatuses?: number[] },
): Promise<PlatformResponse<T>> {
  const { timeoutMs = 60_000, label, classify, okStatuses, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const e = err as Error;
    throw transient(`${label}: network error (${e.name}: ${e.message})`, "network");
  }
  const text = await res.text();
  let data: any = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON body */
  }
  const ok = okStatuses ? okStatuses.includes(res.status) : res.ok;
  if (ok) return { status: res.status, headers: res.headers, data };

  const specific = classify?.(res.status, data, res.headers);
  if (specific) throw specific;
  throw classifyHttp(label, res.status, data, res.headers);
}

export function classifyHttp(label: string, status: number, data: any, headers: Headers): PublishError {
  const msg = `${label}: ${extractMessage(data) ?? `HTTP ${status}`}`;
  if (status === 401) return authError(msg, `http_${status}`);
  if (status === 429) return rateLimited(msg, retryAfter(headers), `http_${status}`);
  if (status >= 500 || status === 408) return transient(msg, `http_${status}`);
  return permanent(msg, `http_${status}`);
}

export function retryAfter(headers: Headers): number | undefined {
  const ra = headers.get("retry-after");
  if (ra && /^\d+$/.test(ra)) return Number(ra);
  const reset = headers.get("x-rate-limit-reset");
  if (reset && /^\d+$/.test(reset)) return Math.max(1, Number(reset) - Math.floor(Date.now() / 1000));
  return undefined;
}

export function extractMessage(data: any): string | undefined {
  if (!data) return undefined;
  if (typeof data === "string") return data.slice(0, 300);
  return (
    data.error?.message ??
    data.error_description ??
    (typeof data.error === "string" ? data.error : undefined) ??
    data.detail ??
    data.title ??
    data.errors?.[0]?.message ??
    data.message
  );
}

export function form(body: Record<string, string | number | boolean | undefined | null>): URLSearchParams {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(body)) if (v !== undefined && v !== null) p.set(k, String(v));
  return p;
}

export function expiresIn(sec?: number | null): Date | null {
  return sec ? new Date(Date.now() + sec * 1000) : null;
}

export { PublishError };
