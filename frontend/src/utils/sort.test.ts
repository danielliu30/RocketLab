import type { Telemetry } from '../api/types';
import { nextSort, sortTelemetry } from './sort';

const row = (id: string, ts: string, alt: number, vel: number): Telemetry => ({
  id, satelliteId: 'SAT', timestamp: ts, altitude: alt, velocity: vel,
  status: 'healthy', createdAt: ts,
});

const items = [
  row('a', '2026-12-27T09:00:00Z', 400, 7.9),
  row('b', '2026-12-27T11:00:00Z', 600, 7.5),
  row('c', '2026-12-27T10:00:00Z', 500, 7.7),
];

describe('sortTelemetry', () => {
  it('sorts by timestamp descending without mutating input', () => {
    const sorted = sortTelemetry(items, 'timestamp', 'desc');
    expect(sorted.map((i) => i.id)).toEqual(['b', 'c', 'a']);
    expect(items.map((i) => i.id)).toEqual(['a', 'b', 'c']);
  });

  it('sorts by altitude ascending', () => {
    const sorted = sortTelemetry(items, 'altitude', 'asc');
    expect(sorted.map((i) => i.id)).toEqual(['a', 'c', 'b']);
  });

  it('sorts by velocity descending', () => {
    const sorted = sortTelemetry(items, 'velocity', 'desc');
    expect(sorted.map((i) => i.id)).toEqual(['a', 'c', 'b']);
  });
});

describe('nextSort', () => {
  it('starts desc on a new column', () => {
    expect(nextSort('timestamp', 'desc', 'altitude')).toEqual({ key: 'altitude', dir: 'desc' });
  });

  it('toggles direction on the same column', () => {
    expect(nextSort('timestamp', 'desc', 'timestamp')).toEqual({ key: 'timestamp', dir: 'asc' });
    expect(nextSort('timestamp', 'asc', 'timestamp')).toEqual({ key: 'timestamp', dir: 'desc' });
  });
});
