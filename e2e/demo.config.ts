import { defineConfig } from '@playwright/test';

// Demo walkthroughs — every test records a .webm. Run the stack first.
// Videos land in demo-results/; collect into docs/videos/ for the repo.
export default defineConfig({
  testDir: './demo',
  outputDir: './demo-results',
  timeout: 60_000,
  retries: 0,
  workers: 1, // serial: API demo tests share created-entry state
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8088',
    video: { mode: 'on', size: { width: 1280, height: 720 } },
  },
});
