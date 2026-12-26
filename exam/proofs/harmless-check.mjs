// Walks the flows touched by the harmless changes in a real browser. Uses labels, roles and texts, not class names.
import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const admin = await app.admin();
  const page = await app.page();
  const rows = () => page.$$eval("tbody tr[id^=tr-]", r => r.length);
  const until = async (fn, what, ...a) => { try { await page.waitForFunction(fn, { timeout: 12000 }, ...a); } catch { expect(false, what); } };
  const press = async (text, scope = "body") => {
    const h = await page.evaluateHandle((t, s) => [...document.querySelectorAll(s + " button," + s + " a")].find(b => b.textContent.trim() === t && b.getClientRects().length), text, scope);
    expect(h.asElement(), `button or link "${text}" is not visible`); await h.asElement().click();
  };
  const menu = () => page.$$eval("header nav a", a => a.map(x => x.textContent.trim()));

  // sign-up and its message, a wrong password and its message, sign-in, menu
  await page.goto(app.url + "/login");
  await page.type("#email", "new@links.test"); await page.type("#password", PASS); await press("Sign up");
  await until(() => /verification/i.test(document.body.innerText), "no message after sign-up");
  await app.waitMail("new@links.test", /\/verify\//);
  await page.goto(app.url + "/login");
  await page.type("#email", "admin@links.test"); await page.type("#password", "Wrong-password-9"); await press("Log in");
  await until(() => /wrong/i.test(document.body.innerText), "no message after a wrong password");
  await page.goto(app.url + "/login");
  await page.type("#email", "admin@links.test"); await page.type("#password", PASS); await press("Log in");
  await until(() => document.querySelector('header a[href="/settings"]'), "not signed in");
  const m = await menu();
  expect(["Settings", "Admin", "Log out"].every(t => m.includes(t)), "menu items: " + m);

  // create a link with every advanced field
  await page.goto(app.url, { waitUntil: "networkidle0" });
  await page.click('[name="show_advanced"]');
  for (const [id, v] of Object.entries({ target: "https://shop.invalid/first", customurl: "first", password: "sesame-77", expire_in: "3 hours", description: "Spring sale" })) await page.type("#" + id, v);
  await page.click("#shortener-form .target-wrapper button");
  await until(() => document.querySelectorAll("tbody tr[id^=tr-]").length === 1, "the new link is not in the list");
  const row = await page.$eval("tbody tr[id^=tr-]", r => r.innerText);
  expect(/shop\.invalid\/first/.test(row) && /Spring sale/.test(row) && /Expires in (3|2) hours/.test(row) && /\/first/.test(row), "list row: " + row);

  // the password page: refusal with a message, then the target
  const visitor = app.client();
  const locked = await visitor.get("/first", { html: true });
  expect(!locked.text.includes("shop.invalid"), "target revealed");
  await page.goto(app.url + "/first"); await page.type('[name="password"]', "nope-nope"); await press("Unlock & Go");
  await until(() => /not correct/i.test(document.body.innerText), "no message for a wrong link password");
  const id = app.db.prepare("select uuid from links").get().uuid;
  expect((await visitor.post(`/api/links/${id}/protected`, { password: "sesame-77" })).json?.target === "https://shop.invalid/first", "unlock");

  // delete dialog: cancel, then delete, then 404
  await page.goto(app.url, { waitUntil: "networkidle0" });
  const trash = () => page.click('button[hx-get="/confirm-link-delete"]');
  const dialogOpen = () => page.$eval("#link-dialog", d => getComputedStyle(d).display !== "none");
  await trash(); await until(() => /delete/i.test(document.querySelector("#link-dialog .content")?.innerText || ""), "no dialog"); await sleep(400);
  expect(await dialogOpen(), "dialog not visible"); await press("Cancel", "#link-dialog");
  await until(() => getComputedStyle(document.querySelector("#link-dialog")).display === "none", "dialog stays open");
  expect(await rows() === 1, "Cancel removed the link");
  await trash(); await sleep(1200); await press("Delete", "#link-dialog");
  await until(() => document.querySelectorAll("tbody tr[id^=tr-]").length === 0, "deleted link still listed");
  const gone = await page.goto(app.url + "/first");
  expect(gone.status() === 404 && /404/.test(await page.$eval("body", b => b.innerText)), "not-found page");

  // paging, forward and back, in the user's list and the admin's
  for (let i = 1; i <= 12; i++) await admin.link({ target: "https://shop.invalid/item-" + i });
  for (const where of ["", "/admin"]) {
    await page.goto(app.url + where, { waitUntil: "networkidle0" });
    await until(() => document.querySelectorAll("tbody tr[id^=tr-]").length === 10, "10 rows on page 1" + where);
    const f = 'thead button[onclick*="next"]', b = 'thead button[onclick*="prev"]', off = s => page.$eval(s, x => x.disabled);
    expect(!(await off(f)) && await off(b), "paging buttons on page 1" + where);
    await page.click(f); await until(() => document.querySelectorAll("tbody tr[id^=tr-]").length === 2, "2 rows on page 2" + where); await sleep(500);
    expect(await off(f) && !(await off(b)), "paging buttons on page 2" + where);
    await page.click(b); await until(() => document.querySelectorAll("tbody tr[id^=tr-]").length === 10, "back to page 1" + where);
  }

  // redirect and statistics page
  const link = await admin.link({ target: "https://shop.invalid/stats" });
  const v = await visitor.get(app.path(link), { html: true, headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0", Referer: "https://news.invalid/" } });
  expect(v.status === 302 && v.location === "https://shop.invalid/stats", "redirect"); await sleep(500);
  await page.goto(app.url + "/stats?id=" + link.id, { waitUntil: "networkidle0" });
  await until(() => /Total views:\s*1/.test(document.body.innerText), "statistics page");
  const st = await page.$eval("#stats", s => s.innerText + s.innerHTML);
  for (const t of ["Referrers", "Browsers", "Operating systems", "news[dot]invalid", "firefox", "linux"]) expect(st.includes(t), "statistics without " + t);
  expect(await page.$$eval("#stats canvas:not(.hidden)", c => c.every(x => x.getBoundingClientRect().width > 50)), "charts are drawn");

  // log out through the menu
  await page.goto(app.url); await press("Log out"); await sleep(800);
  expect((await page.goto(app.url + "/settings")).url() !== app.url + "/settings", "settings open after Log out");
});
