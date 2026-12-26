import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  await app.admin();
  const c = app.client();
  const r = await c.post("/api/auth/login", { email: "admin@links.test", password: PASS }, { html: true });
  need(c.cookies.token, "sign in: " + r.text);
  need((await c.get("/settings", { html: true })).status === 200, "settings while signed in");
  const out = await c.get("/logout", { html: true });
  need(out.status === 200, "log-out page");
  const after = await c.get("/settings", { html: true });
  expect(after.status !== 200, "the settings page is still open after Log out");
});
