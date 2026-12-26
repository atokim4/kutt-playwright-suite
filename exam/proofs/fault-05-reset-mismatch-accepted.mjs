import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  await app.admin();
  const c = app.client();
  need((await c.post("/api/auth/reset-password", { email: "admin@links.test" })).status === 200, "ask for a reset");
  const [, token] = await app.waitMail("admin@links.test", /\/reset-password\/([0-9a-f-]{36})/);
  need((await c.get("/reset-password/" + token, { html: true })).text.includes('name="repeat_password"'), "form for the new password");
  const send = (a, b) => c.post("/api/auth/new-password", { reset_password_token: token, new_password: a, repeat_password: b }, { html: true });
  await send("Brand-new-pass-1", "Brand-new-pasS-2");
  const typo = await c.post("/api/auth/login", { email: "admin@links.test", password: "Brand-new-pass-1" });
  expect(typo.status !== 200, "two different entries were accepted and the password was changed");
  need(typo.status === 401, "sign-in check: " + typo.text);
  await send("Brand-new-pass-1", "Brand-new-pass-1");
  await app.login("admin@links.test", "Brand-new-pass-1");
});
