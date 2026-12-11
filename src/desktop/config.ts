import { execFile } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir, platform } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Where the app's code lives (server.js, dist/, prisma/, node_modules/). */
export function appRoot() {
  return process.env.SOCIALLANE_APP_ROOT || process.cwd();
}

/** All personal data lives here, outside the app bundle, so updates never touch it. */
export function dataPaths(root = process.env.SOCIALLANE_HOME) {
  const base =
    root ||
    (platform() === "darwin" ? path.join(homedir(), "Library", "Application Support", "SocialLane") : path.join(homedir(), ".local", "share", "SocialLane"));
  return {
    root: base,
    db: path.join(base, "db"),
    videos: path.join(base, "videos"),
    logs: path.join(base, "logs"),
    backups: path.join(base, "backups"),
    lock: path.join(base, "run", "service.lock"),
    config: path.join(base, "config.json"),
    settings: path.join(base, "settings.enc"),
    secretsFile: path.join(base, "secrets.json"), // only used where no OS keychain is available
  };
}

interface Secrets {
  sessionSecret: string;
  tokenEncryptionKey: string;
  cronSecret: string;
  dbPassword: string;
  settingsKey: string;
}

export interface DesktopConfig extends Secrets {
  port: number;
  dbPort: number;
  backgroundPublishing: boolean;
  /** Decrypted user settings (platform app credentials, AI and email), passed to the app as environment. */
  settings: Record<string, string>;
}

interface PublicConfig {
  port: number;
  dbPort: number;
  backgroundPublishing: boolean;
}

const DEFAULTS: PublicConfig = { port: 47823, dbPort: 47824, backgroundPublishing: false };

/** Settings the user may change from the app. Anything else is ignored. */
export const SETTING_KEYS = [
  "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET",
  "META_APP_ID", "META_APP_SECRET", "META_GRAPH_VERSION",
  "INSTAGRAM_APP_ID", "INSTAGRAM_APP_SECRET",
  "TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET",
  "X_CLIENT_ID", "X_CLIENT_SECRET", "X_ENABLE_PAID_API",
  "AI_PROVIDER", "AI_MODEL", "OLLAMA_URL", "OPENAI_BASE_URL", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY",
  "SMTP_URL", "EMAIL_FROM",
  "VIDEO_RETENTION_DAYS", "MIN_FREE_DISK_MB", "MISSED_GRACE_HOURS",
] as const;

// ---- OS keychain (macOS) ---------------------------------------------------
const KEYCHAIN_SERVICE = "SocialLane";
const KEYCHAIN_ACCOUNT = "local-secrets";

async function keychainGet(): Promise<string | null> {
  try {
    const { stdout } = await run("/usr/bin/security", ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w"]);
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

async function keychainSet(value: string) {
  // -U updates an existing item. The value is passed as an argument to /usr/bin/security only.
  await run("/usr/bin/security", ["add-generic-password", "-U", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-l", "SocialLane local secrets", "-w", value]);
}

const keychainAvailable = () => platform() === "darwin" && process.env.SOCIALLANE_NO_KEYCHAIN !== "1";

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

async function writePrivate(file: string, data: string | Buffer) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, data, { mode: 0o600 });
  await rename(tmp, file);
  await chmod(file, 0o600);
}

function newSecrets(paths: ReturnType<typeof dataPaths>): Secrets {
  if (existsSync(path.join(paths.db, "PG_VERSION")))
    throw new Error(
      "SocialLane's database exists but its encryption keys are missing (Keychain item “SocialLane” not found). " +
        "Restore the keys from a SocialLane backup instead of starting over; nothing was changed.",
    );
  return {
    sessionSecret: randomBytes(48).toString("base64url"),
    tokenEncryptionKey: randomBytes(32).toString("base64"),
    cronSecret: randomBytes(24).toString("hex"),
    dbPassword: randomBytes(24).toString("hex"),
    settingsKey: randomBytes(32).toString("base64"),
  };
}

async function loadSecrets(paths = dataPaths()): Promise<Secrets> {
  if (keychainAvailable()) {
    const raw = await keychainGet();
    if (raw) return JSON.parse(raw) as Secrets;
    // A database already exists but its secrets are gone: never silently replace them,
    // or every connected account and the database password would stop working.
    const existing = await readJson<Secrets>(paths.secretsFile);
    const s = existing ?? newSecrets(paths);
    await keychainSet(JSON.stringify(s));
    return s;
  }
  const s = await readJson<Secrets>(paths.secretsFile);
  if (s) return s;
  const fresh = newSecrets(paths);
  await writePrivate(paths.secretsFile, JSON.stringify(fresh));
  return fresh;
}

// ---- Encrypted settings (AES-256-GCM) --------------------------------------
function seal(key: string, plain: string): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", Buffer.from(key, "base64"), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([Buffer.from("SL1"), iv, c.getAuthTag(), body]);
}
function open(key: string, sealed: Buffer): string {
  if (sealed.subarray(0, 3).toString() !== "SL1") throw new Error("Unknown settings format");
  const d = createDecipheriv("aes-256-gcm", Buffer.from(key, "base64"), sealed.subarray(3, 15));
  d.setAuthTag(sealed.subarray(15, 31));
  return Buffer.concat([d.update(sealed.subarray(31)), d.final()]).toString("utf8");
}

export async function readSettings(key: string, paths = dataPaths()): Promise<Record<string, string>> {
  try {
    const raw = JSON.parse(open(key, await readFile(paths.settings))) as Record<string, string>;
    return Object.fromEntries(Object.entries(raw).filter(([k, v]) => (SETTING_KEYS as readonly string[]).includes(k) && typeof v === "string" && v !== ""));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error(`Could not read SocialLane settings: ${(err as Error).message}`);
  }
}

export async function saveSettings(patch: Record<string, string | null>, paths = dataPaths()) {
  const secrets = await loadSecrets(paths);
  const current = await readSettings(secrets.settingsKey, paths);
  for (const [k, v] of Object.entries(patch)) {
    if (!(SETTING_KEYS as readonly string[]).includes(k)) throw new Error(`Unknown setting ${k}`);
    if (v === null || v === "") delete current[k];
    else current[k] = String(v).trim();
  }
  await writePrivate(paths.settings, seal(secrets.settingsKey, JSON.stringify(current)));
}

export async function savePublicConfig(patch: Partial<PublicConfig>, paths = dataPaths()) {
  const cur = { ...DEFAULTS, ...(await readJson<PublicConfig>(paths.config)) };
  await writePrivate(paths.config, JSON.stringify({ ...cur, ...patch }, null, 2));
}

export async function loadConfig(paths = dataPaths()): Promise<DesktopConfig> {
  await mkdir(paths.root, { recursive: true, mode: 0o700 });
  await chmod(paths.root, 0o700);
  const pub = { ...DEFAULTS, ...(await readJson<PublicConfig>(paths.config)) };
  if (!(await readJson(paths.config))) await savePublicConfig(pub, paths);
  const secrets = await loadSecrets(paths);
  return { ...pub, ...secrets, settings: await readSettings(secrets.settingsKey, paths) };
}
