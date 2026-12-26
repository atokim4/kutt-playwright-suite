import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const c = await app.admin();
  const link = await c.link({ target: "https://shop.invalid/sale", customurl: "Summer-SALE_24" });
  const visit = await app.client().get("/Summer-SALE_24", { html: true });
  expect(link.address === "Summer-SALE_24" && visit.location === "https://shop.invalid/sale",
    `typed Summer-SALE_24, got ${link.address}; opening the typed address leads to ${visit.location}`);
});
