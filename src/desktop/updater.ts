/**
 * Updates for the desktop app, only when you choose "Check for Updates…".
 *
 * New versions are published as GitHub Releases of the SocialLane repository by its build
 * workflow. Updating:
 *   1. downloads the new app and checks its SHA-256 checksum
 *   2. stops SocialLane and takes a "pre-update" backup of the database and settings
 *   3. keeps the current app as "previous version" (for rollback) and puts the new app in place
 *   4. starts the new version, which applies database migrations
 * If the new version does not start, the app rolls back by itself: the previous version is
 * put back and the database is restored from the pre-update backup. Your videos, settings,
 * Keychain keys and connected accounts are never touched by an update.
 */
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { createWriteStream, existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { dataPaths } from "./config";

const run = promisify(execFile);
export const UPDATE_REPO = "walliullah135b-web/Sociallane";

export interface UpdateInfo {
  version: string;
  notes: string;
  zipUrl: string;
  sha256Url: string;
  size: number;
}

export interface UpdateState {
  status: "installed" | "ok" | "rolled-back";
  from: string;
  to: string;
  backupFile: string | null;
  previousApp: string;
  at: string;
  error?: string;
}

/** Compare dotted versions: 1 if a > b, -1 if a < b, 0 if equal. Pre-release tags are ignored. */
export function compareVersions(a: string, b: string) {
  const pa = a.replace(/^v/, "").split("-")[0].split(".").map(Number);
  const pb = b.replace(/^v/, "").split("-")[0].split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

const feedUrl = () =>
  // SOCIALLANE_UPDATE_FEED exists for the automated update tests only.
  process.env.SOCIALLANE_UPDATE_FEED || `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;

export async function checkForUpdate(currentVersion: string, arch = process.arch): Promise<UpdateInfo | null> {
  const res = await fetch(feedUrl(), {
    headers: { accept: "application/vnd.github+json", "user-agent": "SocialLane-Desktop" },
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 404) throw new Error("No SocialLane release was found. If the repository is private, updates must be installed manually.");
  if (!res.ok) throw new Error(`The update server answered ${res.status}. Try again later.`);
  const rel = (await res.json()) as { tag_name: string; body?: string; draft?: boolean; prerelease?: boolean; assets: { name: string; browser_download_url: string; size: number }[] };
  if (rel.draft || rel.prerelease) return null;
  const version = rel.tag_name.replace(/^v/, "");
  if (compareVersions(version, currentVersion) <= 0) return null;
  const zip = rel.assets.find((a) => a.name === `SocialLane-${version}-mac-${arch}.zip`);
  const sum = rel.assets.find((a) => a.name === `SocialLane-${version}-mac-${arch}.zip.sha256`);
  if (!zip || !sum) throw new Error(`Version ${version} has no download for this Mac yet.`);
  return { version, notes: (rel.body ?? "").slice(0, 4000), zipUrl: zip.browser_download_url, sha256Url: sum.browser_download_url, size: zip.size };
}

/** Download the update and verify its checksum. Returns the path of the verified zip. */
export async function downloadUpdate(info: UpdateInfo, onProgress?: (fraction: number) => void): Promise<string> {
  const dir = await mkdtemp(path.join(dataPaths().root, ".update-"));
  const file = path.join(dir, "update.zip");
  const expected = (await (await fetch(info.sha256Url, { signal: AbortSignal.timeout(20_000) })).text()).trim().split(/\s+/)[0].toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error("The update's checksum file is invalid");
  const res = await fetch(info.zipUrl);
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status})`);
  const hash = createHash("sha256");
  let got = 0;
  const body = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream);
  body.on("data", (c: Buffer) => {
    hash.update(c);
    got += c.length;
    if (info.size) onProgress?.(Math.min(1, got / info.size));
  });
  await pipeline(body, createWriteStream(file, { mode: 0o600 }));
  if (hash.digest("hex") !== expected) {
    await rm(dir, { recursive: true, force: true });
    throw new Error("The downloaded update failed its integrity check and was deleted. Nothing was changed.");
  }
  return file;
}

/** `/Applications/SocialLane.app` for an executable inside it. */
export function bundlePathFor(execPath: string) {
  const i = execPath.indexOf(".app/Contents/");
  if (i < 0) throw new Error("SocialLane is not running from an app bundle");
  return execPath.slice(0, i + 4);
}

const statePath = () => path.join(dataPaths().root, "update-state.json");
export async function readUpdateState(): Promise<UpdateState | null> {
  try {
    return JSON.parse(await readFile(statePath(), "utf8")) as UpdateState;
  } catch {
    return null;
  }
}
export async function writeUpdateState(s: UpdateState) {
  await writeFile(statePath(), JSON.stringify(s, null, 2), { mode: 0o600 });
}

async function moveDir(from: string, to: string) {
  try {
    await rename(from, to);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EXDEV") throw err;
    await cp(from, to, { recursive: true, verbatimSymlinks: true });
    await rm(from, { recursive: true, force: true });
  }
}

async function infoPlistVersion(app: string) {
  const { stdout } = await run("/usr/bin/defaults", ["read", path.join(app, "Contents", "Info"), "CFBundleShortVersionString"]);
  return stdout.trim();
}

/**
 * Put the downloaded version in place of the running app. SocialLane must already be
 * stopped and backed up. The caller relaunches the app afterwards.
 */
export async function installUpdate(zip: string, info: UpdateInfo, currentApp: string, from: string, backupFile: string | null) {
  const work = path.dirname(zip);
  await run("/usr/bin/ditto", ["-x", "-k", zip, work]);
  const fresh = path.join(work, "SocialLane.app");
  if (!existsSync(fresh)) throw new Error("The update does not contain SocialLane.app");
  if ((await infoPlistVersion(fresh)) !== info.version) throw new Error("The update's version does not match the release");
  await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", fresh]).catch(() => {
    throw new Error("The update's app signature is broken; nothing was changed");
  });
  // Files we download ourselves are not quarantined, but clear the flag in case a copy was.
  await run("/usr/bin/xattr", ["-dr", "com.apple.quarantine", fresh]).catch(() => {});

  const prevDir = path.join(dataPaths().root, "previous-app");
  await rm(prevDir, { recursive: true, force: true });
  await mkdir(prevDir, { recursive: true, mode: 0o700 });
  const previousApp = path.join(prevDir, "SocialLane.app");
  await moveDir(currentApp, previousApp);
  try {
    await moveDir(fresh, currentApp);
  } catch (err) {
    await moveDir(previousApp, currentApp); // put the working version back
    throw err;
  }
  await writeUpdateState({ status: "installed", from, to: info.version, backupFile, previousApp, at: new Date().toISOString() });
  await rm(work, { recursive: true, force: true });
}

/** Swap the previous version back in place of the current one. SocialLane must be stopped. */
export async function swapBackPreviousApp(currentApp: string) {
  const s = await readUpdateState();
  if (!s || !existsSync(s.previousApp)) throw new Error("No previous version is available to go back to");
  const broken = path.join(dataPaths().root, "previous-app", "SocialLane-rolled-back.app");
  await rm(broken, { recursive: true, force: true });
  await moveDir(currentApp, broken);
  await moveDir(s.previousApp, currentApp);
  await rm(broken, { recursive: true, force: true });
  return s;
}
