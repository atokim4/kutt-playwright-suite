import { test, expect, useSession, createLink, myLinks, visit, says, type Account } from "../harness/fixtures.ts";

const addDomain = (account: Account, address: string, homepage = "http://homepage.test/") =>
  account.api.post("/api/domains", { data: { address, homepage } });

test.describe("F18 own domain", () => {
  test("F18 add a domain, use it, delete it", async ({ page, context, app, user }) => {
    const domain = `${app.unique("brand")}.links.test`;
    await useSession(context, user);
    await page.goto("/settings");
    await page.getByRole("button", { name: "Add domain" }).click();
    await page.getByLabel("Address:", { exact: true }).fill(domain);
    await page.getByLabel(/homepage/i).fill("http://homepage.test/welcome");
    await page.getByRole("button", { name: "Add domain" }).click();
    const row = page.getByRole("row").filter({ hasText: domain });
    await expect(row).toContainText("http://homepage.test/welcome");

    const address = app.unique("promo");
    await page.goto("/");
    await page.getByLabel("Show advanced options").check();
    const main = page.locator("main");
    await main.getByLabel("Domain").selectOption(domain);
    await main.locator('[name="customurl"]').fill(address);
    await main.locator('[name="target"]').fill("http://shop.test/on-brand");
    await main.locator('[name="target"]').press("Enter");
    await expect(page.getByRole("heading", { name: `${domain}/${address}` })).toBeVisible();

    await page.goto(`http://${domain}/${address}`);
    await expect(page).toHaveURL("http://shop.test/on-brand");
    expect(await visit(app, address)).toEqual({ status: 302, location: "/404" });
    await page.goto(`http://${domain}/`);
    await expect(page).toHaveURL("http://homepage.test/welcome");

    await page.goto("/settings");
    await row.locator('[hx-get*="confirm-domain-delete"]').click();
    await page.getByRole("button", { name: "Delete", exact: true }).and(page.locator('[hx-delete]')).click();
    await expect(page.getByText(says.gone).filter({ hasText: domain })).toBeVisible();
    await expect(row).toHaveCount(0);
    expect((await (await user.api.get("/api/users")).json()).domains).toEqual([]);
  });

  test("F18 the same address can exist on both domains", async ({ page, app, user }) => {
    const domain = `${app.unique("brand")}.links.test`;
    expect((await addDomain(user, domain)).status()).toBe(200);
    const customurl = app.unique("both");
    await createLink(user.api, { target: "http://shop.test/main", customurl });
    const own = await createLink(user.api, { target: "http://shop.test/own", customurl, domain });
    expect(own.link).toBe(`http://${domain}/${customurl}`);
    expect((await visit(app, customurl)).location).toBe("http://shop.test/main");
    await page.goto(`http://${domain}/${customurl}`);
    await expect(page).toHaveURL("http://shop.test/own");
    const twice = await user.api.post("/api/links", { data: { target: "http://shop.test/third", customurl, domain } });
    expect(twice.ok()).toBe(false);
    expect((await myLinks(user.api)).total).toBe(2);
  });

  test("F18 somebody else's domain is off limits", async ({ app, user, stranger }) => {
    const domain = `${app.unique("brand")}.links.test`;
    const added = await (await addDomain(user, domain)).json();
    expect((await addDomain(stranger, domain, "http://evil.test/")).status()).toBe(400);
    const link = await stranger.api.post("/api/links", { data: { target: "https://shop.test/", domain } });
    expect(link.status()).toBe(400);
    expect((await stranger.api.delete(`/api/domains/${added.id}`)).ok()).toBe(false);
    const { domains } = await (await user.api.get("/api/users")).json();
    expect(domains).toEqual([expect.objectContaining({ address: domain, homepage: "http://homepage.test/" })]);
  });
});
