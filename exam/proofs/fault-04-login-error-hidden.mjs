import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  await app.admin();
  const c = app.client();
  const r = await c.post("/api/auth/login", { email: "admin@links.test", password: "Wrong-password-9" }, { html: true });
  need(r.status === 200 && r.text.includes('id="login-signup"') && !c.cookies.token, "answer to a wrong password: " + r.text);
  expect(/<p class="error">\s*\S/.test(r.text), "a wrong password gives the form back without any message");
});
