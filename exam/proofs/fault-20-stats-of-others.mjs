import { prove, expect, need, sleep, PASS } from "./lib.mjs";

await prove(async app => {
  const admin = await app.admin();
  const anna = await app.user(admin, "anna"), ben = await app.user(admin, "ben");
  const link = await anna.link({ target: "https://shop.invalid/anna", description: "private note" });
  need((await anna.get(`/api/links/${link.id}/stats`)).status === 200, "own statistics");
  need((await admin.get(`/api/links/${link.id}/stats`)).status === 200, "statistics for the admin");
  const r = await ben.get(`/api/links/${link.id}/stats`);
  expect(r.status !== 200 && !r.text.includes("private note"), "a user can read the statistics of another user's link");
});
