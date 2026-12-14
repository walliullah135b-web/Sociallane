// Copies the prepared SocialLane payload (build/desktop-app) into the packaged app's
// Resources/app folder, exactly as is (node_modules and dot-folders included).
const { cpSync, existsSync, rmSync } = require("node:fs");
const path = require("node:path");

exports.default = async function afterPack(context) {
  const payload = path.resolve(__dirname, "..", "build", "desktop-app");
  if (!existsSync(path.join(payload, "dist", "service.mjs"))) throw new Error("Run `npm run desktop:payload` first");
  const resources =
    context.electronPlatformName === "darwin"
      ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources")
      : path.join(context.appOutDir, "resources");
  const dest = path.join(resources, "app");
  rmSync(dest, { recursive: true, force: true });
  cpSync(payload, dest, { recursive: true, verbatimSymlinks: true });
  console.log(`  • copied SocialLane payload into ${path.relative(process.cwd(), dest)}`);
};
