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

export interface TelemetryPage {
  items: Telemetry[];
  total: number;
  page: number;
  page_size: number;
}

export interface TelemetryQuery {
  satelliteId?: string;
  status?: Status;
  page?: number;
  page_size?: number;
}
