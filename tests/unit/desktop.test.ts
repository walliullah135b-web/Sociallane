import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { dataPaths, loadConfig, readSettings, saveSettings } from "@/desktop/config";
import { acquireLock, releaseLock } from "@/desktop/lock";
import { redact } from "@/desktop/log";
import { childEnv } from "@/desktop/service";

let home: string;
beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), "sl-desktop-"));
  process.env.SOCIALLANE_HOME = home;
  process.env.SOCIALLANE_NO_KEYCHAIN = "1";
});
afterEach(async () => {
  delete process.env.SOCIALLANE_HOME;
  await rm(home, { recursive: true, force: true });
});

describe("desktop config", () => {
  it("creates private random secrets once and reuses them", async () => {
    const a = await loadConfig();
    const b = await loadConfig();
    expect(a.tokenEncryptionKey).toBe(b.tokenEncryptionKey);
    expect(Buffer.from(a.tokenEncryptionKey, "base64")).toHaveLength(32);
    expect(a.port).toBe(47823);
    expect((await stat(home)).mode & 0o777).toBe(0o700);
    expect((await stat(dataPaths().secretsFile)).mode & 0o777).toBe(0o600);
  });

  it("refuses to invent new keys when a database already exists (keys would be lost)", async () => {
    await mkdir(path.join(home, "db"), { recursive: true });
    await writeFile(path.join(home, "db", "PG_VERSION"), "17");
    await expect(loadConfig()).rejects.toThrow(/encryption keys are missing/);
  });

  it("stores settings encrypted and only accepts known keys", async () => {
    const cfg = await loadConfig();
    await saveSettings({ GOOGLE_CLIENT_ID: "abc.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "very-secret-value" });
    const raw = await readFile(dataPaths().settings);
    expect(raw.toString("latin1")).not.toContain("very-secret-value");
    expect(await readSettings(cfg.settingsKey)).toEqual({ GOOGLE_CLIENT_ID: "abc.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "very-secret-value" });
    await saveSettings({ GOOGLE_CLIENT_SECRET: null });
    expect(await readSettings(cfg.settingsKey)).toEqual({ GOOGLE_CLIENT_ID: "abc.apps.googleusercontent.com" });
    await expect(saveSettings({ DATABASE_URL: "x" })).rejects.toThrow(/Unknown setting/);
  });

  it("detects a tampered settings file", async () => {
    const cfg = await loadConfig();
    await saveSettings({ SMTP_URL: "smtp://a:b@c:587" });
    const raw = await readFile(dataPaths().settings);
    raw[raw.length - 1] ^= 1;
    await writeFile(dataPaths().settings, raw);
    await expect(readSettings(cfg.settingsKey)).rejects.toThrow(/Could not read/);
  });

  it("gives the app a localhost-only, single-user environment", async () => {
    const cfg = await loadConfig();
    const env = childEnv(cfg);
    expect(env.HOSTNAME).toBe("127.0.0.1");
    expect(env.APP_URL).toBe("http://127.0.0.1:47823");
    expect(env.DATABASE_URL).toContain("@127.0.0.1:47824/");
    expect(env.REGISTRATION_MODE).toBe("first-user");
    expect(env.LOCAL_STORAGE_DIR).toBe(path.join(home, "videos"));
  });
});

describe("single-instance lock", () => {
  it("blocks a second live instance and clears a stale one", async () => {
    const file = path.join(home, "run", "service.lock");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify({ pid: 1, url: "x" })); // pid 1 is always alive
    await expect(acquireLock(file, "http://127.0.0.1:1")).rejects.toMatchObject({ code: "ALREADY_RUNNING" });
    await writeFile(file, JSON.stringify({ pid: 2 ** 22 + 12345, url: "x" })); // no such process
    await acquireLock(file, "http://127.0.0.1:1");
    expect(JSON.parse(await readFile(file, "utf8")).pid).toBe(process.pid);
    await releaseLock(file);
    await expect(stat(file)).rejects.toThrow();
  });
});

describe("log redaction", () => {
  it("removes passwords and tokens", () => {
    const s = redact("postgresql://sociallane:hunter2@127.0.0.1:1/db access_token=abc123 Bearer eyJabc.def client_secret: shh");
    expect(s).not.toMatch(/hunter2|abc123|eyJabc|shh/);
  });
});
