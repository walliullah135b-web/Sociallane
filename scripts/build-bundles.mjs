// Bundles the background programs with esbuild:
//   dist/worker.mjs    publishing worker (server and desktop)
//   dist/service.mjs   desktop service host (database + web + worker)
//   dist/admin.mjs     desktop maintenance commands (password reset)
//   desktop/dist/*.cjs the desktop app's window process and preload script
// Only packages with native code or engines stay external; everything else is bundled so the
// desktop app ships a small node_modules folder.
import { build } from "esbuild";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";

const only = process.argv[2]; // "worker" | "desktop" | undefined (all)
const common = { bundle: true, platform: "node", target: "node20", tsconfig: "tsconfig.json", logLevel: "warning", legalComments: "none" };
// Bundled CommonJS packages call require(); give ESM output a real one.
const esm = { ...common, format: "esm", banner: { js: "import { createRequire as __slCreateRequire } from 'node:module'; const require = __slCreateRequire(import.meta.url);" } };
const native = ["@prisma/client", ".prisma/client", "@node-rs/argon2", "embedded-postgres", "pg-native"];

mkdirSync("dist", { recursive: true });
const jobs = [];
if (!only || only === "worker") jobs.push(build({ ...esm, entryPoints: ["src/worker/index.ts"], outfile: "dist/worker.mjs", external: native }));
if (!only || only === "desktop") {
  jobs.push(build({ ...esm, entryPoints: ["src/desktop/service.ts"], outfile: "dist/service.mjs", external: native }));
  jobs.push(build({ ...esm, entryPoints: ["src/desktop/admin.ts"], outfile: "dist/admin.mjs", external: native }));
  copyFileSync("src/desktop/web-entry.mjs", "dist/web-entry.mjs");
  if (existsSync("desktop/src/main.ts")) {
    const cjs = { ...common, format: "cjs", external: ["electron"] };
    jobs.push(build({ ...cjs, entryPoints: ["desktop/src/main.ts"], outfile: "desktop/dist/main.cjs" }));
    jobs.push(build({ ...cjs, entryPoints: ["desktop/src/preload.ts"], outfile: "desktop/dist/preload.cjs" }));
  }
}
await Promise.all(jobs);
