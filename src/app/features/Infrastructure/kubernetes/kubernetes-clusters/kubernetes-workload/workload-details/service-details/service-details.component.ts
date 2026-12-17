import { Component, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { forkJoin, of, Subscription } from 'rxjs';
import { DateService } from '../../../../../../../services/date.service';
import { K8sApiService, K8sDateRange, K8sTimeRange } from '../../../../../../../services/k8s-api.service';
import { buildK8sGrid, K8sChartCard, k8sNumber, makeK8sCard } from '../../../../utils/k8s-chart.util';
import {
  asRecord, asRows, formatDateTime, numberOf, pick, pickNumber, Rec, round, textOf, toMbps,
} from '../../../../utils/k8s-data.util';
import { K8sTimeChartComponent } from '../../../../kubernetes-time-chart/k8s-time-chart.component';

interface StatCard {
  icon: string;
  tone: string;
  title: string;
  value: string;
  sub: string;
  danger?: boolean;
}

interface EndpointRow {
  ip: string;
  port: string;
  ready: boolean;
  node: string;
  pod: string;
}

interface PodRow {
  name: string;
  namespace: string;
  status: string;
  age: string;
  node: string;
  ip: string;
  ready: string;
}

interface RelatedServiceRow {
  name: string;
  type: string;
  clusterIp: string;
  externalIp: string;
  ports: string;
}

interface LogRow {
  timestamp: string;
  message: string;
  pod: string;
  container: string;
  namespace: string;
  open: boolean;
}

/** Page numbers to show, with '...' for the skipped ones. */
function pageNumbers(current: number, total: number): (number | string)[] {
  const range = (from: number, length: number) => Array.from({ length }, (_, i) => from + i);
  if (total <= 5) return range(1, total);
  if (current <= 3) return [...range(1, 3), '...', total];
  if (current >= total - 2) return [1, '...', ...range(total - 2, 3)];
  return [1, '...', current - 1, current, current + 1, '...', total];
}

/** Search and paging for a table whose rows are all in memory. */
class ClientTable<T extends object> {
  rows: T[] = [];
  search = '';
  page = 1;
  size = 10;

  get filtered(): T[] {
    const q = this.search.trim().toLowerCase();
    return q ? this.rows.filter(row => Object.values(row).some(v => String(v).toLowerCase().includes(q))) : this.rows;
  }
  get total(): number { return this.filtered.length; }
  get totalPages(): number { return Math.max(1, Math.ceil(this.total / this.size)); }
  get paged(): T[] { return this.filtered.slice((this.page - 1) * this.size, this.page * this.size); }

  set(rows: T[]): void { this.rows = rows; this.page = 1; }
  setSize(size: number): void { this.size = size > 0 ? size : 10; this.page = 1; }
}

/** Logs of every served pod, filtered by pod / container / text and paged in memory. */
class LogsTable extends ClientTable<LogRow> {
  podFilter = 'All';
  containerFilter = 'All';

  override get filtered(): LogRow[] {
    const q = this.search.trim().toLowerCase();
    return this.rows.filter(l =>
      (this.podFilter === 'All' || l.pod === this.podFilter) &&
      (this.containerFilter === 'All' || l.container === this.containerFilter) &&
      (!q || [l.timestamp, l.message, l.pod, l.container, l.namespace].some(v => v.toLowerCase().includes(q))));
  }

  get podOptions(): string[] { return this.options(this.rows.map(l => l.pod), this.podFilter); }
  get containerOptions(): string[] { return this.options(this.rows.map(l => l.container), this.containerFilter); }

  reset(): void {
    this.rows = [];
    this.search = '';
    this.podFilter = this.containerFilter = 'All';
    this.page = 1;
  }

  private options(values: string[], selected: string): string[] {
    return [...new Set(['All', ...values.filter(Boolean).sort(), selected])];
  }
}

/** Newest log lines requested for the whole service (the backend allows at most 1000). */
export const SERVICE_LOG_LIMIT = 1000;

/** Most served pods whose traffic is summed for the network chart. */
const MAX_TRAFFIC_PODS = 10;
const RX_KEY = 'network_rx_bytes_per_sec';
const TX_KEY = 'network_tx_bytes_per_sec';

@Component({
  selector: 'app-service-details',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, K8sTimeChartComponent],
  templateUrl: './service-details.component.html',
  styleUrls: ['./service-details.component.css']
})
export class ServiceDetailsComponent implements OnInit, OnDestroy {
  breadcrumbs: string[] = [];
  cluster = '';
  namespace = '';
  serviceName = '';
  timeRange = 'Last 30 minutes';

  status = '-';
  type = '-';
  clusterIp = '-';
  externalIp = '-';
  created = '-';
  age = '-';
  labels = '-';

  loading = false;
  unavailableSections: string[] = [];

  statCards: StatCard[] = [];
  networkChart: K8sChartCard = makeK8sCard(null, { title: 'Network traffic of served pods', color: '#4a8df6' }, []);

  readonly endpoints = new ClientTable<EndpointRow>();
  readonly servedPods = new ClientTable<PodRow>();
  readonly relatedServices = new ClientTable<RelatedServiceRow>();

  readonly logs = new LogsTable();
  logsLoading = false;
  logsError = false;
  readonly logLimit = SERVICE_LOG_LIMIT;

  private dateRange: K8sDateRange | null = null;
  private get requestRange(): K8sTimeRange { return this.dateRange ?? this.timeRange; }
  private loadId = 0;
  private subscriptions = new Subscription();
  private logsSubscription?: Subscription;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private api: K8sApiService,
    private dateService: DateService
  ) { }

  ngOnInit(): void {
    this.subscriptions.add(this.dateService.date$.subscribe(dates => {
      if (!dates.startdateTime || !dates.enddateTime) return;
      const next = { st: dates.startdateTime, et: dates.enddateTime };
      if (this.dateRange?.st === next.st && this.dateRange?.et === next.et) return;
      this.dateRange = next;
      if (this.serviceName) this.load();   // before the route params arrive there is nothing to load
    }));
    this.subscriptions.add(this.route.queryParamMap.subscribe(params => {
      this.serviceName = params.get('service') || params.get('name') || '';
      this.namespace = params.get('namespace') || '';
      this.cluster = params.get('cluster') || '';
      this.breadcrumbs = ['Kubernetes', this.cluster, 'Namespaces', this.namespace, 'Kubernetes services'];
      this.load();
    }));
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
    this.logsSubscription?.unsubscribe();
  }

  load(): void {
    const id = ++this.loadId;
    this.apply(null, null);
    this.logsSubscription?.unsubscribe();
    this.logs.reset();
    this.logsLoading = this.logsError = false;
    this.unavailableSections = [];

    const { cluster, namespace, serviceName } = this;
    if (!cluster || !namespace || !serviceName) {
      this.unavailableSections = ['service (cluster, namespace and service name are required)'];
      return;
    }
    const range = this.requestRange;
    this.loading = true;
    this.loadLogs();
    forkJoin({
      details: this.api.tableServiceDetails(cluster, namespace, serviceName, range),
      services: this.api.tableServices(cluster, namespace, range),   // only for "Other services in this namespace"
    }).subscribe(({ details, services }) => {
      if (id !== this.loadId) return;
      this.loading = false;
      this.apply(details, services);
      this.unavailableSections = Object.entries({ details, services }).filter(([, v]) => v === null).map(([k]) => k);
      this.loadTraffic(id, range);
    });
  }

  /** The backend has no per-service traffic, so the samples of the served pods are added up. */
  private loadTraffic(id: number, range: K8sTimeRange): void {
    const pods = this.servedPods.rows.map(p => p.name).filter(n => n !== '-').slice(0, MAX_TRAFFIC_PODS);
    if (!pods.length) return;
    forkJoin(pods.map(pod => this.api.chartPod(this.cluster, this.namespace, pod, range))).subscribe(charts => {
      if (id === this.loadId) this.buildTraffic(charts);
    });
  }

  private apply(details: unknown, services: unknown): void {
    const detail = asRecord(details);
    const info: Rec = { ...asRecord(detail['service']), ...detail };

    this.status = textOf(pick(info, 'status'));
    this.type = textOf(pick(info, 'type'));
    this.clusterIp = textOf(pick(info, 'clusterIp', 'clusterIP'));
    this.externalIp = textOf(pick(info, 'externalIp', 'externalIP'));
    this.created = formatDateTime(pick(info, 'created', 'creationTimestamp'));
    this.age = textOf(info['age']);
    this.labels = textOf(info['labels']);

    this.endpoints.set(asRows(info['endpoints']).map(r => ({
      ip: textOf(pick(r, 'ip', 'address')),
      port: textOf(pick(r, 'port', 'ports')),
      ready: r['ready'] === true || r['ready'] === 'True',
      node: textOf(pick(r, 'node', 'nodeName')),
      pod: textOf(pick(r, 'pod', 'podName')),
    })));

    this.servedPods.set(asRows(info['pods']).map(r => ({
      name: textOf(pick(r, 'name', 'pod', 'podName')),
      namespace: textOf(r['namespace'] ?? this.namespace),
      status: textOf(pick(r, 'status', 'phase')),
      age: textOf(r['age']),
      node: textOf(pick(r, 'node', 'nodeName')),
      ip: textOf(pick(r, 'ip', 'podIp')),
      ready: textOf(r['ready']),
    })));

    this.relatedServices.set(asRows(services)
      .filter(r => pick(r, 'name', 'service') !== this.serviceName)
      .map(r => ({
        name: textOf(pick(r, 'name', 'service')),
        type: textOf(r['type']),
        clusterIp: textOf(pick(r, 'clusterIp', 'clusterIP')),
        externalIp: textOf(pick(r, 'externalIp', 'externalIP')),
        ports: textOf(r['ports']),
      })));

    const errors = pickNumber(detail, 'errors', 'errorCount');
    const ready = this.endpoints.rows.filter(e => e.ready).length;
    this.statCards = [
      { icon: 'endpoints', tone: 'tone-green', title: 'Endpoints', sub: 'Ready',
        value: this.endpoints.rows.length ? `${ready} / ${this.endpoints.rows.length}` : '-' },
      { icon: 'pods', tone: 'tone-blue', title: 'Served pods', sub: 'Behind this service',
        value: this.servedPods.rows.length ? String(this.servedPods.rows.length) : '-' },
      { icon: 'arrow-down', tone: 'tone-blue', title: 'Traffic (in)', sub: 'Latest sample', value: '-' },
      { icon: 'arrow-up', tone: 'tone-purple', title: 'Traffic (out)', sub: 'Latest sample', value: '-' },
      { icon: 'alert', tone: errors ? 'tone-blue' : 'tone-green', title: 'Errors', danger: !!errors,
        value: errors === null ? '-' : String(errors), sub: errors === null ? 'Not reported' : this.timeRange },
    ];
    this.buildTraffic([]);
  }

  private buildTraffic(podCharts: unknown[]): void {
    const totals = new Map<string, Rec>();
    podCharts.flatMap(chart => asRows(asRecord(chart)['series'])).forEach(point => {
      const bucket = String(point['time_bucket'] ?? point['timestamp'] ?? '');
      if (!bucket) return;
      const row = totals.get(bucket) ?? { time_bucket: bucket };
      [RX_KEY, TX_KEY].forEach(key => {
        const value = numberOf(point[key]);
        if (value !== null) row[key] = (numberOf(row[key]) ?? 0) + value;
      });
      totals.set(bucket, row);
    });

    // Full bucket grid for the window: missing buckets stay as null (a gap).
    const grid = buildK8sGrid({ series: [...totals.values()] }, this.requestRange);
    const bits = (row: Rec, key: string) => { const v = k8sNumber(row, key); return v === null ? null : v * 8; };

    // bps / Kbps / Mbps from the data, so small traffic does not round down to 0
    const peak = Math.max(0, ...grid.rows
      .flatMap(row => row ? [bits(row, RX_KEY), bits(row, TX_KEY)] : [])
      .filter((v): v is number => v !== null));
    const [divisor, unit] = peak >= 1e6 ? [1e6, 'Mbps'] as const : peak >= 1e3 ? [1e3, 'Kbps'] as const : [1, 'bps'] as const;
    const scaled = (key: string) => (row: Rec): number | null => {
      const v = bits(row, key);
      return v === null ? null : Number((v / divisor).toFixed(3));
    };

    this.networkChart = makeK8sCard(grid, { title: `Network traffic of served pods (${unit})`, color: '#4a8df6', unit: ` ${unit}` }, [
      { name: 'Incoming', color: '#ffa64d', area: true, value: scaled(RX_KEY) },
      { name: 'Outgoing', color: '#4a8df6', area: true, value: scaled(TX_KEY) },
    ]);

    const latestMbps = (key: string): string => {
      for (let i = grid.rows.length - 1; i >= 0; i--) {
        const row = grid.rows[i];
        const value = row ? k8sNumber(row, key) : null;
        if (value !== null) return `${round(toMbps(value))} Mbps`;
      }
      return '-';
    };
    this.statCards = this.statCards.map(card =>
      card.icon === 'arrow-down' ? { ...card, value: latestMbps(RX_KEY) }
        : card.icon === 'arrow-up' ? { ...card, value: latestMbps(TX_KEY) } : card);
  }

  /* ---------- logs: all served pods by default, filtered and paged in memory ---------- */
  loadLogs(): void {
    this.logsSubscription?.unsubscribe();
    this.logsLoading = true;
    this.logsError = false;
    this.logsSubscription = this.api.tableServiceLogs(
      this.cluster, this.namespace, this.serviceName, this.requestRange, SERVICE_LOG_LIMIT
    ).subscribe(result => {
      this.logsLoading = false;
      this.logsError = !Array.isArray(result);
      this.logs.set((Array.isArray(result) ? result : []).map(r => ({
        timestamp: formatDateTime(r['timestamp']),
        message: textOf(r['message']),
        pod: String(r['pod'] || ''),
        container: String(r['container'] || ''),
        namespace: String(r['namespace'] || this.namespace),
        open: false,
      })));
    });
  }

  /* ---------- navigation ---------- */
  goBack(): void {
    window.history.back();
  }

  onNamespaceClick(namespace: string): void {
    this.router.navigate(['/namespace-details'], { queryParams: { namespace, name: namespace, cluster: this.cluster } });
  }

  onPodClick(pod: string, namespace = this.namespace): void {
    this.router.navigate(['/pod-details'], { queryParams: { pod, name: pod, namespace, cluster: this.cluster } });
  }

  onNodeClick(node: string): void {
    this.router.navigate(['/node-details'], { queryParams: { node, name: node, cluster: this.cluster } });
  }

  onServiceClick(service: string): void {
    this.router.navigate(['/service-details'], { queryParams: { service, name: service, namespace: this.namespace, cluster: this.cluster } });
  }

  onBreadcrumbClick(crumb: string): void {
    const queryParams = { cluster: this.cluster };
    if (crumb === 'Kubernetes') {
      this.router.navigate(['/kubernetes']);
    } else if (crumb === this.cluster) {
      this.router.navigate(['/kubernetes-cluster'], { queryParams });
    } else if (crumb === 'Namespaces') {
      this.router.navigate(['/kubernetes-namespace'], { queryParams });
    } else if (crumb === this.namespace) {
      this.onNamespaceClick(this.namespace);
    } else {
      this.router.navigate(['/kubernetes-workload'], { queryParams });
    }
  }

  protected readonly pageNumbers = pageNumbers;
}
