import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeEmptyDatabase } from "./app.ts";

/** Runs the app's migrations once; every server then starts from a copy of that empty database. */
export default async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "kutt-template-"));
  process.env.EMPTY_DATABASE = join(dir, "empty.sqlite");
  await makeEmptyDatabase(process.env.EMPTY_DATABASE, dir);
  return () => rm(dir, { recursive: true, force: true });
}
