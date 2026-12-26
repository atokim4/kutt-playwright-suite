import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const admin = await app.admin();
  const anna = await app.user(admin, "anna");
  const link = await anna.link({ target: "https://shop.invalid/spam" });
  const { id } = app.db.prepare("select id from users where email = ?").get(anna.email);
  // use the dialog the way the admin does: tick "User links", press Ban
  const page = await app.page(admin);
  await page.goto(app.url + "/admin", { waitUntil: "load" });
  await page.waitForSelector("#main-table-wrapper tbody tr[id^=tr-]");
  await page.click("#tab-users");
  await page.waitForSelector(`tr#tr-${id} button.ban`);
  await page.click(`tr#tr-${id} button.ban`);
  const box = await page.waitForFunction(() => [...document.querySelectorAll("#admin-table-dialog label")].find(l => l.textContent.trim() === "User links"));
  await sleep(300);
  await box.click();
  need(await page.evaluate(l => l.querySelector("input").checked, box), "the box is ticked");
  await page.evaluate(() => [...document.querySelectorAll("#admin-table-dialog button")].find(b => b.textContent.trim() === "Ban").click());
  for (let i = 0; i < 100 && !app.db.prepare("select banned from users where id = ?").get(id).banned; i++) await sleep(100);
  need(app.db.prepare("select banned from users where id = ?").get(id).banned, "the user is banned");
  await sleep(500);
  const r = await app.client().get(app.path(link), { html: true });
  expect(r.location === "/banned", `"User links" was ticked, but the link of the banned user still leads to ${r.location}`);
});
