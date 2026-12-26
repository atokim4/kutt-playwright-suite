import type { Page } from "@playwright/test";
import { test, expect, useSession, createLink, myLinks, visit, expectMessage, says, rowOf, type Account, type App } from "../harness/fixtures.ts";

const banButton = '[hx-get*="confirm-user-ban"]';
const userRow = (page: Page, account: Account) => page.getByRole("row").filter({ hasText: account.email });

async function openUsers(page: Page, app: App, find: string) {
  await useSession(page.context(), app.admin);
  await page.goto("/admin");
  await page.getByRole("tab", { name: "Users" }).click();
  await expect(page.getByRole("button", { name: "Create user" })).toBeVisible();
  await page.locator('[name="search"]').pressSequentially(find);
}

async function idOf(app: App, account: Account): Promise<number> {
  const found = await (await app.admin.api.get(`/api/users/admin?search=${account.email}`)).json();
  expect(found.total).toBe(1);
  return found.data[0].id;
}

test.describe("F16 admin: users", () => {
  test("F16 nobody else gets in", async ({ page, context, app, user, stranger }) => {
    const id = await idOf(app, stranger);
    const requests = (api: Account["api"]) => [
      api.get("/api/users/admin"), api.get("/api/links/admin"), api.get("/api/domains/admin"),
      api.post("/api/users/admin", { data: { email: "sneaked-in@people.test", password: "first-password", verified: true } }),
      api.post(`/api/users/admin/ban/${id}`, { data: {} }), api.delete(`/api/users/admin/${id}`),
      api.post("/api/domains/admin", { data: { address: "sneaked-in.test" } }),
    ];
    for (const api of [user.api, app.visitor]) {
      for (const answer of await Promise.all(requests(api))) expect(answer.status(), answer.url()).toBe(401);
    }
    await app.signIn(stranger.email, stranger.password);
    const made = await app.visitor.post("/api/auth/login", { data: { email: "sneaked-in@people.test", password: "first-password" } });
    expect(made.status()).toBe(401);

    await useSession(context, user);
    await page.goto("/admin");
    await expect(page.getByRole("tab", { name: "Users" })).toBeHidden();
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Admin", exact: true })).toBeHidden();
  });

  test("F16 the admin sees all users and makes one", async ({ page, app, user, stranger }) => {
    const { total } = await (await app.admin.api.get("/api/users/admin")).json();
    const known = await (await app.admin.api.get("/api/users/admin?limit=50")).json();
    const emails = known.data.map((found: { email: string }) => found.email);
    expect(emails).toEqual(expect.arrayContaining([user.email, stranger.email]));
    expect(JSON.stringify(known)).not.toMatch(/"password"|"apikey"/);

    const email = `${app.unique("made")}@people.test`;
    await openUsers(page, app, "made-");
    await page.getByRole("button", { name: "Create user" }).click();
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Create", exact: true }) });
    await form.getByLabel("Email address").fill(email);
    await form.getByLabel("Password").fill("first-password");
    await form.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.getByText(/created|added/i).filter({ hasText: email })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: email })).toBeVisible();
    await app.signIn(email, "first-password");
    expect((await (await app.admin.api.get("/api/users/admin")).json()).total).toBe(total + 1);
    const again = await app.admin.api.post("/api/users/admin", { data: { email, password: "first-password" } });
    expect(again.status()).toBe(400);
  });

  test("F16 a ban with links closes every door", async ({ page, browser, app, user, stranger }) => {
    const link = await createLink(user.api, { target: "http://shop.test/banned-owner" });
    const safe = await createLink(stranger.api, { target: "http://shop.test/safe" });
    const { apikey } = await (await user.api.post("/api/auth/apikey")).json();
    await openUsers(page, app, user.email);
    await userRow(page, user).locator(banButton).click();
    await page.getByLabel("User links").check();
    await page.getByRole("button", { name: "Ban", exact: true }).click();
    await expect(page.getByText(says.banned).filter({ hasText: user.email })).toBeVisible();

    for (const api of [user.api, await app.newApi({ "x-api-key": apikey })]) {
      expect((await api.get("/api/links")).status()).toBe(403);
      expect((await api.post("/api/links", { data: { target: "https://shop.test/" } })).status()).toBe(403);
    }
    const context = await browser.newContext({ baseURL: app.url });
    const theirs = await context.newPage();
    await theirs.goto("/login");
    await theirs.getByLabel("Email address").fill(user.email);
    await theirs.getByLabel("Password").fill(user.password);
    await theirs.getByRole("button", { name: "Log in" }).click();
    await expectMessage(theirs, says.banned);
    await useSession(context, user);
    await theirs.goto("/settings");
    await expect(theirs.getByRole("button", { name: /generate key/i })).toBeHidden();
    await theirs.goto(`/${link.address}`);
    await expect(theirs).toHaveURL(`${app.url}/banned`);
    await expectMessage(theirs, says.banned);
    await context.close();

    expect((await visit(app, safe.address)).location).toBe(safe.target);
    expect((await stranger.api.get("/api/links")).status()).toBe(200);
    const twice = await app.admin.api.post(`/api/users/admin/ban/${await idOf(app, user)}`, { data: {} });
    expect(twice.ok()).toBe(false); // the untouched app answers 500 here: CustomError is not imported in users.handler.js
  });

  test("F16 a ban without links leaves the links alone", async ({ app, user }) => {
    const link = await createLink(user.api, { target: "https://shop.test/still-works" });
    const ban = await app.admin.api.post(`/api/users/admin/ban/${await idOf(app, user)}`, { data: {} });
    expect(ban.status()).toBe(200);
    const login = await app.visitor.post("/api/auth/login", { data: { email: user.email, password: user.password } });
    expect(login.status()).toBe(403);
    expect((await login.json()).error).toMatch(says.banned);
    expect((await visit(app, link.address)).location).toBe(link.target);
  });
});

test.describe("F17 admin: links", () => {
  test("F17 the admin finds and bans somebody's link", async ({ page, context, app, user }) => {
    const bad = await createLink(user.api, { target: "http://shop.test/bad" });
    const good = await createLink(user.api, { target: "http://shop.test/good" });
    await useSession(context, app.admin);
    await page.goto("/admin");
    await page.locator('[name="search"]').pressSequentially(bad.address);
    const row = rowOf(page, `/${bad.address}`);
    await expect(row).toContainText(user.email);
    await expect(rowOf(page, `/${good.address}`)).toHaveCount(0);
    await row.locator('[hx-get*="confirm-link-ban"]').click();
    await page.getByRole("button", { name: "Ban", exact: true }).click();
    await expect(page.getByText(says.banned).filter({ hasText: bad.address })).toBeVisible();

    await page.goto(`/${bad.address}`);
    await expect(page).toHaveURL(`${app.url}/banned`);
    await expectMessage(page, says.banned);
    expect(await visit(app, bad.address)).toEqual({ status: 302, location: "/banned" });
    expect((await visit(app, good.address)).location).toBe(good.target);
    expect((await myLinks(user.api)).data.map(link => link.banned)).toEqual([false, true]);
    expect((await app.admin.api.post(`/api/links/admin/ban/${bad.id}`, { data: {} })).status()).toBe(400);
  });

  test("F17 a banned target domain takes no new links", async ({ app, user, stranger }) => {
    const host = `${app.unique("scam")}.test`;
    const link = await createLink(user.api, { target: `https://${host}/prize` });
    const ban = await app.admin.api.post(`/api/links/admin/ban/${link.id}`, { data: { domain: true } });
    expect(ban.status()).toBe(200);
    for (const target of [`https://${host}/other`, `https://www.${host}/`]) {
      const answer = await stranger.api.post("/api/links", { data: { target } });
      expect(answer.status()).toBe(400);
      expect((await answer.json()).error).toMatch(says.banned);
    }
    await createLink(stranger.api, { target: "https://honest.test/" });
  });
});
