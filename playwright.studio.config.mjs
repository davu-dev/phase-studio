import { resolve } from 'node:path'
import { defineConfig } from '@playwright/test'
import base from './playwright.config.mjs'

// Exercise the generated Pages files under /phase-studio/ for both offline tests.
process.env.PHASE_OFFLINE_BUILD = resolve('docs')
const studio = /(?:arrangementHome|studioShell|filterRouting|modular|redesign\w+|repitch(?:Shortcut)?|takesDock|voiceOverview|voicePages|subNoise)\.spec\.mjs$/

export default defineConfig({
  ...base,
  workers: 2,
  expect: { timeout: 10000 },
  projects: base.projects.map(project => project.name === 'chromium' ? project
    : { ...project, testMatch: studio, workers: 1 }),
})
