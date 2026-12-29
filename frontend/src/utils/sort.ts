export type SortKey = 'timestamp' | 'altitude' | 'velocity' | 'satelliteId' | 'status';
export type SortDir = 'asc' | 'desc';

export function nextSort(
  current: SortKey | null,
  dir: SortDir,
  key: SortKey,
): { key: SortKey; dir: SortDir } {
  if (current !== key) return { key, dir: 'desc' };
  return { key, dir: dir === 'desc' ? 'asc' : 'desc' };
}
