/** Typed fetch client: per-request timeout, bounded retries with exponential
 * backoff + jitter, honors Retry-After, and sends an Idempotency-Key on POST
 * so a retried mutation can't double-write. */

import type {
  TelemetryBatchResult,
  Metrics,
  Telemetry,
  TelemetryCreate,
  TelemetryPage,
  TelemetryQuery,
} from './types';

export class ApiError extends Error {
  constructor(
    public readonly status: number, // 0 = unreachable/timeout
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const BASE_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8000';
const DEFAULT_TIMEOUT_MS = 5000;
const MAX_RETRIES = 3;
const MAX_DELAY_MS = 2000;

export function shouldRetry(status: number): boolean {
  return status === 0 || status === 429 || status >= 500;
}

export function retryDelayMs(attempt: number, retryAfter: string | null): number {
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (!Number.isNaN(secs)) return Math.max(0, secs * 1000);
    const at = Date.parse(retryAfter);
    if (!Number.isNaN(at)) return Math.max(0, at - Date.now());
  }
  const exp = Math.min(MAX_DELAY_MS, 250 * 2 ** attempt);
  return exp * (0.5 + Math.random() * 0.5); // full jitter
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function newIdempotencyKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  let lastRetryAfter: string | null = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (attempt > 0) await sleep(retryDelayMs(attempt - 1, lastRetryAfter));
    lastRetryAfter = null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${BASE_URL}${path}`, { ...init, signal: controller.signal });
      if (res.ok) {
        return (res.status === 204 ? undefined : await res.json()) as T;
      }
      if (!shouldRetry(res.status) || attempt === MAX_RETRIES) {
        const body = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new ApiError(res.status, body.detail ?? `Request failed (${res.status})`);
      }
      lastRetryAfter = res.headers.get('retry-after');
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (attempt === MAX_RETRIES) {
        throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
}

export const api = {
  listTelemetry(query: TelemetryQuery = {}): Promise<TelemetryPage> {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== '') params.set(k, String(v));
    }
    const qs = params.toString();
    return request<TelemetryPage>(`/telemetry${qs ? `?${qs}` : ''}`);
  },

  getTelemetry(id: string): Promise<Telemetry> {
    return request<Telemetry>(`/telemetry/${encodeURIComponent(id)}`);
  },

  createTelemetry(body: TelemetryCreate): Promise<Telemetry> {
    return request<Telemetry>('/telemetry', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': newIdempotencyKey(),
      },
      body: JSON.stringify(body),
    });
  },

  uploadCsv(csv: string): Promise<TelemetryBatchResult> {
    // No Idempotency-Key: the batch route doesn't read it — the natural-key
    // dedup inside the atomic transaction already makes a retry safe.
    return request<TelemetryBatchResult>('/telemetry/batch', {
      method: 'POST',
      headers: { 'content-type': 'text/csv' },
      body: csv,
    });
  },

  deleteTelemetry(id: string): Promise<void> {
    return request<void>(`/telemetry/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  getMetrics(): Promise<Metrics> {
    return request<Metrics>('/metrics');
  },
};
