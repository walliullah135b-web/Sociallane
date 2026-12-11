// Starts the Next.js standalone server (path in argv[2]) and exits if the SocialLane
// service that started it goes away, so no orphaned server keeps the port busy.
import path from "node:path";
import { pathToFileURL } from "node:url";

const server = process.argv[2];
if (process.send) process.on("disconnect", () => process.exit(0));
process.chdir(path.dirname(server));
await import(pathToFileURL(server).href);
