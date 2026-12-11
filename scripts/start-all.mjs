#!/usr/bin/env node
/**
 * Runs database migrations, then the web server and the background worker in one
 * container (handy for single-service hosts such as Render, Railway, Fly or a VPS).
 * If either process exits, everything stops with a non-zero code so the platform
 * restarts the container. The queue lives in Postgres, so nothing is lost.
 * For larger deployments run `web` and `worker` as separate services instead.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const children = [];
let stopping = false;

function run(name, cmd, args) {
  const child = spawn(cmd, args, { stdio: "inherit", env: process.env });
  child.on("exit", (code, signal) => {
    if (stopping) return;
    console.error(`[start-all] ${name} exited (code ${code}, signal ${signal}); shutting down`);
    stop(code || 1);
  });
  children.push(child);
  return child;
}

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill("SIGTERM");
  setTimeout(() => process.exit(code), 30_000).unref();
  Promise.all(children.map((c) => new Promise((r) => (c.exitCode !== null ? r() : c.on("exit", r))))).then(() => process.exit(code));
}

process.on("SIGTERM", () => stop(0));
process.on("SIGINT", () => stop(0));

if (process.env.SKIP_MIGRATIONS !== "1") {
  const migrate = spawn("npx", ["prisma", "migrate", "deploy"], { stdio: "inherit", env: process.env });
  const code = await new Promise((r) => migrate.on("exit", r));
  if (code !== 0) {
    console.error("[start-all] migrations failed");
    process.exit(1);
  }
}

const web = existsSync("server.js") ? ["node", ["server.js"]] : existsSync(".next/standalone/server.js") ? ["node", [".next/standalone/server.js"]] : ["npx", ["next", "start"]];
run("web", ...web);
run("worker", "node", [existsSync("dist/worker.mjs") ? "dist/worker.mjs" : "node_modules/.bin/tsx", ...(existsSync("dist/worker.mjs") ? [] : ["src/worker/index.ts"])]);
