import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  await app.admin();
  const visitor = app.client();
  await visitor.link({ target: "https://shop.invalid/plain" });
  const r = await visitor.post("/api/links", { target: "https://shop.invalid/chosen", customurl: "my-brand" });
  expect(r.status !== 201, "a visitor without an account got a chosen address");
  need(r.status === 400, "refusal: " + r.status + r.text);
});
