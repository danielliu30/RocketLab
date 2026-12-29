import { defineConfig } from '@playwright/test';

// Run the stack first: `docker compose up -d --build` (make e2e wraps this).
export default defineConfig({
  testDir: './specs',
  timeout: 30_000,
  retries: 0,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8088',
    trace: 'retain-on-failure',
  },
});
