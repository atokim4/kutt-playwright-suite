import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const c = await app.admin();
  const first = (await c.post("/api/auth/apikey", {})).json?.apikey;
  need(first, "first key");
  const use = key => app.client({ "X-API-KEY": key }).get("/api/links");
  need((await use(first)).status === 200, "first key works");
  const second = (await c.post("/api/auth/apikey", {})).json?.apikey;
  need(second && (await use(second)).status === 200, "second key works");
  expect((await use(first)).status === 401, "after making a new key the old one still works");
});
