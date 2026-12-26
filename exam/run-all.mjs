// node run-all.mjs [name parts] : runs every proof on a clean and a patched copy (3 at once).
// Needs `npm ci` in exam/proofs, Google Chrome at /usr/bin/google-chrome-stable, and the app (`npm run app`). Harmless changes are checked with proofs/harmless-check.mjs.
import { spawn, spawnSync, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const R = import.meta.dirname, APP = path.resolve(process.env.APP_DIR ?? path.join(R, "..", "app")), W = path.join(R, "copies");
fs.rmSync(W, { recursive: true, force: true }); fs.mkdirSync(W);
function copy(name) {
  const to = path.join(W, name), patch = path.join(R, name + ".patch");
  fs.cpSync(APP, to, { recursive: true, filter: s => !["node_modules", ".git"].includes(path.relative(APP, s)) });
  fs.symlinkSync(path.join(APP, "node_modules"), path.join(to, "node_modules"));
  if (name !== "clean") {
    execFileSync("git", ["apply", patch], { cwd: to, env: { PATH: process.env.PATH, GIT_DIR: "/dev/null" } }); // plain files, whatever repository is around
    if (spawnSync("diff", ["-rq", "-x", "node_modules", path.join(W, "clean"), to]).status !== 1) throw new Error("patch changed nothing: " + name);
  }
  return to;
}
const run = (script, dir) => new Promise(done => {
  let out = "";
  const c = spawn(process.execPath, [path.join(R, "proofs", script), dir], { stdio: ["ignore", "pipe", "pipe"] });
  c.stdout.on("data", d => out += d); c.stderr.on("data", d => out += d);
  c.on("close", code => done({ code, out: out.trim() }));
});
const only = process.argv.slice(2);
const names = fs.readdirSync(R).filter(f => f.endsWith(".patch")).map(f => f.slice(0, -6)).sort()
  .filter(n => !only.length || only.some(o => n.includes(o)));
const clean = copy("clean"), jobs = [], res = {};
let cleanFlow;
for (const n of names) {
  const dir = copy(n); res[n] = {};
  if (n.startsWith("fault")) jobs.push(async () => res[n].clean = await run(n + ".mjs", clean));
  else if (!cleanFlow) { cleanFlow = {}; jobs.push(async () => Object.assign(cleanFlow, await run("harmless-check.mjs", clean))); }
  jobs.push(async () => res[n].patched = await run(n.startsWith("fault") ? n + ".mjs" : "harmless-check.mjs", dir));
}
await Promise.all([1, 2, 3].map(async () => { while (jobs.length) await jobs.shift()(); }));
let bad = 0;
for (const n of names) {
  const kind = n.startsWith("fault") ? "fault" : "harmless", clean = kind === "fault" ? res[n].clean : cleanFlow, patched = res[n].patched;
  const ok = clean.code === 0 && patched.code === (kind === "fault" ? 1 : 0);
  if (!ok) bad++;
  console.log(`${ok ? "ok " : "BAD"} ${n} clean ${clean.code} patched ${patched.code} | ${patched.out.slice(0, ok ? 170 : 900)}${ok ? "" : "\n   clean: " + clean.out.slice(0, 900)}`);
}
fs.rmSync(W, { recursive: true, force: true });
console.log(bad ? bad + " not as required" : `all ${names.length} as required`);
process.exit(bad ? 1 : 0);
