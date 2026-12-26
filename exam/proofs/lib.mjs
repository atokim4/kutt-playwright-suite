// Shared helper: starts a copy of the app on its own port with its own database and mail stand-in.
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const TMP = path.join(ROOT, "tmp");
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const PASS = "Correct-horse-1";

class Broken extends Error {}
/** the behaviour under test: a false value means "the app does not do what FLOWS.md says" (exit 1) */
export function expect(ok, message) { if (!ok) throw new Broken(message); }
/** a step on the way there: a false value means the proof itself could not be carried out (exit 2) */
export function need(ok, message) { if (!ok) throw new Error("set-up step failed: " + message); }

const freePort = () => new Promise((res, rej) => {
  const s = net.createServer().once("error", rej).listen(0, "127.0.0.1", () => {
    const { port } = s.address(); s.close(() => res(port));
  });
});

function mailServer() {
  const mails = [];
  const server = net.createServer(sock => {
    let buf = "", data = false, to = [];
    const say = l => sock.write(l + "\r\n");
    sock.on("error", () => {});
    say("220 local");
    sock.on("data", chunk => {
      buf += chunk.toString("utf8");
      for (;;) {
        if (data) {
          const end = buf.indexOf("\r\n.\r\n");
          if (end < 0) return;
          const text = buf.slice(0, end).replace(/=\r\n/g, "").replace(/=3D/g, "=");
          mails.push({ to, text }); to = [];
          buf = buf.slice(end + 5); data = false; say("250 ok"); continue;
        }
        const nl = buf.indexOf("\r\n");
        if (nl < 0) return;
        const line = buf.slice(0, nl); buf = buf.slice(nl + 2);
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === "EHLO" || cmd === "HELO") say("250 local");
        else if (cmd === "RCPT") { to.push(line.match(/<(.*?)>/)?.[1]); say("250 ok"); }
        else if (cmd === "DATA") { data = true; say("354 go"); }
        else if (cmd === "QUIT") { say("221 bye"); sock.end(); }
        else say("250 ok");
      }
    });
  });
  return new Promise(res => server.listen(0, "127.0.0.1", () => res({ server, mails, port: server.address().port })));
}

/** one browser-like or API caller with its own cookies */
class Client {
  constructor(app, headers = {}) { this.app = app; this.headers = headers; this.cookies = {}; }
  request(method, url, { body, html = false, host, headers = {} } = {}) {
    const payload = body === undefined ? undefined
      : html ? new URLSearchParams(body).toString() : JSON.stringify(body);
    const cookie = Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; ");
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: "127.0.0.1", port: this.app.port, method, path: url, agent: false,
        headers: {
          Host: host || this.app.domain,
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
          Accept: html ? "text/html,*/*" : "application/json",
          ...(payload !== undefined && {
            "Content-Type": html ? "application/x-www-form-urlencoded" : "application/json",
            "Content-Length": Buffer.byteLength(payload)
          }),
          ...(cookie && { Cookie: cookie }), ...this.headers, ...headers
        }
      }, res => {
        let text = ""; res.setEncoding("utf8");
        res.on("data", c => text += c);
        res.on("end", () => {
          for (const c of res.headers["set-cookie"] || []) {
            const [, k, v] = c.match(/^([^=]+)=([^;]*)/);
            const exp = c.match(/expires=([^;]+)/i);
            if (!v || (exp && new Date(exp[1]) < new Date())) delete this.cookies[k]; else this.cookies[k] = v;
          }
          let json; try { json = JSON.parse(text); } catch {}
          resolve({ status: res.statusCode, headers: res.headers, location: res.headers.location, text, json });
        });
      });
      req.setTimeout(20000, () => req.destroy(new Error("no answer in 20 s")));
      req.on("error", reject);
      if (payload !== undefined) req.write(payload);
      req.end();
    });
  }
  get(url, o) { return this.request("GET", url, o); }
  post(url, body, o) { return this.request("POST", url, { body, ...o }); }
  patch(url, body, o) { return this.request("PATCH", url, { body, ...o }); }
  del(url, o) { return this.request("DELETE", url, o); }
  async link(fields) {
    const r = await this.post("/api/links", fields);
    need(r.status === 201 && r.json?.id, `create link: ${r.status} ${r.text.slice(0, 200)}`);
    return r.json;
  }
}

async function start(appDir) {
  fs.mkdirSync(TMP, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP, "run-"));
  const app = { dir, appDir, browsers: [] };
  app.stop = async () => {
    for (const b of app.browsers) await b.close().catch(() => {});
    app.db?.close();
    if (app.child && app.child.exitCode === null && app.child.signalCode === null) {
      const gone = new Promise(r => app.child.once("exit", r));
      process.kill(app.child.pid, "SIGTERM");
      const hard = setTimeout(() => app.child.kill("SIGKILL"), 5000);
      await gone; clearTimeout(hard);
    }
    app.mail?.server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    app.mail = await mailServer();
    app.mails = app.mail.mails;
    app.port = await freePort();
    app.domain = `kutt.links.test:${app.port}`;
    const file = path.join(dir, "db.sqlite");
    const env = {
      PATH: process.env.PATH, HOME: dir, NODE_ENV: "development", JWT_SECRET: "exam-secret",
      PORT: String(app.port), DEFAULT_DOMAIN: app.domain, DB_CLIENT: "better-sqlite3", DB_FILENAME: file,
      DISALLOW_REGISTRATION: "false", DISALLOW_ANONYMOUS_LINKS: "false",
      MAIL_ENABLED: "true", MAIL_HOST: "127.0.0.1", MAIL_PORT: String(app.mail.port), MAIL_FROM: "kutt@links.test"
    };
    const m = spawnSync(process.execPath, ["node_modules/knex/bin/cli.js", "migrate:latest"], { cwd: appDir, env, encoding: "utf8", timeout: 60000 });
    need(m.status === 0, "migrate: " + m.stdout + m.stderr);
    let log = "";
    app.child = spawn(process.execPath, ["server/server.js"], { cwd: appDir, env, stdio: ["ignore", "pipe", "pipe"] });
    app.child.stdout.on("data", d => log += d); app.child.stderr.on("data", d => log += d);
    app.log = () => log;
    for (let i = 0; !log.includes("Ready on"); i++) {
      need(app.child.exitCode === null && i < 300, "server start: " + log.slice(-800));
      await sleep(100);
    }
    const Database = createRequire(path.join(appDir, "package.json"))("better-sqlite3");
    app.db = new Database(file, { timeout: 5000 });
    app.client = headers => new Client(app, headers);
    app.login = async (email, password = PASS) => {
      const c = app.client();
      const r = await c.post("/api/auth/login", { email, password });
      need(r.status === 200 && r.json?.token, `sign in ${email}: ${r.status} ${r.text}`);
      c.cookies.token = r.json.token; c.email = email;
      return c;
    };
    app.admin = async () => {
      const r = await app.client().post("/api/auth/create-admin", { email: "admin@links.test", password: PASS });
      need(r.status === 201, "create admin: " + r.text);
      return app.login("admin@links.test");
    };
    app.user = async (admin, name) => {
      const email = name + "@links.test";
      const r = await admin.post("/api/users/admin", { email, password: PASS, verified: true });
      need(r.status === 201, "create user: " + r.text);
      return app.login(email);
    };
    app.waitMail = async (to, pattern) => {
      for (let i = 0; i < 100; i++) {
        const hit = app.mails.find(m => m.to.includes(to) && pattern.test(m.text));
        if (hit) return hit.text.match(pattern);
        await sleep(100);
      }
      need(false, "mail to " + to);
    };
    app.path = link => "/" + link.address;
    app.page = async client => {
      const { default: puppeteer } = await import("puppeteer-core");
      const b = await puppeteer.launch({
        executablePath: "/usr/bin/google-chrome-stable", headless: true, userDataDir: path.join(dir, "chrome"),
        env: { PATH: process.env.PATH, HOME: dir },
        args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-background-networking", "--disable-component-update", "--no-first-run",
          "--host-resolver-rules=MAP kutt.links.test 127.0.0.1, MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"]
      });
      app.browsers.push(b);
      const page = await b.newPage();
      page.setDefaultTimeout(15000);
      app.url = `http://${app.domain}`;
      if (client) await b.setCookie({ name: "token", value: client.cookies.token, domain: "kutt.links.test", path: "/", httpOnly: true });
      return page;
    };
    return app;
  } catch (e) { await app.stop(); throw e; }
}

/** run one check; exit 0 = as FLOWS.md says, 1 = not so, 2 = the proof could not be carried out */
export async function prove(check) {
  let app, code = 0;
  try {
    need(process.argv[2], "usage: node <proof>.mjs <app folder>");
    app = await start(path.resolve(process.argv[2]));
    await check(app);
    console.log("OK: behaves as FLOWS.md says");
  } catch (e) {
    code = e instanceof Broken ? 1 : 2;
    console.log((code === 1 ? "FAULT: " : "PROOF ERROR: ") + (code === 1 ? e.message : e.stack));
  } finally {
    try { await app?.stop(); } catch (e) { console.log("stop: " + e.stack); code = 2; }
  }
  process.exit(code);
}
