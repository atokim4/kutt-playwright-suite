import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  await app.admin();
  const c = app.client();
  const s = await c.post("/api/auth/signup", { email: "new@links.test", password: PASS });
  need(s.status === 201, "sign-up: " + s.text);
  const [, token] = await app.waitMail("new@links.test", /\/verify\/([0-9a-f-]{36})/);
  const r = await c.post("/api/auth/login", { email: "new@links.test", password: PASS });
  expect(r.status !== 200 && !r.json?.token, "signed in although the address was never verified");
  need(/verif/i.test(r.text), "unexpected refusal: " + r.text);
  const v = await c.get("/verify/" + token, { html: true });
  need(v.status === 200 && c.cookies.token, "opening the link");
  await app.login("new@links.test");
});
