/**
 * Backups and restore for the desktop app.
 *
 * The bundled PostgreSQL has no pg_dump, so backups are "cold": a compressed copy of the
 * database folder taken while the database server is stopped, which is always consistent.
 * The service takes one automatically when it starts (at most once a day), the app takes
 * one before every update, and you can take one at any time from the menu.
 *
 * A backup contains the database (posts, schedules, connected accounts with their tokens
 * still encrypted, history, analytics) and your encrypted settings. It does NOT contain
 * the videos (too large; they stay in the videos folder) or the encryption keys (they stay
 * in your macOS Keychain). Restoring therefore works on this Mac, or on a new Mac whose
 * Keychain was moved over with Migration Assistant.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { dataPaths } from "./config";
import { isAlive, readLock } from "./lock";

const run = promisify(execFile);
const TAR = process.platform === "darwin" ? "/usr/bin/tar" : "tar";

export type BackupKind = "daily" | "manual" | "pre-update" | "pre-restore";
const KEEP: Record<BackupKind, number> = { daily: 7, manual: 10, "pre-update": 3, "pre-restore": 2 };

export interface BackupInfo {
  file: string;
  name: string;
  kind: BackupKind;
  createdAt: Date;
  bytes: number;
}

const NAME = /^SocialLane-(\d{8}T\d{6}Z)-(daily|manual|pre-update|pre-restore)\.tar\.gz$/;

function stamp(d = new Date()) {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}
function parseStamp(s: string) {
  return new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z`);
}

/** True while a SocialLane service (window app or background) is using the data folder. */
export async function serviceRunning(paths = dataPaths()) {
  const lock = await readLock(paths.lock);
  return Boolean(lock && isAlive(lock.pid));
}

/**
 * Ask a running service to stop (it stops the worker first, then the web server, then the
 * database) and wait until it has. Returns false if nothing was running.
 */
export async function stopRunningService(paths = dataPaths(), timeoutMs = 90_000): Promise<boolean> {
  const lock = await readLock(paths.lock);
  if (!lock || !isAlive(lock.pid)) return false;
  process.kill(lock.pid, "SIGTERM");
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (!isAlive(lock.pid)) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("SocialLane did not stop in time. Try again in a minute.");
}

export async function listBackups(paths = dataPaths()): Promise<BackupInfo[]> {
  const names = await readdir(paths.backups).catch(() => [] as string[]);
  const out: BackupInfo[] = [];
  for (const name of names) {
    const m = NAME.exec(name);
    if (!m) continue;
    const file = path.join(paths.backups, name);
    out.push({ file, name, kind: m[2] as BackupKind, createdAt: parseStamp(m[1]), bytes: (await stat(file)).size });
  }
  return out.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

async function prune(paths: ReturnType<typeof dataPaths>) {
  const all = await listBackups(paths);
  for (const kind of Object.keys(KEEP) as BackupKind[]) {
    for (const b of all.filter((x) => x.kind === kind).slice(KEEP[kind])) await rm(b.file, { force: true });
  }
}

/** Take a backup. The database server must be stopped (see stopRunningService). */
export async function createBackup(kind: BackupKind, meta: { appVersion?: string } = {}, paths = dataPaths()): Promise<BackupInfo | null> {
  if (!existsSync(path.join(paths.db, "PG_VERSION"))) return null; // nothing to back up yet
  if (existsSync(path.join(paths.db, "postmaster.pid")) && (await serviceRunning(paths)))
    throw new Error("Stop SocialLane before taking a backup");
  await mkdir(paths.backups, { recursive: true, mode: 0o700 });
  const tmp = await mkdtemp(path.join(paths.root, ".backup-"));
  try {
    const manifest = { format: 1, kind, createdAt: new Date().toISOString(), appVersion: meta.appVersion ?? null };
    await writeFile(path.join(tmp, "manifest.json"), JSON.stringify(manifest, null, 2), { mode: 0o600 });
    const extras = ["settings.enc", "config.json"].filter((f) => existsSync(path.join(paths.root, f)));
    const name = `SocialLane-${stamp()}-${kind}.tar.gz`;
    const partial = path.join(paths.backups, `.${name}.partial`);
    await run(TAR, ["-czf", partial, "--exclude", "postmaster.pid", "--exclude", "postmaster.opts", "-C", paths.root, "db", ...extras, "-C", tmp, "manifest.json"]);
    const file = path.join(paths.backups, name);
    await rename(partial, file); // a backup file only appears once it is complete
    await prune(paths);
    return { file, name, kind, createdAt: new Date(), bytes: (await stat(file)).size };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** Daily safety copy, taken by the service while the database is still stopped. */
export async function dailyBackupIfDue(appVersion?: string, paths = dataPaths()) {
  const last = (await listBackups(paths))[0];
  if (last && Date.now() - last.createdAt.getTime() < 20 * 3600_000) return null;
  return createBackup("daily", { appVersion }, paths);
}

/**
 * Replace the current database and settings with a backup. The service must be stopped.
 * The current state is first saved as a "pre-restore" backup, so a restore can be undone.
 */
export async function restoreBackup(file: string, paths = dataPaths()) {
  if (await serviceRunning(paths)) throw new Error("Stop SocialLane before restoring a backup");
  if (!NAME.test(path.basename(file)) || path.dirname(path.resolve(file)) !== path.resolve(paths.backups))
    throw new Error("Choose a backup from SocialLane's backups folder");
  const work = await mkdtemp(path.join(paths.root, ".restore-"));
  try {
    await run(TAR, ["-xzf", file, "-C", work]);
    if (!existsSync(path.join(work, "db", "PG_VERSION")) || !existsSync(path.join(work, "manifest.json")))
      throw new Error("This file is not a complete SocialLane backup; nothing was changed");
    await createBackup("pre-restore", {}, paths);
    const old = path.join(paths.root, `.db-replaced-${stamp()}`);
    if (existsSync(paths.db)) await rename(paths.db, old);
    try {
      await rename(path.join(work, "db"), paths.db);
    } catch (err) {
      if (existsSync(old)) await rename(old, paths.db); // put the original back
      throw err;
    }
    if (existsSync(path.join(work, "settings.enc"))) await rename(path.join(work, "settings.enc"), paths.settings);
    await rm(old, { recursive: true, force: true });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
