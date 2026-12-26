import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const c = await app.admin();
  const r = await c.post("/api/auth/change-password", { currentpassword: PASS, newpassword: "Another-pass-22" });
  need(r.status === 200, "change password: " + r.text);
  const fresh = await app.client().post("/api/auth/login", { email: "admin@links.test", password: "Another-pass-22" });
  expect(fresh.status === 200, "the new password does not work after a successful change");
  const old = await app.client().post("/api/auth/login", { email: "admin@links.test", password: PASS });
  expect(old.status === 401, "the old password still works");
});
