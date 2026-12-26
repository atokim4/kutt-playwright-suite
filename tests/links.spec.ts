import type { Page } from "@playwright/test";
import {
  test, expect, useSession, createLink, myLinks, visit, expectGone, expectMessage, says, rowOf,
  type App,
} from "../harness/fixtures.ts";

/** The form fields have no reachable labels of their own on this page, so they are found by field name. */
const field = (page: Page, name: string) => page.locator(`main [name="${name}"]`);

async function shorten(page: Page, target: string, more: Record<string, string> = {}) {
  await field(page, "target").fill(target);
  if (Object.keys(more).length) await page.getByLabel("Show advanced options").check();
  for (const [name, value] of Object.entries(more)) await field(page, name).fill(value);
  await field(page, "target").press("Enter");
}

const shown = (page: Page, app: App, address: string) =>
  page.getByRole("heading", { name: `${app.domain}/${address}`, exact: true });

// The icon buttons have no name, so they are found by the request they make.
const editButton = '[hx-get*="link/edit"]';
const deleteButton = '[hx-get*="confirm-link-delete"]';

test.describe("F6 create a link", () => {
  test("F6 a user shortens a URL and finds it first in the list", async ({ page, context, app, user }) => {
    await createLink(user.api, { target: "https://older.test/" });
    await useSession(context, user);
    await page.goto("/");
    const address = app.unique("spring");
    await shorten(page, "https://shop.test/sale?season=spring", { customurl: address, description: "Spring campaign" });
    await expect(shown(page, app, address)).toBeVisible();

    const row = rowOf(page, `${app.domain}/${address}`);
    await expect(row).toContainText("https://shop.test/sale?season=spring");
    await expect(row).toContainText("Spring campaign");
    await expect(row.getByRole("cell", { name: "0", exact: true })).toBeVisible();
    await expect(page.locator("tbody").getByRole("link", { name: app.domain }).first()).toHaveText(`${app.domain}/${address}`);
    expect(await visit(app, address)).toEqual({ status: 302, location: "https://shop.test/sale?season=spring" });
  });

  test("F6 a visitor can make a plain link only", async ({ page, app }) => {
    await page.goto("/");
    await shorten(page, "shop.test/visitor");
    const heading = page.getByRole("heading", { name: `${app.domain}/` });
    await expect(heading).toHaveText(new RegExp(`${app.domain}/[A-Za-z0-9]{6}\\s*$`));
    const address = (await heading.innerText()).trim().split("/")[1];
    expect(await visit(app, address)).toEqual({ status: 302, location: "http://shop.test/visitor" });

    for (const extra of [{ password: "open-sesame" }, { customurl: app.unique("visitor") }]) {
      const answer = await app.visitor.post("/api/links", { data: { target: "https://shop.test/", ...extra } });
      expect(answer.status()).toBe(400);
    }
  });

  test("F6 bad targets are refused with a message", async ({ page, context, app, user }) => {
    await useSession(context, user);
    await page.goto("/");
    for (const [target, message] of [
      ["not a url", /invalid|not valid/i],
      [`${app.url}/something`, /not allowed|can.t|cannot/i],
    ] as const) {
      await shorten(page, target);
      await expectMessage(page.locator("main"), message);
      expect((await user.api.post("/api/links", { data: { target } })).status()).toBe(400);
    }
    expect((await user.api.post("/api/links", { data: {} })).status()).toBe(400);
    expect((await myLinks(user.api)).total).toBe(0);
  });

  test("F6 the API answers with what was saved, and can reuse a link", async ({ app, user, stranger }) => {
    const target = "https://shop.test/reuse";
    await createLink(stranger.api, { target });
    const link = await createLink(user.api, { target, description: "First" });
    expect(link).toMatchObject({ target, description: "First", password: false, visit_count: 0, banned: false });
    expect(link.address).toMatch(/^[A-Za-z0-9]{6}$/);
    expect(link.link).toBe(`${app.url}/${link.address}`);

    const again = await user.api.post("/api/links", { data: { target, reuse: true } });
    expect(again.ok()).toBe(true);
    expect(await again.json()).toMatchObject({ id: link.id, address: link.address });
    const fresh = await createLink(user.api, { target });
    expect(fresh.address).not.toBe(link.address);
    expect((await myLinks(user.api)).total).toBe(2);
  });
});

test.describe("F7 chosen address", () => {
  test("F7 a taken address is refused and the first link stays", async ({ page, context, app, user, stranger }) => {
    const address = app.unique("taken");
    await createLink(stranger.api, { target: "https://first.test/", customurl: address });
    await useSession(context, user);
    await page.goto("/");
    await shorten(page, "https://second.test/", { customurl: address });
    await expectMessage(page.locator("main"), says.taken);
    expect((await myLinks(user.api)).total).toBe(0);
    expect((await visit(app, address)).location).toBe("https://first.test/");
  });

  test("F7 letters, digits, - and _ only, and no reserved words", async ({ app, user }) => {
    const make = (customurl: string) => user.api.post("/api/links", { data: { target: "https://shop.test/", customurl } });
    for (const address of [
      "login", "logout", "settings", "admin", "create-admin", "stats", "banned", "report", "reset-password", "verify", "404", "api",
      "a b", "a/b", "a.b", "a?b", "ünder", "x".repeat(65),
    ]) {
      const answer = await make(address);
      expect(answer.status(), address).toBe(400);
      expect((await answer.json()).error, address).toBeTruthy();
    }
    expect((await myLinks(user.api)).total).toBe(0);
    const address = app.unique("Mixed_Case-09");
    expect(await (await make(address)).json()).toMatchObject({ address });
    expect((await visit(app, address)).location).toBe("https://shop.test/");
  });
});

test.describe("F8 list and search", () => {
  test("F8 pages of ten, newest first, own links only", async ({ page, context, app, user, stranger }) => {
    const other = await createLink(stranger.api, { target: "https://strangers.test/" });
    const links = [];
    for (let i = 1; i <= 12; i++) links.push(await createLink(user.api, { target: `https://shop.test/item-${i}` }));
    const newestFirst = links.map(link => `${app.domain}/${link.address}`).reverse();

    await useSession(context, user);
    await page.goto("/");
    const listed = page.locator("tbody").getByRole("link", { name: app.domain });
    await expect(listed).toHaveText(newestFirst.slice(0, 10));
    const pager = page.locator("thead #pagination").getByRole("button");
    await expect(pager.first()).toBeDisabled();
    await pager.last().click();
    await expect(listed).toHaveText(newestFirst.slice(10));
    await expect(pager.last()).toBeDisabled();
    await pager.first().click();
    await expect(listed).toHaveText(newestFirst.slice(0, 10));

    const all = await myLinks(user.api, "?limit=50");
    expect(all.total).toBe(12);
    expect(all.data.map(link => link.address)).toEqual(links.map(link => link.address).reverse());
    expect(all.data.map(link => link.address)).not.toContain(other.address);
    expect((await myLinks(user.api, "?limit=5&skip=10")).data).toHaveLength(2);
  });

  test("F8 search looks in target, address and description", async ({ page, context, app, user, stranger }) => {
    const byTarget = await createLink(user.api, { target: "https://shop.test/lantern" });
    const byAddress = await createLink(user.api, { target: "https://shop.test/1", customurl: app.unique("lantern") });
    const byText = await createLink(user.api, { target: "https://shop.test/2", description: "The old lantern page" });
    await createLink(user.api, { target: "https://shop.test/unrelated" });
    await createLink(stranger.api, { target: "https://shop.test/lantern" });

    const found = await myLinks(user.api, "?search=lantern");
    expect(found.data.map(link => link.id)).toEqual([byText.id, byAddress.id, byTarget.id]);
    expect(found.total).toBe(3);

    await useSession(context, user);
    await page.goto("/");
    const listed = page.locator("tbody").getByRole("link", { name: app.domain });
    await expect(listed).toHaveCount(4);
    const search = page.locator('[name="search"]');
    await search.pressSequentially("lantern");
    await expect(listed).toHaveText([byText, byAddress, byTarget].map(link => `${app.domain}/${link.address}`));
    await search.fill("");
    await search.pressSequentially("nothing-like-this");
    await expect(listed).toHaveCount(0);
  });
});

const days = (stored: string | null) => (Date.parse(`${stored}Z`) - Date.now()) / 86_400_000;

test.describe("F9 edit a link", () => {
  test("F9 changing everything in the form", async ({ page, context, app, user }) => {
    const before = await createLink(user.api, { target: "https://shop.test/old", description: "Old text", customurl: app.unique("old") });
    await useSession(context, user);
    await page.goto("/");
    await rowOf(page, `${app.domain}/${before.address}`).locator(editButton).click();
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Update" }) });
    await expect(form.getByLabel("Target")).toHaveValue("https://shop.test/old");
    await expect(form.getByLabel("Description")).toHaveValue("Old text");

    await form.getByRole("button", { name: "Update" }).click();
    await expectMessage(form, /at least|no change|nothing/i);

    const address = app.unique("new");
    await form.getByLabel("Target").fill("https://shop.test/new");
    await form.getByLabel(`${app.domain}/`).fill(address);
    await form.getByLabel("Description").fill("New text");
    await form.getByLabel("Expire in").fill("3 hours");
    await form.getByLabel("Password").fill("open-sesame");
    await form.getByRole("button", { name: "Update" }).click();
    await expectMessage(form, says.saved);

    await page.reload();
    const row = rowOf(page, `${app.domain}/${address}`);
    await expect(row).toContainText("https://shop.test/new");
    await expect(row).toContainText("New text");
    await expect(row).toContainText(/3 hours/);
    await expectGone(app, before.address);
    const [after] = (await myLinks(user.api)).data;
    expect(after).toMatchObject({ id: before.id, address, target: "https://shop.test/new", description: "New text", password: true });
    await unlock(app, after.id, "open-sesame", "https://shop.test/new");

    // Now change one field only: the form must not drop the password or move the expiry.
    await row.locator(editButton).click();
    await form.getByLabel("Description").fill("Newer text");
    await form.getByRole("button", { name: "Update" }).click();
    await expectMessage(form, says.saved);
    const [last] = (await myLinks(user.api)).data;
    expect(last).toMatchObject({ address, target: "https://shop.test/new", description: "Newer text", password: true });
    expect(days(last.expire_in)).toBeCloseTo(3 / 24, 1);
    await unlock(app, last.id, "open-sesame", "https://shop.test/new");
  });

  async function unlock(app: App, id: string, password: string, target: string) {
    const answer = await app.visitor.post(`/api/links/${id}/protected`, { data: { password } });
    expect(answer.status()).toBe(200);
    expect(await answer.json()).toEqual({ target });
  }

  test("F9 what was not touched stays", async ({ app, user }) => {
    const link = await createLink(user.api, {
      target: "https://shop.test/keep", description: "Keep me", customurl: app.unique("keep"),
      password: "open-sesame", expire_in: "2 days",
    });
    // The API needs the password sent along, otherwise it is removed; the form does that with dots.
    const kept = { password: "••••••••" };
    const changes = [
      { target: "https://shop.test/changed" }, { description: "Changed" },
      { address: app.unique("changed") }, { expire_in: "5 days" },
    ];
    let expected: Record<string, unknown> = { ...link, updated_at: expect.anything() };
    for (const change of changes) {
      const answer = await user.api.patch(`/api/links/${link.id}`, { data: { ...kept, ...change } });
      expect(answer.status()).toBe(200);
      expected = { ...expected, ...change };
      if ("address" in change) expected.link = `${app.url}/${change.address}`;
      if ("expire_in" in change) expected.expire_in = expect.any(String);
      expect(await answer.json()).toMatchObject(expected);
      expect((await myLinks(user.api)).data).toEqual([expect.objectContaining(expected)]);
    }
    const [after] = (await myLinks(user.api)).data;
    expect(days(after.expire_in)).toBeCloseTo(5, 1);
    await unlock(app, link.id, "open-sesame", "https://shop.test/changed");

    await user.api.patch(`/api/links/${link.id}`, { data: { password: "new-sesame" } });
    await unlock(app, link.id, "new-sesame", "https://shop.test/changed");
    const old = await app.visitor.post(`/api/links/${link.id}/protected`, { data: { password: "open-sesame" } });
    expect(old.status()).toBe(401);

    const removed = await user.api.patch(`/api/links/${link.id}`, { data: { password: "" } });
    expect(await removed.json()).toMatchObject({ password: false, description: "Changed" });
    expect((await visit(app, after.address)).location).toBe("https://shop.test/changed");
  });

  test("F9 an address in use is refused", async ({ page, context, app, user, stranger }) => {
    const theirs = await createLink(stranger.api, { target: "https://first.test/", customurl: app.unique("theirs") });
    const mine = await createLink(user.api, { target: "https://second.test/", customurl: app.unique("mine") });
    await useSession(context, user);
    await page.goto("/");
    await rowOf(page, `${app.domain}/${mine.address}`).locator(editButton).click();
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Update" }) });
    await form.getByLabel(`${app.domain}/`).fill(theirs.address);
    await form.getByRole("button", { name: "Update" }).click();
    await expectMessage(form, says.taken);
    expect((await visit(app, theirs.address)).location).toBe("https://first.test/");
    expect((await visit(app, mine.address)).location).toBe("https://second.test/");
  });
});

test("F10 delete a link after a question", async ({ page, context, app, user }) => {
  const keep = await createLink(user.api, { target: "https://shop.test/keep" });
  const drop = await createLink(user.api, { target: "https://shop.test/drop" });
  await useSession(context, user);
  await page.goto("/");
  const row = rowOf(page, `${app.domain}/${drop.address}`);
  const confirm = page.getByRole("button", { name: "Delete", exact: true });

  await row.locator(deleteButton).click();
  await expect(confirm).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toBeHidden();
  await page.reload();
  await expect(row).toBeVisible();
  expect((await visit(app, drop.address)).location).toBe("https://shop.test/drop");

  await row.locator(deleteButton).click();
  await confirm.click();
  await expectMessage(page, says.gone);
  await expect(row).toHaveCount(0);
  await expect(rowOf(page, `${app.domain}/${keep.address}`)).toBeVisible();

  const answer = await page.goto(`/${drop.address}`);
  expect(answer?.status()).toBe(404);
  await expectMessage(page, says.notFound);
  expect((await user.api.delete(`/api/links/${drop.id}`)).ok()).toBe(false);
  expect((await user.api.delete(`/api/links/${keep.id}`)).status()).toBe(200);
  await expectGone(app, keep.address);
});
