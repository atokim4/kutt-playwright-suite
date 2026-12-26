import {
  test, expect, useSession, createLink, myLinks, visit, expectGone, expectMessage, says, rowOf, type App, type Account, type Link,
} from "../harness/fixtures.ts";

test.describe("F11 link with a password", () => {
  test("F11 only the right password leads to the target", async ({ page, app, user }) => {
    const target = "http://secret.test/plans";
    const link = await createLink(user.api, { target, password: "open-sesame" });
    for (const suffix of ["+", ""]) {
      await page.goto(`/${link.address}${suffix}`);
      await expect(page.getByLabel("Password")).toBeVisible();
      expect(await page.content()).not.toContain("secret.test");
    }
    await page.getByLabel("Password").fill("wrong-password");
    await page.getByRole("button", { name: /unlock/i }).click();
    await expectMessage(page, says.wrong);
    await expect(page).toHaveURL(`${app.url}/${link.address}`);

    await page.getByLabel("Password").fill("open-sesame");
    await page.getByRole("button", { name: /unlock/i }).click();
    await expect(page).toHaveURL(target);
    await expect(page.getByRole("heading", { name: "Arrived at secret.test" })).toBeVisible();
  });

  test("F11 the API protects the target and never returns the password", async ({ app, user }) => {
    const link = await createLink(user.api, { target: "https://secret.test/", password: "open-sesame" });
    expect(link.password).toBe(true);
    expect((await myLinks(user.api)).data[0].password).toBe(true);

    const opened = await visit(app, link.address);
    expect(opened).toEqual({ status: 200, location: undefined });
    const wrong = await app.visitor.post(`/api/links/${link.id}/protected`, { data: { password: "wrong-password" } });
    expect(wrong.status()).toBe(401);
    expect(await wrong.text()).not.toContain("secret.test");
    const right = await app.visitor.post(`/api/links/${link.id}/protected`, { data: { password: "open-sesame" } });
    expect(await right.json()).toEqual({ target: "https://secret.test/" });
    await expect.poll(async () => (await myLinks(user.api)).data[0].visit_count).toBe(1);
  });
});

test.describe("F12 link with an expiry", () => {
  test("F12 the link works until its time is up", async ({ page, context, clockApp }) => {
    const user = await clockApp.createUser();
    const make = (expire_in: string) => createLink(user.api, { target: `https://shop.test/${expire_in.replace(" ", "-")}`, expire_in });
    const [minutes, hours, days] = [await make("2 minutes"), await make("3 hours"), await make("2 days")];
    const forever = await createLink(user.api, { target: "https://shop.test/forever" });

    await useSession(context, user);
    await page.goto(clockApp.url);
    for (const [link, text] of [[minutes, /2 minutes|1 minute/], [hours, /\b3 hours/], [days, /\b2 days/]] as const) {
      await expect(rowOf(page, `${clockApp.domain}/${link.address}`)).toContainText(text);
    }
    await expect(rowOf(page, `${clockApp.domain}/${forever.address}`)).not.toContainText(/expire|minutes|hours|days/i);

    const works = async (link: Link) => expect((await visit(clockApp, link.address)).location).toBe(link.target);
    await clockApp.advanceClock(1);
    await works(minutes);
    await clockApp.advanceClock(1.6); // past 2 minutes and one round of the 30-second clean-up
    await expect(async () => expectGone(clockApp, minutes.address)).toPass({ timeout: 10_000 });
    await works(hours);
    await clockApp.advanceClock(175);
    await works(hours);
    await clockApp.advanceClock(5);
    await expect(async () => expectGone(clockApp, hours.address)).toPass({ timeout: 10_000 });
    await clockApp.advanceClock(44 * 60);
    await works(days);
    await clockApp.advanceClock(2 * 60);
    await expect(async () => expectGone(clockApp, days.address)).toPass({ timeout: 10_000 });
    await works(forever);
    expect((await myLinks(user.api)).data.map(link => link.id)).toEqual([forever.id]);
  });

  test("F12 too short a time and nonsense are refused", async ({ page, context, user }) => {
    await useSession(context, user);
    await page.goto("/");
    const main = page.locator("main");
    await main.locator('[name="target"]').fill("https://shop.test/");
    await page.getByLabel("Show advanced options").check();
    for (const text of ["30 seconds", "soon"]) {
      await main.getByLabel("Expire in").fill(text);
      await main.locator('[name="target"]').press("Enter");
      await expectMessage(main, text === "soon" ? /invalid|not valid/i : /1 minute|a minute|60 seconds/i);
      expect((await user.api.post("/api/links", { data: { target: "https://shop.test/", expire_in: text } })).status()).toBe(400);
    }
    expect((await myLinks(user.api)).total).toBe(0);
  });
});

test.describe("F13 redirect and statistics", () => {
  const CRAWLER = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
  const stats = async (account: Account, link: Link) => (await account.api.get(`/api/links/${link.id}/stats`)).json();

  /** Visits are written after the redirect was sent, so wait until the last one is there. */
  async function countedVisits(account: Account, link: Link, atLeast: number) {
    await expect.poll(async () => (await stats(account, link)).lastDay.total).toBeGreaterThanOrEqual(atLeast);
    const { visit_count, lastDay, lastWeek, lastMonth, lastYear } = await stats(account, link);
    expect({ day: lastDay.total, week: lastWeek.total, month: lastMonth.total, year: lastYear.total, visit_count })
      .toEqual({ day: atLeast, week: atLeast, month: atLeast, year: atLeast, visit_count: atLeast });
    return lastDay.stats as Record<"browser" | "os" | "referrer", { name: string; value: number }[]>;
  }
  const counts = (entries: { name: string; value: number }[]) =>
    Object.fromEntries(entries.filter(entry => entry.value > 0).map(entry => [entry.name, entry.value]));

  test("F13 people are counted, crawlers and '+' are not", async ({ app, user }) => {
    const link = await createLink(user.api, { target: "https://shop.test/news" });
    const redirect = { status: 302, location: link.target };
    expect(await visit(app, link.address, { "user-agent": CRAWLER })).toEqual(redirect);
    const info = await app.visitor.get(`/${link.address}+`);
    expect(await info.json()).toEqual({ target: link.target });
    expect(await visit(app, link.address, { referer: "https://www.newsletter.test/issue" })).toEqual(redirect);
    expect(await visit(app, link.address)).toEqual(redirect);
    const seen = await countedVisits(user, link, 2);
    expect(counts(seen.browser)).toEqual({ firefox: 2 });
    expect(counts(seen.os)).toEqual({ windows: 2 });
    expect(counts(seen.referrer)).toEqual({ "newsletter[dot]test": 1, direct: 1 });
    expect((await myLinks(user.api)).data[0].visit_count).toBe(2);
  });

  test("F13 a visit in the browser shows up in the list and on the statistics page", async ({ page, context, app, user }) => {
    const link = await createLink(user.api, { target: "http://shop.test/news", description: "News" });
    await page.goto(`/${link.address}+`);
    await expect(page.getByText(link.target)).toBeVisible();
    await page.goto(`/${link.address}`);
    await expect(page).toHaveURL(link.target);
    await expect(page.getByRole("heading", { name: "Arrived at shop.test" })).toBeVisible();
    await countedVisits(user, link, 1);

    await useSession(context, user);
    await page.goto("/");
    const row = rowOf(page, `${app.domain}/${link.address}`);
    await expect(row.getByRole("cell", { name: "1", exact: true })).toBeVisible();
    await row.getByRole("link", { name: "Stats" }).click();
    await expect(page.locator("main").getByText(/views/i).first()).toHaveText(/\D1\s*$/);
    await expect(page.getByText(link.target)).toBeVisible();
    for (const period of ["Day", "Week", "Month", "Year"]) {
      if (period !== "Day") await page.getByRole("button", { name: period }).click();
      const ofPeriod = page.locator(`[data-period="${period.toLowerCase()}"]`);
      await expect(page.getByRole("heading").and(ofPeriod)).toHaveText(/^\s*1\D/);
      await expect(page.getByRole("heading").and(ofPeriod)).toBeVisible();
      // The charts are pictures, so check the numbers they are drawn from.
      for (const name of ["chrome", "windows", "direct"]) {
        await expect(ofPeriod.and(page.locator(`canvas[data-data*='{"name":"${name}","value":1}']`))).toBeVisible();
      }
    }
  });

  test("F13 an unknown address gives the 'not found' page", async ({ page, app }) => {
    const answer = await page.goto(`/${app.unique("nothing-here")}`);
    expect(answer?.status()).toBe(404);
    await expectMessage(page, says.notFound);
  });
});

async function untouched(app: App, owner: Account, link: Link) {
  expect((await myLinks(owner.api)).data).toEqual([expect.objectContaining({
    id: link.id, address: link.address, target: link.target, description: link.description, visit_count: 0, banned: false,
  })]);
  expect((await visit(app, link.address)).location).toBe(link.target);
}

test.describe("F14 API key", () => {
  test("F14 made in Settings, replaced by the next one", async ({ page, context, app, user }) => {
    await useSession(context, user);
    await page.goto("/settings");
    const shownKey = page.getByText(/^\s*[\w-]{40}\s*$/);
    await expect(shownKey).toHaveCount(0);
    await page.getByRole("button", { name: /generate key/i }).click();
    await expect(shownKey).toBeVisible();
    const first = (await shownKey.innerText()).trim();
    const works = async (key: string) => (await (await app.newApi({ "x-api-key": key })).get("/api/links")).status();
    expect(await works(first)).toBe(200);

    await page.getByRole("button", { name: /generate key/i }).click();
    await expect(shownKey).not.toHaveText(first);
    const second = (await shownKey.innerText()).trim();
    expect(await works(second)).toBe(200);
    expect(await works(first)).toBe(401);
    await page.reload();
    await expect(shownKey).toHaveText(second);
  });

  test("F14 the key does everything its owner can, and nothing works without it", async ({ app, user, stranger }) => {
    const made = await user.api.post("/api/auth/apikey");
    expect(made.status()).toBe(201);
    const withKey = await app.newApi({ "x-api-key": (await made.json()).apikey });
    const theirs = await createLink(stranger.api, { target: "https://strangers.test/" });

    const link = await createLink(withKey, { target: "https://shop.test/by-key", customurl: app.unique("by-key") });
    expect((await myLinks(user.api)).data.map(found => found.id)).toEqual([link.id]);
    expect((await myLinks(withKey)).data.map(found => found.id)).toEqual([link.id]);
    const changed = await withKey.patch(`/api/links/${link.id}`, { data: { target: "https://shop.test/changed" } });
    expect(await changed.json()).toMatchObject({ target: "https://shop.test/changed" });

    for (const api of [app.visitor, await app.newApi({ "x-api-key": "x".repeat(40) })]) {
      expect((await api.get("/api/links")).status()).toBe(401);
      expect((await api.get(`/api/links/${link.id}/stats`)).status()).toBe(401);
      expect((await api.patch(`/api/links/${link.id}`, { data: { target: "https://evil.test/" } })).status()).toBe(401);
      expect((await api.delete(`/api/links/${link.id}`)).status()).toBe(401);
    }
    expect((await withKey.delete(`/api/links/${theirs.id}`)).ok()).toBe(false);
    await untouched(app, stranger, theirs);
    expect((await visit(app, link.address)).location).toBe("https://shop.test/changed");
    expect((await withKey.delete(`/api/links/${link.id}`)).status()).toBe(200);
    expect((await myLinks(user.api)).total).toBe(0);
  });
});

test.describe("F15 other people's links", () => {
  test("F15 a stranger can neither read, change nor delete a link", async ({ page, context, app, user, stranger }) => {
    const link = await createLink(user.api, { target: "https://shop.test/mine", description: "Mine", customurl: app.unique("mine") });
    const path = `/api/links/${link.id}`;
    const attempts = {
      stats: await stranger.api.get(`${path}/stats`),
      change: await stranger.api.patch(path, { data: { target: "https://evil.test/", description: "Taken over" } }),
      changeAsAdmin: await stranger.api.patch(`/api/links/admin/${link.id}`, { data: { target: "https://evil.test/" } }),
      delete: await stranger.api.delete(path),
      ban: await stranger.api.post(`/api/links/admin/ban/${link.id}`, { data: {} }),
    };
    for (const [what, answer] of Object.entries(attempts)) {
      expect(answer.ok(), what).toBe(false);
      expect(await answer.text(), what).not.toContain("shop.test");
    }
    expect((await myLinks(stranger.api)).total).toBe(0);
    await untouched(app, user, link);

    await useSession(context, stranger);
    await page.goto(`/stats?id=${link.id}`);
    await expect(page).toHaveURL(`${app.url}/404`);
    for (const partial of [`/confirm-link-delete?id=${link.id}`, `/link/edit/${link.id}`]) {
      expect(await (await stranger.api.get(partial, { headers: { accept: "text/html" } })).text()).not.toContain(link.address);
    }
  });

  test("F15 an admin can", async ({ app, user }) => {
    const link = await createLink(user.api, { target: "https://shop.test/mine" });
    const path = `/api/links/${link.id}`;
    expect((await app.admin.api.get(`${path}/stats`)).status()).toBe(200);
    const changed = await app.admin.api.patch(`/api/links/admin/${link.id}`, { data: { description: "Checked" } });
    expect(await changed.json()).toMatchObject({ description: "Checked", target: link.target });
    expect((await myLinks(user.api)).data[0].description).toBe("Checked");
    expect((await app.admin.api.delete(path)).status()).toBe(200);
    expect((await myLinks(user.api)).total).toBe(0);
  });
});
