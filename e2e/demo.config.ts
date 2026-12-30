import { defineConfig } from '@playwright/test';

// Demo walkthroughs — every test records a .webm. Run the stack first.
// Videos land in demo-results/ (gitignored) — artifacts, not source.
export default defineConfig({
  testDir: './demo',
  outputDir: './demo-results',
  timeout: 60_000,
  retries: 0,
  workers: 1, // serial: API demo tests share created-entry state
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8088',
    video: { mode: 'on', size: { width: 1280, height: 720 } },
    // Every action breathes — the video is the deliverable, so play it at
    // human speed, not automation speed.
    launchOptions: { slowMo: 100 },
    // Lets a recording run against an ngrok URL skip the free-tier warning
    // page (harmless against localhost — the API ignores unknown headers).
    extraHTTPHeaders: { 'ngrok-skip-browser-warning': 'true' },
  },
});
