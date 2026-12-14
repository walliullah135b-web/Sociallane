#!/usr/bin/env node
/**
 * Talks to a running SocialLane desktop app the way its window does (HTTP on 127.0.0.1).
 *   node tests/desktop/api-flow.mjs setup  <clip.mp4>   first-run account, upload, processing
 *   node tests/desktop/api-flow.mjs verify <count>      sign in again and count library videos
 *   node tests/desktop/api-flow.mjs upload <clip.mp4>   one more upload (for restore tests)
 * Simulated data only: no social platform is contacted.
 */
import { readFileSync } from "node:fs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:47823";
const USER = { name: "Mac Test", email: "mac-test@example.com", password: "mac-test-password-42" };
let cookie = "";

async function req(path, { method, body, raw, headers = {} } = {}) {
  method ??= body !== undefined || raw ? "POST" : "GET";
  const h = { origin: BASE, ...headers };
  if (cookie) h.cookie = cookie;
  if (body !== undefined) h["content-type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers: h, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined), redirect: "manual", duplex: "half" });
  for (const c of res.headers.getSetCookie?.() ?? []) if (/sl_session=/.test(c)) cookie = c.split(";")[0];
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, headers: res.headers };
}
const ok = (c, m) => {
  if (!c) throw new Error(m);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function upload(file) {
  const bytes = readFileSync(file);
  const init = await req("/api/videos", { body: { filename: "mac test clip.mp4", size: bytes.length, contentType: "video/mp4" } });
  ok(init.status === 200, `init ${init.status} ${init.text}`);
  const { videoId, plan } = init.json;
  const put = await req(new URL(plan.url).pathname + new URL(plan.url).search, { method: "PUT", raw: bytes, headers: { ...plan.headers, "content-length": String(bytes.length) } });
  ok(put.status === 200, `PUT ${put.status} ${put.text}`);
  const done = await req(`/api/videos/${videoId}/complete`, { body: {} });
  ok(done.status === 200, `complete ${done.status} ${done.text}`);
  for (let i = 0; i < 90; i++) {
    const v = (await req(`/api/videos/${videoId}`)).json?.video;
    if (v?.status === "READY") {
      ok(v.width === 720 && v.height === 1280, `video size ${v.width}x${v.height}`);
      return console.log(`PASS upload processed: ${v.width}x${v.height}, ${Math.round(v.durationSec)} s, thumbnail ${v.thumbnailKey ? "yes" : "no"}`);
    }
    if (v?.status === "FAILED") throw new Error(`processing failed: ${v.statusReason}`);
    await sleep(1000);
  }
  throw new Error("video was not processed within 90 s");
}

async function login() {
  const r = await req("/api/auth/login", { body: { email: USER.email, password: USER.password } });
  ok(r.status === 200, `login ${r.status} ${r.text}`);
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "setup") {
  const first = await req("/api/auth/register", { body: USER });
  ok(first.status === 200, `first-run account ${first.status} ${first.text}`);
  console.log("PASS first-run account created (no email verification needed)");
  const second = await req("/api/auth/register", { body: { ...USER, email: "someone-else@example.com" } });
  ok(second.status === 403, `a second account must be refused, got ${second.status}`);
  console.log("PASS a second account is refused (single-user app)");
  const evil = await fetch(BASE + "/api/auth/login", { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" }, body: JSON.stringify(USER) });
  ok(evil.status === 403, `cross-site login must be refused, got ${evil.status}`);
  console.log("PASS cross-site requests are refused");
  await upload(arg);
} else if (cmd === "verify") {
  await login();
  const list = await req("/api/videos");
  const n = list.json?.total ?? list.json?.items?.length ?? -1;
  ok(n === Number(arg), `expected ${arg} videos, found ${n}`);
  console.log(`PASS signed in again; library has ${n} video(s)`);
} else if (cmd === "upload") {
  await login();
  await upload(arg);
} else {
  console.error("usage: api-flow.mjs setup|verify|upload ...");
  process.exit(2);
}
