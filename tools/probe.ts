// Does this copy of the app start and answer at all? Exit code 0 = yes. APP_DIR says which copy.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App, makeEmptyDatabase } from "../harness/app.ts";

const dir = await mkdtemp(join(tmpdir(), "kutt-probe-"));
try {
  process.env.EMPTY_DATABASE = join(dir, "empty.sqlite");
  await makeEmptyDatabase(process.env.EMPTY_DATABASE, dir);
  const app = await App.start({ withAdmin: false });
  const page = await app.visitor.get("/create-admin", { headers: { accept: "text/html" }, maxRedirects: 0 });
  await app.stop();
  if (page.status() >= 500) throw new Error(`The first page answers ${page.status()}`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
