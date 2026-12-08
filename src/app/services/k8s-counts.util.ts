/**
 * One definition per number, shared by every Kubernetes page, so cards, charts and tables agree:
 * namespaces / workloads / nodes are counted from the rows the tables show, pods come from count/workloads.
 */
import { asRows, numberOf, Rec, round } from './k8s-data.util';

export type WorkloadStatus = 'Healthy' | 'Degraded' | 'Updating' | 'Completed';

export function workloadStatus(row: Rec): WorkloadStatus {
  if (row['updating']) return 'Updating';
  const status = String(row['status'] ?? '');
  if (['Running', 'Healthy', 'Ready', 'Active'].includes(status)) return 'Healthy';
  return ['Scaled to 0', 'Completed', 'Succeeded'].includes(status) ? 'Completed' : 'Degraded';
}

export const percentOf = (part: number, total: number) => (total > 0 ? round(part / total * 100, 1) : 0);

/** Workload counts from the table rows, or null when there are no rows (keep the count API's values then). */
export function summarizeWorkloads(response: unknown) {
  const rows = asRows(response);
  if (!rows.length) return null;
  const byStatus: Record<string, number> = {};
  const byType: Record<string, number> = {};
  const namespaces = new Map<string, number>();
  rows.forEach(row => {
    const status = workloadStatus(row);
    byStatus[status] = (byStatus[status] ?? 0) + 1;
    const type = String(row['type'] ?? '-');
    byType[type] = (byType[type] ?? 0) + 1;
    const namespace = String(row['namespace'] ?? '-');
    namespaces.set(namespace, (namespaces.get(namespace) ?? 0) + 1);
  });
  const healthy = byStatus['Healthy'] ?? 0;
  const issues = byStatus['Degraded'] ?? 0;
  const updating = byStatus['Updating'] ?? 0;
  return {
    totalWorkloads: rows.length,
    healthyWorkloads: healthy,
    healthyPct: percentOf(healthy, rows.length),
    workloadsWithIssues: issues,
    issuesPct: percentOf(issues, rows.length),
    updatingWorkloads: updating,
    updatingPct: percentOf(updating, rows.length),
    byStatus,
    byType,
    byNamespace: [...namespaces]
      .map(([name, workloads]) => ({ name, workloads }))
      .sort((a, b) => b.workloads - a.workloads || a.name.localeCompare(b.name)),
  };
}

/** Number of rows in a table response, else the fallback from a count API. */
export function rowCount<T>(response: unknown, fallback: T): number | T {
  return Array.isArray(response) && response.length ? response.length : fallback;
}

/** Pod totals from count/workloads, falling back field by field to the page's own count response. */
export function podCounts(workloadCount: unknown, fallback: unknown) {
  const read = (key: string) =>
    numberOf((workloadCount as Rec | null)?.[key]) ?? numberOf((fallback as Rec | null)?.[key]) ?? 0;
  const total = read('totalPods');
  const running = read('podsRunning');
  const pending = read('podsPending');
  const failed = read('podsFailed');
  return { total, running, pending, failed, other: Math.max(0, total - running - pending - failed) };
}
