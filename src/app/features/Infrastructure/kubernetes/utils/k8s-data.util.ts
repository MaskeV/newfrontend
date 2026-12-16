/** Defensive readers and formatters for Kubernetes API responses. Missing data stays null / "-"; nothing is invented. */
import { parseK8sTimeBucket } from '../../../../services/k8s-api.service';

export type Rec = Record<string, unknown>;

export const asRecord = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : {});
export const asRows = (v: unknown): Rec[] => (Array.isArray(v) ? v.map(asRecord) : []);

/** First present value among alternative field names. */
export function pick(row: Rec, ...keys: string[]): unknown {
  for (const key of keys) {
    const value = row[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

export function numberOf(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export const pickNumber = (row: Rec, ...keys: string[]) => numberOf(pick(row, ...keys));

export function textOf(v: unknown): string {
  if (v === undefined || v === null || v === '') return '-';
  if (Array.isArray(v)) return v.length ? v.map(textOf).join(', ') : '-';
  if (typeof v === 'object') {
    const entries = Object.entries(v as Rec);
    return entries.length ? entries.map(([k, x]) => `${k}=${x}`).join(', ') : '-';
  }
  return String(v);
}

export const round = (v: number, digits = 2) => Number(v.toFixed(digits));

export function formatBytes(v: unknown): string {
  const b = numberOf(v);
  if (b === null) return typeof v === 'string' && v ? v : '-';
  if (b >= 1024 ** 3) return `${round(b / 1024 ** 3)} GiB`;
  if (b >= 1024 ** 2) return `${round(b / 1024 ** 2)} MiB`;
  if (b >= 1024) return `${round(b / 1024)} KiB`;
  return `${round(b)} B`;
}

/** mCores below 1 core, cores above, so values stay readable and match the vCPU unit used on cluster pages. */
export function formatCpu(v: unknown): string {
  const m = numberOf(v);
  if (m === null) return '-';
  return m >= 1000 ? `${round(m / 1000)} cores` : `${round(m)} mCores`;
}

export function formatDateTime(v: unknown): string {
  return parseK8sTimeBucket(v)?.toLocaleString() ?? textOf(v);
}

/**
 * X-axis label for a chart point. The backend shortens time_bucket with the range:
 * 8 digits (yyyyMMdd) for 1 week, 10 digits (yyyyMMddHH) for 1 day, 12+ digits for minutes.
 */
export function formatClock(v: unknown): string {
  const date = parseK8sTimeBucket(v);
  if (!date) return '-';

  const time = () => date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
  const day = () => date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

  const digits = typeof v === 'string' ? v.trim().length : 12;
  if (digits === 8) return day();
  if (digits === 10) return `${day()}, ${time()}`;
  return time();
}

export interface TimedValue { time: string; value: number; }

/**
 * Reads one metric from chart points. Tries the exact field names first, then any numeric
 * field matching `pattern`, so a differently named backend field is still plotted.
 */
export function readSeries(points: Rec[], names: string[], pattern?: RegExp, scale: (v: number, key: string) => number = v => v): TimedValue[] {
  const has = (key: string) => points.some(p => numberOf(p[key]) !== null);
  const key = names.find(has) ?? (pattern ? points.flatMap(p => Object.keys(p)).find(k => pattern.test(k) && has(k)) : undefined);
  if (!key) return [];
  return points
    .filter(p => numberOf(p[key]) !== null)
    .map(p => ({ time: formatClock(pick(p, 'time_bucket', 'timestamp', 'time')), value: scale(p[key] as number, key) }));
}

/* Absolute usage fields (request / limit / percentage fields are excluded by the patterns). */
export const CPU_ABSOLUTE_NAMES = [
  'cpu_millicores', 'cpu_usage_millicores',
  'cpu_nanocores', 'cpu_usage_nanocores',
  'cpu_cores', 'cpu_usage_cores'
];
export const CPU_ABSOLUTE_PATTERN = /^cpu(?!.*(pct|percent|request|limit|allocatable|capacity)).*(core|milli)/i;
export const MEM_ABSOLUTE_NAMES = ['memory_bytes', 'memory_working_set_bytes', 'memory_used_bytes', 'memory_usage_bytes'];
export const MEM_ABSOLUTE_PATTERN = /^mem(?!.*(pct|percent|request|limit|allocatable|capacity)).*bytes/i;

export const toMillicores = (v: number, key: string) => {
  if (/nano/i.test(key)) return v / 1_000_000;
  return /milli/i.test(key) ? v : v * 1000;
};
export const toMiB = (v: number) => v / 1024 ** 2;
export const toMbps = (v: number) => v * 8 / 1e6;

/** Round axis maximum and four evenly spaced ticks (0, 1/3, 2/3, max) rounded for display. */
export function niceMax(values: number[], floor = 0): number {
  const max = Math.max(floor, ...values);
  if (max <= 0) return 3;
  const step = 10 ** Math.floor(Math.log10(max / 3));
  const nice = [1, 2, 2.5, 5, 10].find(n => n * step * 3 >= max) ?? 10;
  return round(nice * step * 3, 6);
}

export const axisTicks = (max: number) => [0, 1, 2, 3].map(i => round(max * i / 3));
/** Drops trailing chart buckets with no data (all null or 0), e.g. the newest bucket still filling up. */
export const trimTrailingEmpty = <T extends Record<string, any>>(rows: T[]): T[] => {
  const out = [...rows];
  const empty = (r: T) => Object.entries(r).every(([k, v]) => k === 'time_bucket' || v === null || v === undefined || v === 0);
  while (out.length > 1 && empty(out[out.length - 1])) out.pop();
  return out;
};