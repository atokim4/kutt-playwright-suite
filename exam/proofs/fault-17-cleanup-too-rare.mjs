import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const c = await app.admin();
  const link = await c.link({ target: "https://shop.invalid/offer", expire_in: "2 minutes" });
  const open = () => app.client().get(app.path(link), { html: true });
  need((await open()).location === "https://shop.invalid/offer", "the link works before its time");
  // let the 2 minutes be over without waiting for them
  app.db.prepare("update links set expire_in = datetime('now', '-5 seconds') where uuid = ?").run(link.id);
  let r;
  for (let i = 0; i < 40; i++) { await sleep(1000); r = await open(); if (r.location !== "https://shop.invalid/offer") break; }
  expect(r.location !== "https://shop.invalid/offer", "40 s after its expiry time the link still works");
  need(r.location === "/404", "leads to not found: " + r.location);
});
