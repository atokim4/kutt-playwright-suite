import { spawn } from "node:child_process";
import { mkdir, readFile, rm } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";
import type { JSONReport, JSONReportSuite } from "@playwright/test/reporter";

export const ROOT = resolve(import.meta.dirname, "..");

/** What child processes may see of this machine: enough to run, no secrets. */
export function cleanEnv(extra: Record<string, string> = {}): Record<string, string> {
  const kept = ["PATH", "HOME", "TMPDIR", "PW_CHANNEL", "PLAYWRIGHT_BROWSERS_PATH"];
  return { ...Object.fromEntries(kept.flatMap(name => process.env[name] ? [[name, process.env[name]]] : [])), ...extra };
}

export function run(command: string, args: string[], options: { cwd: string; env?: Record<string, string>; timeout?: number }) {
  return new Promise<{ code: number | null; output: string }>(done => {
    const child = spawn(command, args, { ...options, env: options.env ?? cleanEnv(), stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", chunk => { output += chunk; });
    child.stderr.on("data", chunk => { output += chunk; });
    child.on("error", error => done({ code: null, output: output + error }));
    child.on("close", code => done({ code, output }));
  });
}

export type Failure = { test: string; location: string; error: string };
export type SuiteResult = { status: "green" | "red" | "error"; passed: number; failed: Failure[]; seconds: number; note?: string };

function failuresIn(suite: JSONReportSuite): Failure[] {
  const own = suite.specs.filter(spec => !spec.ok).map(spec => {
    const results = spec.tests.flatMap(test => test.results);
    const message = results.flatMap(result => result.errors).map(error => error.message ?? "").join("\n");
    return {
      test: spec.title,
      location: `${spec.file}:${spec.line}`,
      error: message.replace(/\u001b\[[0-9;]*m/g, "").split("\n").filter(Boolean).slice(0, 6).join("\n"),
    };
  });
  return [...own, ...(suite.suites ?? []).flatMap(failuresIn)];
}

/** Run the suite against one copy of the app. "error" means the run itself broke and says nothing about the app. */
export async function runSuite(appDir: string, out: string, args: string[] = []): Promise<SuiteResult> {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const reportFile = join(out, "report.json");
  const started = Date.now();
  const { code, output } = await run(
    process.execPath,
    ["node_modules/@playwright/test/cli.js", "test", "--reporter=json", `--output=${join(out, "artifacts")}`, ...args],
    { cwd: ROOT, env: cleanEnv({ APP_DIR: appDir, PLAYWRIGHT_JSON_OUTPUT_FILE: reportFile }) },
  );
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  let report: JSONReport;
  try {
    report = JSON.parse(await readFile(reportFile, "utf8"));
  } catch {
    return { status: "error", passed: 0, failed: [], seconds, note: `no report; exit ${code}\n${output.slice(-1500)}` };
  }
  const failed = report.suites.flatMap(failuresIn);
  const { expected, unexpected, flaky, skipped } = report.stats;
  if (unexpected > 0) return { status: "red", passed: expected, failed, seconds };
  if (code !== 0 || report.errors.length || flaky || skipped || expected === 0) {
    const note = `exit ${code}, ${expected} passed, ${skipped} skipped, ${flaky} flaky, ${report.errors.map(error => error.message).join("; ")}`;
    return { status: "error", passed: expected, failed, seconds, note };
  }
  return { status: "green", passed: expected, failed, seconds };
}

/** Suites that run at the same time share the CPU cores, so that they do not slow each other down. */
export const workersEach = (sideBySide: number) =>
  `--workers=${Math.min(3, Math.max(1, Math.floor(availableParallelism() / sideBySide)))}`;

/** Options like `--runs 60` after the fixed arguments. */
export function options(names: string[]): { rest: string[]; get: (name: string, fallback: string) => string } {
  const values = new Map<string, string>(), rest: string[] = [];
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith("--")) { rest.push(args[i]); continue; }
    const name = args[i].slice(2), value = args[++i];
    if (!names.includes(name) || value === undefined) throw new Error(`Unknown or empty option --${name}; known: ${names.join(", ")}`);
    values.set(name, value);
  }
  return { rest, get: (name, fallback) => values.get(name) ?? fallback };
}

export function wholeNumber(text: string, name: string, least = 0): number {
  const value = Number(text);
  if (!Number.isInteger(value) || value < least) throw new Error(`--${name} must be a whole number from ${least}`);
  return value;
}
