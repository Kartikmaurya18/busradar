const { defineConfig, devices } = require('@playwright/test');
const PORT = 4173, channel = process.env.CI ? undefined : 'msedge';   // CI installs Chromium; locally we use the Edge that is already installed
module.exports = defineConfig({
  testDir: 'test/e2e', timeout: 60000, retries: process.env.CI ? 1 : 0, reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: { command: `node scripts/build.js && node scripts/serve.js dist ${PORT}`, url: `http://localhost:${PORT}`, reuseExistingServer: !process.env.CI, timeout: 120000 },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'], channel } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel, viewport: { width: 1280, height: 800 } } },
  ],
});
