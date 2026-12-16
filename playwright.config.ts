// Playwright e2e config (architecture §11). Tests load the real built extension from dist/,
// so always run them through `pnpm test:e2e` (= pnpm build && playwright test).
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  // Each test launches its own Chromium with the extension; run one at a time for stable timing.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 30_000,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  // Traces are recorded in e2e/fixtures.ts (launchPersistentContext bypasses `use.trace`).
});
