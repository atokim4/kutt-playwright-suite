import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const c = await app.admin();
  const link = await c.link({ target: "https://shop.invalid/gone" });
  need((await c.del("/api/links/" + link.id)).status === 200, "delete");
  const visitor = app.client();
  let r = await visitor.get(app.path(link), { html: true });
  if (r.status === 302) r = await visitor.get(new URL(r.location, "http://x").pathname, { html: true });
  need(r.text.includes('id="notfound"'), "not-found page: " + r.status);
  expect(r.status === 404, `the not-found page answers ${r.status} instead of 404`);
});
