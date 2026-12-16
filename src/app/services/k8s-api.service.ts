import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { environment } from '../../environments/environment';

/** Time range labels used by the Kubernetes pages' dropdowns. */
export const K8S_TIME_RANGES = ['Last 15 minutes', 'Last 30 minutes', 'Last 1 hour', 'Last 6 hours', 'Last 24 hours'];

export interface K8sDateRange {
  st: string;
  et: string;
}

export type K8sTimeRange = string | K8sDateRange;

const RANGE_MINUTES: Record<string, number> = {
  'Last 15 minutes': 15,
  'Last 30 minutes': 30,
  'Last 1 hour': 60,
  'Last 6 hours': 360,
  'Last 24 hours': 1440,
};

/** yyyyMMddHHmm values; the backend parses them as Asia/Kolkata. */

function fmt(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}`;
}

/** Convert a preset label or global date-picker range to the backend's st/et parameters. */
export function k8sRange(range: K8sTimeRange): K8sDateRange {
  if (typeof range !== 'string') return range;
  const et = new Date();
  const st = new Date(et.getTime() - (RANGE_MINUTES[range] ?? 30) * 60000);
  return { st: fmt(st), et: fmt(et) };
}

export function parseK8sTimeBucket(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (typeof value !== 'string' || !value.trim()) return null;

  // Accepts yyyyMMdd (daily bucket), yyyyMMddHH (hourly bucket), yyyyMMddHHmm and yyyyMMddHHmmss.
  const compact = value.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?$/);
  if (compact) {
    const [, year, month, day, hour, minute, second] = compact;
    const h = Number(hour || 0);
    const m = Number(minute || 0);
    const s = Number(second || 0);
    const date = new Date(Number(year), Number(month) - 1, Number(day), h, m, s);
    if (
      date.getFullYear() !== Number(year) ||
      date.getMonth() !== Number(month) - 1 ||
      date.getDate() !== Number(day) ||
      date.getHours() !== h ||
      date.getMinutes() !== m ||
      date.getSeconds() !== s
    ) {
      return null;
    }
    return date;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function getK8sChartTickIndexes(length: number, maxTicks = 5): number[] {
  const count = Math.max(1, Math.floor(maxTicks));
  if (length <= 0) return [];
  if (length <= count) return Array.from({ length }, (_, index) => index);
  if (count === 1) return [Math.floor((length - 1) / 2)];
  return Array.from({ length: count }, (_, index) =>
    Math.round(index * (length - 1) / (count - 1))
  );
}

/** Show "-" for a missing value. */
export function dash(v: any, suffix = ''): string {
  return v === null || v === undefined || v === '' ? '-' : `${v}${suffix}`;
}

/** Number or 0, for fields the template formats with toFixed(). */
export function num(v: any): number {
  return typeof v === 'number' && isFinite(v) ? v : 0;
}

export interface K8sInventoryCluster {
  name: string;
  /** application_master id, set when the inventory was asked for specific applications. */
  appId?: number | null;
  meta: string;
  status: 'Issues' | 'Healthy';
  provider: string;
  applicationTechnology?: string | null;
  providerIcon: 'azure' | 'gcp' | 'aws' | 'generic';
  clusterIcon: 'aks' | 'gke' | 'eks' | 'cube';
  version: string | null;
  distribution?: string | null;
  namespaces: number;
  workloads: number;
  services: number;
  nodes: number;
  pods: number;
  alertsCount: number | null;
  alertsDetail: string;
  resourcePressure: { status: 'normal' | 'pressure'; text: string };
  telemetry: 'Reporting' | 'Stale' | 'No data';
  statusReasons?: string[];
  lastSeen?: string;
}

export interface K8sInventorySummary {
  alertingClusters?: number | null;
  criticalAlerts?: number | null;
  warningAlerts?: number | null;
  normalAlerts?: number | null;
  resourcePressureClusters?: number | null;
  cpuPressureCount?: number | null;
  memoryPressureCount?: number | null;
  diskPressureCount?: number | null;
  staleTelemetryClusters?: number | null;
}

export interface K8sClusterSummary {
  totalNodes: number;
  notReadyNodes?: number;
  totalPods: number;
  podsRunning: number;
  podsPending: number;
  podsFailed: number;
  namespaces: number;
  deployments: number;
  deploymentsHealthy: number;
  deploymentsUnhealthy: number;
  services: number;
  health: string;
}

export interface K8sWorkloadSummary {
  totalWorkloads: number;
  healthyWorkloads: number;
  healthyPct: number;
  workloadsWithIssues: number;
  issuesPct: number;
  updatingWorkloads: number;
  updatingPct: number;
  totalPods: number;
  podsRunning: number;
  podsPending: number;
  podsFailed: number;
  podsSucceeded: number;
  podsUnknown: number;
  byType: Record<string, number>;
  byStatus: Record<string, number>;
  byNamespace: { name: string; workloads: number }[];
}

export interface K8sPaginatedResponse<T> {
  rows: T[];
  page: number;
  size: number;
  totalRows: number;
  totalPages: number;
}

/**
 * Client for the Kubernetes service (k8s-latest): /api/k8s/{clusters,count,table,details,chart}.
 * Every call returns the inner `serviceResponse` (or null on error / non-success status).
 */
@Injectable({ providedIn: 'root' })
export class K8sApiService {
  private readonly base = 'http://localhost:12035/kubernetes/api';

  constructor(private http: HttpClient) {}

  private get<T = any>(path: string, params: Record<string, string | undefined | null>): Observable<T | null> {
    let p = new HttpParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') p = p.set(k, v);
    });
    return this.http.get<any>(`${this.base}/${path}`, { params: p }).pipe(
      map(res => (res && res.serviceStatus === 'Success' ? (res.serviceResponse as T) : null)),
      catchError(() => of(null))
    );
  }

  /** Cluster dropdown: { clusterName: [{nodeName, hostName}] } */
  clusters() {
    return this.get<Record<string, { nodeName: string; hostName: string }[]>>('clusters', {});
  }

  /** Cluster inventory used by the Kubernetes landing page. */
  inventoryClusters(appIds?: number[]) {
    // With appIds the backend returns exactly those applications, including the ones with no nodes.
    return this.get<{
      summary: K8sInventorySummary;
      clusters: K8sInventoryCluster[];
    }>('inventory/clusters', { appIds: appIds?.length ? appIds.join(',') : undefined });
  }

  /* ---------- counts ---------- */
  countCluster(cluster: string, range: K8sTimeRange) { return this.get<K8sClusterSummary>('count/cluster', { cluster, ...k8sRange(range) }); }
  countNodes(cluster: string, range: K8sTimeRange) { return this.get('count/nodes', { cluster, ...k8sRange(range) }); }
  countNode(node: string, range: K8sTimeRange) { return this.get('count/node', { node, ...k8sRange(range) }); }
  countNamespaces(cluster: string, range: K8sTimeRange) { return this.get('count/namespaces', { cluster, ...k8sRange(range) }); }
  countNamespace(cluster: string, namespace: string, range: K8sTimeRange) { return this.get('count/namespace', { cluster, namespace, ...k8sRange(range) }); }
  countWorkloads(cluster: string, range: K8sTimeRange, namespace?: string) { return this.get<K8sWorkloadSummary>('count/workloads', { cluster, namespace, ...k8sRange(range) }); }
  countWorkload(cluster: string, namespace: string, kind: string, name: string, range: K8sTimeRange) { return this.get('count/workload', { cluster, namespace, kind, name, ...k8sRange(range) }); }
  countPod(cluster: string, namespace: string, pod: string, range: K8sTimeRange) { return this.get('count/pod', { cluster, namespace, pod, ...k8sRange(range) }); }

  /* ---------- tables ---------- */
  /** One page of any /table list endpoint. page starts at 1. */
  tablePage<T = any>(path: string, params: Record<string, string | undefined>, range: K8sTimeRange, page: number, size: number) {
    return this.get<K8sPaginatedResponse<T>>(`table/${path}`, { ...params, ...k8sRange(range), page: String(page), size: String(size) });
  }

  tableNodes(cluster: string, range: K8sTimeRange) { return this.get<any[]>('table/nodes', { cluster, ...k8sRange(range) }); }
  tableNamespaces(cluster: string, range: K8sTimeRange) { return this.get<any[]>('table/namespaces', { cluster, ...k8sRange(range) }); }
  tableNamespacesPage(cluster: string, range: K8sTimeRange, page: number, size: number) {
    return this.get<K8sPaginatedResponse<any>>('table/namespaces', {
      cluster, page: String(page), size: String(size), ...k8sRange(range)
    });
  }
  tableTopWorkloads(cluster: string, range: K8sTimeRange) { return this.get<any>('table/topWorkloads', { cluster, ...k8sRange(range) }); }
  tableTopNamespaces(cluster: string, range: K8sTimeRange) { return this.get<any>('table/topNamespaces', { cluster, ...k8sRange(range) }); }
  tableClusterEvents(cluster: string, range: K8sTimeRange) { return this.get<any[]>('table/clusterEvents', { cluster, ...k8sRange(range) }); }
  tableNamespaceEvents(cluster: string, namespace: string, range: K8sTimeRange) { return this.get<any[]>('table/namespaceEvents', { cluster, namespace, ...k8sRange(range) }); }
  tableQuotas(cluster: string, namespace: string, range: K8sTimeRange) { return this.get<any[]>('table/quotas', { cluster, namespace, ...k8sRange(range) }); }
  tableWorkloads(cluster: string, range: K8sTimeRange, namespace?: string) { return this.get<any[]>('table/workloads', { cluster, namespace, ...k8sRange(range) }); }
  tableWorkloadsPage(cluster: string, range: K8sTimeRange, page: number, size: number, namespace?: string) {
    return this.get<K8sPaginatedResponse<any>>('table/workloads', {
      cluster, namespace, page: String(page), size: String(size), ...k8sRange(range)
    });
  }
  tableWorkloadPods(cluster: string, namespace: string, name: string, kind: string | undefined, range: K8sTimeRange) { return this.get<any[]>('table/workloadPods', { cluster, namespace, name, kind, ...k8sRange(range) }); }
  tableWorkloadServices(cluster: string, namespace: string, name: string, kind: string | undefined, range: K8sTimeRange) { return this.get<any[]>('table/workloadServices', { cluster, namespace, name, kind, ...k8sRange(range) }); }
  tableWorkloadEvents(cluster: string, namespace: string, name: string, kind: string | undefined, range: K8sTimeRange) { return this.get<any[]>('table/workloadEvents', { cluster, namespace, name, kind, ...k8sRange(range) }); }
  tableWorkloadLogs(cluster: string, namespace: string, name: string, kind: string | undefined, range: K8sTimeRange, size?: number) { return this.get<any[]>('table/workloadLogs', { cluster, namespace, name, kind, size: size?.toString(), ...k8sRange(range) }); }
  tableServices(cluster: string, namespace: string, range: K8sTimeRange) { return this.get<any[]>('table/services', { cluster, namespace, ...k8sRange(range) }); }
  tableServiceDetails(cluster: string, namespace: string, service: string, range: K8sTimeRange) { return this.get('table/serviceDetails', { cluster, namespace, service, ...k8sRange(range) }); }
  tableServiceEvents(cluster: string, namespace: string, service: string, range: K8sTimeRange) { return this.get<any[]>('table/serviceEvents', { cluster, namespace, service, ...k8sRange(range) }); }
  tableServiceLogs(cluster: string, namespace: string, service: string, range: K8sTimeRange, size?: number) { return this.get<any[]>('table/serviceLogs', { cluster, namespace, service, size: size?.toString(), ...k8sRange(range) }); }
  tablePvcs(cluster: string, namespace: string, range: K8sTimeRange) { return this.get<any[]>('table/pvcs', { cluster, namespace, ...k8sRange(range) }); }
  tableContainers(cluster: string, namespace: string, pod: string, range: K8sTimeRange) { return this.get<any[]>('table/containers', { cluster, namespace, pod, ...k8sRange(range) }); }
  tablePodVolumes(cluster: string, namespace: string, pod: string, range: K8sTimeRange) { return this.get<any[]>('table/podVolumes', { cluster, namespace, pod, ...k8sRange(range) }); }
  tableLogs(cluster: string, namespace: string, pod: string | undefined, range: K8sTimeRange, size?: number) { return this.get<any[]>('table/logs', { cluster, namespace, pod, size: size?.toString(), ...k8sRange(range) }); }
  tablePods(node: string, range: K8sTimeRange, namespace?: string) { return this.get<any[]>('table/pods', { node, namespace, ...k8sRange(range) }); }
  tableNodeEvents(node: string, range: K8sTimeRange) { return this.get<any[]>('table/nodeEvents', { node, ...k8sRange(range) }); }
  tableNodeConditions(node: string, range: K8sTimeRange) { return this.get<any[]>('table/nodeConditions', { node, ...k8sRange(range) }); }
  tablePodEvents(cluster: string, namespace: string, pod: string, range: K8sTimeRange) { return this.get<any[]>('table/podEvents', { cluster, namespace, pod, ...k8sRange(range) }); }

  /* ---------- details (page headers) ---------- */
  detailsNamespace(cluster: string, namespace: string, range: K8sTimeRange) { return this.get('details/namespace', { cluster, namespace, ...k8sRange(range) }); }
  detailsPod(cluster: string, namespace: string, pod: string, range: K8sTimeRange) { return this.get('details/pod', { cluster, namespace, pod, ...k8sRange(range) }); }
  detailsNode(node: string, range: K8sTimeRange) { return this.get('details/node', { node, ...k8sRange(range) }); }
  detailsWorkload(cluster: string, namespace: string, kind: string, name: string, range: K8sTimeRange) { return this.get('details/workload', { cluster, namespace, kind, name, ...k8sRange(range) }); }

  /* ---------- charts ---------- */
  chartCluster(cluster: string, range: K8sTimeRange, resolution?: string, aggregation?: string) { return this.get('chart/cluster', { cluster, resolution, aggregation, ...k8sRange(range) }); }
  chartApiServer(cluster: string, range: K8sTimeRange, resolution?: string, aggregation?: string) { return this.get('chart/apiserver', { cluster, resolution, aggregation, ...k8sRange(range) }); }
  chartNodes(cluster: string, range: K8sTimeRange, resolution?: string, aggregation?: string) { return this.get('chart/nodes', { cluster, resolution, aggregation, ...k8sRange(range) }); }
  chartNode(node: string, range: K8sTimeRange, resolution?: string, aggregation?: string) { return this.get('chart/node', { node, resolution, aggregation, ...k8sRange(range) }); }
  chartNamespace(cluster: string, namespace: string, range: K8sTimeRange, resolution?: string, aggregation?: string) { return this.get('chart/namespace', { cluster, namespace, resolution, aggregation, ...k8sRange(range) }); }
  chartWorkload(cluster: string, namespace: string, name: string, kind: string | undefined, range: K8sTimeRange, resolution?: string, aggregation?: string) { return this.get('chart/workload', { cluster, namespace, name, kind, resolution, aggregation, ...k8sRange(range) }); }
  chartPod(cluster: string, namespace: string, pod: string, range: K8sTimeRange, resolution?: string, aggregation?: string) { return this.get('chart/pod', { cluster, namespace, pod, resolution, aggregation, ...k8sRange(range) }); }
}