import type { ErrorKind } from "@prisma/client";

/**
 * Every platform failure is classified so the engine knows what to do:
 *  TRANSIENT       network/5xx: retry with exponential backoff
 *  RATE_LIMIT      429/quota: retry after the platform's hint (or backoff)
 *  AUTH            token expired/revoked: pause account, ask user to reconnect
 *  PERMANENT       invalid content/permissions: never retry automatically
 *  UNKNOWN_OUTCOME request may have succeeded: never retry blindly (duplicate risk)
 */
export class PublishError extends Error {
  constructor(
    public kind: ErrorKind,
    message: string,
    public code?: string,
    public retryAfterSec?: number,
  ) {
    super(message);
  }
}

export const transient = (m: string, code?: string) => new PublishError("TRANSIENT", m, code);
export const permanent = (m: string, code?: string) => new PublishError("PERMANENT", m, code);
export const authError = (m: string, code?: string) => new PublishError("AUTH", m, code);
export const rateLimited = (m: string, retryAfterSec?: number, code?: string) => new PublishError("RATE_LIMIT", m, code, retryAfterSec);

export function toPublishError(err: unknown): PublishError {
  if (err instanceof PublishError) return err;
  const e = err as { code?: string; name?: string; message?: string };
  const netCodes = ["ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EAI_AGAIN", "ENOTFOUND", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT"];
  if ((e?.code && netCodes.includes(e.code)) || e?.name === "AbortError" || e?.name === "TimeoutError" || /fetch failed/i.test(e?.message ?? ""))
    return transient(`Network error: ${e?.message ?? "unknown"}`, e?.code);
  return permanent(e?.message ?? "Unexpected error", "internal");
}

/** Exponential backoff with full jitter: 1m, 2m, 4m, 8m ... capped at 1h. */
export function backoffMs(attempt: number, baseMs = 60_000, capMs = 3_600_000, rand = Math.random): number {
  const exp = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(exp / 2 + rand() * (exp / 2));
}
