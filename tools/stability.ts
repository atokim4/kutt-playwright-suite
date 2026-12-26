// node tools/stability.ts [--runs 60] [--busy 20] [--side-by-side 3] [--app dir] [--out dir]
//
// Runs the whole suite again and again on the untouched app. --busy of the runs share the machine with one
// busy loop per CPU core. Every run is written down when it starts and when it ends, so a stopped series can go
// on, and a run that was cut off stays visible.
import { spawn, type ChildProcess } from "node:child_process";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { availableParallelism, loadavg } from "node:os";
import { join, resolve } from "node:path";
import { options, ROOT, runSuite, wholeNumber, workersEach, type Failure } from "./suite.ts";

type Entry =
  | { event: "start"; run: number }
  | { event: "end"; run: number; busy: boolean; status: string; passed: number; failed: Failure[]; seconds: number; load: number; note?: string };

const { rest, get } = options(["runs", "busy", "side-by-side", "app", "out"]);
if (rest.length) throw new Error(`Unexpected: ${rest.join(" ")}`);
const runs = wholeNumber(get("runs", "60"), "runs", 1);
const busy = wholeNumber(get("busy", "20"), "busy");
const sideBySide = wholeNumber(get("side-by-side", "1"), "side-by-side", 1);
if (busy > runs) throw new Error("--busy cannot be more than --runs");
const appDir = resolve(get("app", process.env.APP_DIR ?? join(ROOT, "app")));
const out = resolve(get("out", join(ROOT, ".runs", "stability")));
const journal = join(out, "runs.jsonl");
await mkdir(out, { recursive: true });

const read = async (): Promise<Entry[]> =>
  (await readFile(journal, "utf8").catch(() => "")).split("\n").filter(Boolean).map(line => JSON.parse(line));
const write = (entry: Entry) => appendFile(journal, `${JSON.stringify(entry)}\n`);

async function once(number: number, isBusy: boolean) {
  await write({ event: "start", run: number });
  const loops: ChildProcess[] = isBusy
    ? Array.from({ length: availableParallelism() }, () => spawn(process.execPath, ["-e", "for(;;);"], { stdio: "ignore", env: {} }))
    : [];
  try {
    const { status, passed, failed, seconds, note } = await runSuite(appDir, join(out, `run-${number}`), [workersEach(isBusy ? 1 : sideBySide)]);
    await write({ event: "end", run: number, busy: isBusy, status, passed, failed, seconds, load: Math.round(loadavg()[0] * 10) / 10, note });
    console.log(`run ${number}${isBusy ? " (busy)" : ""}: ${status}, ${passed} passed, ${seconds} s${failed.map(failure => `\n    ${failure.test}\n      ${failure.error.replaceAll("\n", "\n      ")}`).join("")}${note ? `\n    ${note}` : ""}`);
  } finally {
    for (const loop of loops) loop.kill("SIGKILL");
  }
}

const finished = new Set((await read()).filter(entry => entry.event === "end").map(entry => entry.run));
const open = Array.from({ length: runs }, (_, index) => index + 1).filter(number => !finished.has(number));
const quiet = open.filter(number => number <= runs - busy), loud = open.filter(number => number > runs - busy);
await Promise.all(Array.from({ length: sideBySide }, async () => {
  for (let number = quiet.shift(); number !== undefined; number = quiet.shift()) await once(number, false);
}));
for (const number of loud) await once(number, true); // alone, so that "busy" means the same every time

const entries = await read();
const ends = entries.filter(entry => entry.event === "end");
const notGreen = ends.filter(entry => entry.status !== "green");
const cutOff = entries.filter(entry => entry.event === "start").length - ends.length;
const times = ends.map(entry => entry.seconds).sort((a, b) => a - b);
console.log(`\n${ends.length} runs, ${ends.filter(entry => entry.busy).length} of them busy: ${notGreen.length} not green${notGreen.length ? ` (${notGreen.map(entry => entry.run).join(", ")})` : ""}, ${cutOff} cut off and run again.`);
console.log(`Seconds per run: ${times[0]} fastest, ${times[Math.floor(times.length / 2)]} middle, ${times.at(-1)} slowest.`);
process.exitCode = notGreen.length ? 1 : 0;
