import { RouterLink } from '@angular/router';
import { PagedTable } from '../../../../../../../services/paged-table';
import { Component, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { forkJoin, of, Subscription } from 'rxjs';
import { DateService } from '../../../../../../../services/date.service';
import { getK8sChartTickIndexes, K8sApiService, K8sDateRange, K8sTimeRange } from '../../../../../../../services/k8s-api.service';
import {
  asRecord, asRows, axisTicks, formatClock, formatDateTime, niceMax, numberOf, pick, pickNumber, readSeries, Rec, round,
  textOf, TimedValue, toMbps,
} from '../../../../../../../services/k8s-data.util';

interface StatCard {
  icon: string;
  tone: string;
  title: string;
  value: string;
  sub: string;
  danger?: boolean;
}

interface PortRow {
  name: string;
  port: string;
  protocol: string;
  targetPort: string;
  nodePort: string;
  appProtocol: string;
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

interface EventRow {
  timestamp: string;
  type: string;
  reason: string;
  message: string;
}

interface ChartLine {
  name: string;
  color: string;
  values: TimedValue[];
  points: string;
  area: string;
}

interface ServiceChart {
  title: string;
  tint: string;
  unit: string;
  emptyText: string;
  lines: ChartLine[];
  yTicks: number[];
  xLabels: string[];
  hover: { index: number; x: number; time: string; left: number } | null;
}

/** Most served pods whose traffic is summed for the network chart. */
const MAX_TRAFFIC_PODS = 10;

function buildChart(title: string, tint: string, unit: string, emptyText: string,
  inputs: { name: string; color: string; values: TimedValue[] }[]): ServiceChart {
  const present = inputs.filter(i => i.values.length);
  const max = niceMax(present.flatMap(i => i.values.map(v => v.value)));
  const times = present.reduce<TimedValue[]>((a, i) => (i.values.length > a.length ? i.values : a), []).map(v => v.time);
  return {
    title, tint, unit, emptyText,
    yTicks: axisTicks(max).reverse(),
    xLabels: getK8sChartTickIndexes(times.length, 6).map(i => times[i]),
    hover: null,
    lines: present.map(input => {
      // A single sample is drawn as a flat line so it is still visible.
      const data = input.values.length === 1 ? [input.values[0], input.values[0]] : input.values;
      const points = data
        .map((v, i) => `${(i * 420 / (data.length - 1)).toFixed(1)},${(150 - v.value / max * 150).toFixed(1)}`)
        .join(' ');
      return { ...input, points, area: `0,150 ${points} 420,150` };
    }),
  };
}

@Component({
  selector: 'app-service-details',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './service-details.component.html',
  styleUrls: ['./service-details.component.css']
})
export class ServiceDetailsComponent implements OnInit, OnDestroy {
  private evTable = new PagedTable(
    () => !!this.evSearch.trim(),
    () => this.api.tableServiceEvents(this.cluster, this.namespace, this.serviceName, this.requestRange),
    () => this.api.tablePage('serviceEvents', { cluster: this.cluster, namespace: this.namespace, service: this.serviceName }, this.requestRange, this.evPage, this.evSize),
    rows => this.events = asRows(rows).map(r => ({
      timestamp: formatDateTime(r['timestamp']), type: textOf(r['type']), reason: textOf(r['reason']), message: textOf(r['message']),
    })));
  private get evSize(): number { return this.evItemsPerPage > 0 ? this.evItemsPerPage : 10; }
  get evTotal(): number { return (!!this.evSearch.trim()) ? this.filteredEvents.length : this.evTable.total; }
  breadcrumbs: string[] = [];
  cluster = '';
  timeRange = 'Last 30 minutes';
  private dateRange: K8sDateRange | null = null;
  private dateRangeSubscription = new Subscription();
  private get requestRange(): K8sTimeRange { return this.dateRange ?? this.timeRange; }
  loading = false;
  unavailableSections: string[] = [];

  serviceName = '';
  status = '-';
  namespace = '';
  type = '-';
  clusterIp = '-';
  externalIp = '-';
  created = '-';
  age = '-';
  labels = '-';

  statCards: StatCard[] = [];
  charts: ServiceChart[] = [];

  ports: PortRow[] = [];
  endpoints: EndpointRow[] = [];
  servedPods: PodRow[] = [];
  relatedServices: RelatedServiceRow[] = [];
  events: EventRow[] = [];
  logs: { timestamp: string; message: string; container?: string; ns?: string; node?: string; pod?: string; open?: boolean; }[] = [];
  logsRequested = false;
  logsLoading = false;
  logsError = false;
  logsItemsPerPage = 10;
  private _logsPage = 1;
  get logsPage(): number { return this._logsPage; }
  set logsPage(v: number) { this._logsPage = v; if (this.logsRequested || this.logsLoading) this.logTable.load(); }

  private loadId = 0;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private api: K8sApiService,
    private dateService: DateService
  ) { }

  ngOnInit(): void {
    this.dateRangeSubscription = this.dateService.date$.subscribe(dates => {
      if (!dates.startdateTime || !dates.enddateTime) return;
      const nextRange = { st: dates.startdateTime, et: dates.enddateTime };
      if (this.dateRange && this.dateRange.st === nextRange.st && this.dateRange.et === nextRange.et) return;
      this.dateRange = nextRange;
      if (this.cluster && this.namespace && this.serviceName) {
        this.load();
      }
    });
    this.route.queryParamMap.subscribe(params => {
      this.serviceName = params.get('service') || params.get('name') || '';
      this.namespace = params.get('namespace') || '';
      this.cluster = params.get('cluster') || '';
      this.breadcrumbs = ['Kubernetes', this.cluster, 'Namespaces', this.namespace, 'Kubernetes services'];
      this.load();
    });
  }

  ngOnDestroy(): void {
    this.dateRangeSubscription.unsubscribe();
  }

  load(): void {
    const id = ++this.loadId;
    this.logs = [];
    this.logsRequested = this.logsLoading = false;
    this.logsError = false;
    this.logsPage = 1;
    this.apply({}, []);
    this.unavailableSections = [];
    if (!this.cluster || !this.namespace || !this.serviceName) {
      this.unavailableSections = ['service (cluster, namespace and service name are required)'];
      return;
    }
    const { cluster, namespace, serviceName } = this;
    const range = this.requestRange;
    this.loading = true;
    this.runLogQuery();
    this._evPage = 1; this.evTable.load();
    forkJoin({
      details: this.api.tableServiceDetails(cluster, namespace, serviceName, range),
      services: this.api.tableServices(cluster, namespace, range),
    }).subscribe(data => {
      if (id !== this.loadId) return;
      this.loading = false;
      this.apply(data, []);
      this.unavailableSections = Object.entries(data).filter(([, v]) => v === null).map(([k]) => k);

      const pods = this.servedPods.map(p => p.name).filter(n => n !== '-').slice(0, MAX_TRAFFIC_PODS);
      (pods.length ? forkJoin(pods.map(pod => this.api.chartPod(cluster, namespace, pod, range))) : of([]))
        .subscribe(podCharts => {
          if (id === this.loadId) this.buildCharts(asRecord(data.details), podCharts);
        });
    });
  }

  private apply(data: { details?: unknown; services?: unknown; events?: unknown }, podCharts: unknown[]): void {
    // The endpoint may return the object itself or a one-row list.
    const detail = asRecord(Array.isArray(data.details) ? data.details[0] : data.details);
    const services = asRows(data.services);
    const self = services.find(r => pick(r, 'name', 'service') === this.serviceName) ?? {};
    const info: Rec = { ...self, ...detail };

    this.status = textOf(pick(info, 'status'));
    this.type = textOf(pick(info, 'type'));
    this.clusterIp = textOf(pick(info, 'clusterIp', 'clusterIP'));
    this.externalIp = textOf(pick(info, 'externalIp', 'externalIP'));
    this.created = formatDateTime(pick(info, 'created', 'creationTimestamp'));
    this.age = textOf(info['age']);
    this.labels = textOf(info['labels']);

    this.ports = this.readPorts(info['ports']);
    this.endpoints = asRows(info['endpoints']).map(r => ({
      ip: textOf(pick(r, 'ip', 'address')),
      port: textOf(pick(r, 'port', 'ports')),
      ready: r['ready'] === true || r['ready'] === 'True',
      node: textOf(pick(r, 'node', 'nodeName')),
      pod: textOf(pick(r, 'pod', 'podName')),
    }));

    const podRows = asRows(pick(info, 'pods', 'servedPods'));
    this.servedPods = (podRows.length ? podRows : this.endpoints.filter(e => e.pod !== '-')
      .map(e => ({ name: e.pod, node: e.node, ip: e.ip } as Rec))).map(r => ({
        name: textOf(pick(r, 'name', 'pod', 'podName')),
        namespace: textOf(r['namespace'] ?? this.namespace),
        status: textOf(pick(r, 'status', 'phase')),
        age: textOf(r['age']),
        node: textOf(pick(r, 'node', 'nodeName')),
        ip: textOf(pick(r, 'ip', 'podIp')),
        ready: textOf(r['ready']),
      }));

    this.relatedServices = services
      .filter(r => pick(r, 'name', 'service') !== this.serviceName)
      .map(r => ({
        name: textOf(pick(r, 'name', 'service')),
        type: textOf(r['type']),
        clusterIp: textOf(pick(r, 'clusterIp', 'clusterIP')),
        externalIp: textOf(pick(r, 'externalIp', 'externalIP')),
        ports: textOf(r['ports']),
      }));


    this.portPage = this.epPage = this.spPage = this.rsPage = this.evPage = 1;
    this.buildCharts(detail, podCharts);
  }

  /** Accepts a list of port objects or a string such as "5432:30785/TCP, 8080/TCP". */
  private readPorts(value: unknown): PortRow[] {
    if (Array.isArray(value)) {
      return value.map(item => {
        if (typeof item !== 'object' || item === null) return this.readPorts(String(item))[0];
        const r = asRecord(item);
        return {
          name: textOf(r['name']), port: textOf(r['port']), protocol: textOf(r['protocol']),
          targetPort: textOf(r['targetPort']), nodePort: textOf(r['nodePort']), appProtocol: textOf(r['appProtocol']),
        };
      }).filter(Boolean);
    }
    if (typeof value !== 'string') return [];
    return value.split(',').map(v => v.trim()).filter(v => v && v !== '-').map(entry => {
      const [numbers, protocol] = entry.split('/');
      const [port, nodePort] = numbers.split(':');
      return { name: '-', port, protocol: protocol || '-', targetPort: '-', nodePort: nodePort || '-', appProtocol: '-' };
    });
  }

  private buildCharts(detail: Rec, podCharts: unknown[]): void {
    const own = asRows(detail['series']);
    const podPoints = podCharts.map(c => asRows(asRecord(c)['series']));

    /** The service's own samples if present, otherwise the served pods' samples added per time bucket. */
    const traffic = (field: string): TimedValue[] => {
      const direct = readSeries(own, [field], undefined, toMbps);
      if (direct.length) return direct;
      const totals = new Map<string, number>();
      podPoints.flat().forEach(p => {
        const value = numberOf(p[field]);
        const bucket = String(p['time_bucket'] ?? '');
        if (value !== null && bucket) totals.set(bucket, (totals.get(bucket) ?? 0) + value);
      });
      return [...totals].sort(([a], [b]) => a.localeCompare(b))
        .map(([bucket, value]) => ({ time: formatClock(bucket), value: toMbps(value) }));
    };
    const incoming = traffic('network_rx_bytes_per_sec');
    const outgoing = traffic('network_tx_bytes_per_sec');
    const connections = readSeries(own, ['connections', 'active_connections']);
    const requests = readSeries(own, ['requests_per_sec', 'request_rate']);
    const none = 'Not reported by the backend.';

    this.charts = [
      buildChart('Network traffic of served pods (Mbps)', '#e6effe', 'Mbps', 'No network samples for this time range.', [
        { name: 'Incoming', color: '#ffa64d', values: incoming },
        { name: 'Outgoing', color: '#4a8df6', values: outgoing },
      ]),
      buildChart('Connections', '#f0e9fb', '', none, [{ name: 'Active connections', color: '#9b6be0', values: connections }]),
      buildChart('Request rate (per second)', '#dff3fb', 'req/s', none, [{ name: 'Requests per second', color: '#3bb7e0', values: requests }]),
    ];

    const latest = (values: TimedValue[], unit: string) => (values.length ? `${round(values[values.length - 1].value)}${unit}` : '-');
    const ready = this.endpoints.filter(e => e.ready).length;
    const errors = pickNumber(detail, 'errors', 'errorCount');
    const card = (icon: string, tone: string, title: string, value: string, sub: string, danger = false) =>
      ({ icon, tone, title, value, sub, danger });
    this.statCards = [
      card('endpoints', 'tone-green', 'Endpoints', this.endpoints.length ? `${ready} / ${this.endpoints.length}` : '-', 'Ready'),
      card('pods', 'tone-blue', 'Served pods', this.servedPods.length ? String(this.servedPods.length) : '-', 'Behind this service'),
      card('arrow-down', 'tone-blue', 'Traffic (in)', latest(incoming, ' Mbps'), 'Latest sample'),
      card('arrow-up', 'tone-purple', 'Traffic (out)', latest(outgoing, ' Mbps'), 'Latest sample'),
      card('connections', 'tone-blue', 'Connections', latest(connections, ''), connections.length ? 'Latest sample' : 'Not reported'),
      card('alert', errors ? 'tone-blue' : 'tone-green', 'Errors', errors === null ? '-' : String(errors), errors === null ? 'Not reported' : this.timeRange, !!errors),
    ];
  }

  runLogQuery(): void {
    const id = this.loadId;
    this.logsLoading = true;
    this.logsError = false;
    this.logsPage = 1;   // the setter loads page 1
  }

  logTable = new PagedTable(
    () => false,
    () => this.api.tableServiceLogs(this.cluster, this.namespace, this.serviceName, this.requestRange, 100),
    () => this.api.tablePage('serviceLogs', { cluster: this.cluster, namespace: this.namespace, service: this.serviceName }, this.requestRange, this.logsPage, this.logsItemsPerPage || 10),
    rows => {
      this.logsLoading = false;
      this.logsRequested = true;
      this.logs = rows.map(r => ({ timestamp: formatDateTime(r['timestamp']), message: textOf(r['message']), open: false, pod: String(r['pod'] || ''), container: String(r['container'] || ''), ns: String(r['namespace'] || ''), node: String(r['node'] || '') }));
    });

  get logsTotalPages(): number {
    return Math.max(1, Math.ceil(this.logTable.total / (this.logsItemsPerPage || 10)));
  }

  get pagedLogs() {
    return this.logs;
  }

  get logsStartIndex(): number {
    const pageSize = this.logsItemsPerPage && this.logsItemsPerPage > 0 ? this.logsItemsPerPage : 10;
    return this.logTable.total === 0 ? 0 : (this.logsPage - 1) * pageSize + 1;
  }

  get logsEndIndex(): number {
    const pageSize = this.logsItemsPerPage && this.logsItemsPerPage > 0 ? this.logsItemsPerPage : 10;
    return Math.min(this.logsPage * pageSize, this.logTable.total);
  }

  onLogsItemsPerPageChange(): void {
    if (!this.logsItemsPerPage || this.logsItemsPerPage < 1) this.logsItemsPerPage = 10;
    this.logsPage = 1;
  }

  previousLogsPage(): void {
    if (this.logsPage > 1) this.logsPage--;
  }

  nextLogsPage(): void {
    if (this.logsPage < this.logsTotalPages) this.logsPage++;
  }

  goToLogsPage(page: number | string): void {
    if (page !== '...') this.logsPage = Number(page);
  }

  get logsTotalPagesArray(): (number | string)[] {
    const visiblePages = 3;
    if (this.logsTotalPages <= visiblePages + 2) {
      return Array.from({ length: this.logsTotalPages }, (_, index) => index + 1);
    }
    if (this.logsPage <= visiblePages) {
      return [...Array.from({ length: visiblePages }, (_, index) => index + 1), '...', this.logsTotalPages];
    }
    if (this.logsPage >= this.logsTotalPages - visiblePages + 1) {
      return [1, '...', ...Array.from({ length: visiblePages }, (_, index) => this.logsTotalPages - visiblePages + index + 1)];
    }
    return [1, '...', this.logsPage - 1, this.logsPage, this.logsPage + 1, '...', this.logsTotalPages];
  }

  onChartMouseMove(event: MouseEvent, chart: ServiceChart): void {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (event.clientX - rect.left) / (rect.width || 1)));
    const values = chart.lines[0]?.values;
    if (!values) return;
    const index = Math.round(pct * (values.length - 1));
    chart.hover = {
      index, x: round(pct * 420, 1), time: values[index].time,
      left: pct > 0.58 ? Math.max(2, pct * 100 - 40) : Math.min(60, pct * 100 + 4),
    };
  }

  valueAt(line: ChartLine, index: number): string {
    const point = line.values[Math.min(index, line.values.length - 1)];
    return point ? String(round(point.value)) : '-';
  }

  goBack(): void {
    window.history.back();
  }

  onNamespaceClick(nsName: string): void {
    this.router.navigate(['/namespace-details'], { queryParams: { namespace: nsName, name: nsName, cluster: this.cluster } });
  }

  onPodClick(pod: string): void {
    this.router.navigate(['/pod-details'], { queryParams: { pod, name: pod, namespace: this.namespace, cluster: this.cluster } });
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

  // Ports pagination
  portSearch = '';
  get filteredPorts() {
    const q = this.portSearch.trim().toLowerCase();
    if (!q) return this.ports;
    return this.ports.filter(p =>
      p.name.toLowerCase().includes(q) ||
      p.port.toLowerCase().includes(q) ||
      p.protocol.toLowerCase().includes(q) ||
      p.targetPort.toLowerCase().includes(q) ||
      p.nodePort.toLowerCase().includes(q) ||
      p.appProtocol.toLowerCase().includes(q)
    );
  }
  portItemsPerPage = 10;
  portPage = 1;
  get portTotalPages(): number { return Math.max(1, Math.ceil(this.filteredPorts.length / (this.portItemsPerPage || 10))); }
  get pagedPorts() {
    const ps = this.portItemsPerPage && this.portItemsPerPage > 0 ? this.portItemsPerPage : 10;
    return this.filteredPorts.slice((this.portPage - 1) * ps, this.portPage * ps);
  }
  get portStartIndex(): number {
    const ps = this.portItemsPerPage && this.portItemsPerPage > 0 ? this.portItemsPerPage : 10;
    return this.filteredPorts.length === 0 ? 0 : (this.portPage - 1) * ps + 1;
  }
  get portEndIndex(): number {
    const ps = this.portItemsPerPage && this.portItemsPerPage > 0 ? this.portItemsPerPage : 10;
    return Math.min(this.portPage * ps, this.filteredPorts.length);
  }
  onPortItemsPerPageChange(): void { if (!this.portItemsPerPage || this.portItemsPerPage < 1) this.portItemsPerPage = 10; this.portPage = 1; }
  previousPortPage(): void { if (this.portPage > 1) this.portPage--; }
  nextPortPage(): void { if (this.portPage < this.portTotalPages) this.portPage++; }
  goToPortPage(p: any): void { if (p !== '...') this.portPage = p; }
  get portTotalPagesArray(): (number | string)[] {
    const v = 3; let p: (number | string)[] = [];
    if (this.portTotalPages <= v + 2) p = Array.from({ length: this.portTotalPages }, (_, i) => i + 1);
    else if (this.portPage <= v) p = [...Array.from({ length: v }, (_, i) => i + 1), '...', this.portTotalPages];
    else if (this.portPage >= this.portTotalPages - v + 1) p = [1, '...', ...Array.from({ length: v }, (_, i) => this.portTotalPages - v + i + 1)];
    else p = [1, '...', this.portPage - 1, this.portPage, this.portPage + 1, '...', this.portTotalPages];
    return p;
  }

  // Endpoints pagination
  epSearch = '';
  get filteredEndpoints() {
    const q = this.epSearch.trim().toLowerCase();
    if (!q) return this.endpoints;
    return this.endpoints.filter(e =>
      e.ip.toLowerCase().includes(q) ||
      e.port.toLowerCase().includes(q) ||
      e.node.toLowerCase().includes(q) ||
      e.pod.toLowerCase().includes(q)
    );
  }
  epItemsPerPage = 10;
  epPage = 1;
  get epTotalPages(): number { return Math.max(1, Math.ceil(this.filteredEndpoints.length / (this.epItemsPerPage || 10))); }
  get pagedEndpoints() {
    const ps = this.epItemsPerPage && this.epItemsPerPage > 0 ? this.epItemsPerPage : 10;
    return this.filteredEndpoints.slice((this.epPage - 1) * ps, this.epPage * ps);
  }
  get epStartIndex(): number {
    const ps = this.epItemsPerPage && this.epItemsPerPage > 0 ? this.epItemsPerPage : 10;
    return this.filteredEndpoints.length === 0 ? 0 : (this.epPage - 1) * ps + 1;
  }
  get epEndIndex(): number {
    const ps = this.epItemsPerPage && this.epItemsPerPage > 0 ? this.epItemsPerPage : 10;
    return Math.min(this.epPage * ps, this.filteredEndpoints.length);
  }
  onEpItemsPerPageChange(): void { if (!this.epItemsPerPage || this.epItemsPerPage < 1) this.epItemsPerPage = 10; this.epPage = 1; }
  previousEpPage(): void { if (this.epPage > 1) this.epPage--; }
  nextEpPage(): void { if (this.epPage < this.epTotalPages) this.epPage++; }
  goToEpPage(p: any): void { if (p !== '...') this.epPage = p; }
  get epTotalPagesArray(): (number | string)[] {
    const v = 3; let p: (number | string)[] = [];
    if (this.epTotalPages <= v + 2) p = Array.from({ length: this.epTotalPages }, (_, i) => i + 1);
    else if (this.epPage <= v) p = [...Array.from({ length: v }, (_, i) => i + 1), '...', this.epTotalPages];
    else if (this.epPage >= this.epTotalPages - v + 1) p = [1, '...', ...Array.from({ length: v }, (_, i) => this.epTotalPages - v + i + 1)];
    else p = [1, '...', this.epPage - 1, this.epPage, this.epPage + 1, '...', this.epTotalPages];
    return p;
  }

  // Served pods pagination
  spSearch = '';
  get filteredServedPods() {
    const q = this.spSearch.trim().toLowerCase();
    if (!q) return this.servedPods;
    return this.servedPods.filter(p =>
      p.name.toLowerCase().includes(q) ||
      p.namespace.toLowerCase().includes(q) ||
      p.status.toLowerCase().includes(q) ||
      p.node.toLowerCase().includes(q) ||
      p.ip.toLowerCase().includes(q)
    );
  }
  spItemsPerPage = 10;
  spPage = 1;
  get spTotalPages(): number { return Math.max(1, Math.ceil(this.filteredServedPods.length / (this.spItemsPerPage || 10))); }
  get pagedServedPods() {
    const ps = this.spItemsPerPage && this.spItemsPerPage > 0 ? this.spItemsPerPage : 10;
    return this.filteredServedPods.slice((this.spPage - 1) * ps, this.spPage * ps);
  }
  get spStartIndex(): number {
    const ps = this.spItemsPerPage && this.spItemsPerPage > 0 ? this.spItemsPerPage : 10;
    return this.filteredServedPods.length === 0 ? 0 : (this.spPage - 1) * ps + 1;
  }
  get spEndIndex(): number {
    const ps = this.spItemsPerPage && this.spItemsPerPage > 0 ? this.spItemsPerPage : 10;
    return Math.min(this.spPage * ps, this.filteredServedPods.length);
  }
  onSpItemsPerPageChange(): void { if (!this.spItemsPerPage || this.spItemsPerPage < 1) this.spItemsPerPage = 10; this.spPage = 1; }
  previousSpPage(): void { if (this.spPage > 1) this.spPage--; }
  nextSpPage(): void { if (this.spPage < this.spTotalPages) this.spPage++; }
  goToSpPage(p: any): void { if (p !== '...') this.spPage = p; }
  get spTotalPagesArray(): (number | string)[] {
    const v = 3; let p: (number | string)[] = [];
    if (this.spTotalPages <= v + 2) p = Array.from({ length: this.spTotalPages }, (_, i) => i + 1);
    else if (this.spPage <= v) p = [...Array.from({ length: v }, (_, i) => i + 1), '...', this.spTotalPages];
    else if (this.spPage >= this.spTotalPages - v + 1) p = [1, '...', ...Array.from({ length: v }, (_, i) => this.spTotalPages - v + i + 1)];
    else p = [1, '...', this.spPage - 1, this.spPage, this.spPage + 1, '...', this.spTotalPages];
    return p;
  }

  // Related services pagination
  rsSearch = '';
  get filteredRelatedServices() {
    const q = this.rsSearch.trim().toLowerCase();
    if (!q) return this.relatedServices;
    return this.relatedServices.filter(s =>
      s.name.toLowerCase().includes(q) ||
      s.type.toLowerCase().includes(q) ||
      s.clusterIp.toLowerCase().includes(q) ||
      s.externalIp.toLowerCase().includes(q) ||
      s.ports.toLowerCase().includes(q)
    );
  }
  rsItemsPerPage = 10;
  rsPage = 1;
  get rsTotalPages(): number { return Math.max(1, Math.ceil(this.filteredRelatedServices.length / (this.rsItemsPerPage || 10))); }
  get pagedRelatedServices() {
    const ps = this.rsItemsPerPage && this.rsItemsPerPage > 0 ? this.rsItemsPerPage : 10;
    return this.filteredRelatedServices.slice((this.rsPage - 1) * ps, this.rsPage * ps);
  }
  get rsStartIndex(): number {
    const ps = this.rsItemsPerPage && this.rsItemsPerPage > 0 ? this.rsItemsPerPage : 10;
    return this.filteredRelatedServices.length === 0 ? 0 : (this.rsPage - 1) * ps + 1;
  }
  get rsEndIndex(): number {
    const ps = this.rsItemsPerPage && this.rsItemsPerPage > 0 ? this.rsItemsPerPage : 10;
    return Math.min(this.rsPage * ps, this.filteredRelatedServices.length);
  }
  onRsItemsPerPageChange(): void { if (!this.rsItemsPerPage || this.rsItemsPerPage < 1) this.rsItemsPerPage = 10; this.rsPage = 1; }
  previousRsPage(): void { if (this.rsPage > 1) this.rsPage--; }
  nextRsPage(): void { if (this.rsPage < this.rsTotalPages) this.rsPage++; }
  goToRsPage(p: any): void { if (p !== '...') this.rsPage = p; }
  get rsTotalPagesArray(): (number | string)[] {
    const v = 3; let p: (number | string)[] = [];
    if (this.rsTotalPages <= v + 2) p = Array.from({ length: this.rsTotalPages }, (_, i) => i + 1);
    else if (this.rsPage <= v) p = [...Array.from({ length: v }, (_, i) => i + 1), '...', this.rsTotalPages];
    else if (this.rsPage >= this.rsTotalPages - v + 1) p = [1, '...', ...Array.from({ length: v }, (_, i) => this.rsTotalPages - v + i + 1)];
    else p = [1, '...', this.rsPage - 1, this.rsPage, this.rsPage + 1, '...', this.rsTotalPages];
    return p;
  }

  // Events pagination
  private _evSearch: string = '';
  get evSearch(): string { return this._evSearch; }
  set evSearch(v: string) { this._evSearch = v; this._evPage = 1; this.evTable.load(); }
  get filteredEvents() {
    const q = this.evSearch.trim().toLowerCase();
    if (!q) return this.events;
    return this.events.filter(e =>
      e.timestamp.toLowerCase().includes(q) ||
      e.type.toLowerCase().includes(q) ||
      e.reason.toLowerCase().includes(q) ||
      e.message.toLowerCase().includes(q)
    );
  }
  evItemsPerPage = 10;
  private _evPage: number = 1;
  get evPage(): number { return this._evPage; }
  set evPage(v: number) { this._evPage = v; if (!(!!this.evSearch.trim())) this.evTable.load(); }
  get evTotalPages(): number { return Math.max(1, Math.ceil(this.evTotal / (this.evItemsPerPage || 10))); }
  get pagedEvents() {
    if (!(!!this.evSearch.trim())) return this.filteredEvents;   // already one server page
    const ps = this.evItemsPerPage && this.evItemsPerPage > 0 ? this.evItemsPerPage : 10;
    return this.filteredEvents.slice((this.evPage - 1) * ps, this.evPage * ps);
  }
  get evStartIndex(): number {
    const ps = this.evItemsPerPage && this.evItemsPerPage > 0 ? this.evItemsPerPage : 10;
    return this.evTotal === 0 ? 0 : (this.evPage - 1) * ps + 1;
  }
  get evEndIndex(): number {
    const ps = this.evItemsPerPage && this.evItemsPerPage > 0 ? this.evItemsPerPage : 10;
    return Math.min(this.evPage * ps, this.evTotal);
  }
  onEvItemsPerPageChange(): void { if (!this.evItemsPerPage || this.evItemsPerPage < 1) this.evItemsPerPage = 10; this.evPage = 1; }
  previousEvPage(): void { if (this.evPage > 1) this.evPage--; }
  nextEvPage(): void { if (this.evPage < this.evTotalPages) this.evPage++; }
  goToEvPage(p: any): void { if (p !== '...') this.evPage = p; }
  get evTotalPagesArray(): (number | string)[] {
    const v = 3; let p: (number | string)[] = [];
    if (this.evTotalPages <= v + 2) p = Array.from({ length: this.evTotalPages }, (_, i) => i + 1);
    else if (this.evPage <= v) p = [...Array.from({ length: v }, (_, i) => i + 1), '...', this.evTotalPages];
    else if (this.evPage >= this.evTotalPages - v + 1) p = [1, '...', ...Array.from({ length: v }, (_, i) => this.evTotalPages - v + i + 1)];
    else p = [1, '...', this.evPage - 1, this.evPage, this.evPage + 1, '...', this.evTotalPages];
    return p;
  }
}