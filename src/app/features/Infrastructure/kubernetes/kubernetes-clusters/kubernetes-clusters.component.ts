import { Component, OnInit, OnDestroy, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { forkJoin, Subscription } from 'rxjs';
import { DateService } from '../../../../services/date.service';
import { KubernetesTabHeaderComponent } from '../kubernetes-tab-header/kubernetes-tab-header.component';
import { ExportService, ExportColumn } from '../../../../services/export.service';
import {
  getK8sChartTickIndexes,
  K8sApiService,
  K8sDateRange,
  K8sClusterSummary,
  K8sInventoryCluster,
  K8sWorkloadSummary,
  parseK8sTimeBucket
} from '../../../../services/k8s-api.service';

/* ---------- Interfaces ---------- */
interface Plot {
  l: number;
  r: number;
  t: number;
  b: number;
}

interface TrendChart {
  id: string;
  title: string;
  tipTitle: string;
  infoText: string;
  kind: 'cpu' | 'mem' | 'rst' | 'api';
  group: 'trend' | 'rst' | 'api';
  /** Unit shown in the hover card of API server charts. */
  unit?: string;
  color: string;
  vbW: number;
  vbH: number;
  plot: Plot;
  labelY: number;
  line: string;
  area: string;
  yTicks: { label: string; y: number }[];
  xTicks: { label: string; x: number }[];
  end: { x: number; y: number };
  values: number[];
  timeLabels: string[];
  yMax: number;
  /* hover state */
  hovered: boolean;
  hoverX: number;
  hoverY: number;
  hoverTime: string;
  hoverBig: string;
  hoverRows: { label: string; value: string }[];
  hoverNote: string;
  tooltipPct: number;
  flip: boolean;
}

interface TrendConfig {
  id: string;
  title: string;
  tipTitle: string;
  infoText: string;
  kind: 'cpu' | 'mem' | 'rst' | 'api';
  group: 'trend' | 'rst' | 'api';
  /** Unit shown in the hover card of API server charts. */
  unit?: string;
  color: string;
  values: number[];
  timeLabels?: string[];
  yMax: number;
  yStep: number;
  suffix: string;
  vbW: number;
  vbH: number;
  plot: Plot;
  labelY: number;
}

interface ConsumerRow {
  name: string;
  namespace: string;
  type: string;
  value: string;
  pct: number;
  bar: number;
  request: string;
  limit: string;
}

interface ConsumerPanel {
  title: string;
  infoText: string;
  kind: 'CPU' | 'Memory';
  unit: string;
  usageHeader: string;
  color: string;
  items: ConsumerRow[];
}

interface NamespaceRow {
  name: string;
  value: string | number;
  percent: number | null;
}

interface NamespaceRankingItem {
  name: string;
  value: number;
  pct: number | null;
}

interface NamespaceRankingBlock {
  total: number | null;
  rows: NamespaceRankingItem[];
}

interface NamespaceMeta {
  usageLabel: string;
  shareLabel: string;
  totalLabel: string;
  total: string;
  note: string;
}

interface NodeItem {
  name: string;
  status: string;
  pods: number | null;
  podsCapacity: number | null;
  cpu: number | null;
  memory: number | null;
}

export interface ClusterMetaInfo {
  name: string;
  provider: string;
  providerCode: 'azure' | 'aws' | 'gcp' | 'generic';
  type: string;
  version: string;
  status: 'Healthy' | 'Issues' | 'Unknown';
  badgeColor: string;
}

export interface ClusterEvent {
  time: string;
  type: 'Normal' | 'Warning' | 'Unknown';
  reason: string;
  object: string;
  namespace: string;
  message: string;
}

/* ---------- Chart helpers ---------- */
function buildPath(
  values: number[], x0: number, x1: number, y0: number, y1: number, min: number, max: number
): { line: string; area: string } {
  const n = values.length;
  if (!n) return { line: '', area: '' };
  const span = max - min || 1;
  const pts = values.map((v, i) => {
    const x = x0 + (i * (x1 - x0)) / Math.max(1, n - 1);
    const y = y1 - ((v - min) / span) * (y1 - y0);
    return `${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  const line = 'M' + pts.join(' L');
  const area = `${line} L${x1} ${y1} L${x0} ${y1} Z`;
  return { line, area };
}

function buildTrend(cfg: TrendConfig): TrendChart {
  const { plot, values, yMax, yStep, suffix } = cfg;
  const { line, area } = buildPath(values, plot.l, plot.r, plot.t, plot.b, 0, yMax);

  const yTicks: { label: string; y: number }[] = [];
  for (let i = 0; i <= Math.round(yMax / yStep); i++) {
    const t = Number((i * yStep).toFixed(3)); // avoids labels such as 0.30000000000000004
    yTicks.push({ label: `${t}${suffix}`, y: plot.b - (t / yMax) * (plot.b - plot.t) });
  }

  const timeLabels = cfg.timeLabels ?? [];
  const xTicks = getK8sChartTickIndexes(timeLabels.length, 4).map(index => ({
    label: timeLabels[index],
    x: plot.l + (index / Math.max(1, timeLabels.length - 1)) * (plot.r - plot.l)
  }));

  const last = values[values.length - 1] ?? 0;
  const end = {
    x: values.length === 1 ? plot.l : plot.r,
    y: plot.b - (last / Math.max(1, yMax)) * (plot.b - plot.t)
  };

  return {
    id: cfg.id,
    title: cfg.title,
    tipTitle: cfg.tipTitle,
    infoText: cfg.infoText,
    kind: cfg.kind,
    group: cfg.group,
    unit: cfg.unit,
    color: cfg.color,
    vbW: cfg.vbW,
    vbH: cfg.vbH,
    plot,
    labelY: cfg.labelY,
    line, area, yTicks, xTicks, end,
    values, timeLabels, yMax,
    hovered: false,
    hoverX: end.x,
    hoverY: end.y,
    hoverTime: timeLabels[timeLabels.length - 1] ?? '-',
    hoverBig: '',
    hoverRows: [],
    hoverNote: '',
    tooltipPct: 50,
    flip: false
  };
}

/** Four round steps that cover the largest value: 1, 2, 2.5 or 5 times a power of ten. */
function axisScale(max: number): { yMax: number; yStep: number } {
  if (max <= 0) return { yMax: 1, yStep: 0.25 };
  const power = 10 ** Math.floor(Math.log10(max / 4));
  const yStep = [1, 2, 2.5, 5, 10].map(m => m * power).find(step => step * 4 >= max) ?? 10 * power;
  return { yMax: yStep * 4, yStep };
}

@Component({
  selector: 'app-kubernetes-clusters',
  standalone: true,
  imports: [CommonModule, FormsModule, KubernetesTabHeaderComponent],
  templateUrl: './kubernetes-clusters.component.html',
  styleUrls: ['./kubernetes-clusters.component.css']
})
export class KubernetesClustersComponent implements OnInit, OnDestroy {
  selectedCluster = '';
  clusters: string[] = [];
  private clusterStructure: Record<string, { nodeName: string; hostName: string }[]> = {};
  loading = false;
  loadError = '';
  inventoryCluster: K8sInventoryCluster | null = null;
  clusterSummaryAvailable = false;
  clusterSummary: K8sClusterSummary = {
    totalNodes: 0,
    totalPods: 0,
    podsRunning: 0,
    podsPending: 0,
    podsFailed: 0,
    namespaces: 0,
    deployments: 0,
    deploymentsHealthy: 0,
    deploymentsUnhealthy: 0,
    services: 0,
    health: 'Unknown'
  };
  workloadSummary: K8sWorkloadSummary = {
    totalWorkloads: 0,
    healthyWorkloads: 0,
    healthyPct: 0,
    workloadsWithIssues: 0,
    issuesPct: 0,
    updatingWorkloads: 0,
    updatingPct: 0,
    totalPods: 0,
    podsRunning: 0,
    podsPending: 0,
    podsFailed: 0,
    podsSucceeded: 0,
    podsUnknown: 0,
    byType: {},
    byStatus: {},
    byNamespace: []
  };
  workloadSummaryAvailable = false;
  nodesAvailable = false;
  eventsUnavailable = false;
  private dateRange: K8sDateRange | null = null;
  private dateRangeSubscription = new Subscription();
  private apiServerSubscription = new Subscription();
  apiServerCharts: TrendChart[] = [];
  apiServerLoading = false;

  get nodeCount(): number | null {
    if (this.clusterSummaryAvailable) return this.clusterSummary.totalNodes;
    return this.nodesAvailable ? this.podsPerNode.length : null;
  }

  get podCount(): number | null {
    if (this.workloadSummaryAvailable) return this.workloadSummary.totalPods;
    return this.clusterSummaryAvailable ? this.clusterSummary.totalPods : null;
  }

  get runningPodCount(): number | null {
    if (this.workloadSummaryAvailable) return this.workloadSummary.podsRunning;
    return this.clusterSummaryAvailable ? this.clusterSummary.podsRunning : null;
  }

  get failedPodCount(): number | null {
    if (this.workloadSummaryAvailable) return this.workloadSummary.podsFailed;
    return this.clusterSummaryAvailable ? this.clusterSummary.podsFailed : null;
  }

  get notReadyNodeCount(): number | null {
    return this.clusterSummaryAvailable ? this.clusterSummary.notReadyNodes ?? null : null;
  }

  get readyNodeCount(): number | null {
    const notReady = this.notReadyNodeCount;
    return notReady === null ? null : this.clusterSummary.totalNodes - notReady;
  }

  get nodesReadyPct(): number | null {
    const ready = this.readyNodeCount;
    return ready === null || !this.clusterSummary.totalNodes ? null : Math.round(ready / this.clusterSummary.totalNodes * 100);
  }

  get deploymentsHealthyPct(): number | null {
    const { deployments, deploymentsHealthy } = this.clusterSummary;
    return this.clusterSummaryAvailable && deployments ? Math.round(deploymentsHealthy / deployments * 100) : null;
  }

  get namespaceCount(): number | null {
    return this.clusterSummaryAvailable ? this.clusterSummary.namespaces : null;
  }

  get serviceCount(): number | null {
    return this.clusterSummaryAvailable ? this.clusterSummary.services : null;
  }

  get currentClusterInfo(): ClusterMetaInfo {
    const status = this.inventoryCluster?.status
      ?? (this.clusterSummaryAvailable
        ? this.clusterSummary.health === 'Healthy'
          ? 'Healthy'
          : this.clusterSummary.health === 'Issues' ? 'Issues' : 'Unknown'
        : 'Unknown');
    return {
      name: this.selectedCluster,
      provider: this.inventoryCluster?.provider ?? '-',
      providerCode: this.inventoryCluster?.providerIcon ?? 'generic',
      type: this.inventoryCluster?.distribution ?? '-',
      version: this.inventoryCluster?.version ?? '-',
      status,
      badgeColor: '#326ce5'
    };
  }

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private exportService: ExportService,
    private api: K8sApiService,
    private dateService: DateService
  ) { }

  goToNodes(nodeName?: string): void {
    this.router.navigate(['/kubernetes-node'], {
      queryParams: { cluster: this.selectedCluster || null }
    });
  }

  goToNamespace(nsName: string): void {
    this.router.navigate(['/namespace-details'], {
      queryParams: {
        namespace: nsName,
        name: nsName,
        cluster: this.selectedCluster || null
      }
    });
  }

  goToWorkload(workload: Pick<ConsumerRow, 'name' | 'namespace' | 'type'>): void {
    this.router.navigate(['/workload-details'], {
      queryParams: {
        workload: workload.name,
        name: workload.name,
        type: workload.type,
        namespace: workload.namespace,
        cluster: this.selectedCluster || null
      }
    });
  }

  onClusterChange(cluster: string): void {
    if (!this.clusters.includes(cluster)) return;
    if (cluster !== this.selectedCluster) {
      this.selectedCluster = cluster;
      this.loadClusterSummary();
    }
    this.router.navigate([], {
      relativeTo: this.route,
      queryParamsHandling: 'merge',
      queryParams: { cluster: this.selectedCluster }
    });
  }

  ngOnInit(): void {
    this.dateRangeSubscription = this.dateService.date$.subscribe(dates => {
      if (!dates.startdateTime || !dates.enddateTime) return;
      const nextRange = { st: dates.startdateTime, et: dates.enddateTime };
      if (this.dateRange && this.dateRange.st === nextRange.st && this.dateRange.et === nextRange.et) return;
      this.dateRange = nextRange;
      if (this.selectedCluster) this.loadClusterSummary();
    });
    this.loading = true;
    this.api.clusters().subscribe(structure => {
      this.clusterStructure = structure ?? {};
      this.clusters = Object.keys(this.clusterStructure);
      this.route.queryParams.subscribe(params => {
        const requestedCluster = params['cluster'];
        const selectedCluster = this.clusters.includes(requestedCluster)
          ? requestedCluster
          : this.clusters[0] ?? '';
        const clusterChanged = selectedCluster !== this.selectedCluster;
        this.selectedCluster = selectedCluster;

        if (!this.selectedCluster) {
          this.loading = false;
          this.loadError = 'No Kubernetes clusters are available from the backend.';
          return;
        }

        if (requestedCluster !== this.selectedCluster) {
          this.router.navigate([], {
            relativeTo: this.route,
            queryParamsHandling: 'merge',
            queryParams: { cluster: this.selectedCluster }
          });
        }
        if (clusterChanged) this.loadClusterSummary();
      });
    });
  }

  ngOnDestroy(): void {
    this.dateRangeSubscription.unsubscribe();
    this.apiServerSubscription.unsubscribe();
  }

  /** Loaded on its own, so a slow API server query does not hold back the rest of the page. */
  private loadApiServer(range: K8sDateRange | string): void {
    this.apiServerSubscription.unsubscribe(); // drop the answer for an earlier cluster or time range
    this.apiServerLoading = true;
    this.updateApiServerCharts(null);
    this.apiServerSubscription = this.api.chartApiServer(this.selectedCluster, range).subscribe(data => {
      this.apiServerLoading = false;
      this.updateApiServerCharts(data);
    });
  }

  private updateApiServerCharts(response: unknown): void {
    const payload = (response as any)?.serviceResponse ?? response;
    const points: any[] = Array.isArray(payload?.series) ? payload.series : [];
    const makeChart = (
      id: string, title: string, infoText: string, field: string, unit: string, color: string, divisor = 1
    ): TrendChart => {
      const entries = points.flatMap(point => {
        const value = this.readNumber(point, [field]);
        if (value === null) return [];
        const date = parseK8sTimeBucket(point.time_bucket);
        return [{
          value: value / divisor,
          time: date ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '-'
        }];
      });
      const values = entries.map(entry => entry.value);
      const { yMax, yStep } = axisScale(Math.max(0, ...values));
      return buildTrend({
        id, title, tipTitle: title, infoText, kind: 'api', group: 'api', color, unit,
        values, timeLabels: entries.map(entry => entry.time), yMax, yStep, suffix: '',
        vbW: 600, vbH: 220, plot: this.bigPlot, labelY: 207
      });
    };

    this.apiServerCharts = [
      makeChart('g-api-req', 'API Server Requests (req/s)',
        'Requests per second handled by the Kubernetes API server.', 'requests_per_sec', 'req/s', '#6366f1'),
      makeChart('g-api-err', 'API Server Errors (%)',
        'Share of requests answered with 429 (throttled) or a 5xx error.', 'error_pct', '%', '#ef4444'),
      makeChart('g-api-lat', 'API Server Latency (ms)',
        'Average request duration. Watch and connect requests are left out.', 'latency_avg_ms', 'ms', '#f59e0b'),
      makeChart('g-api-mem', 'API Server Memory (GiB)',
        'Resident memory of the API server process.', 'memory_resident_bytes', 'GiB', '#0ea5e9', 1024 ** 3)
    ];
  }

  private loadClusterSummary(): void {
    this.loading = true;
    this.loadError = '';
    this.clusterSummary = {
      totalNodes: 0, totalPods: 0, podsRunning: 0, podsPending: 0, podsFailed: 0,
      namespaces: 0, deployments: 0, deploymentsHealthy: 0, deploymentsUnhealthy: 0,
      services: 0, health: 'Unknown'
    };
    this.clusterSummaryAvailable = false;
    this.inventoryCluster = null;
    this.workloadSummary = {
      totalWorkloads: 0, healthyWorkloads: 0, healthyPct: 0, workloadsWithIssues: 0,
      issuesPct: 0, updatingWorkloads: 0, updatingPct: 0, totalPods: 0, podsRunning: 0,
      podsPending: 0, podsFailed: 0, podsSucceeded: 0, podsUnknown: 0,
      byType: {}, byStatus: {}, byNamespace: []
    };
    this.consumers = [];
    this.podsPerNode = [];
    this.namespaceRankings = { pods: null, memory: null, restarts: null };
    this.namespaceRankingsAvailable = false;
    this.clusterEvents = [];
    this.workloadSummaryAvailable = false;
    this.nodesAvailable = false;
    this.eventsUnavailable = false;
    this.updateClusterCharts(null);
    const range = this.dateRange ?? 'Last 30 minutes';
    this.loadApiServer(range);
    forkJoin({
      inventory: this.api.inventoryClusters(),
      cluster: this.api.countCluster(this.selectedCluster, range),
      workloads: this.api.countWorkloads(this.selectedCluster, range),
      chart: this.api.chartCluster(this.selectedCluster, range),
      nodes: this.api.tableNodes(this.selectedCluster, range),
      workloadsTable: this.api.tableWorkloads(this.selectedCluster, range),
      topNamespaces: this.api.tableTopNamespaces(this.selectedCluster, range),
      events: this.api.tableClusterEvents(this.selectedCluster, range)
    }).subscribe(data => {
      this.loading = false;
      if (!data.cluster && !data.workloads) {
        this.loadError = `Could not load data for cluster "${this.selectedCluster}".`;
      }
      const clusterHosts = this.clusterStructure[this.selectedCluster]?.map(node => node.hostName) ?? [];
      this.inventoryCluster = data.inventory?.clusters?.find(cluster =>
        cluster.name === this.selectedCluster || clusterHosts.includes(cluster.name)
      ) ?? null;
      if (data.cluster) {
        this.clusterSummary = { ...this.clusterSummary, ...data.cluster };
        this.clusterSummaryAvailable = true;
      }
      if (data.workloads) {
        this.workloadSummaryAvailable = true;
        this.workloadSummary = {
          ...this.workloadSummary,
          ...data.workloads,
          byType: data.workloads.byType ?? {},
          byStatus: data.workloads.byStatus ?? {},
          byNamespace: Array.isArray(data.workloads.byNamespace) ? data.workloads.byNamespace : []
        };
      }
      this.clusterSummary = {
        ...this.clusterSummary,
        totalPods: data.workloads?.totalPods ?? this.clusterSummary.totalPods,
        podsRunning: data.workloads?.podsRunning ?? this.clusterSummary.podsRunning,
        podsPending: data.workloads?.podsPending ?? this.clusterSummary.podsPending,
        podsFailed: data.workloads?.podsFailed ?? this.clusterSummary.podsFailed,
        namespaces: this.clusterSummary.namespaces
      };
      this.updateClusterCharts(data.chart);
      this.updateConsumers(data.workloadsTable);
      this.namespaceRankings = this.parseNamespaceRankings(data.topNamespaces);
      this.namespaceRankingsAvailable = data.topNamespaces !== null && data.topNamespaces !== undefined;
      this.updateNodes(data.nodes);
      this.nodesAvailable = data.nodes !== null;
      this.clusterEvents = this.rowsFromResponse(data.events).map(row => this.mapEvent(row));
      this.eventsUnavailable = data.events === null;
      this.evPage = 1;
    });
  }

  /* ---------- Info tooltip placement (fixed, so it never gets clipped) ---------- */
  placeTip(ev: MouseEvent): void {
    const host = ev.currentTarget as HTMLElement;
    const tip = host.querySelector('.tile-tip') as HTMLElement | null;
    if (!tip) { return; }

    const r = host.getBoundingClientRect();
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const cx = r.left + r.width / 2;

    const left = Math.max(8, Math.min(window.innerWidth - w - 8, cx - 28));
    let top = r.top - h - 10;
    const below = top < 8;
    if (below) { top = r.bottom + 10; }

    tip.classList.toggle('below', below);
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
    tip.style.setProperty('--ax', `${cx - left}px`);
  }

  /* ---------- Row 1: CPU & Memory utilization ---------- */
  private readonly bigPlot: Plot = { l: 48, r: 592, t: 12, b: 184 };

  trendCharts: TrendChart[] = [
    buildTrend({
      id: 'g-cpu', title: 'CPU Utilization', tipTitle: 'CPU Utilization',
      infoText: 'Cluster-wide CPU usage as a percentage of total allocatable CPU.',
      kind: 'cpu', group: 'trend', color: '#3b82f6',
      values: [], timeLabels: [],
      yMax: 100, yStep: 25, suffix: '%',
      vbW: 600, vbH: 220, plot: this.bigPlot, labelY: 207
    }),
    buildTrend({
      id: 'g-mem', title: 'Memory Utilization', tipTitle: 'Memory Utilization',
      infoText: 'Cluster-wide memory usage as a percentage of total allocatable memory.',
      kind: 'mem', group: 'trend', color: '#22c55e',
      values: [], timeLabels: [],
      yMax: 100, yStep: 25, suffix: '%',
      vbW: 600, vbH: 220, plot: this.bigPlot, labelY: 207
    })
  ];

  get cpuMemCharts(): TrendChart[] {
    return this.trendCharts;
  }

  /* ---------- Row 2: Top consumers ---------- */
  private withBars(items: Omit<ConsumerRow, 'bar'>[]): ConsumerRow[] {
    const max = Math.max(0, ...items.map(i => parseFloat(i.value) || 0));
    return items.map(i => ({
      ...i,
      bar: max ? Math.round((parseFloat(i.value) / max) * 100) : 0
    }));
  }

  consumers: ConsumerPanel[] = [];

  private updateConsumers(response: unknown): void {
    const rows = this.rowsFromResponse(response);
    const cpuValues = rows.map(row => this.readNumber(row, ['cpuMillicores']))
      .filter(value => value !== null);
    const memoryValues = rows.map(row => this.readNumber(row, ['memoryBytes']))
      .filter(value => value !== null);
    const cpuTotal = cpuValues.reduce((sum, value) => sum + value, 0);
    const memoryTotal = memoryValues.reduce((sum, value) => sum + value, 0);

    const buildRows = (kind: 'cpu' | 'memory'): Omit<ConsumerRow, 'bar'>[] => {
      const fieldNames = kind === 'cpu'
        ? ['cpuMillicores']
        : ['memoryBytes'];
      const total = kind === 'cpu' ? cpuTotal : memoryTotal;
      return rows
        .map(row => {
          const rawValue = this.readNumber(row, fieldNames);
          if (rawValue === null) return null;
          const value = kind === 'cpu' ? rawValue / 1000 : rawValue / (1024 ** 3);
          const requestValue = this.readNumber(row, [
            kind === 'cpu' ? 'cpuRequestMillicores' : 'memoryRequestBytes'
          ]);
          const limitValue = this.readNumber(row, [
            kind === 'cpu' ? 'cpuLimitMillicores' : 'memoryLimitBytes'
          ]);
          const divisor = kind === 'cpu' ? 1000 : 1024 ** 3;
          const unit = kind === 'cpu' ? 'cores' : 'GiB';
          return {
            name: String(row.name ?? row.workloadName ?? row.workload ?? '-'),
            namespace: String(row.namespace ?? '-'),
            type: String(row.type ?? row.kind ?? row.workloadType ?? '-'),
            value: value.toFixed(2),
            pct: total ? Math.round((rawValue / total) * 100) : 0,
            request: requestValue === null ? '-' : `${(requestValue / divisor).toFixed(2)} ${unit}`,
            limit: limitValue === null ? '-' : `${(limitValue / divisor).toFixed(2)} ${unit}`
          };
        })
        .filter((row): row is Omit<ConsumerRow, 'bar'> => row !== null)
        .sort((a, b) => Number(b.value) - Number(a.value))
        .slice(0, 5);
    };

    const cpuRows = buildRows('cpu');
    const memoryRows = buildRows('memory');
    this.consumers = [
      {
        title: 'Top CPU Consumers', kind: 'CPU', unit: 'cores', usageHeader: 'CPU Usage (Cores)',
        color: '#2563eb', infoText: 'Workloads using the most CPU cores across the cluster.',
        items: this.withBars(cpuRows)
      },
      {
        title: 'Top Memory Consumers', kind: 'Memory', unit: 'GiB', usageHeader: 'Memory Usage (GiB)',
        color: '#22c55e', infoText: 'Workloads using the most memory across the cluster.',
        items: this.withBars(memoryRows)
      }
    ];
  }

  private updateClusterCharts(response: unknown): void {
    const payload = (response as any)?.serviceResponse ?? response;
    const points = Array.isArray(payload?.series) ? payload.series : [];
    const makeChart = (
      id: string,
      title: string,
      infoText: string,
      kind: TrendChart['kind'],
      group: TrendChart['group'],
      color: string,
      fieldNames: string[],
      plot: Plot,
      vbW: number,
      vbH: number,
      labelY: number
    ): TrendChart => {
      const entries = points.flatMap((point: any) => {
        const field = fieldNames.find(name => typeof point?.[name] === 'number' && Number.isFinite(point[name]));
        if (!field) return [];
        const date = parseK8sTimeBucket(point.time_bucket ?? point.timestamp);
        return [{
          value: point[field] as number,
          time: date ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '-'
        }];
      });
      const values = entries.map((entry: { value: number; time: string }) => entry.value);
      const timeLabels = entries.map((entry: { value: number; time: string }) => entry.time);
      const max = Math.max(0, ...values);
      const yStep = kind === 'rst' ? Math.max(1, Math.ceil(max / 4)) : 25;
      const yMax = Math.max(kind === 'rst' ? 1 : 100, Math.ceil(max / yStep) * yStep);
      return buildTrend({
        id, title, tipTitle: title, infoText, kind, group, color,
        values, timeLabels, yMax, yStep, suffix: kind === 'rst' ? '' : '%',
        vbW, vbH, plot, labelY
      });
    };

    this.trendCharts = [
      makeChart(
        'g-cpu', 'CPU Utilization',
        'Cluster-wide CPU usage as a percentage of total allocatable CPU.',
        'cpu', 'trend', '#3b82f6', ['cpu_pct_of_allocatable'],
        this.bigPlot, 600, 220, 207
      ),
      makeChart(
        'g-mem', 'Memory Utilization',
        'Cluster-wide memory usage as a percentage of total allocatable memory.',
        'mem', 'trend', '#22c55e', ['memory_pct_of_allocatable'],
        this.bigPlot, 600, 220, 207
      )
    ];
    this.restartsChart = makeChart(
      'g-rst', 'Pod Restarts Trend',
      'Number of pod or container restarts recorded over time.',
      'rst', 'rst', '#ef4444',
      ['pod_restarts', 'restart_count', 'restarts', 'container_restarts'],
      { l: 36, r: 412, t: 12, b: 168 }, 420, 200, 190
    );
  }

  private updateNodes(response: unknown): void {
    this.podsPerNode = this.rowsFromResponse(response).map(row => ({
      name: String(row.name ?? row.nodeName ?? '-'),
      status: String(row.condition ?? row.status ?? '-'),
      pods: this.readNumber(row, ['podsUsed']),
      podsCapacity: this.readNumber(row, ['podsTotal', 'podCapacity']),
      cpu: this.readNumber(row, ['cpuUsage']),
      memory: this.readNumber(row, ['memoryUsage'])
    }));
  }

  private rowsFromResponse(response: unknown): any[] {
    const payload = (response as any)?.serviceResponse ?? response;
    if (Array.isArray(payload)) return payload;
    for (const key of ['rows', 'data', 'nodes', 'workloads', 'events']) {
      if (Array.isArray(payload?.[key])) return payload[key];
    }
    return [];
  }

  private readNumber(row: any, fieldNames: string[]): number | null {
    for (const field of fieldNames) {
      const value = row?.[field];
      if (typeof value === 'number' && Number.isFinite(value)) return value;
    }
    return null;
  }

  private mapEvent(row: any): ClusterEvent {
    const rawTime = row.timestamp ?? row.time;
    const date = parseK8sTimeBucket(rawTime);
    const involvedObject = row.involvedObject;
    const object = typeof involvedObject === 'string'
      ? involvedObject
      : involvedObject
        ? `${involvedObject.kind ?? 'Object'}/${involvedObject.name ?? '-'}`
        : '-';
    return {
      time: date ? date.toLocaleString([], { hour12: false }) : String(rawTime ?? '-'),
      type: row.type === 'Warning' ? 'Warning' : row.type === 'Normal' ? 'Normal' : 'Unknown',
      reason: String(row.reason ?? '-'),
      object: String(row.object ?? object),
      namespace: String(row.namespace ?? '-'),
      message: String(row.message ?? '-')
    };
  }

  /* ---------- Row 3: Top namespaces ---------- */
  nsTabs = ['Workloads', 'Pods', 'Memory', 'Restarts'];
  activeNsTab = 'Workloads';
  namespaceRankings: Record<'pods' | 'memory' | 'restarts', NamespaceRankingBlock | null> = {
    pods: null,
    memory: null,
    restarts: null
  };
  namespaceRankingsAvailable = false;

  get nsRows(): NamespaceRow[] {
    if (this.activeNsTab === 'Workloads') {
      const total = this.workloadSummary.totalWorkloads;
      return this.workloadSummary.byNamespace.slice(0, 5).map(namespace => ({
        name: namespace.name,
        value: namespace.workloads,
        percent: total > 0 ? Math.round((namespace.workloads / total) * 100) : null
      }));
    }

    const metric = this.activeNsTab.toLowerCase() as 'pods' | 'memory' | 'restarts';
    const block = this.namespaceRankings[metric];
    return block?.rows.slice(0, 5).map(row => ({
      name: row.name,
      value: metric === 'memory' ? this.formatMemoryGiB(row.value) : row.value,
      percent: row.pct
    })) ?? [];
  }

  get nsMeta(): NamespaceMeta {
    if (this.activeNsTab !== 'Workloads') {
      const metric = this.activeNsTab.toLowerCase() as 'pods' | 'memory' | 'restarts';
      const labels = {
        pods: { usage: 'Pods', share: 'Share of pods', total: 'Total pods in cluster', note: 'Namespace pod counts from the cluster.' },
        memory: { usage: 'Memory (GiB)', share: 'Share of cluster memory', total: 'Total cluster memory', note: 'Memory usage by namespace, shown in GiB.' },
        restarts: { usage: 'Restarts', share: 'Share of restarts', total: 'Total restarts in cluster', note: 'Container restarts grouped by namespace.' }
      }[metric];
      const total = this.namespaceRankings[metric]?.total ?? null;
      return {
        usageLabel: labels.usage,
        shareLabel: labels.share,
        totalLabel: labels.total,
        total: total === null ? '-' : metric === 'memory' ? this.formatMemoryGiB(total) : String(total),
        note: labels.note
      };
    }

    return {
      usageLabel: 'Workloads',
      shareLabel: 'Share of workloads',
      totalLabel: 'Total workloads in cluster',
      total: this.workloadSummaryAvailable ? String(this.workloadSummary.totalWorkloads) : '-',
      note: 'Namespace workload counts are from the cluster workload summary.'
    };
  }

  get namespaceDataAvailable(): boolean {
    return this.activeNsTab === 'Workloads' ? this.workloadSummaryAvailable : this.namespaceRankingsAvailable;
  }

  private parseNamespaceRankings(response: unknown): Record<'pods' | 'memory' | 'restarts', NamespaceRankingBlock | null> {
    const payload = (response as any)?.serviceResponse ?? response;
    return {
      pods: this.parseNamespaceRankingBlock(payload?.pods),
      memory: this.parseNamespaceRankingBlock(payload?.memory),
      restarts: this.parseNamespaceRankingBlock(payload?.restarts)
    };
  }

  private parseNamespaceRankingBlock(value: unknown): NamespaceRankingBlock | null {
    if (typeof value !== 'object' || value === null || !Array.isArray((value as any).rows)) return null;
    const block = value as { total?: unknown; rows: unknown[] };
    const rows = block.rows.flatMap((entry): NamespaceRankingItem[] => {
      if (typeof entry !== 'object' || entry === null) return [];
      const row = entry as { name?: unknown; value?: unknown; pct?: unknown };
      if (typeof row.value !== 'number' || !Number.isFinite(row.value)) return [];
      return [{
        name: String(row.name ?? '-'),
        value: row.value,
        pct: typeof row.pct === 'number' && Number.isFinite(row.pct) ? row.pct : null
      }];
    });
    return {
      total: typeof block.total === 'number' && Number.isFinite(block.total) ? block.total : null,
      rows
    };
  }

  private formatMemoryGiB(bytes: number): string {
    return `${(bytes / (1024 ** 3)).toFixed(2)} GiB`;
  }

  /* ---------- Row 3: Nodes ---------- */
  podsPerNode: NodeItem[] = [];

  podPct(node: NodeItem): number | null {
    if (node.pods === null || node.podsCapacity === null || node.podsCapacity <= 0) return null;
    return Math.min(100, Math.round((node.pods / node.podsCapacity) * 100));
  }

  /* ---------- Row 3: Pod restarts trend ---------- */
  restartsChart: TrendChart = buildTrend({
    id: 'g-rst', title: 'Pod Restarts Trend', tipTitle: 'Pod Restarts',
    infoText: 'Number of pod / container restarts recorded over time.',
    kind: 'rst', group: 'rst', color: '#ef4444',
    values: [], timeLabels: [],
    yMax: 30, yStep: 10, suffix: '',
    vbW: 420, vbH: 200, plot: { l: 36, r: 412, t: 12, b: 168 }, labelY: 190
  });

  /* ---------- Interactive hover & synchronized crosshair ---------- */
  private get allCharts(): TrendChart[] {
    return [...this.trendCharts, ...this.apiServerCharts, this.restartsChart];
  }

  private applyHover(c: TrendChart, pct: number, time: string): void {
    const n = c.values.length;
    if (!n) {
      c.hovered = false;
      return;
    }
    const f = pct * (n - 1);
    const lo = Math.floor(f);
    const hi = Math.min(n - 1, Math.ceil(f));
    const frac = f - lo;
    const val = c.values[lo] * (1 - frac) + c.values[hi] * frac;

    c.hovered = true;
    c.hoverX = Number((c.plot.l + pct * (c.plot.r - c.plot.l)).toFixed(1));
    c.hoverY = Number((c.plot.b - (val / c.yMax) * (c.plot.b - c.plot.t)).toFixed(1));
    c.hoverTime = time;
    c.tooltipPct = Number(((c.hoverX / c.vbW) * 100).toFixed(1));
    c.flip = pct > 0.5;

    if (c.kind === 'cpu') {
      c.hoverBig = `${val.toFixed(1)}%`;
      c.hoverRows = [{ label: 'Scope', value: 'Cluster-wide' }];
      c.hoverNote = 'Percent of cluster allocatable CPU reported by the API.';
    } else if (c.kind === 'mem') {
      c.hoverBig = `${val.toFixed(1)}%`;
      c.hoverRows = [{ label: 'Scope', value: 'Cluster-wide' }];
      c.hoverNote = 'Percent of cluster allocatable memory reported by the API.';
    } else if (c.kind === 'api') {
      c.hoverBig = `${val.toFixed(2)} ${c.unit}`;
      c.hoverRows = [{ label: 'Scope', value: 'API server' }];
      c.hoverNote = c.infoText;
    } else {
      const restarts = Math.round(val);
      c.hoverBig = '';
      c.hoverRows = [{ label: 'Restarts', value: `${restarts}` }];
      c.hoverNote = 'Shows the number of pod/container restarts recorded in this time interval.';
    }
  }

  onChartMouseMove(event: MouseEvent, chart: TrendChart): void {
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    const svgX = ((event.clientX - rect.left) / rect.width) * chart.vbW;
    const x = Math.max(chart.plot.l, Math.min(chart.plot.r, svgX));
    const pct = (x - chart.plot.l) / (chart.plot.r - chart.plot.l);

    // CPU & Memory share one crosshair; restarts chart is independent
    this.allCharts
      .filter(c => c.group === chart.group)
      .forEach(c => {
        const index = Math.round(pct * (c.timeLabels.length - 1));
        this.applyHover(c, pct, c.timeLabels[index] ?? '-');
      });
  }

  onChartMouseLeave(chart: TrendChart): void {
    this.allCharts
      .filter(c => c.group === chart.group)
      .forEach(c => (c.hovered = false));
  }

  /* ---------- Row 4: Cluster Events ---------- */
  clusterEvents: ClusterEvent[] = [];

  get events(): ClusterEvent[] {
    return this.clusterEvents;
  }

  evSearch = '';
  evTypeFilter = 'All';
  evItemsPerPage = 10;
  evPage = 1;
  exportMenuOpen = false;

  get filteredEvents(): ClusterEvent[] {
    const q = this.evSearch.trim().toLowerCase();
    const type = this.evTypeFilter;
    return this.events.filter(e => {
      if (type !== 'All' && e.type !== type) return false;
      if (!q) return true;
      return (
        e.time.toLowerCase().includes(q) ||
        e.type.toLowerCase().includes(q) ||
        e.reason.toLowerCase().includes(q) ||
        e.object.toLowerCase().includes(q) ||
        e.namespace.toLowerCase().includes(q) ||
        e.message.toLowerCase().includes(q)
      );
    });
  }

  get evTotalPages(): number {
    return Math.max(1, Math.ceil(this.filteredEvents.length / (this.evItemsPerPage || 10)));
  }

  get pagedEvents(): ClusterEvent[] {
    const pageSize = this.evItemsPerPage && this.evItemsPerPage > 0 ? this.evItemsPerPage : 10;
    const start = (this.evPage - 1) * pageSize;
    return this.filteredEvents.slice(start, start + pageSize);
  }

  get evStartIndex(): number {
    const pageSize = this.evItemsPerPage && this.evItemsPerPage > 0 ? this.evItemsPerPage : 10;
    return this.filteredEvents.length === 0 ? 0 : (this.evPage - 1) * pageSize + 1;
  }

  get evEndIndex(): number {
    const pageSize = this.evItemsPerPage && this.evItemsPerPage > 0 ? this.evItemsPerPage : 10;
    return Math.min(this.evPage * pageSize, this.filteredEvents.length);
  }

  onEvItemsPerPageChange(): void {
    if (this.evItemsPerPage === null || this.evItemsPerPage === undefined || this.evItemsPerPage < 1) {
      this.evItemsPerPage = 10;
    }
    this.evPage = 1;
  }

  previousEvPage(): void {
    if (this.evPage > 1) {
      this.evPage--;
    }
  }

  nextEvPage(): void {
    if (this.evPage < this.evTotalPages) {
      this.evPage++;
    }
  }

  goToEvPage(p: any): void {
    if (p !== '...') {
      this.evPage = p;
    }
  }

  get evTotalPagesArray(): (number | string)[] {
    const visiblePages = 3;
    let pages: (number | string)[] = [];
    if (this.evTotalPages <= visiblePages + 2) {
      pages = Array.from({ length: this.evTotalPages }, (_, i) => i + 1);
    } else {
      if (this.evPage <= visiblePages) {
        pages = [...Array.from({ length: visiblePages }, (_, i) => i + 1), '...', this.evTotalPages];
      } else if (this.evPage >= this.evTotalPages - visiblePages + 1) {
        pages = [1, '...', ...Array.from({ length: visiblePages }, (_, i) => this.evTotalPages - visiblePages + i + 1)];
      } else {
        pages = [1, '...', this.evPage - 1, this.evPage, this.evPage + 1, '...', this.evTotalPages];
      }
    }
    return pages;
  }

  toggleExportMenu(): void {
    this.exportMenuOpen = !this.exportMenuOpen;
  }

  exportEvents(format: 'xlsx' | 'csv'): void {
    this.exportMenuOpen = false;
    const data = this.filteredEvents;
    const columns: ExportColumn<ClusterEvent>[] = [
      { header: 'Timestamp', field: 'time' },
      { header: 'Type', field: 'type' },
      { header: 'Reason', field: 'reason' },
      { header: 'Involved Object', field: 'object' },
      { header: 'Namespace', field: 'namespace' },
      { header: 'Message', field: 'message' }
    ];
    const filename = `Cluster_Events_${this.selectedCluster || 'cluster'}`;
    if (format === 'xlsx') {
      this.exportService.exportToExcel(data, columns, filename);
    } else {
      this.exportService.exportToCsv(data, columns, filename);
    }
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    if (this.exportMenuOpen && !target.closest('.k8s-export-wrap')) {
      this.exportMenuOpen = false;
    }
  }
}