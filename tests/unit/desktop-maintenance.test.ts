import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { dataPaths } from "@/desktop/config";
import { createBackup, dailyBackupIfDue, listBackups, restoreBackup } from "@/desktop/maintenance";
import { agentPlist } from "@/desktop/launch-agent";
import { bundlePathFor, compareVersions } from "@/desktop/updater";

let home: string;
beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), "sl-maint-"));
  process.env.SOCIALLANE_HOME = home;
});
afterEach(async () => {
  delete process.env.SOCIALLANE_HOME;
  await rm(home, { recursive: true, force: true });
});

async function fakeDb(marker: string) {
  const p = dataPaths();
  await mkdir(p.db, { recursive: true });
  await writeFile(path.join(p.db, "PG_VERSION"), "17\n");
  await writeFile(path.join(p.db, "data.txt"), marker);
  await writeFile(p.settings, `settings-${marker}`);
}

describe("desktop backups", () => {
  it("does nothing before a database exists", async () => {
    expect(await createBackup("manual")).toBeNull();
  });

  it("backs up the database and settings, not videos, and restores them", async () => {
    await fakeDb("one");
    const p = dataPaths();
    await mkdir(p.videos, { recursive: true });
    await writeFile(path.join(p.videos, "big.mp4"), "video");
    const b = await createBackup("manual", { appVersion: "1.2.3" });
    expect(b?.name).toMatch(/^SocialLane-\d{8}T\d{6}Z-manual\.tar\.gz$/);

    await writeFile(path.join(p.db, "data.txt"), "two");
    await writeFile(p.settings, "settings-two");
    await restoreBackup(b!.file);
    expect(await readFile(path.join(p.db, "data.txt"), "utf8")).toBe("one");
    expect(await readFile(p.settings, "utf8")).toBe("settings-one");
    expect(await readFile(path.join(p.videos, "big.mp4"), "utf8")).toBe("video"); // untouched
    // The state that was replaced is kept as its own backup, so a restore can be undone.
    expect((await listBackups()).map((x) => x.kind)).toContain("pre-restore");
    expect((await readdir(p.root)).filter((f) => f.startsWith(".db-replaced") || f.startsWith(".restore-"))).toEqual([]);
  });

  it("refuses files from outside the backups folder", async () => {
    await fakeDb("x");
    await expect(restoreBackup(path.join(home, "SocialLane-20260101T000000Z-manual.tar.gz"))).rejects.toThrow(/backups folder/);
  });

  it("takes the daily backup at most once a day", async () => {
    await fakeDb("d");
    expect(await dailyBackupIfDue("1.0.0")).not.toBeNull();
    expect(await dailyBackupIfDue("1.0.0")).toBeNull();
  });
});

describe("LaunchAgent", () => {
  it("runs the app's own executable in Node mode and escapes paths", () => {
    const xml = agentPlist({ execPath: "/Applications/Social & Lane.app/Contents/MacOS/SocialLane", serviceScript: "/x/dist/service.mjs", appRoot: "/x", logFile: "/l/background.log" });
    expect(xml).toContain("<string>/Applications/Social &amp; Lane.app/Contents/MacOS/SocialLane</string>");
    expect(xml).toContain("<key>ELECTRON_RUN_AS_NODE</key><string>1</string>");
    expect(xml).toMatch(/<key>KeepAlive<\/key><dict><key>SuccessfulExit<\/key><false\/><\/dict>/);
    expect(xml).toContain("<key>RunAtLoad</key><true/>");
    expect(xml).toContain("<key>ExitTimeOut</key><integer>90</integer>");
  });
});

describe("updates", () => {
  it("compares versions", () => {
    expect(compareVersions("1.0.1", "1.0.0")).toBe(1);
    expect(compareVersions("v1.10.0", "1.9.9")).toBe(1);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("0.9.0", "1.0.0")).toBe(-1);
  });
  it("finds the app bundle from its executable", () => {
    expect(bundlePathFor("/Applications/SocialLane.app/Contents/MacOS/SocialLane")).toBe("/Applications/SocialLane.app");
    expect(() => bundlePathFor("/usr/local/bin/node")).toThrow();
  });
});
