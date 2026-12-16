/**
 * Time-grid helpers for the Kubernetes charts. Pure functions, no Angular imports.
 *
 * The backend only returns buckets that have data, so a chart built straight from its rows
 * drops every missing bucket and squeezes the rest together. These helpers rebuild the full
 * grid of buckets for the window (start -> end), put each row in its slot and leave the gaps
 * as null, so the chart can show a gap instead of a shorter line.
 */

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/** Never build more slots than this; a wrong step must not freeze the page. */
const MAX_SLOTS = 2000;

export interface TimedRow<T> {
  /** Bucket start in epoch ms. */
  t: number;
  row: T;
}

export interface TimeGrid<T> {
  /** Bucket start times, evenly spaced by `stepMs`. */
  times: number[];
  /** Row for each bucket, or null where the backend sent nothing. */
  rows: (T | null)[];
  stepMs: number;
  /** First bucket starts before the window start (only part of it is inside the window). */
  partialFirst: boolean;
  /** Last bucket is still filling (it ends after the window end). */
  partialLast: boolean;
}

export interface TimeGridOptions {
  startMs?: number | null;
  endMs?: number | null;
  /** Bucket size known from the data (see stepFromBucketText); inferred from the rows when absent. */
  stepMs?: number | null;
}

/**
 * Bucket size implied by the time_bucket text: 8 digits = daily, 10 = hourly.
 * Minute buckets (12+ digits) have no fixed size, so they return null and the size is inferred.
 */
export function stepFromBucketText(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const digits = value.trim();
  if (!/^\d+$/.test(digits)) return null;
  if (digits.length === 8) return DAY_MS;
  if (digits.length === 10) return HOUR_MS;
  return null;
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * Bucket size implied by the gaps between bucket times (their greatest common divisor, so
 * missing buckets between two rows do not make the step look bigger). Null with fewer than
 * two buckets.
 */
export function inferStepMs(times: number[]): number | null {
  const sorted = [...new Set(times)].sort((a, b) => a - b);
  let step = 0;
  for (let i = 1; i < sorted.length; i++) step = gcd(sorted[i] - sorted[i - 1], step);
  return step >= MINUTE_MS ? step : null;
}

/** Fallback bucket size for a window, aiming for roughly 24-30 points. */
export function defaultStepMs(windowMs: number): number {
  if (windowMs <= 30 * MINUTE_MS) return MINUTE_MS;
  if (windowMs <= HOUR_MS) return 2 * MINUTE_MS;
  if (windowMs <= 6 * HOUR_MS) return 15 * MINUTE_MS;
  if (windowMs <= DAY_MS) return HOUR_MS;
  if (windowMs <= 8 * DAY_MS) return DAY_MS;
  return 7 * DAY_MS;
}

/** Start of the local-time bucket that contains `t`. */
export function floorToStep(t: number, stepMs: number): number {
  const date = new Date(t);
  if (stepMs >= DAY_MS && stepMs % DAY_MS === 0) {
    // Local midnight, so day buckets stay on calendar days across DST changes.
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  }
  const offset = date.getTimezoneOffset() * MINUTE_MS;
  return Math.floor((t - offset) / stepMs) * stepMs + offset;
}

/** Start of the bucket after the one starting at `t`. */
function nextBucket(t: number, stepMs: number): number {
  if (stepMs >= DAY_MS && stepMs % DAY_MS === 0) {
    const date = new Date(t);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + stepMs / DAY_MS).getTime();
  }
  return t + stepMs;
}

/**
 * Builds the full bucket grid for a window and places the rows in it.
 * Without a window the grid covers just the first to last row, still with the gaps filled.
 */
export function buildTimeGrid<T>(items: TimedRow<T>[], options: TimeGridOptions = {}): TimeGrid<T> {
  const valid = items.filter(item => Number.isFinite(item.t));
  const hasWindow = Number.isFinite(options.startMs) && Number.isFinite(options.endMs);
  if (!valid.length && !hasWindow) {
    return { times: [], rows: [], stepMs: options.stepMs ?? MINUTE_MS, partialFirst: false, partialLast: false };
  }

  const windowMs = hasWindow ? (options.endMs as number) - (options.startMs as number) : 0;
  // The size stated by the data (daily / hourly bucket text) wins; otherwise infer it from the gaps.
  const stepMs = (options.stepMs && options.stepMs > 0 ? options.stepMs : null)
    ?? inferStepMs(valid.map(item => item.t))
    ?? defaultStepMs(windowMs);

  const first = floorToStep(hasWindow ? Math.min(options.startMs as number, ...valid.map(i => i.t)) : Math.min(...valid.map(i => i.t)), stepMs);
  const lastWanted = hasWindow ? Math.max(options.endMs as number, ...valid.map(i => i.t)) : Math.max(...valid.map(i => i.t));

  const times: number[] = [];
  for (let t = first; t <= lastWanted && times.length < MAX_SLOTS; t = nextBucket(t, stepMs)) times.push(t);

  const slot = new Map<number, T>();
  valid.forEach(item => slot.set(floorToStep(item.t, stepMs), item.row));
  const rows = times.map(t => slot.get(t) ?? null);

  const partialFirst = hasWindow && times.length > 0 && times[0] < (options.startMs as number);
  const partialLast = hasWindow && times.length > 0
    && nextBucket(times[times.length - 1], stepMs) > (options.endMs as number);

  return { times, rows, stepMs, partialFirst, partialLast };
}

/** Label format for the x axis (Highcharts date format) for a window of this length. */
export function axisLabelFormat(windowMs: number): string {
  if (windowMs > DAY_MS + HOUR_MS) return '%e %b';
  return '%H:%M';
}

/** Label for the tooltip header: the bucket start, plus its size when it is not a single minute. */
export function bucketTooltipFormat(stepMs: number): string {
  if (stepMs >= DAY_MS) return '%A, %e %b %Y';
  if (stepMs >= HOUR_MS) return '%e %b %Y, %H:00';
  return '%e %b %Y, %H:%M';
}