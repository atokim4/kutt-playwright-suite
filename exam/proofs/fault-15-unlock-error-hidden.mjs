import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const c = await app.admin();
  const link = await c.link({ target: "https://shop.invalid/secret", password: "sesame-77" });
  const visitor = app.client();
  need((await visitor.get(app.path(link), { html: true })).text.includes("/protected"), "password form");
  const r = await visitor.post(`/api/links/${link.id}/protected`, { password: "wrong-one" }, { html: true });
  need(r.status === 200 && r.text.includes('name="password"') && !r.headers["hx-redirect"], "answer to a wrong password: " + r.text);
  expect(/<p class="error">\s*\S/.test(r.text), "a wrong password gives the form back without any message");
});
