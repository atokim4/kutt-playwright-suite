import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const admin = await app.admin();
  const anna = await app.user(admin, "anna"), ben = await app.user(admin, "ben");
  const d = await anna.post("/api/domains", { address: "go.anna-shop.test", homepage: "https://anna.invalid" });
  need(d.status === 200, "add domain: " + d.text);
  const own = await anna.link({ target: "https://shop.invalid/own", domain: "go.anna-shop.test", customurl: "own" });
  need((await app.client().get(app.path(own), { html: true, host: "go.anna-shop.test" })).location === "https://shop.invalid/own", "link of the owner");
  const r = await ben.post("/api/links", { target: "https://shop.invalid/hijack", domain: "go.anna-shop.test", customurl: "hijack" });
  expect(r.status !== 201, "a user made a link on a domain that belongs to someone else");
  need(r.status === 400, "refusal: " + r.text);
});
