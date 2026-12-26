// Gets the app under test at the exact version the suite was written for, into ./app.
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { ROOT, run } from "./suite.ts";

const REPOSITORY = "https://github.com/thedevs-network/kutt.git";
const COMMIT = "d29825d2eed1db60df30443a092d3dcf3c551901";
const app = join(ROOT, "app");

if (existsSync(app)) {
  console.error("./app exists already; delete it to fetch it again.");
  process.exit(1);
}
await mkdir(app);
for (const [command, ...args] of [
  ["git", "init", "-q"],
  ["git", "fetch", "-q", "--depth", "1", REPOSITORY, COMMIT],
  ["git", "checkout", "-q", "FETCH_HEAD"],
  ["npm", "ci", "--no-audit", "--no-fund"],
]) {
  console.log(command, ...args);
  const { code, output } = await run(command, args, { cwd: app });
  if (code !== 0) {
    console.error(output);
    process.exit(1);
  }
}
