import type { Page } from "@playwright/test";
import { test, expect, useSession, expectSignedIn, expectMessage, says, type Account, type App } from "../harness/fixtures.ts";

async function fillSignIn(page: Page, email: string, password: string) {
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
}

const login = (app: App, email: string, password: string) =>
  app.visitor.post("/api/auth/login", { data: { email, password } });

/** Links in mails use https; the test copy speaks plain http, so only the path is opened. */
function openable(app: App, link: URL, path: RegExp): string {
  expect(link.host).toBe(app.domain);
  expect(link.pathname).toMatch(path);
  return link.pathname;
}

test.describe("F1 first start", () => {
  test("F1 an empty app asks for an admin once, and that admin can sign in", async ({ page, browser, emptyApp }) => {
    for (const path of ["/", "/login"]) {
      await page.goto(emptyApp.url + path);
      await expect(page).toHaveURL(`${emptyApp.url}/create-admin`);
    }
    await fillSignIn(page, "owner@people.test", "owner-password");
    await page.getByRole("button", { name: "Create admin account" }).click();
    await expect(page).toHaveURL(`${emptyApp.url}/`);
    // The app does not really sign the new admin in here (its token has no user in it), so sign in by hand.
    await page.goto(`${emptyApp.url}/login`);
    await fillSignIn(page, "owner@people.test", "owner-password");
    await page.getByRole("button", { name: "Log in" }).click();
    await expectSignedIn(page);
    await expect(page.getByRole("link", { name: "Admin", exact: true })).toBeVisible();

    const later = await browser.newPage();
    await later.goto(`${emptyApp.url}/create-admin`);
    await expect(later).toHaveURL(`${emptyApp.url}/login`);
    await later.close();
    const second = { email: "second@people.test", password: "second-password" };
    expect((await emptyApp.visitor.post("/api/auth/create-admin", { data: second })).status()).toBe(400);
    expect((await login(emptyApp, second.email, second.password)).status()).toBe(401);
    expect((await login(emptyApp, "owner@people.test", "owner-password")).status()).toBe(200);
  });

  test("F1 the admin password has a length from 8 to 64", async ({ emptyApp }) => {
    const create = (password: string) =>
      emptyApp.visitor.post("/api/auth/create-admin", { data: { email: "owner@people.test", password } });
    expect((await create("7-chars")).status()).toBe(400);
    expect((await create("x".repeat(65))).status()).toBe(400);
    expect((await create("8-chars!")).status()).toBe(201);
  });
});

test.describe("F2 sign-up", () => {
  test("F2 the mailed link verifies the account, signs in, and works once", async ({ page, app }) => {
    const email = `${app.unique("new")}@people.test`;
    await page.goto("/login");
    await fillSignIn(page, email, "first-password");
    await page.getByRole("button", { name: "Sign up" }).click();
    await expectMessage(page, /verif|confirm/i);

    const refused = await login(app, email, "first-password");
    expect(refused.status()).toBe(400);
    expect((await refused.json()).error).toMatch(/verif|confirm/i);

    const link = openable(app, await app.mailbox.linkFor(email), /^\/verify\/[\w-]{36}$/);
    await page.goto(link);
    await expect(page).toHaveURL(`${app.url}/`);
    await expectSignedIn(page);
    expect((await login(app, email, "first-password")).status()).toBe(200);

    await page.context().clearCookies();
    await page.goto(link);
    await expectMessage(page, says.invalid);
    await page.goto("/settings");
    await expect(page.getByRole("link", { name: "Settings" })).toBeHidden();
  });

  test("F2 the mailed link works for 60 minutes", async ({ clockApp }) => {
    const signUp = async (email: string) => {
      const answer = await clockApp.visitor.post("/api/auth/signup", { data: { email, password: "first-password" } });
      expect(answer.status()).toBe(201);
      return openable(clockApp, await clockApp.mailbox.linkFor(email), /^\/verify\//);
    };
    const inTime = await signUp("in-time@people.test");
    await clockApp.advanceClock(58);
    await clockApp.visitor.get(inTime);
    expect((await login(clockApp, "in-time@people.test", "first-password")).status()).toBe(200);

    const late = await signUp("late@people.test");
    await clockApp.advanceClock(61);
    await clockApp.visitor.get(late);
    expect((await login(clockApp, "late@people.test", "first-password")).status()).toBe(400);
  });

  test("F2 a verified address and a short password are refused", async ({ page, app, user }) => {
    await page.goto("/login");
    await fillSignIn(page, user.email, "another-password");
    await page.getByRole("button", { name: "Sign up" }).click();
    await expectMessage(page, says.taken);
    expect((await login(app, user.email, user.password)).status()).toBe(200);
    expect(app.mailbox.to(user.email)).toEqual([]);

    const email = `${app.unique("short")}@people.test`;
    await page.goto("/login");
    await fillSignIn(page, email, "7-chars");
    await page.getByRole("button", { name: "Sign up" }).click();
    await expectMessage(page, /\b8\b/);
    const api = await app.visitor.post("/api/auth/signup", { data: { email, password: "7-chars" } });
    expect(api.status()).toBe(400);
    expect(app.mailbox.to(email)).toEqual([]);
  });
});

test.describe("F3 sign-in and sign-out", () => {
  test("F3 a user signs in, sees no Admin link, and signs out", async ({ page, app, user }) => {
    await page.goto("/login");
    await fillSignIn(page, user.email, user.password);
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page).toHaveURL(`${app.url}/`);
    await expectSignedIn(page);
    await expect(page.getByRole("link", { name: "Admin", exact: true })).toBeHidden();

    await page.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(`${app.url}/settings`);
    await expect(page.getByText(user.email)).toBeVisible();

    await page.getByRole("link", { name: "Log out" }).click();
    await expect(page.getByRole("link", { name: /log in/i })).toBeVisible();
    await expect(page.getByRole("link", { name: "Log out" })).toBeHidden();
    expect((await page.context().cookies()).filter(cookie => cookie.name === "token")).toEqual([]);
    await page.goto("/settings");
    await expect(page).not.toHaveURL(`${app.url}/settings`);
    await expect(page.getByText(user.email)).toBeHidden();
  });

  test("F3 a wrong password and an unknown address look the same", async ({ page, app, user }) => {
    const messages: string[] = [];
    for (const email of [user.email, "nobody@people.test"]) {
      await page.goto("/login");
      await fillSignIn(page, email, "wrong-password");
      await page.getByRole("button", { name: "Log in" }).click();
      const message = page.getByText(says.wrong).first();
      await expect(message).toBeVisible();
      messages.push(await message.innerText());
      await page.goto("/");
      await expect(page.getByRole("link", { name: "Settings" })).toBeHidden();

      const api = await login(app, email, "wrong-password");
      expect(api.status()).toBe(401);
      expect(await api.json()).not.toHaveProperty("token");
    }
    expect(messages[0]).toBe(messages[1]);
  });

  test("F3 the API gives a token that opens the account", async ({ app, user }) => {
    const answer = await login(app, user.email, user.password);
    expect(answer.status()).toBe(200);
    const api = await app.newApi({ cookie: `token=${(await answer.json()).token}` });
    expect(await (await api.get("/api/users")).json()).toMatchObject({ email: user.email });
    expect((await app.visitor.get("/api/users")).status()).toBe(401);
  });
});

test.describe("F4 forgotten password", () => {
  test("F4 the same answer for known and unknown addresses, a mail only for the known one", async ({ page, app, user }) => {
    const answers: string[] = [];
    for (const email of ["nobody@people.test", user.email]) {
      await page.goto("/login");
      await page.getByRole("link", { name: /forgot|reset/i }).click();
      await page.getByLabel("Email address").fill(email);
      await page.getByRole("button", { name: "Reset password" }).click();
      const answer = page.getByText(/exist|sent|inbox/i).first();
      await expect(answer).toBeVisible();
      answers.push(await answer.innerText());
    }
    expect(answers[0]).toBe(answers[1]);
    await app.mailbox.linkFor(user.email); // the unknown address was first, so its mail would be here by now
    expect(app.mailbox.to("nobody@people.test")).toEqual([]);
  });

  test("F4 the mailed link sets a new password, once", async ({ page, app, user }) => {
    await app.visitor.post("/api/auth/reset-password", { data: { email: user.email } });
    const link = openable(app, await app.mailbox.linkFor(user.email), /^\/reset-password\/[\w-]{36}$/);
    await page.goto(link);
    await page.getByLabel("New password").fill("second-password");
    await page.getByLabel("Repeat password").fill("different-password");
    await page.getByRole("button", { name: "Set password" }).click();
    await expectMessage(page, /match|same|different/i);
    expect((await login(app, user.email, user.password)).status()).toBe(200);

    await page.getByLabel("New password").fill("second-password");
    await page.getByLabel("Repeat password").fill("second-password");
    await page.getByRole("button", { name: "Set password" }).click();
    await expectMessage(page, says.saved);
    expect((await login(app, user.email, "second-password")).status()).toBe(200);
    expect((await login(app, user.email, user.password)).status()).toBe(401);

    await page.goto(link);
    await expectMessage(page, says.invalid);
    await expect(page.getByLabel("New password")).toBeHidden();
    await app.visitor.post("/api/auth/new-password", { data: newPassword(link, "third-password") });
    expect((await login(app, user.email, "third-password")).status()).toBe(401);
  });

  const newPassword = (link: string, password: string) =>
    ({ reset_password_token: link.split("/").at(-1), new_password: password, repeat_password: password });

  test("F4 the mailed link works for 30 minutes", async ({ clockApp }) => {
    const ask = async (account: Account) => {
      await clockApp.visitor.post("/api/auth/reset-password", { data: { email: account.email } });
      return openable(clockApp, await clockApp.mailbox.linkFor(account.email), /^\/reset-password\//);
    };
    const quick = await clockApp.createUser("quick");
    const quickLink = await ask(quick);
    await clockApp.advanceClock(28);
    await clockApp.visitor.post("/api/auth/new-password", { data: newPassword(quickLink, "second-password") });
    expect((await login(clockApp, quick.email, "second-password")).status()).toBe(200);

    const slow = await clockApp.createUser("slow");
    const slowLink = await ask(slow);
    await clockApp.advanceClock(31);
    expect(await (await clockApp.visitor.get(slowLink, { headers: { accept: "text/html" } })).text()).toMatch(says.invalid);
    await clockApp.visitor.post("/api/auth/new-password", { data: newPassword(slowLink, "second-password") });
    expect((await login(clockApp, slow.email, "second-password")).status()).toBe(401);
    expect((await login(clockApp, slow.email, slow.password)).status()).toBe(200);
  });
});

test("F5 change the password in Settings", async ({ page, context, app, user }) => {
  await useSession(context, user);
  await page.goto("/settings");
  const form = page.locator("form").filter({ has: page.getByLabel("Current password") });
  const change = async (current: string, next: string) => {
    await form.getByLabel("Current password").fill(current);
    await form.getByLabel("New password").fill(next);
    await form.getByRole("button", { name: "Update" }).click();
  };
  await change("wrong-password", "second-password");
  await expectMessage(form, says.wrong);
  expect((await login(app, user.email, user.password)).status()).toBe(200);
  expect((await login(app, user.email, "second-password")).status()).toBe(401);

  await change(user.password, "second-password");
  await expectMessage(form, says.saved);
  expect((await login(app, user.email, "second-password")).status()).toBe(200);
  expect((await login(app, user.email, user.password)).status()).toBe(401);
});
