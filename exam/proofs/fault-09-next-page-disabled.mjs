import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const c = await app.admin();
  for (let i = 1; i <= 12; i++) await c.link({ target: "https://shop.invalid/item-" + i });
  const page = await app.page(c);
  await page.goto(app.url, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelectorAll("#main-table-wrapper tbody tr[id^=tr-]").length === 10);
  await sleep(700);
  // the button that calls the "next" step, whatever its class
  const next = '#main-table-wrapper thead button[onclick*="next"]';
  expect(!(await page.$eval(next, b => b.disabled)), "12 links, page 1 shown, but the next button cannot be used");
  await page.click(next);
  await page.waitForFunction(() => document.querySelectorAll("#main-table-wrapper tbody tr[id^=tr-]").length === 2);
  const text = await page.$eval("#main-table-wrapper tbody", t => t.textContent);
  expect(text.includes("item-1") && text.includes("item-2"), "the second page does not show the oldest links");
});
