/** Display formatting: keeps ISO timestamps readable and units explicit. */

export function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}Z`;
}

export function formatAltitude(km: number): string {
  return `${km.toFixed(1)} km`;
}

export function formatVelocity(kms: number): string {
  return `${kms.toFixed(2)} km/s`;
}
