import { defineConfig, devices } from '@playwright/test'

process.env.NOTED_E2E_ADMIN_EMAIL ??= 'local-ai-' + Date.now() + '@noted.test'
export default defineConfig({
  testDir: './e2e',
  timeout: 40_000,
  expect: { timeout: 12_000 },
  workers: 1,
  use: { baseURL: 'http://localhost:4181', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'bash e2e/server.sh',
    url: 'http://localhost:4181/readyz',
    timeout: 120_000,
    reuseExistingServer: false,
  },
})
