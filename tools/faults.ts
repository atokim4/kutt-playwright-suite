// node tools/faults.ts <folder with *.patch> [--side-by-side 1] [--app dir] [--out dir]
//
// Names decide what a patch is: fault-*.patch should turn the suite red, harmless-*.patch should not.
// Every patch goes onto its own fresh copy of the app. Finished patches are kept in <out>/results.json,
// so a stopped run continues where it was.
import { cp, mkdir, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { basename, join, resolve } from "node:path";
import { cleanEnv, options, ROOT, run, runSuite, wholeNumber, workersEach, type Failure } from "./suite.ts";

type Verdict =
  | "caught" | "missed"        // of a fault
  | "still green" | "red"      // of a harmless change
  | "invalid"                  // patch does not apply, or the app does not start: says nothing about the suite
  | "unstable"                 // failed once but not again: counts as neither caught nor green
  | "error";                   // the test run itself broke
type Result = { id: string; sha256: string; verdict: Verdict; by: Failure[]; seconds: number; note?: string };

const { rest, get } = options(["app", "out", "side-by-side"]);
if (rest.length !== 1) {
  console.error("Usage: node tools/faults.ts <folder with fault-*.patch and harmless-*.patch> [--side-by-side 1] [--app dir] [--out dir]");
  process.exit(2);
}
const sideBySide = wholeNumber(get("side-by-side", "1"), "side-by-side", 1);
const folder = resolve(rest[0]);
const appDir = resolve(get("app", process.env.APP_DIR ?? join(ROOT, "app")));
const out = resolve(get("out", join(ROOT, ".runs", "faults")));
const resultsFile = join(out, "results.json");
await mkdir(out, { recursive: true });

const names = (await readdir(folder)).filter(name => name.endsWith(".patch")).sort();
const unknown = names.filter(name => !/^(fault|harmless)-/.test(name));
if (!names.length || unknown.length) {
  console.error(unknown.length ? `Not fault-* or harmless-*: ${unknown.join(", ")}` : `No patches in ${folder}`);
  process.exit(2);
}

const results = new Map<string, Result>(
  await readFile(resultsFile, "utf8").then(text => (JSON.parse(text) as Result[]).map(result => [result.id, result]), () => []),
);
let saving: Promise<void> = Promise.resolve(); // one write at a time
function save(result: Result): Promise<void> {
  results.set(result.id, result);
  return saving = saving.then(writeResults);
}
async function writeResults() {
  await writeFile(`${resultsFile}.new`, JSON.stringify([...results.values()], null, 2));
  await rename(`${resultsFile}.new`, resultsFile);
}

async function copyApp(to: string) {
  await rm(to, { recursive: true, force: true });
  await cp(appDir, to, { recursive: true, filter: from => !["node_modules", ".git", ".env"].includes(basename(from)) });
  await symlink(join(appDir, "node_modules"), join(to, "node_modules"));
}

async function judge(id: string, patch: string): Promise<Omit<Result, "id" | "sha256">> {
  const copy = join(out, `app-${id}`);
  try {
    return await judgeCopy(id, patch, copy);
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
}

async function judgeCopy(id: string, patch: string, copy: string): Promise<Omit<Result, "id" | "sha256">> {
  await copyApp(copy);
  // The copy is outside any repository, so git works on plain files and cannot touch another one.
  const applied = await run("git", ["apply", "--whitespace=nowarn", patch], {
    cwd: copy, env: cleanEnv({ GIT_CEILING_DIRECTORIES: out, GIT_DIR: "/dev/null" }),
  });
  if (applied.code !== 0) return { verdict: "invalid", by: [], seconds: 0, note: `does not apply: ${applied.output}` };
  if (await sameAsClean(copy)) return { verdict: "invalid", by: [], seconds: 0, note: "the patch changes nothing" };
  const probe = await run(process.execPath, ["tools/probe.ts"], { cwd: ROOT, env: cleanEnv({ APP_DIR: copy }) });
  if (probe.code !== 0) return { verdict: "invalid", by: [], seconds: 0, note: `does not start: ${probe.output.slice(-1500)}` };

  const isFault = id.startsWith("fault-");
  const first = await runSuite(copy, join(out, id), [workersEach(sideBySide), "--max-failures=3"]);
  if (first.status === "error") return { verdict: "error", by: [], seconds: first.seconds, note: first.note };
  if (first.status === "green") return { verdict: isFault ? "missed" : "still green", by: [], seconds: first.seconds };

  // A failure only counts when the same test fails a second time.
  const again = await runSuite(copy, join(out, `${id}-again`), [workersEach(sideBySide), ...first.failed.slice(0, 3).map(failure => failure.location)]);
  const twice = first.failed.filter(failure => again.failed.some(second => second.test === failure.test));
  if (!twice.length) return { verdict: "unstable", by: first.failed, seconds: first.seconds, note: "did not fail again" };
  return { verdict: isFault ? "caught" : "red", by: twice, seconds: first.seconds };
}

async function sameAsClean(copy: string) {
  const difference = await run("diff", ["-rq", "--no-dereference", "-x", "node_modules", "-x", ".git", "-x", ".env", appDir, copy], { cwd: out });
  return difference.code === 0;
}

const clean = "clean app";
if (results.get(clean)?.verdict !== "still green") {
  process.stdout.write(`${clean} ... `);
  await copyApp(join(out, "app-clean"));
  const { status, seconds, failed, note } = await runSuite(join(out, "app-clean"), join(out, "clean"));
  await rm(join(out, "app-clean"), { recursive: true, force: true });
  console.log(`${status} (${seconds} s)`);
  if (status !== "green") {
    console.error("The suite must be green on the untouched app before faults say anything.", note ?? "", failed);
    process.exit(1);
  }
  await save({ id: clean, sha256: "", verdict: "still green", by: [], seconds });
}

async function answer(name: string) {
  const id = name.slice(0, -".patch".length);
  const patch = join(folder, name);
  const sha256 = createHash("sha256").update(await readFile(patch)).digest("hex");
  let result = results.get(id);
  if (result && result.sha256 !== sha256) throw new Error(`${name} has changed since it was judged. Use a new --out folder.`);
  if (!result) {
    result = { id, sha256, ...await judge(id, patch) };
    await save(result);
  }
  const by = result.by.length ? `, by "${result.by[0].test}"${result.by.length > 1 ? ` and ${result.by.length - 1} more` : ""}` : "";
  const note = result.note ? `\n    ${result.note.trim().replaceAll("\n", "\n    ")}` : "";
  console.log(`${id}: ${result.verdict}${by}${note}`);
}
const queue = [...names];
await Promise.all(Array.from({ length: sideBySide }, async () => {
  for (let name = queue.shift(); name; name = queue.shift()) await answer(name);
}));

const count = (prefix: string, verdict: Verdict) => names.filter(name => name.startsWith(prefix) && results.get(name.slice(0, -6))?.verdict === verdict).length;
const total = (prefix: string) => names.filter(name => name.startsWith(prefix)).length;
console.log(`\nFaults caught: ${count("fault-", "caught")} of ${total("fault-")}. Harmless changes that stayed green: ${count("harmless-", "still green")} of ${total("harmless-")}.`);
const useless = names.length - count("fault-", "caught") - count("fault-", "missed") - count("harmless-", "still green") - count("harmless-", "red");
if (useless) console.log(`${useless} patch(es) gave no answer (invalid, unstable or error).`);
