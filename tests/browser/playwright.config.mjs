import { defineConfig, devices } from "@playwright/test";

const LIVE = !!process.env.LIVE;
// RELAY_DIR (the app repo's relay/ folder) runs the scorer tests against the real relay instead of the stand-in.
const RELAY_DIR = process.env.RELAY_DIR;
export const RELAY_PORT = 8799;

export default defineConfig({
  testDir: ".",
  testIgnore: LIVE ? [] : ["live.spec.mjs"],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: LIVE ? 2 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["github"], ["list"]] : [["dot"]],
  use: { baseURL: "https://sunnyputt.wwarby.com", locale: "en-GB", actionTimeout: 15_000, timezoneId: "Europe/London", trace: process.env.CI ? "retain-on-failure" : "off" },
  projects: [
    { name: "chrome", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "safari", use: { ...devices["Desktop Safari"] } },
    { name: "iphone", use: { ...devices["iPhone 15"] } },
    { name: "android", use: { ...devices["Pixel 7"] } },
  ],
  webServer: RELAY_DIR && !LIVE ? {
    command: `npx wrangler dev --port ${RELAY_PORT} --ip 127.0.0.1 --persist-to "$(mktemp -d)"`,
    cwd: RELAY_DIR, url: `http://127.0.0.1:${RELAY_PORT}/health`, env: { WRANGLER_SEND_METRICS: "false" }, timeout: 60_000,
  } : undefined,
});
