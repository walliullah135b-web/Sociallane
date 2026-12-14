/**
 * Background publishing on macOS: a per-user LaunchAgent that runs the SocialLane service
 * at login and keeps it running when the window is closed. It runs as you (not as root),
 * only while you are logged in, and listens on 127.0.0.1 only.
 *
 * macOS lists it under System Settings → General → Login Items as "SocialLane". If you
 * switch it off there, background publishing stops until you switch it back on.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const LAUNCHCTL = "/bin/launchctl";
export const AGENT_LABEL = "com.sociallane.service";
export const BUNDLE_ID = "com.sociallane.app";

export const agentPlistPath = () => path.join(homedir(), "Library", "LaunchAgents", `${AGENT_LABEL}.plist`);
const domain = () => `gui/${process.getuid?.() ?? 501}`;
const target = () => `${domain()}/${AGENT_LABEL}`;

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export interface AgentProgram {
  /** The SocialLane app's own executable, run in Node mode (no window, no Dock icon). */
  execPath: string;
  /** dist/service.mjs inside the app. */
  serviceScript: string;
  /** Folder that holds dist/, web/, prisma/, node_modules/ inside the app. */
  appRoot: string;
  logFile: string;
}

export function agentPlist(p: AgentProgram): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${AGENT_LABEL}</string>
  <key>AssociatedBundleIdentifiers</key><string>${BUNDLE_ID}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(p.execPath)}</string>
    <string>${xml(p.serviceScript)}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>ELECTRON_RUN_AS_NODE</key><string>1</string>
    <key>SOCIALLANE_APP_ROOT</key><string>${xml(p.appRoot)}</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <!-- Restart after a crash, but not after a clean stop (turning background mode off, updates). -->
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>30</integer>
  <!-- Time to finish the current upload step before macOS force-stops it (default is 20 s). -->
  <key>ExitTimeOut</key><integer>90</integer>
  <key>ProcessType</key><string>Standard</string>
  <key>StandardOutPath</key><string>${xml(p.logFile)}</string>
  <key>StandardErrorPath</key><string>${xml(p.logFile)}</string>
</dict>
</plist>
`;
}

export async function agentLoaded(): Promise<boolean> {
  try {
    await run(LAUNCHCTL, ["print", target()]);
    return true;
  } catch {
    return false;
  }
}

/** Install (or update) the LaunchAgent and start it. Safe to call on every app launch. */
export async function enableAgent(p: AgentProgram) {
  const file = agentPlistPath();
  const content = agentPlist(p);
  const current = await readFile(file, "utf8").catch(() => "");
  const loaded = await agentLoaded();
  if (current !== content) {
    // The app moved or was updated: reload with the new paths.
    if (loaded) await run(LAUNCHCTL, ["bootout", target()]).catch(() => {});
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content, { mode: 0o644 });
  } else if (loaded) {
    await run(LAUNCHCTL, ["kickstart", target()]).catch(() => {}); // start it if it is stopped
    return;
  }
  try {
    await run(LAUNCHCTL, ["bootstrap", domain(), file]);
  } catch (err) {
    const msg = String((err as { stderr?: string }).stderr ?? (err as Error).message);
    throw new Error(
      `macOS did not allow SocialLane to run in the background (${msg.trim()}). ` +
        "Check System Settings → General → Login Items and allow SocialLane, then try again.",
    );
  }
}

/** Stop the background service (it shuts down cleanly) and remove it from login items. */
export async function disableAgent() {
  if (await agentLoaded()) await run(LAUNCHCTL, ["bootout", target()]).catch(() => {});
  if (existsSync(agentPlistPath())) await rm(agentPlistPath(), { force: true });
}

/** Start the background service again after it was stopped for maintenance. */
export async function kickstartAgent() {
  await run(LAUNCHCTL, ["kickstart", target()]);
}
