import { appendFileSync } from "node:fs";

export type Logger = Record<"debug" | "info" | "warn" | "error", (msg: string) => void>;

/** Plain-text log file in the data folder (shown in the app's Diagnostics). Never logs secrets. */
export function createLogger(file: string, echo = false): Logger {
  const write = (level: string, msg: string) => {
    const line = `${new Date().toISOString()} ${level.padEnd(5)} ${redact(msg)}\n`;
    try {
      appendFileSync(file, line, { mode: 0o600 });
    } catch {}
    if (echo) process.stdout.write(line);
  };
  return {
    debug: (m) => process.env.SOCIALLANE_DEBUG === "1" && write("debug", m),
    info: (m) => write("info", m),
    warn: (m) => write("warn", m),
    error: (m) => write("error", m),
  };
}

/** Defensive: strip anything that looks like a credential before it reaches the log. */
export function redact(s: string) {
  return s
    .replace(/(postgres(?:ql)?:\/\/[^:\s]+:)[^@\s]+@/gi, "$1***@")
    .replace(/((?:access|refresh)_token|client_secret|password|secret|api_key)(["'=:\s]+)[^\s"'&,}]+/gi, "$1$2***")
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/g, "Bearer ***");
}
