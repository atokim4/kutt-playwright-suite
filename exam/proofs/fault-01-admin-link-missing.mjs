import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const admin = await app.admin();
  const home = await admin.get("/", { html: true });
  need(home.status === 200 && home.text.includes('href="/settings"'), "homepage of the signed-in admin");
  expect(/<a[^>]+href="\/admin"/.test(home.text), "the menu of the admin has no Admin link");
});
