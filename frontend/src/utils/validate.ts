import { STATUSES, type Status } from '../api/types';

export interface FormInput {
  satelliteId: string;
  timestamp: string;
  altitude: string;
  velocity: string;
  status: string;
}

export type FormErrors = Partial<Record<keyof FormInput, string>>;

const TZ_SUFFIX = /(Z|[+-]\d{2}:?\d{2})$/i;

export function validateEntry(input: FormInput): FormErrors {
  const errors: FormErrors = {};

  const satelliteId = input.satelliteId.trim();
  if (!satelliteId) errors.satelliteId = 'Satellite ID is required';
  else if (satelliteId.length > 64) errors.satelliteId = '64 characters max';

  const ts = input.timestamp.trim();
  if (!ts) {
    errors.timestamp = 'Timestamp is required';
  } else if (!TZ_SUFFIX.test(ts) || Number.isNaN(Date.parse(ts))) {
    errors.timestamp = 'Use ISO 8601 with timezone, e.g. 2026-12-28T12:00:00Z';
  }

  // Bounds mirror the API contract: finite, >0, <1e15 (rejects inf/huge).
  const altitude = Number(input.altitude);
  if (!input.altitude.trim()) errors.altitude = 'Altitude is required';
  else if (!Number.isFinite(altitude) || altitude <= 0 || altitude >= 1e15)
    errors.altitude = 'Must be a positive number (< 1e15)';

  const velocity = Number(input.velocity);
  if (!input.velocity.trim()) errors.velocity = 'Velocity is required';
  else if (!Number.isFinite(velocity) || velocity <= 0 || velocity >= 1e15)
    errors.velocity = 'Must be a positive number (< 1e15)';

  if (!STATUSES.includes(input.status as Status)) errors.status = 'Pick a health status';

  return errors;
}

export function isValid(errors: FormErrors): boolean {
  return Object.keys(errors).length === 0;
}
