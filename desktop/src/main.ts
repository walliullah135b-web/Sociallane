/**
 * SocialLane for Mac: the app window.
 *
 * Opening the app starts the local SocialLane service (database, web server, publishing
 * worker, all on 127.0.0.1) unless background publishing already runs it; quitting stops it
 * again unless background publishing is on. Personal data lives in
 * ~/Library/Application Support/SocialLane, never inside the app.
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell, type MenuItemConstructorOptions } from "electron";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { dataPaths, loadConfig, savePublicConfig, saveSettings, SETTING_KEYS } from "../../src/desktop/config";
import { childEnv } from "../../src/desktop/env";
import { agentLoaded, disableAgent, enableAgent, kickstartAgent } from "../../src/desktop/launch-agent";
import { createLogger } from "../../src/desktop/log";
import { createBackup, listBackups, restoreBackup, serviceRunning, stopRunningService } from "../../src/desktop/maintenance";
import {
  bundlePathFor, checkForUpdate, downloadUpdate, installUpdate, readUpdateState, swapBackPreviousApp, writeUpdateState, type UpdateState,
} from "../../src/desktop/updater";

const isMac = process.platform === "darwin";
const version = app.getVersion();
const payloadRoot = app.isPackaged ? path.join(process.resourcesPath, "app") : process.env.SOCIALLANE_APP_ROOT || path.resolve(__dirname, "..", "..");
process.env.SOCIALLANE_APP_ROOT = payloadRoot;
const uiDir = path.join(__dirname, "..", "ui");
const paths = dataPaths();
mkdirSync(paths.logs, { recursive: true, mode: 0o700 });
const log = createLogger(path.join(paths.logs, "app.log"));
const arg = (name: string) => process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))?.split("=")[1] ?? (process.argv.includes(`--${name}`) ? "1" : undefined);

let win: BrowserWindow | null = null;
let settingsWin: BrowserWindow | null = null;
let child: ChildProcess | null = null;
let owner: "child" | "agent" | "external" | null = null;
let baseUrl = "";
let busy = false; // maintenance in progress: the service is stopped on purpose
let quitting = false;

// ---------------------------------------------------------------------------- service

function agentProgram() {
  return { execPath: process.execPath, serviceScript: path.join(payloadRoot, "dist", "service.mjs"), appRoot: payloadRoot, logFile: path.join(paths.logs, "background.log") };
}

async function healthy(url: string) {
  try {
    const r = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(3000) });
    const j = (await r.json()) as { db?: string };
    return r.ok && j.db === "ok";
  } catch {
    return false;
  }
}

async function waitHealthy(url: string, ms: number) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await healthy(url)) return;
    if (owner === "child" && !child) throw new Error("The SocialLane service stopped while starting.");
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("SocialLane did not start in time.");
}

function spawnService() {
  const env = { ELECTRON_RUN_AS_NODE: "1", SOCIALLANE_APP_ROOT: payloadRoot } as NodeJS.ProcessEnv;
  for (const k of ["PATH", "HOME", "USER", "TMPDIR", "LANG", "SOCIALLANE_HOME", "SOCIALLANE_NO_KEYCHAIN", "SOCIALLANE_DEBUG"]) if (process.env[k]) env[k] = process.env[k];
  const p = spawn(process.execPath, [path.join(payloadRoot, "dist", "service.mjs")], { env, stdio: ["ignore", "ignore", "pipe", "ipc"] });
  let stderr = "";
  p.stderr?.on("data", (d) => (stderr = (stderr + String(d)).slice(-2000)));
  p.on("exit", (code) => {
    if (child === p) child = null;
    if (quitting || busy) return;
    log.warn(`service exited unexpectedly (code ${code}) ${stderr.trim()}`);
    void showStatus(`SocialLane stopped unexpectedly. ${stderr.trim().split("\n").pop() ?? ""}`, true);
  });
  child = p;
}

/** Start SocialLane (or attach to the background service) and wait until it answers. */
async function startServices(timeoutMs = 180_000) {
  const cfg = await loadConfig(); // creates the Keychain secrets on first run
  baseUrl = `http://127.0.0.1:${cfg.port}`;
  if (isMac && cfg.backgroundPublishing) {
    await enableAgent(agentProgram());
    owner = "agent";
  } else {
    if (isMac && (await agentLoaded())) {
      await disableAgent();
      await stopRunningService(paths); // wait until the background copy has fully stopped
    }
    if (await serviceRunning()) owner = "external";
    else {
      owner = "child";
      spawnService();
    }
  }
  await waitHealthy(baseUrl, timeoutMs);
}

/** Stop the service (whoever runs it) and wait until the database is shut down. */
async function stopServices() {
  if (owner === "child" && child) {
    const p = child;
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => p.kill("SIGKILL"), 100_000);
      p.once("exit", () => (clearTimeout(t), resolve()));
      p.send?.("stop");
    });
    child = null;
  } else {
    await stopRunningService(paths);
  }
}

async function restartServices() {
  busy = true;
  try {
    await stopServices();
    if (owner === "agent") {
      await kickstartAgent();
      await waitHealthy(baseUrl, 180_000);
    } else await startServices();
  } finally {
    busy = false;
  }
}

// ---------------------------------------------------------------------------- windows

async function showStatus(message: string, error = false) {
  if (!win) return;
  await win.loadFile(path.join(uiDir, "status.html"), { query: { msg: message, error: error ? "1" : "" } });
}

function isOwnOrigin(u: string) {
  try {
    return new URL(u).origin === baseUrl;
  } catch {
    return false;
  }
}

function openExternalSafe(u: string) {
  try {
    const p = new URL(u).protocol;
    if (p === "https:" || p === "http:" || p === "mailto:") void shell.openExternal(u);
  } catch {}
}

function createMainWindow() {
  win = new BrowserWindow({
    width: 1320, height: 860, minWidth: 960, minHeight: 620, title: "SocialLane", show: false, backgroundColor: "#ffffff",
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  win.once("ready-to-show", () => win?.show());
  const wc = win.webContents;
  // Only SocialLane itself loads inside the window. Everything else, including each
  // platform's sign-in page, opens in your normal browser.
  const guard = (e: Electron.Event, u: string) => {
    if (u.startsWith("file:") || isOwnOrigin(u)) return;
    e.preventDefault();
    openExternalSafe(u);
  };
  wc.on("will-navigate", guard);
  wc.on("will-redirect", guard);
  wc.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: "deny" };
  });
  win.on("closed", () => (win = null));
}

function openSettings() {
  if (settingsWin) return settingsWin.focus();
  settingsWin = new BrowserWindow({
    width: 760, height: 820, title: "SocialLane Settings", parent: win ?? undefined,
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  settingsWin.webContents.on("will-navigate", (e) => e.preventDefault());
  settingsWin.webContents.setWindowOpenHandler(({ url }) => (openExternalSafe(url), { action: "deny" }));
  void settingsWin.loadFile(path.join(uiDir, "settings.html"));
  settingsWin.on("closed", () => (settingsWin = null));
}

// ---------------------------------------------------------------------------- actions

const SECRET = /SECRET|API_KEY|SMTP_URL/;

async function runAdmin(args: string[], stdin?: string): Promise<Record<string, unknown>> {
  const cfg = await loadConfig();
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(payloadRoot, "dist", "admin.mjs"), ...args], {
      env: { ...childEnv(cfg, paths), ELECTRON_RUN_AS_NODE: "1" }, cwd: payloadRoot, stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("exit", (code) => (code === 0 ? resolve(JSON.parse(out.trim().split("\n").pop() || "{}")) : reject(new Error(err.trim().split("\n").pop() || `failed (${code})`))));
    p.stdin.end(stdin ?? "");
  });
}

async function setBackground(on: boolean) {
  if (!isMac) throw new Error("Background publishing is only available on macOS");
  if (on && app.isPackaged && !app.isInApplicationsFolder())
    throw new Error("Move SocialLane to your Applications folder first, so the background service keeps working when this copy moves.");
  busy = true;
  try {
    await stopServices();
    await savePublicConfig({ backgroundPublishing: on });
    if (!on) await disableAgent();
    await startServices();
  } finally {
    busy = false;
    buildMenu();
  }
  log.info(`background publishing ${on ? "on" : "off"}`);
}

/** Stop SocialLane, run fn, start it again, and put the window back where it was. */
async function withServiceStopped<T>(message: string, fn: () => Promise<T>): Promise<T> {
  const back = win?.webContents.getURL();
  busy = true;
  await showStatus(message);
  try {
    await stopServices();
    return await fn();
  } finally {
    try {
      if (owner === "agent") {
        await kickstartAgent();
        await waitHealthy(baseUrl, 180_000);
      } else await startServices();
      busy = false;
      if (win && back && isOwnOrigin(back)) await win.loadURL(back);
      else if (win) await win.loadURL(baseUrl);
    } catch (err) {
      busy = false;
      await showStatus(`SocialLane could not start again: ${(err as Error).message}`, true);
    }
  }
}

async function backupNow() {
  const b = await withServiceStopped("Backing up your SocialLane data…", () => createBackup("manual", { appVersion: version }));
  await dialog.showMessageBox({ message: b ? "Backup saved" : "Nothing to back up yet", detail: b ? `${b.name}\nin ${paths.backups}\n\nVideos are not included; they stay in the videos folder.` : undefined });
}

async function restoreChosen(file: string) {
  const { response } = await dialog.showMessageBox({
    type: "warning", buttons: ["Restore", "Cancel"], defaultId: 1, cancelId: 1,
    message: "Restore this backup?", detail: `${path.basename(file)}\n\nPosts, schedules, accounts and settings go back to how they were then. Your current data is saved as a "pre-restore" backup first, so you can undo this.`,
  });
  if (response !== 0) return;
  await withServiceStopped("Restoring backup…", () => restoreBackup(file));
  await dialog.showMessageBox({ message: "Backup restored" });
}

async function restoreFromMenu() {
  const r = await dialog.showOpenDialog({ title: "Choose a SocialLane backup", defaultPath: paths.backups, properties: ["openFile"], filters: [{ name: "SocialLane backup", extensions: ["gz"] }] });
  if (!r.canceled && r.filePaths[0]) await restoreChosen(r.filePaths[0]);
}

// ---------------------------------------------------------------------------- updates

async function checkUpdates(auto = false) {
  let info;
  try {
    info = await checkForUpdate(version);
  } catch (err) {
    if (!auto) await dialog.showMessageBox({ type: "warning", message: "Could not check for updates", detail: (err as Error).message });
    return;
  }
  if (!info) {
    if (!auto) await dialog.showMessageBox({ message: "SocialLane is up to date", detail: `You have version ${version}.` });
    return;
  }
  const prev = await readUpdateState();
  const failedBefore = prev?.status === "rolled-back" && prev.to === info.version;
  if (auto && failedBefore) return; // never retry a version that already failed without asking
  if (!auto) {
    const { response } = await dialog.showMessageBox({
      buttons: ["Update Now", "Later"], defaultId: failedBefore ? 1 : 0, cancelId: 1, message: `SocialLane ${info.version} is available`,
      detail: `You have ${version}.\n\n${info.notes.slice(0, 1200)}\n\n${failedBefore ? "Note: installing this version failed before and was undone.\n\n" : ""}SocialLane backs up your data first and goes back to this version by itself if the update fails. Videos, accounts and settings are kept.`,
    });
    if (response !== 0) return;
  }
  const bundle = bundlePathFor(process.execPath);
  busy = true;
  try {
    await showStatus(`Downloading SocialLane ${info.version}…`);
    const zip = await downloadUpdate(info, (f) => win?.setProgressBar(f));
    win?.setProgressBar(-1);
    await showStatus("Backing up your data before updating…");
    await stopServices();
    const backup = await createBackup("pre-update", { appVersion: version });
    await showStatus(`Installing SocialLane ${info.version}…`);
    await installUpdate(zip, info, bundle, version, backup?.file ?? null);
    log.info(`updated ${version} -> ${info.version}; relaunching`);
    quitting = true;
    app.relaunch();
    app.exit(0);
  } catch (err) {
    log.error(`update failed: ${(err as Error).message}`);
    win?.setProgressBar(-1);
    busy = false;
    await dialog.showMessageBox({ type: "error", message: "The update was not installed", detail: `${(err as Error).message}\n\nYou are still on version ${version}.` });
    if (!(await healthy(baseUrl))) await startServices().catch(() => {});
    if (win) await win.loadURL(baseUrl);
  }
}

/** Put the previous version back and restore the database from the pre-update backup. */
async function rollBack(st: UpdateState, reason: string) {
  log.error(`rolling back ${st.to} -> ${st.from}: ${reason}`);
  busy = true;
  await showStatus(`Going back to SocialLane ${st.from}…`);
  await stopServices().catch(() => {});
  if (st.backupFile && existsSync(st.backupFile)) await restoreBackup(st.backupFile);
  await swapBackPreviousApp(bundlePathFor(process.execPath));
  await writeUpdateState({ ...st, status: "rolled-back", error: reason.slice(0, 500) });
  quitting = true;
  app.relaunch();
  app.exit(0);
}

async function manualRollBack() {
  const st = await readUpdateState();
  if (!st || st.status !== "ok" || !existsSync(st.previousApp)) return;
  const { response } = await dialog.showMessageBox({
    type: "warning", buttons: ["Go Back", "Cancel"], defaultId: 1, cancelId: 1, message: `Go back to SocialLane ${st.from}?`,
    detail: "Your data is restored from the backup taken just before the update, so anything you changed since then (new posts, edits, connected accounts) is undone. Your current data is saved as a backup first.",
  });
  if (response === 0) await rollBack(st, "rolled back by you");
}

// ---------------------------------------------------------------------------- menu

function buildMenu() {
  void (async () => {
    const cfg = await loadConfig().catch(() => null);
    const st = await readUpdateState();
    const template: MenuItemConstructorOptions[] = [
      {
        label: "SocialLane",
        submenu: [
          { role: "about" },
          { label: "Check for Updates…", click: () => void checkUpdates() },
          { type: "separator" },
          { label: "Settings…", accelerator: "CmdOrCtrl+,", click: openSettings },
          {
            label: "Background Publishing", type: "checkbox", checked: Boolean(cfg?.backgroundPublishing), enabled: isMac,
            click: (item) => void setBackground(item.checked).catch((e) => (dialog.showErrorBox("Background publishing", (e as Error).message), buildMenu())),
          },
          { type: "separator" },
          { label: "Back Up Now", click: () => void backupNow().catch((e) => dialog.showErrorBox("Backup failed", (e as Error).message)) },
          { label: "Restore a Backup…", click: () => void restoreFromMenu().catch((e) => dialog.showErrorBox("Restore failed", (e as Error).message)) },
          { label: "Open Data Folder", click: () => void shell.openPath(paths.root) },
          ...(st?.status === "ok" && existsSync(st.previousApp) ? [{ label: `Go Back to Version ${st.from}…`, click: () => void manualRollBack() }] : []),
          { type: "separator" },
          ...(isMac ? ([{ role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }] as MenuItemConstructorOptions[]) : []),
          { role: "quit" },
        ],
      },
      { role: "editMenu" },
      {
        label: "View",
        submenu: [
          { label: "Reload", accelerator: "CmdOrCtrl+R", click: () => win?.webContents.reload() },
          { label: "Back", accelerator: "CmdOrCtrl+[", click: () => win?.webContents.navigationHistory.goBack() },
          { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" },
          ...(app.isPackaged ? [] : ([{ role: "toggleDevTools" }] as MenuItemConstructorOptions[])),
        ],
      },
      { role: "windowMenu" },
      {
        role: "help",
        submenu: [
          { label: "Open Logs Folder", click: () => void shell.openPath(paths.logs) },
          { label: "Setup Guide (platform keys)", click: () => void shell.openExternal("https://github.com/walliullah135b-web/Sociallane/blob/main/docs/MAC_APP.md") },
        ],
      },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  })();
}

// ---------------------------------------------------------------------------- IPC (local pages only)

function fromLocalPage(e: Electron.IpcMainInvokeEvent) {
  const u = e.senderFrame?.url ?? "";
  if (!u.startsWith("file:") || !decodeURIComponent(new URL(u).pathname).startsWith(uiDir)) throw new Error("Not allowed");
}

function registerIpc() {
  const handle = (ch: string, fn: (...a: never[]) => Promise<unknown> | unknown) =>
    ipcMain.handle(ch, async (e, ...a) => {
      fromLocalPage(e);
      return fn(...(a as never[]));
    });
  handle("settings:get", async () => {
    const cfg = await loadConfig();
    const values: Record<string, string> = {};
    const saved: Record<string, boolean> = {};
    for (const k of SETTING_KEYS) {
      saved[k] = Boolean(cfg.settings[k]);
      if (!SECRET.test(k)) values[k] = cfg.settings[k] ?? ""; // secrets never go back to the window
    }
    return { keys: SETTING_KEYS, secretKeys: SETTING_KEYS.filter((k) => SECRET.test(k)), values, saved, background: cfg.backgroundPublishing, isMac, version, dataDir: paths.root, redirectBase: baseUrl };
  });
  handle("settings:save", async (patch: Record<string, string | null>) => {
    await saveSettings(patch);
    await restartServices();
    return { ok: true };
  });
  handle("settings:background", (on: boolean) => setBackground(Boolean(on)));
  handle("account:reset-password", async (pw: string) => runAdmin(["reset-password"], String(pw)));
  handle("backups:list", async () => (await listBackups()).map((b) => ({ name: b.name, file: b.file, kind: b.kind, createdAt: b.createdAt.toISOString(), bytes: b.bytes })));
  handle("backups:create", () => backupNow());
  handle("backups:restore", (file: string) => restoreChosen(String(file)));
  handle("app:retry", async () => {
    await showStatus("Starting SocialLane…");
    await startServices();
    await win?.loadURL(baseUrl);
  });
  handle("app:open-logs", () => shell.openPath(paths.logs));
  handle("app:open-external", (u: string) => openExternalSafe(String(u)));
}

// ---------------------------------------------------------------------------- lifecycle

async function confirmQuit(): Promise<boolean> {
  if (owner !== "child") return true; // background publishing keeps running
  try {
    const { count } = (await runAdmin(["upcoming"])) as { count: number };
    if (!count) return true;
    const { response } = await dialog.showMessageBox({
      type: "warning", buttons: ["Quit Anyway", "Turn On Background Publishing", "Cancel"], defaultId: 1, cancelId: 2,
      message: `${count} post${count === 1 ? " is" : "s are"} due in the next 24 hours`,
      detail: "Nothing is published while SocialLane is closed. With background publishing on, SocialLane keeps publishing after you close this window (but not while your Mac is asleep or off).",
    });
    if (response === 2) return false;
    if (response === 1) {
      await setBackground(true);
      return true;
    }
  } catch {}
  return true;
}

async function boot() {
  if (isMac && app.isPackaged && !app.isInApplicationsFolder() && !arg("no-move")) {
    const { response } = await dialog.showMessageBox({ buttons: ["Move to Applications", "Not Now"], defaultId: 0, cancelId: 1, message: "Move SocialLane to your Applications folder?", detail: "Background publishing and updates need SocialLane to be in Applications." });
    if (response === 0) {
      try {
        if (app.moveToApplicationsFolder()) return; // relaunches from Applications
      } catch (err) {
        dialog.showErrorBox("Could not move SocialLane", (err as Error).message);
      }
    }
  }
  if (isMac && app.isPackaged) {
    // A downloaded app carries macOS's "quarantine" flag on every file. Once you have chosen to
    // open SocialLane, clear it from SocialLane's own files so the programs inside the app
    // (its database server, ffmpeg) are allowed to run. Nothing outside the app is touched.
    await new Promise((r) => execFile("/usr/bin/xattr", ["-dr", "com.apple.quarantine", bundlePathFor(process.execPath)], () => r(null)));
  }
  registerIpc();
  createMainWindow();
  buildMenu();
  await showStatus("Starting SocialLane…");

  const bg = arg("background");
  if (bg === "on" || bg === "off") await savePublicConfig({ backgroundPublishing: bg === "on" });

  const st = await readUpdateState();
  try {
    await startServices();
    if (st?.status === "installed" && st.to === version) {
      await writeUpdateState({ ...st, status: "ok" });
      log.info(`update to ${version} verified`);
      buildMenu();
    }
  } catch (err) {
    const msg = (err as Error).message;
    log.error(`start failed: ${(err as Error).stack}`);
    if (st?.status === "installed" && st.to === version && existsSync(st.previousApp)) return rollBack(st, msg);
    return showStatus(`SocialLane could not start: ${msg}`, true);
  }
  await win?.loadURL(baseUrl);
  if (st?.status === "rolled-back" && st.from === version && !st.error?.startsWith("[shown]")) {
    await writeUpdateState({ ...st, error: `[shown] ${st.error ?? ""}` });
    void dialog.showMessageBox({ type: "warning", message: `The update to ${st.to} did not work and was undone`, detail: `You are back on version ${version} with your data as it was just before the update.\n\nReason: ${st.error ?? "unknown"}` });
  }
  if (arg("update-now")) void checkUpdates(true);
  if (arg("backup-now")) void backupNow();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setName("SocialLane");
  app.setAboutPanelOptions({ applicationName: "SocialLane", applicationVersion: version, copyright: "Runs on this Mac only. Your data stays in ~/Library/Application Support/SocialLane." });
  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    // Deny every browser permission request (camera, microphone, location, notifications...).
    session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    return boot();
  }).catch((err) => {
    log.error(`fatal: ${(err as Error).stack}`);
    console.error(err);
    dialog.showErrorBox("SocialLane", (err as Error).message);
  });
  app.on("window-all-closed", () => app.quit());
  app.on("activate", () => {
    if (!win) {
      createMainWindow();
      void (baseUrl ? win!.loadURL(baseUrl) : showStatus("Starting SocialLane…"));
    }
  });
  let quitConfirmed = false;
  app.on("before-quit", (e) => {
    if (quitting) return;
    e.preventDefault();
    void (async () => {
      if (!quitConfirmed && !(await confirmQuit())) return;
      quitConfirmed = true;
      quitting = true;
      if (owner === "child" && child) {
        if (!win) createMainWindow();
        await showStatus("Stopping SocialLane safely…").catch(() => {});
        await stopServices().catch(() => {});
      }
      log.info("quit");
      app.exit(0);
    })();
  });
  process.on("SIGTERM", () => app.quit());
}
