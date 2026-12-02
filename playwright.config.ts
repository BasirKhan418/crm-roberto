import { defineConfig, devices } from "@playwright/test";

import { TEST_BASE_URL, TEST_JWT_SECRET, TEST_PASSWORD_PEPPER } from "./tests/setup/test-env";

// Test workers mint cookies with the same secret as the test server (tests/setup/auth.ts).
process.env.JWT_SECRET = TEST_JWT_SECRET;
process.env.PASSWORD_PEPPER = TEST_PASSWORD_PEPPER;

const baseURL = TEST_BASE_URL;

/**
 * The web server is started through tests/setup/test-server.ts, which:
 *  1. starts a dedicated in-memory MongoDB replica set,
 *  2. writes MONGO_URI + the test env to .env.test.local,
 *  3. runs the deterministic seed (scripts/seed-test.ts),
 *  4. starts `next dev -p $TEST_PORT` (PW_DEV=1) or `next build && next start -p $TEST_PORT` (TEST_PORT, default 3100).
 * Playwright starts webServer BEFORE globalSetup, so the database must be created by the
 * server wrapper. globalSetup then only logs each seeded role in and saves storageState.
 */
export default defineConfig({
  testDir: "tests",
  fullyParallel: false,
  workers: process.env.CI ? 2 : 3,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"], ["html", { open: "never" }]],
  globalSetup: "./tests/setup/playwright-global-setup.ts",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "api", testDir: "tests/api", use: {} },
    { name: "security", testDir: "tests/security", use: {} },
    {
      name: "desktop-chrome",
      testDir: "tests/e2e",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    { name: "mobile-chrome", testDir: "tests/e2e", use: { ...devices["Pixel 7"] } },
    { name: "mobile-safari", testDir: "tests/e2e", use: { ...devices["iPhone 14"] } },
    { name: "a11y", testDir: "tests/a11y", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    command: "npx tsx tests/setup/test-server.ts",
    url: `${baseURL}/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});
