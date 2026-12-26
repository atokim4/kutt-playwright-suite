import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  globalSetup: "./harness/global-setup.ts",
  fullyParallel: true,
  workers: 3,
  retries: 0, // a test that needs a second try is a broken test
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    channel: process.env.PW_CHANNEL,
    trace: process.env.CI ? "retain-on-failure" : "off", // recording costs about a quarter more CPU
    screenshot: "only-on-failure",
  },
});
