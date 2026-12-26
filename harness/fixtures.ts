import { test as base, expect, type APIRequestContext, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { App, APP_HOST, type Account } from "./app.ts";
import { startTargets } from "./targets.ts";

type TestFixtures = {
  /** Two people who know nothing of each other; made new for every test that asks for them. */
  user: Account;
  stranger: Account;
  /** A second copy of the app with no accounts at all. */
  emptyApp: App;
  /** A second copy whose clock the test may move. */
  clockApp: App;
};
type WorkerFixtures = { app: App; targetsPort: number };

export const test = base.extend<TestFixtures, WorkerFixtures>({
  app: [async ({}, use) => {
    const app = await App.start();
    await use(app);
    await app.stop();
  }, { scope: "worker" }],

  targetsPort: [async ({}, use) => {
    const targets = await startTargets();
    await use(targets.port);
    await targets.stop();
  }, { scope: "worker" }],

  // The app's own name keeps its port (there can be a second copy). The other *.links.test names are users' own
  // domains, which the app only knows without a port. Every other *.test name is the stand-in for target sites,
  // and nothing else resolves, so a test cannot reach the internet.
  launchOptions: [async ({ launchOptions, app, targetsPort }, use) => {
    const rules = [
      `MAP ${APP_HOST} 127.0.0.1`,
      `MAP *.links.test 127.0.0.1:${app.domain.split(":")[1]}`,
      `MAP *.test 127.0.0.1:${targetsPort}`,
      "MAP * ~NOTFOUND", "EXCLUDE 127.0.0.1",
    ];
    await use({ ...launchOptions, args: [...launchOptions.args ?? [], `--host-resolver-rules=${rules.join(",")}`] });
  }, { scope: "worker" }],

  baseURL: async ({ app }, use) => use(app.url),
  user: async ({ app }, use) => use(await app.createUser("user")),
  stranger: async ({ app }, use) => use(await app.createUser("stranger")),
  emptyApp: async ({}, use) => {
    const app = await App.start({ withAdmin: false });
    await use(app);
    await app.stop();
  },
  clockApp: async ({}, use) => {
    const app = await App.start();
    await use(app);
    await app.stop();
  },
});

export { expect };
export type { Account, App };

/** Give the browser the session of an account, without going through the sign-in page. */
export async function useSession(context: BrowserContext, account: Account) {
  await context.addCookies([{ name: "token", value: account.token, domain: APP_HOST, path: "/", httpOnly: true }]);
}

export type Link = {
  id: string; address: string; target: string; description: string | null; password: boolean;
  expire_in: string | null; visit_count: number; link: string; banned: boolean;
};

export async function createLink(api: APIRequestContext, data: Record<string, unknown>): Promise<Link> {
  const answer = await api.post("/api/links", { data });
  expect(answer.status(), await answer.text()).toBe(201);
  return answer.json();
}

export async function myLinks(api: APIRequestContext, query = ""): Promise<{ total: number; data: Link[] }> {
  const answer = await api.get(`/api/links${query}`);
  expect(answer.status()).toBe(200);
  return answer.json();
}

/** Messages are checked by meaning, so that a reworded sentence does not turn the suite red. */
export const says = {
  invalid: /invalid|not valid|expired|no longer|not allowed/i,
  wrong: /wrong|incorrect|invalid|not correct|not right|(does not|doesn.t) match/i,
  taken: /in use|taken|already|exists|can.t use|cannot use|not available/i,
  saved: /updated|saved|changed|has been set/i,
  gone: /deleted|removed/i,
  banned: /banned|blocked/i,
  notFound: /404|not (be )?found|(could not|couldn.t|can.t) find/i,
};

export async function expectMessage(scope: Page | Locator, message: RegExp) {
  await expect(scope.getByText(message).first()).toBeVisible();
}

const PERSON = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";

/** Open a short link like a browser would, but stop at the first answer. */
export async function visit(app: App, address: string, headers: Record<string, string> = {}) {
  const answer = await app.visitor.get(`/${address}`, { maxRedirects: 0, headers: { "user-agent": PERSON, ...headers } });
  return { status: answer.status(), location: answer.headers().location };
}

export async function expectGone(app: App, address: string) {
  expect(await visit(app, address)).toEqual({ status: 302, location: "/404" });
}

/** The table row of a short link, by the text of the link. */
export function rowOf(page: Page, link: string) {
  return page.getByRole("row").filter({ has: page.getByRole("link", { name: link, exact: true }) });
}

/** What the menu shows tells who is signed in. */
export async function expectSignedIn(page: Page) {
  await expect(page.getByRole("link", { name: "Log out" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Settings" })).toBeVisible();
}
