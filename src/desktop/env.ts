import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { appRoot, dataPaths, type DesktopConfig } from "./config";

/** Environment for SocialLane's own programs: only what they need, never the parent's wholesale. */
export function childEnv(cfg: DesktopConfig, paths = dataPaths()): NodeJS.ProcessEnv {
  return {
    // Only what the app needs: never leak the parent's environment wholesale.
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    LANG: process.env.LANG ?? "en_US.UTF-8",
    ELECTRON_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE,
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    SOCIALLANE_DESKTOP: "1",
    HOSTNAME: "127.0.0.1",
    PORT: String(cfg.port),
    APP_URL: `http://127.0.0.1:${cfg.port}`,
    DATABASE_URL: `postgresql://sociallane:${encodeURIComponent(cfg.dbPassword)}@127.0.0.1:${cfg.dbPort}/sociallane?connection_limit=8`,
    SESSION_SECRET: cfg.sessionSecret,
    TOKEN_ENCRYPTION_KEY: cfg.tokenEncryptionKey,
    CRON_SECRET: cfg.cronSecret,
    REGISTRATION_MODE: "first-user",
    TRUST_PROXY_HOPS: "0",
    STORAGE_DRIVER: "local",
    LOCAL_STORAGE_DIR: paths.videos,
    // A 256 GB Mac fills up fast: keep 10 GB free for macOS and refuse uploads below that.
    MIN_FREE_DISK_MB: "10240",
    USER_STORAGE_QUOTA_MB: "200000",
    MAX_UPLOAD_MB: "4096",
    VIDEO_RETENTION_DAYS: "30",
    // Laptops sleep: allow a longer catch-up window before an overdue post is held for review.
    MISSED_GRACE_HOURS: "12",
    ...ffmpegEnv(),
    // User-editable settings (platform app credentials, AI, email) override the defaults above.
    ...cfg.settings,
  };
}

function ffmpegEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  const bin = path.join(appRoot(), "bin");
  for (const [key, file] of [["FFMPEG_PATH", "ffmpeg"], ["FFPROBE_PATH", "ffprobe"]] as const) {
    if (existsSync(path.join(bin, file))) out[key] = path.join(bin, file);
  }
  return out;
}

export async function appVersion(): Promise<string> {
  try {
    return (JSON.parse(await readFile(path.join(appRoot(), "package.json"), "utf8")) as { version: string }).version;
  } catch {
    return "0.0.0";
  }
}

