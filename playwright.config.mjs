import { defineConfig } from '@playwright/test'
import { storageKey, withStarter } from './src/project.js'

const baseURL = 'http://127.0.0.1:5364'
// Existing Live workflows use the editable Language project. New-profile
// tests opt out of this saved session and exercise the real first launch.
const language = {
  cookies: [],
  origins: [{ origin: baseURL, localStorage: [{ name: storageKey, value: JSON.stringify(withStarter()) }] }],
}
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.mjs',
  use: { baseURL, storageState: language },
  projects: ['chromium', 'firefox', 'webkit'].map(browserName => ({
    name: browserName,
    use: { browserName },
    // Concurrent WebKit contexts can pause one another's live audio clock.
    ...(browserName === 'webkit' && { workers: 1 }),
  })),
  webServer: { command: 'npm run dev -- --host 127.0.0.1 --port 5364 --strictPort', url: baseURL },
})
