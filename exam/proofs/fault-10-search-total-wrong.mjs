import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const c = await app.admin();
  for (const t of ["red-shoes", "blue-shoes", "green-hat", "black-coat", "white-shirt"]) await c.link({ target: "https://shop.invalid/" + t });
  const all = await c.get("/api/links");
  need(all.json?.total === 5, "total without search: " + all.text);
  const r = await c.get("/api/links?search=shoes");
  need(r.json?.data?.length === 2, "search: " + r.text);
  expect(r.json.total === 2, `2 links match, but the total says ${r.json.total}`);
});
