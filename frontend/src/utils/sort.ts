import type { Telemetry } from '../api/types';

export type SortKey = 'timestamp' | 'altitude' | 'velocity';
export type SortDir = 'asc' | 'desc';

export function sortTelemetry(items: Telemetry[], key: SortKey, dir: SortDir): Telemetry[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...items].sort((a, b) => {
    const av = a[key];
    const bv = b[key];
    if (av < bv) return -sign;
    if (av > bv) return sign;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export function nextSort(current: SortKey | null, dir: SortDir, key: SortKey): { key: SortKey; dir: SortDir } {
  if (current !== key) return { key, dir: 'desc' };
  return { key, dir: dir === 'desc' ? 'asc' : 'desc' };
}
