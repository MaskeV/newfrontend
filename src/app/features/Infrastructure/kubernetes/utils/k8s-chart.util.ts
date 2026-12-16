/**
 * Turns a chart/* API response into cards for <app-k8s-time-chart>.
 * Same logic node-details uses (full time grid, gaps stay null, newest bucket kept, nothing trimmed),
 * written once so every Kubernetes page can share it.
 *
 *  - buildK8sCharts: one single-line chart per field (cluster page, API server charts ...)
 *  - buildK8sGrid + makeK8sCard: several lines per chart, values computed per bucket
 *    (usage + request / limit lines, rx / tx ...)
 */
import { K8sTimeRange, k8sRange, parseK8sTimeBucket } from '../../../../services/k8s-api.service';
import { asRecord, asRows, Rec } from './k8s-data.util';
import { buildTimeGrid, stepFromBucketText } from './k8s-time-grid.util';

export interface K8sChartSeries {
  name: string;
  color: string;
  dash?: boolean;
  area?: boolean;
  data: (number | null)[];
}

export interface K8sChartCard {
  id: string;
  title: string;
  infoText: string;
  color: string;
  /** Icon key for pages whose card header shows one. */
  icon: string;
  /** Axis / tooltip suffix, e.g. '%', ' ms'. */
  unit: string;
  integer: boolean;
  /** False when the response had no value for any line; the page shows "unavailable". */
  hasData: boolean;
  yMax: number | null;
  series: K8sChartSeries[];
  times: number[];
  stepMs: number;
  windowStart: number | null;
  windowEnd: number | null;
  partialFirst: boolean;
  partialLast: boolean;
}

/** The bucket grid of one chart response. */
export interface K8sChartGrid {
  /** Whole response payload (the part with `series` and any current values). */
  payload: Rec;
  /** Row for each bucket, or null where the backend sent nothing. */
  rows: (Rec | null)[];
  times: number[];
  stepMs: number;
  startMs: number | null;
  endMs: number | null;
  partialFirst: boolean;
  partialLast: boolean;
}

/**
 * One line of a chart. `value` gives the number for a bucket, or null for no value.
 * `constant` instead draws a flat reference line (request / limit) across every bucket; it is only
 * kept when some other line has data.
 */
export interface K8sSeriesDef {
  name: string;
  color: string;
  dash?: boolean;
  area?: boolean;
  value?: (row: Rec, payload: Rec) => number | null;
  constant?: number | null;
}

export interface K8sCardOptions {
  id?: string;
  title: string;
  infoText?: string;
  color: string;
  icon?: string;
  unit?: string;
  integer?: boolean;
  /** Axis shows at least up to this. Default: 100 for '%', 3-step rounding for counts, else automatic. */
  yMax?: number | null;
}

export interface K8sChartSpec {
  id: string;
  title: string;
  infoText: string;
  color: string;
  /** Field names to try in order; the first one that holds a number is used. */
  fields: string[];
  unit: string;
  /** Raw value is divided by this (e.g. 1024 ** 3 for bytes -> GiB). */
  divisor?: number;
  integer?: boolean;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Places the response's rows on the full time grid of the selected range. */
export function buildK8sGrid(response: unknown, range: K8sTimeRange | undefined): K8sChartGrid {
  const payload = asRecord(asRecord(response)['serviceResponse'] ?? response);
  const points = asRows(payload['series']);

  const span = range ? k8sRange(range) : null;
  const startMs = span ? parseK8sTimeBucket(span.st)?.getTime() ?? null : null;
  const endMs = span ? parseK8sTimeBucket(span.et)?.getTime() ?? null : null;

  const bucketOf = (row: Rec): unknown => row['time_bucket'] ?? row['timestamp'];
  const timed = points
    .map(row => ({ t: parseK8sTimeBucket(bucketOf(row))?.getTime() ?? NaN, row }))
    .filter(item => Number.isFinite(item.t));
  const grid = buildTimeGrid(timed, {
    startMs, endMs,
    stepMs: stepFromBucketText(bucketOf(points.find(row => bucketOf(row) !== undefined) ?? {}))
  });
  return {
    payload, rows: grid.rows, times: grid.times, stepMs: grid.stepMs, startMs, endMs,
    partialFirst: grid.partialFirst, partialLast: grid.partialLast
  };
}

/**
 * The field a metric is stored in: the first of `names` that holds a number in any bucket, else the
 * first numeric field matching `pattern`. Undefined when the response has none.
 */
export function findK8sField(grid: K8sChartGrid | null, names: string[], pattern?: RegExp): string | undefined {
  if (!grid) return undefined;
  const has = (key: string) => grid.rows.some(row => finite(row?.[key]));
  return names.find(has)
    ?? (pattern ? grid.rows.flatMap(row => Object.keys(row ?? {})).find(key => pattern.test(key) && has(key)) : undefined);
}

/** Reads a number from a bucket row, or null. */
export const k8sNumber = (row: Rec, key: string | undefined): number | null =>
  key && finite(row[key]) ? row[key] as number : null;

/**
 * One chart card. Lines with no value in any bucket are left out, and the card has data when at
 * least one line is left. Pass a null grid for an empty card.
 */
export function makeK8sCard(grid: K8sChartGrid | null, options: K8sCardOptions, defs: K8sSeriesDef[]): K8sChartCard {
  const active = grid ? defs : [];
  const series = active.map(def => ({
    name: def.name, color: def.color, dash: def.dash, area: def.area,
    data: grid!.rows.map(row => {
      const value = def.constant !== undefined ? def.constant : row && def.value ? def.value(row, grid!.payload) : null;
      return finite(value) ? value : null;
    })
  }));
  const has = (s: { data: (number | null)[] }) => s.data.some(v => v !== null);
  const linesHaveData = series.some((s, i) => active[i].constant === undefined && has(s));
  const kept = series.filter((s, i) => has(s) && (active[i].constant === undefined || linesHaveData));
  const hasData = kept.length > 0;

  const top = Math.max(0, ...kept.flatMap(s => s.data).filter((v): v is number => v !== null));
  const unit = options.unit ?? '';
  const integer = !!options.integer;
  const yMax = options.yMax !== undefined ? options.yMax
    : unit === '%' ? 100
    : integer ? Math.max(3, Math.ceil(top / 3) * 3)
    : null;

  return {
    id: options.id ?? options.title, title: options.title, infoText: options.infoText ?? '',
    color: options.color, icon: options.icon ?? '', unit, integer, hasData, yMax,
    series: kept,
    times: grid?.times ?? [], stepMs: grid?.stepMs ?? 60_000,
    windowStart: grid?.startMs ?? null, windowEnd: grid?.endMs ?? null,
    partialFirst: grid?.partialFirst ?? false, partialLast: grid?.partialLast ?? false
  };
}

/** One single-line card per spec, in the same order. Pass null / undefined to get empty cards. */
export function buildK8sCharts(response: unknown, range: K8sTimeRange | undefined, specs: K8sChartSpec[]): K8sChartCard[] {
  const grid = buildK8sGrid(response, range);
  return specs.map(spec => {
    const key = findK8sField(grid, spec.fields);
    const divisor = spec.divisor ?? 1;
    return makeK8sCard(grid, spec, [{
      name: spec.title, color: spec.color, area: true,
      value: row => { const v = k8sNumber(row, key); return v === null ? null : v / divisor; }
    }]);
  });
}
