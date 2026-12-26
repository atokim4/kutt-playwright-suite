import { spawn, execFile, type ChildProcess } from "node:child_process";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { request, type APIRequestContext } from "@playwright/test";
import { Mailbox } from "./mailbox.ts";

export const APP_DIR = resolve(process.env.APP_DIR ?? join(import.meta.dirname, "..", "app"));
const PRELOAD = join(import.meta.dirname, "preload.cjs");

/** The app gets these variables and nothing else from the machine it runs on. */
const baseEnv = (home: string) => ({
  PATH: process.env.PATH ?? "",
  HOME: home,
  NODE_ENV: "development",
  JWT_SECRET: "only-for-tests",
});

async function freePort(): Promise<number> {
  const server = createServer().listen(0);
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
}

export async function makeEmptyDatabase(file: string, home: string): Promise<void> {
  await promisify(execFile)(process.execPath, ["node_modules/knex/bin/cli.js", "migrate:latest"], {
    cwd: APP_DIR, env: { ...baseEnv(home), DB_FILENAME: file },
  });
}

export type Account = {
  email: string;
  password: string;
  token: string;
  /** Calls the API as this account. */
  api: APIRequestContext;
};

/** The app's public name. It is a real-looking domain because the app treats "localhost" as an invalid URL. */
export const APP_HOST = "kutt.links.test";

/** One running copy of the app with its own port, database, mailbox and accounts. */
export class App {
  readonly mailbox = new Mailbox();
  log = "";
  domain = "";
  admin!: Account;
  /** Calls the API without an account. */
  visitor!: APIRequestContext;
  private child!: ChildProcess;
  private dir!: string;
  private contexts: APIRequestContext[] = [];
  private counter = 0;

  /** Where the browser finds the app. */
  get url() { return `http://${this.domain}`; }
  /** Where Node finds it: there is no DNS entry for the public name. */
  private get localUrl() { return `http://127.0.0.1:${this.domain.split(":")[1]}`; }

  static async start({ withAdmin = true } = {}): Promise<App> {
    const app = new App();
    try {
      await app.boot();
      app.visitor = await app.newApi();
      if (withAdmin) await app.createAdmin();
      return app;
    } catch (error) {
      await app.stop();
      throw new Error(`The app did not start.\n${app.log}`, { cause: error });
    }
  }

  private async boot() {
    this.dir = await mkdtemp(join(tmpdir(), "kutt-test-"));
    const database = join(this.dir, "data.sqlite");
    const template = process.env.EMPTY_DATABASE;
    if (!template) throw new Error("EMPTY_DATABASE is not set; global setup did not run");
    await copyFile(template, database);
    const mailPort = await this.mailbox.start();

    // Another process can take the port between the check and the start, so try again on a new one.
    for (let attempt = 1; ; attempt++) {
      const port = await freePort();
      this.domain = `${APP_HOST}:${port}`;
      this.child = spawn(process.execPath, ["--require", PRELOAD, "server/server.js"], {
        cwd: APP_DIR,
        stdio: ["ignore", "pipe", "pipe", "ipc"],
        env: {
          ...baseEnv(this.dir),
          PORT: String(port),
          DEFAULT_DOMAIN: this.domain,
          DB_FILENAME: database,
          DISALLOW_REGISTRATION: "false",
          DISALLOW_ANONYMOUS_LINKS: "false",
          MAIL_ENABLED: "true",
          MAIL_HOST: "127.0.0.1",
          MAIL_PORT: String(mailPort),
          MAIL_FROM: "shortener@app.test",
        },
      });
      for (const stream of [this.child.stdout!, this.child.stderr!]) stream.on("data", chunk => { this.log += chunk; });
      if (await this.isReady()) return;
      if (attempt === 3 || !this.log.includes("EADDRINUSE")) throw new Error("not ready");
    }
  }

  /** True once this child listens, false if it ends or takes too long. */
  private isReady(): Promise<boolean> {
    return new Promise(done => {
      const timer = setTimeout(done, 20_000, false);
      this.child.once("message", () => { clearTimeout(timer); done(true); });
      this.child.once("exit", () => { clearTimeout(timer); done(false); });
    });
  }

  async stop() {
    await Promise.all(this.contexts.map(context => context.dispose()));
    if (this.child && this.child.exitCode === null && this.child.signalCode === null) {
      const gone = once(this.child, "exit");
      this.child.kill("SIGKILL"); // nothing to save: the database is thrown away
      await gone;
    }
    await this.mailbox.stop();
    if (this.dir) await rm(this.dir, { recursive: true, force: true });
  }

  /** Move the app's clock forward; its periodic jobs run as if the time had passed. */
  async advanceClock(minutes: number) {
    const answer = once(this.child, "message");
    this.child.send({ advance: minutes * 60_000 });
    await answer;
  }

  /** A name no other test on this app uses. */
  unique(prefix: string) { return `${prefix}-${++this.counter}`; }

  async newApi(headers: Record<string, string> = {}): Promise<APIRequestContext> {
    const context = await request.newContext({
      baseURL: this.localUrl, extraHTTPHeaders: { host: this.domain, ...headers },
    });
    this.contexts.push(context);
    return context;
  }

  async signIn(email: string, password: string): Promise<Account> {
    const answer = await this.visitor.post("/api/auth/login", { data: { email, password } });
    if (!answer.ok()) throw new Error(`Sign-in of ${email} failed: ${answer.status()} ${await answer.text()}`);
    const { token } = await answer.json();
    return { email, password, token, api: await this.newApi({ cookie: `token=${token}` }) };
  }

  private async createAdmin() {
    const email = "admin@people.test", password = "admin-password";
    const answer = await this.visitor.post("/api/auth/create-admin", { data: { email, password } });
    if (!answer.ok()) throw new Error(`Creating the admin failed: ${answer.status()} ${await answer.text()}`);
    this.admin = await this.signIn(email, password); // the token in the answer above has no user in it
  }

  /** A verified user, made by the admin through the API. */
  async createUser(name = "user"): Promise<Account> {
    const email = `${this.unique(name)}@people.test`, password = "first-password";
    const answer = await this.admin.api.post("/api/users/admin", { data: { email, password, verified: true } });
    if (!answer.ok()) throw new Error(`Creating ${email} failed: ${answer.status()} ${await answer.text()}`);
    return this.signIn(email, password);
  }
}
