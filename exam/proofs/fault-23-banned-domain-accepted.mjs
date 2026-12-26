import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const admin = await app.admin();
  const anna = await app.user(admin, "anna");
  const bad = await anna.link({ target: "https://evil.invalid/phish" });
  const ban = await admin.post("/api/links/admin/ban/" + bad.id, { domain: true });
  need(ban.status === 200, "ban: " + ban.text);
  need((await app.client().get(app.path(bad), { html: true })).location === "/banned", "the link leads to the banned page");
  const r = await anna.post("/api/links", { target: "https://evil.invalid/phish-again" });
  expect(r.status !== 201, "a new link to the banned target domain was accepted");
  need(r.status === 400, "refusal: " + r.text);
});
