// Next's standalone output doesn't include static assets; copy them next to server.js.
import { cpSync, existsSync } from "node:fs";
if (existsSync(".next/standalone")) {
  cpSync(".next/static", ".next/standalone/.next/static", { recursive: true });
  cpSync("public", ".next/standalone/public", { recursive: true });
}
