export type Status = 'healthy' | 'degraded' | 'critical';

export const STATUSES: readonly Status[] = ['healthy', 'degraded', 'critical'];

export interface Telemetry {
  id: string;
  satelliteId: string;
  timestamp: string;
  altitude: number;
  velocity: number;
  status: Status;
  createdAt: string;
}

export interface TelemetryCreate {
  satelliteId: string;
  timestamp: string;
  altitude: number;
  velocity: number;
  status: Status;
}

export interface TelemetryBatchResult {
  items: Telemetry[];
  created: number;
  replayed: number;
}

export interface TelemetryPage {
  items: Telemetry[];
  total: number;
  page: number;
  page_size: number;
}

export interface TelemetryQuery {
  satelliteId?: string;
  status?: Status;
  sort?: string;
  page?: number;
  page_size?: number;
}

export interface Metrics {
  uptime_s: number;
  requests_total: number;
  requests_by_route: Record<string, number>;
  requests_by_status: Record<string, number>;
  telemetry_total: number;
  outbox: { pending: number; processed: number; dead_lettered: number };
}
