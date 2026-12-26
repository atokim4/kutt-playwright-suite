import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const c = await app.admin();
  const link = await c.link({ target: "https://shop.invalid/open", password: "sesame-77" });
  need(link.password === true, "link is protected");
  const r = await c.patch("/api/links/" + link.id, { password: "" });
  need(r.status === 200, "remove the password: " + r.text);
  const visit = await app.client().get(app.path(link), { html: true });
  expect(visit.status === 302 && visit.location === "https://shop.invalid/open", "the password was removed, but the link still asks for it");
});
