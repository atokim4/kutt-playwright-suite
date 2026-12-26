import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const c = await app.admin();
  const link = await c.link({ target: "https://shop.invalid/secret-price-list", password: "sesame-77" });
  for (const html of [true, false]) {
    const r = await app.client().get(app.path(link) + "+", { html });
    need(r.status === 200, "open with +: " + r.status);
    expect(!r.text.includes("secret-price-list"), "a + at the end shows the target of a link with a password");
  }
});
