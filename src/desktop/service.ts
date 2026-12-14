/**
 * SocialLane local service host (desktop app).
 *
 * One process that owns everything SocialLane needs on this computer:
 *   1. a private PostgreSQL server (embedded binaries, 127.0.0.1 only, password-protected)
 *   2. database migrations (Prisma, same as the server version)
 *   3. the web server (Next.js standalone, 127.0.0.1 only)
 *   4. the publishing worker (queue, scheduler, retries)
 *
 * It is started either by the SocialLane window (and stopped when the window app quits)
 * or by a macOS LaunchAgent when background publishing is enabled. Only one instance can
 * run at a time. Children that crash are restarted with backoff.
 *
 * Runs under plain Node or under Electron's bundled Node (ELECTRON_RUN_AS_NODE=1).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import { arch, platform } from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { appRoot, dataPaths, loadConfig, type DesktopConfig } from "./config";
import { appVersion, childEnv } from "./env";
export { childEnv };
import { acquireLock, releaseLock } from "./lock";
import { createBackup, dailyBackupIfDue, listBackups, restoreBackup, serviceRunning } from "./maintenance";
import { createLogger, type Logger } from "./log";

type Child = { name: string; proc?: ChildProcess; restarts: number; stopping: boolean };

export interface ServiceHandle {
  config: DesktopConfig;
  url: string;
  stop(): Promise<void>;
}

const node = () => process.execPath; // Electron binary with ELECTRON_RUN_AS_NODE=1, or node

/** Path of a bundled PostgreSQL program. */
export async function pgBinary(name: "pg_ctl" | "initdb" | "postgres"): Promise<string> {
  const mod = (await import(`@embedded-postgres/${platform()}-${arch()}`)) as Record<string, string>;
  return mod[name];
}

/**
 * If this service was force-killed (crash, Activity Monitor), its PostgreSQL server may
 * still be running on our data folder. Shut it down cleanly before starting a new one.
 */
async function stopLeftoverPostgres(dbDir: string, log: Logger) {
  const pidFile = path.join(dbDir, "postmaster.pid");
  const pid = Number((await readFile(pidFile, "utf8").catch(() => "")).split("\n")[0]);
  if (!pid) return;
  try {
    process.kill(pid, 0);
  } catch {
    return; // not running: PostgreSQL clears a stale pid file by itself
  }
  log.warn(`Found a database server left running from a previous session (pid ${pid}); stopping it cleanly`);
  const pgCtl = await pgBinary("pg_ctl");
  await new Promise<void>((resolve, reject) => {
    const p = spawn(pgCtl, ["stop", "-D", dbDir, "-m", "fast", "-w", "-t", "60"], { stdio: "ignore" });
    p.on("error", reject);
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`pg_ctl stop failed (${code})`))));
  });
}

async function startPostgres(cfg: DesktopConfig, log: Logger) {
  const paths = dataPaths();
  await stopLeftoverPostgres(paths.db, log);
  const fresh = !existsSync(path.join(paths.db, "PG_VERSION"));
  if (!fresh) {
    // The database is stopped right now, so this is the moment for the daily safety copy.
    try {
      const b = await dailyBackupIfDue(await appVersion());
      if (b) log.info(`Daily backup saved: ${b.name} (${Math.round(b.bytes / 1024)} KB)`);
    } catch (err) {
      log.warn(`Daily backup failed: ${(err as Error).message}`);
    }
  }
  const pg = new EmbeddedPostgres({
    databaseDir: paths.db,
    port: cfg.dbPort,
    user: "sociallane",
    password: cfg.dbPassword,
    authMethod: "scram-sha-256",
    persistent: true,
    // Listen on loopback only: the database is never reachable from the network.
    postgresFlags: ["-c", "listen_addresses=127.0.0.1", "-c", "shared_buffers=128MB", "-c", "max_connections=30", "-c", "unix_socket_directories="],
    createPostgresUser: process.getuid?.() === 0, // only needed when run as root (CI containers)
    onLog: (m) => log.debug(`[postgres] ${String(m).trim()}`),
    onError: (e) => log.warn(`[postgres] ${e instanceof Error ? e.message : String(e).trim()}`),
  });
  if (fresh) {
    log.info("Creating the local database (first run)");
    await mkdir(paths.db, { recursive: true });
    await pg.initialise();
  }
  await pg.start();
  if (fresh) await pg.createDatabase("sociallane");
  return pg;
}

function runOnce(name: string, args: string[], env: NodeJS.ProcessEnv, log: Logger, cwd = appRoot()): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(node(), args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    p.stdout?.on("data", (d) => log.info(`[${name}] ${String(d).trimEnd()}`));
    p.stderr?.on("data", (d) => log.warn(`[${name}] ${String(d).trimEnd()}`));
    p.on("error", reject);
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${name} exited with code ${code}`))));
  });
}

export async function migrate(env: NodeJS.ProcessEnv, log: Logger) {
  const cli = path.join(appRoot(), "node_modules", "prisma", "build", "index.js");
  await runOnce("migrate", [cli, "migrate", "deploy", "--schema", path.join(appRoot(), "prisma", "schema.prisma")], env, log);
}

function supervise(child: Child, args: string[], cwd: string, env: NodeJS.ProcessEnv, log: Logger) {
  const start = () => {
    if (child.stopping) return;
    const startedAt = Date.now();
    // The IPC channel lets the child notice if this service process dies and exit with it.
    const p = spawn(node(), args, { cwd, env, stdio: ["ignore", "pipe", "pipe", "ipc"] });
    child.proc = p;
    p.stdout?.on("data", (d) => log.info(`[${child.name}] ${String(d).trimEnd()}`));
    p.stderr?.on("data", (d) => log.warn(`[${child.name}] ${String(d).trimEnd()}`));
    p.on("exit", (code, signal) => {
      child.proc = undefined;
      if (child.stopping) return;
      // Reset the backoff after a healthy run; otherwise back off up to one minute.
      if (Date.now() - startedAt > 5 * 60_000) child.restarts = 0;
      const delay = Math.min(60_000, 1000 * 2 ** child.restarts++);
      log.warn(`${child.name} exited (code ${code}, signal ${signal}); restarting in ${Math.round(delay / 1000)}s`);
      setTimeout(start, delay).unref?.();
    });
  };
  start();
}

function stopChild(child: Child, timeoutMs = 30_000): Promise<void> {
  child.stopping = true;
  const p = child.proc;
  if (!p || p.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(() => p.kill("SIGKILL"), timeoutMs);
    p.once("exit", () => (clearTimeout(t), resolve()));
    p.kill("SIGTERM"); // the worker finishes or checkpoints its current step first
  });
}

async function waitForHealth(url: string, ms = 120_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const r = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(3000) });
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("The SocialLane web server did not start in time");
}

async function rotateLogs(dir: string) {
  for (const f of ["service.log"]) {
    const p = path.join(dir, f);
    const s = await stat(p).catch(() => null);
    if (s && s.size > 10 * 1024 * 1024) {
      await rm(`${p}.1`, { force: true });
      await rename(p, `${p}.1`);
    }
  }
}

/** Start everything. Resolves once the web server answers. */
export async function startService(opts: { foreground?: boolean } = {}): Promise<ServiceHandle> {
  // Everything SocialLane creates (videos, database, logs) is readable by your macOS user only.
  process.umask(0o077);
  const paths = dataPaths();
  await mkdir(paths.logs, { recursive: true });
  await rotateLogs(paths.logs);
  const log = createLogger(path.join(paths.logs, "service.log"), opts.foreground);
  const cfg = await loadConfig();
  const url = `http://127.0.0.1:${cfg.port}`;

  await acquireLock(paths.lock, url);
  log.info(`Starting SocialLane (data: ${paths.root})`);
  let pg: EmbeddedPostgres | undefined;
  const web: Child = { name: "web", restarts: 0, stopping: false };
  const worker: Child = { name: "worker", restarts: 0, stopping: false };

  const stop = async () => {
    log.info("Stopping SocialLane");
    await Promise.all([stopChild(web), stopChild(worker)]);
    await pg?.stop().catch((e) => log.warn(`postgres stop: ${(e as Error).message}`));
    await releaseLock(paths.lock);
    log.info("Stopped");
  };

  try {
    pg = await startPostgres(cfg, log);
    const env = childEnv(cfg, paths);
    await migrate(env, log);
    // Packaged app: web/ ; development checkout: .next/standalone/
    const standalone = [path.join(appRoot(), "web"), path.join(appRoot(), ".next", "standalone")].find((d) => existsSync(path.join(d, "server.js")));
    if (!standalone) throw new Error("The SocialLane web server files are missing; reinstall the app");
    supervise(web, [path.join(appRoot(), "dist", "web-entry.mjs"), path.join(standalone, "server.js")], standalone, env, log);
    supervise(worker, [path.join(appRoot(), "dist", "worker.mjs")], appRoot(), env, log);
    await waitForHealth(url);
    log.info(`SocialLane is running at ${url}`);
    return { config: cfg, url, stop };
  } catch (err) {
    log.error(`Startup failed: ${(err as Error).message}`);
    await stop();
    throw err;
  }
}

// Entry point when run directly: `node dist/service.mjs` (used by the app and the LaunchAgent).
if (process.argv[1] && /service\.(mjs|js|ts)$/.test(process.argv[1])) {
  // embedded-postgres installs signal handlers that stop the database at once and exit
  // within 5 s. Remove them: shutdown must stop the worker first (so an upload in progress
  // can checkpoint), then the web server, and only then the database.
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.removeAllListeners(sig);
  const sub = process.argv[2];
  if (sub === "backup" || sub === "restore" || sub === "backups") {
    // Maintenance from the command line (used by the automated tests and for support):
    //   service.mjs backup | backups | restore <file>      (SocialLane must be stopped)
    void (async () => {
      process.umask(0o077);
      if (sub === "backups") return console.log(JSON.stringify(await listBackups(), null, 2));
      if (await serviceRunning()) throw new Error("Quit SocialLane (and turn off background publishing) first");
      if (sub === "backup") return console.log(JSON.stringify(await createBackup("manual", { appVersion: await appVersion() })));
      if (!process.argv[3]) throw new Error("Usage: service.mjs restore <backup file>");
      await restoreBackup(process.argv[3]);
      console.log(JSON.stringify({ restored: process.argv[3] }));
    })().catch((err) => {
      console.error((err as Error).message);
      process.exit(1);
    });
  } else startService({ foreground: process.stdout.isTTY })
    .then((h) => {
      let stopping = false;
      const shutdown = () => {
        if (stopping) return;
        stopping = true;
        h.stop().then(() => process.exit(0), () => process.exit(1));
      };
      process.on("SIGTERM", shutdown);
      process.on("SIGINT", shutdown);
      process.on("SIGHUP", shutdown);
      // The window app talks to us over IPC when it started us; exit with it if asked.
      process.on("message", (m) => m === "stop" && shutdown());
      // ...and if the window app goes away without asking (force quit, crash), stop cleanly too.
      process.on("disconnect", shutdown);
      process.send?.("ready");
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      // "already running" is not a failure: another instance is serving the same data.
      process.exit((err as { code?: string }).code === "ALREADY_RUNNING" ? 0 : 1);
    });
}
