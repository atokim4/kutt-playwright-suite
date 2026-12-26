import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const c = await app.admin();
  const link = await c.link({ target: "https://shop.invalid/old", description: "Flyer for the May fair" });
  const r = await c.patch("/api/links/" + link.id, { target: "https://shop.invalid/new" });
  need(r.status === 200, "edit: " + r.text);
  const now = (await c.get("/api/links")).json?.data?.[0];
  need(now?.target === "https://shop.invalid/new", "the new target is saved");
  expect(now.description === "Flyer for the May fair", `only the target was changed, but the description is now ${JSON.stringify(now.description)}`);
});
