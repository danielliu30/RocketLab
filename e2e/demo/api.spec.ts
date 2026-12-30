import { expect, test, type Locator, type Page } from '@playwright/test';

const API = process.env.E2E_API_URL ?? 'http://localhost:8000';
const DOCS = `${API}/docs`;

// Swagger UI opblock ids derive from operationId.
const OP = {
  healthz: '#operations-default-healthz_healthz_get',
  metrics: '#operations-default-metrics_metrics_get',
  list: '#operations-default-list_telemetry_telemetry_get',
  create: '#operations-default-create_telemetry_telemetry_post',
  getById: '#operations-default-get_telemetry_telemetry__telemetry_id__get',
  deleteById: '#operations-default-delete_telemetry_telemetry__telemetry_id__delete',
};

// Shared across the serial suite: the POST demo stores the created id here.
let createdId = '';

// Human pacing — the video is the deliverable, so actions breathe like a demo.
const beat = (page: Page, ms = 700) => page.waitForTimeout(ms);

async function type(page: Page, locator: Locator, text: string, delay = 60) {
  await locator.click();
  await locator.pressSequentially(text, { delay });
  await beat(page, 400);
}

async function openOperation(page: Page, opId: string): Promise<Locator> {
  const block = page.locator(opId);
  await block.locator('.opblock-summary').click();
  await beat(page, 900); // let the opblock visibly expand
  await block.locator('button.try-out__btn').click();
  await beat(page, 700);
  return block;
}

async function execute(block: Locator, status: string) {
  const page = block.page();
  await block.locator('button.execute').click();
  const resp = block.locator('.live-responses-table .response-col_status:not(.col_header)');
  await expect(resp).toContainText(status, { timeout: 10_000 });
  await resp.scrollIntoViewIfNeeded();
  await beat(page, 2000); // dwell on the response so it reads on camera
}

test.beforeEach(async ({ page }) => {
  await page.goto(DOCS);
  await expect(page.locator('.opblock').first()).toBeVisible();
  await beat(page, 800);
});

test('API — GET /healthz returns liveness', async ({ page }) => {
  const block = await openOperation(page, OP.healthz);
  await execute(block, '200');
  await expect(block).toContainText('"ok"');
});

test('API — GET /metrics returns counters and gauges', async ({ page }) => {
  const block = await openOperation(page, OP.metrics);
  await execute(block, '200');
  await expect(block).toContainText('telemetry_total');
});

test('API — GET /telemetry lists entries', async ({ page }) => {
  const block = await openOperation(page, OP.list);
  await execute(block, '200');
  await expect(block).toContainText('items');
});

test('API — GET /telemetry filters by satelliteId', async ({ page }) => {
  const block = await openOperation(page, OP.list);
  await type(page, block.locator('input[placeholder="satelliteId"]'), 'SAT-001');
  await execute(block, '200');
  await expect(block).toContainText('SAT-001');
});

test('API — POST /telemetry creates an entry', async ({ page, request }) => {
  // Dedup safety: remove prior demo rows so Swagger shows a real 201.
  const existing = await request.get(`${API}/telemetry?satelliteId=SAT-DEMO&page_size=100`);
  for (const row of (await existing.json()).items) {
    await request.delete(`${API}/telemetry/${row.id}`);
  }
  const block = await openOperation(page, OP.create);
  const body = block.locator('textarea.body-param__text');
  await body.click();
  await body.fill('');
  await body.pressSequentially(
    JSON.stringify(
      {
        satelliteId: 'SAT-DEMO',
        timestamp: '2026-12-29T10:00:00Z',
        altitude: 610.5,
        velocity: 7.8,
        status: 'healthy',
      },
      null,
      2,
    ),
    { delay: 30 },
  );
  await beat(page, 600);
  await execute(block, '201');
  const res = await request.get(`${API}/telemetry?satelliteId=SAT-DEMO`);
  createdId = (await res.json()).items[0].id;
});

test('API — GET /telemetry/{id} fetches one entry', async ({ page }) => {
  const block = await openOperation(page, OP.getById);
  await type(page, block.locator('input[placeholder="telemetry_id"]'), createdId, 25);
  await execute(block, '200');
  await expect(block).toContainText('SAT-DEMO');
});

test('API — DELETE /telemetry/{id} removes the entry', async ({ page }) => {
  const block = await openOperation(page, OP.deleteById);
  await type(page, block.locator('input[placeholder="telemetry_id"]'), createdId, 25);
  await execute(block, '204');
});

test('API — POST /telemetry/batch accepts a CSV file', async ({ page, request }) => {
  // Clean prior demo rows so the demo shows real creates, not replays.
  const existing = await request.get(`${API}/telemetry?satelliteId=SAT-BULK&page_size=100`);
  for (const row of (await existing.json()).items) {
    await request.delete(`${API}/telemetry/${row.id}`);
  }
  const block = await openOperation(
    page,
    '#operations-default-create_telemetry_batch_telemetry_batch_post',
  );
  const body = block.locator('textarea.body-param__text');
  await body.click();
  await body.fill('');
  await body.pressSequentially(
    'satelliteId,timestamp,altitude,velocity,status\n' +
      'SAT-BULK-1,2026-12-29T14:00:00Z,505.2,7.51,healthy\n' +
      'SAT-BULK-2,2026-12-29T14:05:00Z,498.7,7.49,degraded\n',
    { delay: 30 },
  );
  await beat(page, 600);
  await execute(block, '200');
  await expect(block).toContainText('"created"');
  const done = await request.get(`${API}/telemetry?satelliteId=SAT-BULK&page_size=100`);
  for (const row of (await done.json()).items) {
    await request.delete(`${API}/telemetry/${row.id}`);
  }
});
