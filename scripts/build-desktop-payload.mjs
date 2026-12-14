// Assembles build/desktop-app: everything the Mac app runs besides the window itself.
//   dist/          service host, worker, admin commands (from `npm run build`)
//   web/           Next.js standalone server (.next/standalone)
//   prisma/        schema and migrations
//   node_modules/  only the packages with native code or engines (Prisma, PostgreSQL, Argon2)
//   bin/           ffmpeg and ffprobe, when available (ffmpeg-static / ffprobe-static)
// Run after `npm run build` on the machine type you are building for (a Mac with Apple
// silicon for the Mac app): native binaries are taken from this checkout's node_modules.
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const root = process.cwd();
const out = path.join(root, "build", "desktop-app");
const require = createRequire(path.join(root, "package.json"));
const pkg = JSON.parse(readFileSync("package.json", "utf8"));

const need = (p) => {
  if (!existsSync(p)) throw new Error(`Missing ${p}. Run \`npm run build\` first.`);
  return p;
};

rmSync(out, { recursive: true, force: true });
mkdirSync(path.join(out, "dist"), { recursive: true });
for (const f of ["service.mjs", "web-entry.mjs", "worker.mjs", "admin.mjs"]) cpSync(need(`dist/${f}`), path.join(out, "dist", f));
cpSync(need(".next/standalone/server.js") && ".next/standalone", path.join(out, "web"), { recursive: true, verbatimSymlinks: true });
need(path.join(out, "web", ".next", "static"));
// Next copies .env files into its standalone output. Never ship them: they may hold a
// developer's secrets, and the server would load them over the app's own settings.
for (const f of [".env", ".env.local", ".env.production", ".env.production.local", ".env.development"]) rmSync(path.join(out, "web", f), { force: true });
mkdirSync(path.join(out, "prisma"));
cpSync("prisma/schema.prisma", path.join(out, "prisma", "schema.prisma"));
cpSync("prisma/migrations", path.join(out, "prisma", "migrations"), { recursive: true });
writeFileSync(path.join(out, "package.json"), JSON.stringify({ name: "sociallane-app", version: pkg.version, private: true }, null, 2));

// node_modules: the runtime closure of the few external packages.
const roots = ["@prisma/client", "prisma", "embedded-postgres", "@node-rs/argon2"];
const seen = new Set();
const queue = [...roots];
while (queue.length) {
  const name = queue.shift();
  if (seen.has(name)) continue;
  const dir = path.join(root, "node_modules", name);
  if (!existsSync(dir)) continue; // optional dependency for another platform
  seen.add(name);
  const p = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
  queue.push(...Object.keys(p.dependencies ?? {}), ...Object.keys(p.optionalDependencies ?? {}));
}
for (const name of [...seen].sort()) cpSync(path.join(root, "node_modules", name), path.join(out, "node_modules", name), { recursive: true, verbatimSymlinks: true });
cpSync(need(path.join(root, "node_modules", ".prisma")), path.join(out, "node_modules", ".prisma"), { recursive: true });

// ffmpeg / ffprobe for reading video details. Optional: without them uploads still work, but
// SocialLane cannot check a video's length and size before publishing.
const bin = path.join(out, "bin");
mkdirSync(bin);
const tryResolve = (fn) => {
  try {
    return fn();
  } catch {
    return null;
  }
};
const ffmpeg = process.env.FFMPEG_BIN || tryResolve(() => require("ffmpeg-static"));
const ffprobe = process.env.FFPROBE_BIN || tryResolve(() => require("ffprobe-static").path);
for (const [src, name] of [[ffmpeg, "ffmpeg"], [ffprobe, "ffprobe"]]) {
  if (src && existsSync(src)) {
    cpSync(src, path.join(bin, name));
    chmodSync(path.join(bin, name), 0o755);
  } else console.warn(`warning: ${name} not bundled (install ffmpeg-static / ffprobe-static to include it)`);
}

// Keep the window app's version in step with the service's.
const dpkgFile = path.join(root, "desktop", "package.json");
const dpkg = JSON.parse(readFileSync(dpkgFile, "utf8"));
if (dpkg.version !== pkg.version) writeFileSync(dpkgFile, JSON.stringify({ ...dpkg, version: pkg.version }, null, 2) + "\n");

const leaked = ["web/.env", "web/.env.local", "web/.env.production"].filter((f) => existsSync(path.join(out, f)));
if (leaked.length) throw new Error(`Refusing to build: ${leaked.join(", ")} present`);
console.log(`desktop payload ready in ${path.relative(root, out)} (${seen.size} packages: ${[...seen].join(", ")})`);
