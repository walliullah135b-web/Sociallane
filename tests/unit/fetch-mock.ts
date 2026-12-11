import { vi } from "vitest";

export interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}
type Responder = (call: Call) => { status?: number; json?: unknown; headers?: Record<string, string> } | Promise<{ status?: number; json?: unknown; headers?: Record<string, string> }>;

/** Minimal fetch router: [method, url-regex, responder]. Records every call. */
export function mockFetch(routes: [string, RegExp, Responder][]) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = (init.method ?? "GET").toUpperCase();
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((v, k) => (headers[k] = v));
    const call: Call = { method, url, headers, body: init.body };
    calls.push(call);
    const route = routes.find(([m, re]) => m === method && re.test(url));
    if (!route) throw new Error(`Unmocked request ${method} ${url}`);
    const r = await route[2](call);
    return new Response(r.json === undefined ? null : JSON.stringify(r.json), { status: r.status ?? 200, headers: r.headers });
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

export function fakeCtx(over: Partial<{ state: Record<string, unknown>; options: Record<string, unknown>; size: number; mime: string; username: string }> = {}) {
  let state = { ...(over.state ?? {}) };
  const size = over.size ?? 1000;
  const logs: string[] = [];
  return {
    logs,
    ctx: {
      post: { id: "p1", title: "Beach day", caption: "Waves at sunset", description: "", hashtags: ["#beach", "#sunset"], options: over.options ?? {}, idempotencyKey: "k1" },
      video: { storageKey: "k", thumbnailKey: null, sizeBytes: size, mimeType: over.mime ?? "video/mp4", durationSec: 20, width: 1080, height: 1920 },
      account: { externalId: "ext1", username: over.username ?? "creator", accessToken: "tok", meta: {} },
      get state() {
        return state;
      },
      async saveState(p: Record<string, unknown>) {
        state = { ...state, ...p };
        for (const [k, v] of Object.entries(state)) if (v == null) delete state[k];
      },
      async log(_e: string, m: string) {
        logs.push(m);
      },
      async readRange(s: number, e: number) {
        return Buffer.alloc(e - s + 1, 1);
      },
      async publicVideoUrl() {
        return "https://storage.example/signed";
      },
      async readThumbnail() {
        return null;
      },
    },
  };
}
