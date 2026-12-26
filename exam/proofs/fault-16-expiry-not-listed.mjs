import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const c = await app.admin();
  await c.link({ target: "https://shop.invalid/offer", expire_in: "3 hours" });
  const list = await c.get("/api/links", { html: true });
  need(list.text.includes("shop.invalid/offer"), "the link is in the list");
  expect(/\b(3 hours|2 hours|1[78]\d minutes)\b/.test(list.text), "the list does not say when the link expires");
});
