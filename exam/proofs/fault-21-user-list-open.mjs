import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const admin = await app.admin();
  const anna = await app.user(admin, "anna");
  need((await admin.get("/api/users/admin")).json?.total === 2, "user list for the admin");
  const r = await anna.get("/api/users/admin");
  expect(r.status === 401 && !r.text.includes("admin@links.test"), `a normal user gets the list of all users (${r.status})`);
});
