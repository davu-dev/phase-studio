import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:5364'
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.mjs',
  use: { baseURL },
  projects: ['chromium', 'firefox', 'webkit'].map(browserName => ({ name: browserName, use: { browserName } })),
  webServer: { command: 'npm run dev -- --host 127.0.0.1 --port 5364 --strictPort', url: baseURL },
})
