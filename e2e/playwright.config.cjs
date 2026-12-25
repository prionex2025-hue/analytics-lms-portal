const { defineConfig } = require("@playwright/test");
const { existsSync } = require("node:fs");
module.exports = defineConfig({
  testMatch: "*.spec.cjs",
  workers: 1,
  retries: 0,
  timeout: 90000,
  expect: { timeout: 10000 },
  reporter: [
    ["list"],
    ["json", { outputFile: "test-results/results.json" }],
    ["html", { open: "never", inline: true }],
  ],
  use: {
    channel: existsSync("/usr/bin/google-chrome") ? "chrome" : undefined,
    viewport: { width: 1440, height: 960 },
    actionTimeout: 12000,
    screenshot: "only-on-failure",
  },
});
