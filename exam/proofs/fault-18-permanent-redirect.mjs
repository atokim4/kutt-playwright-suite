import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const c = await app.admin();
  const link = await c.link({ target: "https://shop.invalid/a" });
  const r = await app.client().get(app.path(link), { html: true });
  need(r.location === "https://shop.invalid/a", "redirect: " + r.status);
  expect(r.status === 302, `answers ${r.status}: browsers keep that, so later visits are not counted and edits not followed`);
});
