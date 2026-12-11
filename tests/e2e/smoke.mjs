#!/usr/bin/env node
/**
 * End-to-end smoke & security test against a running instance (web + worker).
 *   BASE_URL=http://localhost:3000 SERVER_LOG=/path/to/server.log node tests/e2e/smoke.mjs
 * SERVER_LOG must be the web server's stdout when SMTP_URL is unset: the test reads the
 * verification links that the app prints instead of emailing them.
 * Uses STORAGE_DRIVER=local style direct uploads. Requires ffmpeg locally to make a test clip.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
// Resolve Playwright via require so a globally installed copy (NODE_PATH) also works.
const { chromium, devices } = createRequire(import.meta.url)("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const LOG = process.env.SERVER_LOG;
const OUT = process.env.SHOT_DIR ?? "test-results/e2e";
mkdirSync(OUT, { recursive: true });
let passed = 0;
const failures = [];
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(`  ✗ ${name}\n      ${e.message}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m);
};

class Client {
  cookie = "";
  async req(path, { method, body, origin = BASE, headers = {}, raw } = {}) {
    method ??= body !== undefined || raw ? "POST" : "GET";
    const h = { ...headers };
    if (this.cookie) h.cookie = this.cookie;
    if (origin) h.origin = origin;
    if (body !== undefined && !raw) h["content-type"] = "application/json";
    const res = await fetch(BASE + path, { method, headers: h, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined), redirect: "manual", duplex: "half" });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const c of set) if (/sl_session=/.test(c)) this.cookie = c.split(";")[0];
    this.lastSetCookie = set;
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, json, text, headers: res.headers };
  }
}

const stamp = Date.now();
const users = {
  a: { name: "Alice Test", email: `alice+${stamp}@example.com`, password: "correct-horse-42" },
  b: { name: "Bob Test", email: `bob+${stamp}@example.com`, password: "battery-staple-77" },
};

function verifyLinkFor(email) {
  assert(LOG, "SERVER_LOG not set");
  const log = readFileSync(LOG, "utf8");
  const re = /To: (\S+)\n\s+Subject: Verify[\s\S]*?(https?:\/\/\S+\/api\/auth\/verify\?token=[A-Za-z0-9_-]+)/g;
  let link = null;
  for (const m of log.matchAll(re)) if (m[1] === email) link = m[2];
  assert(link, `no verification email logged for ${email}`);
  return link;
}

async function waitFor(fn, ms = 60_000, every = 1000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, every));
  }
}

console.log(`E2E smoke against ${BASE}`);
const A = new Client();
const B = new Client();
const anon = new Client();

console.log("\nPublic & headers");
await check("landing page renders with security headers", async () => {
  const r = await anon.req("/");
  assert(r.status === 200, `status ${r.status}`);
  const csp = r.headers.get("content-security-policy") ?? "";
  assert(/script-src[^;]*'nonce-/.test(csp), "CSP nonce missing");
  assert(csp.includes("frame-ancestors 'none'"), "frame-ancestors missing");
  assert(r.headers.get("x-frame-options") === "DENY", "X-Frame-Options");
  assert(r.headers.get("x-content-type-options") === "nosniff", "nosniff");
  assert(r.headers.get("referrer-policy"), "Referrer-Policy");
  assert(!r.headers.get("x-powered-by"), "x-powered-by leaked");
});
await check("app pages redirect to login when signed out", async () => {
  const r = await anon.req("/dashboard");
  assert([307, 308].includes(r.status) && r.headers.get("location")?.includes("/login"), `got ${r.status}`);
});
await check("API rejects unauthenticated requests", async () => {
  const r = await anon.req("/api/videos");
  assert(r.status === 401, `got ${r.status}`);
});
await check("health endpoint", async () => {
  const r = await anon.req("/api/health");
  assert(r.status === 200 && r.json.db === "ok", r.text);
});

console.log("\nAuth");
await check("CSRF: mutation without Origin is rejected", async () => {
  const r = await anon.req("/api/auth/register", { body: users.a, origin: null });
  assert(r.status === 403, `got ${r.status}`);
});
await check("CSRF: cross-site Origin is rejected", async () => {
  const r = await anon.req("/api/auth/login", { body: users.a, origin: "https://evil.example" });
  assert(r.status === 403, `got ${r.status}`);
});
await check("weak password rejected", async () => {
  const r = await anon.req("/api/auth/register", { body: { ...users.a, password: "short" } });
  assert(r.status === 400, `got ${r.status}`);
});
await check("register A sets a secure session cookie", async () => {
  const r = await A.req("/api/auth/register", { body: users.a });
  assert(r.status === 200 && r.json.ok, r.text);
  const c = A.lastSetCookie.find((x) => /sl_session=/.test(x)) ?? "";
  assert(/HttpOnly/i.test(c) && /SameSite=Lax/i.test(c) && /Path=\//.test(c), `cookie flags: ${c}`);
  if (process.env.EXPECT_SECURE_COOKIE !== "0") assert(/Secure/i.test(c) && c.startsWith("__Host-"), `expected __Host- Secure cookie: ${c}`);
});
await check("duplicate registration does not reveal the account exists", async () => {
  const r = await anon.req("/api/auth/register", { body: users.a });
  assert(r.status === 200 && r.json.ok && !r.json.user, r.text);
});
await check("unverified users are blocked from app APIs", async () => {
  const r = await A.req("/api/videos");
  assert(r.status === 403, `got ${r.status}`);
});
await check("email verification link verifies the account", async () => {
  const link = verifyLinkFor(users.a.email);
  const r = await A.req(new URL(link).pathname + new URL(link).search);
  assert([302, 303, 307].includes(r.status) && r.headers.get("location").includes("verified=1"), `got ${r.status}`);
  const v = await A.req("/api/videos");
  assert(v.status === 200, `after verify: ${v.status}`);
});
await check("verification link is single-use", async () => {
  const link = verifyLinkFor(users.a.email);
  const r = await anon.req(new URL(link).pathname + new URL(link).search);
  assert(r.headers.get("location")?.includes("error=invalid"), `got ${r.headers.get("location")}`);
});
await check("register + verify B", async () => {
  await B.req("/api/auth/register", { body: users.b });
  const link = verifyLinkFor(users.b.email);
  await B.req(new URL(link).pathname + new URL(link).search);
  assert((await B.req("/api/videos")).status === 200, "B not verified");
});
await check("wrong password is rejected with a generic message", async () => {
  const r = await anon.req("/api/auth/login", { body: { email: users.a.email, password: "nope-nope-123" } });
  assert(r.status === 401 || r.status === 400, `got ${r.status}`);
  const r2 = await anon.req("/api/auth/login", { body: { email: `nobody+${stamp}@example.com`, password: "nope-nope-123" } });
  assert(r2.status === r.status && r2.json?.error?.message === r.json?.error?.message, "messages differ (enumeration)");
});
await check("logout invalidates the session server-side", async () => {
  const C = new Client();
  await C.req("/api/auth/login", { body: { email: users.a.email, password: users.a.password } });
  const old = C.cookie;
  assert((await C.req("/api/me")).status === 200, "login failed");
  await C.req("/api/auth/logout", { method: "POST" });
  C.cookie = old; // replay the old cookie
  assert((await C.req("/api/me")).status === 401, "old session still valid");
});

console.log("\nUpload pipeline (real file, real worker)");
const clip = `${OUT}/clip.mp4`;
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=720x1280:rate=30", "-f", "lavfi", "-i", "sine=frequency=440", "-t", "6", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", clip]);
const clipBytes = readFileSync(clip);
let videoId;
await check("init → direct upload → complete", async () => {
  const init = await A.req("/api/videos", { body: { filename: "e2e clip.mp4", size: clipBytes.length, contentType: "video/mp4" } });
  assert(init.status === 200, init.text);
  videoId = init.json.videoId;
  const plan = init.json.plan;
  assert(plan.mode === "single", "expected single upload for a small file");
  const put = await A.req(new URL(plan.url).pathname, { method: "PUT", raw: clipBytes, headers: { ...plan.headers, "content-length": String(clipBytes.length) } });
  assert(put.status === 200, `PUT ${put.status} ${put.text}`);
  const done = await A.req(`/api/videos/${videoId}/complete`, { body: {} });
  assert(done.status === 200, done.text);
});
await check("worker probes the video and makes a thumbnail", async () => {
  const v = await waitFor(async () => {
    const r = await A.req(`/api/videos/${videoId}`);
    return ["READY", "FAILED"].includes(r.json?.video?.status) && r.json.video;
  }, 90_000, 1500);
  assert(v.status === "READY", `status ${v.status}: ${v.statusReason}`);
  assert(v.width === 720 && v.height === 1280 && Math.round(v.durationSec) === 6, `meta ${v.width}x${v.height} ${v.durationSec}`);
  assert(v.thumbnailKey, "no thumbnail");
  const t = await A.req(`/api/videos/${videoId}/thumbnail`);
  assert([200, 302, 307].includes(t.status), `thumbnail ${t.status}`);
});
await check("video streams with HTTP range support", async () => {
  const r = await fetch(`${BASE}/api/videos/${videoId}/stream`, { headers: { cookie: A.cookie, range: "bytes=0-99" }, redirect: "follow" });
  assert(r.status === 206, `got ${r.status}`);
  assert((await r.arrayBuffer()).byteLength === 100, "range length");
});
// A large clip that needs chunked upload. Run the server with LOCAL_UPLOAD_PART_MB=12 so each
// chunk is bigger than Next.js's 10 MB middleware body buffer (regression test for truncation).
const big = `${OUT}/big.mp4`;
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=1080x1920:rate=30", "-f", "lavfi", "-i", "anoisesrc=d=8", "-t", "8", "-c:v", "libx264", "-preset", "ultrafast", "-qp", "8", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", big]);
const bigBytes = readFileSync(big);
let bigId;
await check(`chunked upload of a ${(bigBytes.length / 1048576).toFixed(1)} MB file through the app`, async () => {
  const init = await A.req("/api/videos", { body: { filename: "big clip.mp4", size: bigBytes.length, contentType: "video/mp4" } });
  assert(init.status === 200, init.text);
  bigId = init.json.videoId;
  const plan = init.json.plan;
  assert(plan.mode === "multipart" && plan.parts.length >= 2, `expected multipart, got ${plan.mode} (${plan.parts?.length} parts); is LOCAL_UPLOAD_PART_MB=12 set?`);
  const parts = [];
  for (const part of [...plan.parts].reverse()) {
    const chunk = bigBytes.subarray((part.partNumber - 1) * plan.partSize, part.partNumber * plan.partSize);
    const u = new URL(part.url);
    const r = await A.req(u.pathname + u.search, { method: "PUT", raw: chunk, headers: { "content-length": String(chunk.length) } });
    assert(r.status === 200, `part ${part.partNumber}: ${r.status} ${r.text}`);
    const etag = r.headers.get("etag");
    assert(etag, "no ETag on part response");
    parts.push({ partNumber: part.partNumber, etag });
  }
  const bad = await A.req(`/api/videos/${bigId}/upload?uploadId=wrongwrongwrong&part=1`, { method: "PUT", raw: Buffer.alloc(10), headers: { "content-length": "10" } });
  assert(bad.status === 409, `foreign upload id accepted: ${bad.status}`);
  const done = await A.req(`/api/videos/${bigId}/complete`, { body: { parts } });
  assert(done.status === 200, done.text);
  const v = await waitFor(async () => {
    const r = await A.req(`/api/videos/${bigId}`);
    return ["READY", "FAILED"].includes(r.json?.video?.status) && r.json.video;
  }, 90_000, 1500);
  assert(v.status === "READY" && v.width === 1080 && Math.round(v.durationSec) === 8, `status ${v.status} ${v.statusReason} ${v.width}`);
  const dl = await fetch(`${BASE}/api/videos/${bigId}/stream?download=1`, { headers: { cookie: A.cookie } });
  assert(/attachment/.test(dl.headers.get("content-disposition") ?? ""), "download not offered as attachment");
  const got = Buffer.from(await dl.arrayBuffer());
  assert(got.equals(bigBytes), `downloaded bytes differ (${got.length} vs ${bigBytes.length})`);
});
await check("strict health check reports the worker", async () => {
  const r = await fetch(`${BASE}/api/health?strict=1`);
  const j = await r.json();
  assert(r.status === 200 && j.worker === "ok", `health ${r.status} ${JSON.stringify(j)}`);
});
await check("fake video (text renamed .mp4) is rejected", async () => {
  const fake = Buffer.from("this is not a video ".repeat(100));
  const init = await A.req("/api/videos", { body: { filename: "fake.mp4", size: fake.length, contentType: "video/mp4" } });
  const id = init.json.videoId;
  await A.req(new URL(init.json.plan.url).pathname, { method: "PUT", raw: fake, headers: { ...init.json.plan.headers, "content-length": String(fake.length) } });
  await A.req(`/api/videos/${id}/complete`, { body: {} });
  const v = await waitFor(async () => {
    const r = await A.req(`/api/videos/${id}`);
    return ["READY", "FAILED"].includes(r.json?.video?.status) && r.json.video;
  }, 60_000, 1500);
  assert(v.status === "FAILED", `status ${v.status}`);
});
await check("disallowed file type rejected at init", async () => {
  const r = await A.req("/api/videos", { body: { filename: "x.exe", size: 100, contentType: "application/octet-stream" } });
  assert(r.status === 400, `got ${r.status}`);
});

console.log("\nIsolation between users");
await check("B cannot read, edit, stream or delete A's video", async () => {
  for (const [m, p, body] of [["GET", `/api/videos/${videoId}`], ["PATCH", `/api/videos/${videoId}`, { title: "pwned" }], ["DELETE", `/api/videos/${videoId}`], ["GET", `/api/videos/${videoId}/stream`], ["GET", `/api/videos/${videoId}/thumbnail`], ["POST", `/api/videos/${videoId}/analyze`, {}]]) {
    const r = await B.req(p, { method: m, body });
    assert(r.status === 404, `${m} ${p} → ${r.status}`);
  }
  const list = await B.req("/api/videos");
  assert(!list.json.items.some((v) => v.id === videoId), "A's video listed for B");
});
await check("B cannot schedule A's video", async () => {
  const r = await B.req("/api/posts", { body: { videoId, targets: [{ accountId: "x", date: "2030-01-01", time: "10:00" }] } });
  assert(r.status === 404 || r.status === 400, `got ${r.status}`);
});
await check("non-admins cannot use admin API", async () => {
  const r = await B.req("/api/admin/overview");
  assert(r.status === 403, `got ${r.status}`);
});
await check("cron endpoint requires the secret", async () => {
  const r = await anon.req("/api/cron/tick", { method: "POST" });
  assert(r.status === 401, `got ${r.status}`);
});
await check("OAuth start refuses unconfigured platforms (no fake connections)", async () => {
  const r = await A.req("/api/oauth/tiktok/start");
  assert(r.status === 400 || (r.status >= 300 && r.status < 400 && !/tiktok\.com/.test(r.headers.get("location") ?? "") ), `got ${r.status} ${r.headers.get("location")}`);
});

console.log("\nBrowser UI (desktop + mobile)");
const browser = await chromium.launch();
const cspErrors = [];
async function loginContext(opts) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && /Content Security Policy|Refused to/i.test(m.text()) && cspErrors.push(m.text()));
  page.on("pageerror", (e) => cspErrors.push(`pageerror: ${e.message}`));
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill(users.a.email);
  await page.getByLabel("Password").fill(users.a.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL("**/dashboard");
  return { ctx, page };
}
await check("desktop: login, dashboard, library, video page, calendar render", async () => {
  const { ctx, page } = await loginContext({ viewport: { width: 1440, height: 900 } });
  await page.getByRole("heading", { name: /Hi Alice/ }).waitFor();
  await page.screenshot({ path: `${OUT}/desktop-dashboard.png` });
  for (const [path, text] of [["/library", "Content library"], [`/library/${videoId}`, "e2e clip"], ["/calendar", "Publishing calendar"], ["/queue", "Publishing queue"], ["/accounts", "Connected accounts"], ["/settings", "Settings"], ["/bulk", "Bulk scheduler"], ["/ai", "AI title generator"], ["/analytics", "Analytics"], ["/upload", "Upload videos"], ["/scheduled", "Scheduled posts"]]) {
    await page.goto(BASE + path);
    await page.getByRole("heading", { name: new RegExp(text) }).first().waitFor({ timeout: 15000 });
  }
  await page.goto(`${BASE}/library/${videoId}`);
  await page.locator("video").waitFor();
  await page.screenshot({ path: `${OUT}/desktop-video.png` });
  await page.goto(`${BASE}/calendar`);
  await page.screenshot({ path: `${OUT}/desktop-calendar.png` });
  await ctx.close();
});
await check("browser upload uses resumable chunks; video page offers free manual X sharing", async () => {
  const { ctx, page } = await loginContext({ viewport: { width: 1280, height: 900 } });
  await page.goto(`${BASE}/upload`);
  const parts = [];
  page.on("request", (r) => r.method() === "PUT" && r.url().includes("part=") && parts.push(r.url()));
  await page.locator('input[type="file"]').setInputFiles(big);
  await page.getByText("Uploaded").first().waitFor({ timeout: 90_000 });
  assert(parts.length >= 2, `expected chunked PUTs from the browser, saw ${parts.length}`);
  await page.goto(`${BASE}/library/${bigId}`);
  await page.getByRole("heading", { name: /Share on X manually/ }).waitFor();
  // Don't contact X from tests: intercept the official intent URL and check it.
  let intentUrl = "";
  await ctx.route("https://x.com/**", (route) => ((intentUrl = route.request().url()), route.fulfill({ status: 200, body: "intercepted" })));
  const [popup] = await Promise.all([ctx.waitForEvent("page"), page.getByRole("button", { name: /Open X compose window/ }).click()]);
  await popup.waitForLoadState();
  assert(/^https:\/\/x\.com\/intent\/tweet\?text=big(%20|\+)clip/.test(intentUrl), `intent url ${intentUrl}`);
  await popup.close();
  await page.screenshot({ path: `${OUT}/desktop-share-x.png` });
  await ctx.close();
});
await check("dark mode toggle persists", async () => {
  const { ctx, page } = await loginContext({ viewport: { width: 1280, height: 800 } });
  await page.getByRole("button", { name: /Switch to (dark|light) mode/ }).first().click();
  const dark1 = await page.evaluate(() => document.documentElement.classList.contains("dark"));
  await page.reload();
  const dark2 = await page.evaluate(() => document.documentElement.classList.contains("dark"));
  assert(dark1 === dark2, "theme not persisted");
  if (dark2) await page.screenshot({ path: `${OUT}/desktop-dashboard-dark.png` });
  await ctx.close();
});
await check("mobile: navigation drawer and pages fit the screen", async () => {
  const { ctx, page } = await loginContext({ ...devices["iPhone 13"] });
  await page.screenshot({ path: `${OUT}/mobile-dashboard.png` });
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("dialog", { name: "Navigation" }).getByRole("link", { name: "Publishing Calendar" }).click();
  await page.waitForURL("**/calendar");
  await page.screenshot({ path: `${OUT}/mobile-calendar.png` });
  for (const path of ["/dashboard", "/library", "/upload", "/settings", "/accounts", "/queue"]) {
    await page.goto(BASE + path);
    await page.waitForLoadState("networkidle");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(overflow <= 1, `${path} overflows horizontally by ${overflow}px`);
  }
  await page.goto(`${BASE}/library/${videoId}`);
  await page.locator("video").waitFor();
  await page.screenshot({ path: `${OUT}/mobile-video.png`, fullPage: true });
  await ctx.close();
});
if (process.env.E2E_DATABASE_URL) {
  // Seeds a placeholder (never-used) Facebook Page row directly in the test database so the
  // composer can be exercised without real platform credentials. Nothing is sent to Facebook:
  // the post is cancelled before its time.
  await check("composer: schedule, approve, see it in lists, reschedule, cancel", async () => {
    const sql = (q) => execFileSync("psql", [process.env.E2E_DATABASE_URL, "-tA", "-c", q]).toString().trim();
    const uid = sql(`SELECT id FROM "User" WHERE email='${users.a.email}'`);
    sql(`INSERT INTO "SocialAccount" (id,"userId",platform,"externalId","displayName","accessTokenEnc",status,"createdAt","updatedAt") VALUES ('e2eacc${stamp}','${uid}','FACEBOOK','page${stamp}','E2E Test Page','v1.placeholder','ACTIVE',now(),now())`);
    const { ctx, page } = await loginContext({ viewport: { width: 1440, height: 1000 } });
    await page.goto(`${BASE}/library/${videoId}`);
    await page.getByRole("button", { name: "E2E Test Page" }).click();
    await page.getByLabel(/^Caption/).fill("A colourful test pattern with a steady tone. #testpattern");
    await page.getByLabel(/^Time/).fill("19:30");
    await page.getByRole("button", { name: "Check" }).click();
    await page.getByText(/All checks passed|!/).first().waitFor();
    await page.screenshot({ path: `${OUT}/desktop-composer.png`, fullPage: true });
    await page.getByRole("button", { name: /Approve & schedule/ }).click();
    await page.getByText("Posts for this video").waitFor();
    await page.getByText("Scheduled", { exact: true }).first().waitFor();
    const posts = await A.req(`/api/posts?videoId=${videoId}`);
    const post = posts.json.items[0];
    assert(post && post.status === "SCHEDULED" && post.approvedAt, `post ${JSON.stringify(post?.status)}`);
    assert(post.caption.startsWith("A colourful"), "caption not saved");
    // Duplicate protection: the same video can't be scheduled twice to the same account.
    const dup = await A.req("/api/posts", { body: { videoId, mode: "approve", targets: [{ accountId: post.socialAccountId, date: "2030-01-02", time: "10:00", caption: "again" }] } });
    assert(dup.status === 409 || dup.json?.blocked, `duplicate allowed: ${dup.status}`);
    // Reschedule through the API the calendar uses; content unchanged keeps approval.
    const moved = await A.req(`/api/posts/${post.id}`, { method: "PATCH", body: { time: "20:15" } });
    assert(moved.status === 200 && !moved.json.blocked && moved.json.post.status === "SCHEDULED", moved.text);
    // Editing the text revokes approval.
    const edited = await A.req(`/api/posts/${post.id}`, { method: "PATCH", body: { caption: "Edited caption for the test pattern" } });
    assert(edited.json.post.status === "AWAITING_APPROVAL", `after edit: ${edited.json.post.status}`);
    await page.goto(`${BASE}/scheduled`);
    await page.locator("main li").getByText("Awaiting approval", { exact: true }).first().waitFor();
    await page.goto(`${BASE}/calendar`);
    await page.screenshot({ path: `${OUT}/desktop-calendar-with-post.png` });
    const c = await A.req(`/api/posts/${post.id}/action`, { body: { action: "cancel" } });
    assert(c.status === 200, c.text);
    sql(`DELETE FROM "Post" WHERE "socialAccountId"='e2eacc${stamp}'; DELETE FROM "SocialAccount" WHERE id='e2eacc${stamp}'`);
    await ctx.close();
  });
}
await check("no CSP violations or page errors in the browser", async () => {
  assert(cspErrors.length === 0, cspErrors.slice(0, 3).join(" | "));
});
await browser.close();

console.log("\nRate limiting (runs last: it exhausts this IP's password-reset budget)");
await check("password reset endpoint is rate limited", async () => {
  let limited = false;
  for (let i = 0; i < 15 && !limited; i++) limited = (await anon.req("/api/auth/forgot", { body: { email: `x${i}@example.com` } })).status === 429;
  assert(limited, "never returned 429");
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
