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

async function openOperation(page: Page, opId: string): Promise<Locator> {
  const block = page.locator(opId);
  await block.locator('.opblock-summary').click();
  await block.locator('button.try-out__btn').click();
  return block;
}

async function execute(block: Locator, status: string) {
  await block.locator('button.execute').click();
  const resp = block.locator('.live-responses-table .response-col_status:not(.col_header)');
  await expect(resp).toContainText(status, { timeout: 10_000 });
  await block.page().waitForTimeout(600); // let the response body render on camera
}

test.beforeEach(async ({ page }) => {
  await page.goto(DOCS);
  await expect(page.locator('.opblock').first()).toBeVisible();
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
  await block.locator('input[placeholder="satelliteId"]').fill('SAT-001');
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
  await block.locator('textarea.body-param__text').fill(
    JSON.stringify({
      satelliteId: 'SAT-DEMO',
      timestamp: '2026-12-29T10:00:00Z',
      altitude: 610.5,
      velocity: 7.8,
      status: 'healthy',
    }),
  );
  await execute(block, '201');
  const res = await request.get(`${API}/telemetry?satelliteId=SAT-DEMO`);
  createdId = (await res.json()).items[0].id;
});

test('API — GET /telemetry/{id} fetches one entry', async ({ page }) => {
  const block = await openOperation(page, OP.getById);
  await block.locator('input[placeholder="telemetry_id"]').fill(createdId);
  await execute(block, '200');
  await expect(block).toContainText('SAT-DEMO');
});

test('API — DELETE /telemetry/{id} removes the entry', async ({ page }) => {
  const block = await openOperation(page, OP.deleteById);
  await block.locator('input[placeholder="telemetry_id"]').fill(createdId);
  await execute(block, '204');
});
