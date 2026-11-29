import { defineConfig, devices } from "@playwright/test";

/**
 * docs/ux-audit-2026-11 (Part D): the icon-size and tap-target audit, on its own so a site-wide
 * finding never pauses the staging queue.
 *
 *   E2E_BASE_URL=https://test.gokesari.com npx playwright test -c playwright.ux-audit.config.ts
 *
 * Every page runs at 375 × 812, 768 × 1024 and 1366 × 768. Findings: test-results/ux-audit/<host>.json.
 */
const launchOptions = {
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
};
const remote = /^https:/.test(process.env.E2E_BASE_URL ?? "");

export default defineConfig({
  testDir: "./tests/ux-audit",
  timeout: remote ? 180_000 : 90_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  outputDir: "test-results/ux-audit/artifacts",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    navigationTimeout: remote ? 90_000 : 45_000,
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "phone-375", use: { ...devices["Desktop Chrome"], viewport: { width: 375, height: 812 }, isMobile: false, launchOptions } },
    { name: "tablet-768", use: { ...devices["Desktop Chrome"], viewport: { width: 768, height: 1024 }, launchOptions } },
    { name: "desktop-1366", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 768 }, launchOptions } },
  ],
});
