import { RouterLink } from '@angular/router';
import { Component, OnInit, OnDestroy, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ExportService, ExportColumn } from '../../../../../../services/export.service';
import { forkJoin, Subscription } from 'rxjs';
import { DateService } from '../../../../../../services/date.service';
import { K8sApiService, K8sDateRange, K8sTimeRange, parseK8sTimeBucket } from '../../../../../../services/k8s-api.service';

interface ResourceMetric {
  title: string;
  icon: string;
  usage: string;
  request: string;
  limit: string;
  remaining: string;
  remainingLabel: string;
  hasPie: boolean;
  pieStyle: string;
  pieSegments: { label: string; text: string; color: string }[];
}

interface UsageSeries {
  name: string;
  color: string;
  dashed: boolean;
  data: (number | null)[];
  hoverVal?: number;
  hoverY?: number;
}

interface UsageChart {
  title: string;
  icon: string;
  color: string;
  unit: string;
  series: UsageSeries[];
  times: string[];
  maxValue: number;
  yTicks: { value: number; y: number }[];
  hovered?: boolean;
  hoverCursorX?: number;
  hoverTime?: string;
  tooltipLeft?: number;
}

interface WorkloadPodRow {
  name: string;
  status: string;
  ready: string;
  restarts: string;
  age: string;
  node: string;
  ip: string;
  cpu: string;
  mem: string;
}

interface WorkloadServiceRow {
  name: string;
  type: string;
  clusterIp: string;
  externalIp: string;
  ports: string;
  age: string;
}

interface WorkloadEventRow {
  time: string;
  type: string;
  reason: string;
  message: string;
}

interface WorkloadLogRow {
  container: string; ns: string; node: string; open?: boolean;
  time: string;
  pod: string;
  stream: string;
  msg: string;
}

@Component({
  selector: 'app-workload-details',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './workload-details.component.html',
  styleUrls: ['./workload-details.component.css'],
})
export class WorkloadDetailsComponent implements OnInit, OnDestroy {
  breadcrumbs: string[] = ['Kubernetes', 'Cluster', 'Namespaces', 'Namespace', 'Workloads', 'Workload'];
  cluster = '';
  aggregation = 'none';
  viewAs: 'request' | 'limit' | 'absolute' = 'request';
  loading = true;
  loadError = '';
  timeRange = 'Last 30 minutes';
  private dateRange: K8sDateRange | null = null;
  private dateRangeSubscription = new Subscription();
  private chartResponse: unknown;
  private chartDetail: Record<string, unknown> = {};
  private get requestRange(): K8sTimeRange { return this.dateRange ?? this.timeRange; }
  podsUnavailable = false;
  servicesUnavailable = false;
  eventsUnavailable = false;
  logsUnavailable = false;
  filesystemUsed = '-';

  workload = {
    name: 'Workload',
    status: '-',
    kind: '-',
    namespace: '-',
    replicas: '-',
    age: '-',
    labels: '-',
    selector: '-',
  };

  get statusBadgeClass(): string {
    const status = this.workload.status.toLowerCase();
    if (['running', 'healthy', 'completed', 'ready'].includes(status)) return 'badge-running';
    return status === '-' ? 'badge-neutral' : 'badge-warning';
  }

  icons: Record<string, string> = {
    cpu: 'M9 3v2M15 3v2M9 19v2M15 19v2M3 9h2M3 15h2M19 9h2M19 15h2M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM10 10h4v4h-4z',
    memory: 'M3 7h18v10H3zM7 10v4M11 10v4M15 10v4M19 10v4',
    pods: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5',
    network: 'M12 6.5a2 2 0 1 0 .01 0M6 17a2 2 0 1 0 .01 0M18 17a2 2 0 1 0 .01 0M11 8.3L7 15.2M13 8.3l4 6.9',
    disk: 'M5 4h14v16H5zM5 14h14M9 17h.01',
    grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
    heart: 'M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.5-7 10-7 10z',
    bell: 'M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4',
    calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
    search: 'M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16z M21 21l-4.35-4.35',
    refresh: 'M23 4v6h-6 M1 20v-6h6 M3.5 9a9 9 0 0 1 14.85-3.36L23 10 M1 14l4.65 4.36A9 9 0 0 0 20.5 15',
    thumb: 'M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3',
    chevDown: 'M6 9l6 6 6-6',
    helm: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v6 M12 16v6 M2 12h6 M16 12h6',
    more: 'M5 12h.01 M12 12h.01 M19 12h.01',
    cube: 'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z M3.3 7l8.7 5 8.7-5 M12 22V12',
    layers: 'M12 2L2 7l10 5 10-5-10-5z M2 17l10 5 10-5 M2 12l10 5 10-5',
    copy: 'M8 4v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2z M4 8H2a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-2',
    download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M7 10l5 5 5-5 M12 15V3',
    expand: 'M15 3h6v6 M9 21H3v-6 M21 3l-7 7 M3 21l7-7',
    check: 'M20 6L9 17l-5-5',
    close: 'M18 6L6 18 M6 6l12 12',
    arrowLeft: 'M19 12H5 M12 19l-7-7 7-7'
  };

  kpis: { label: string; value: string; icon: string; tone: string; sub: string; danger: boolean }[] = [
    { label: 'Replicas', value: '-', icon: 'cube', tone: 'tone-blue', sub: 'Unavailable', danger: false },
    { label: 'Total Pods', value: '-', icon: 'pods', tone: 'tone-blue', sub: 'Unavailable', danger: false },
    { label: 'CPU Usage (avg)', value: '-', icon: 'cpu', tone: 'tone-blue', sub: 'Change unavailable', danger: false },
    { label: 'Memory Usage (avg)', value: '-', icon: 'memory', tone: 'tone-purple', sub: 'Change unavailable', danger: false },
    { label: 'Restarts (total)', value: '-', icon: 'refresh', tone: 'tone-orange', sub: 'Unavailable', danger: false },
    { label: 'Workload Status', value: '-', icon: 'check', tone: 'tone-green', sub: 'Unavailable', danger: false },
  ];

  usageCharts: UsageChart[] = [
    this.emptyUsageChart('CPU Usage (% of request)', 'cpu', '#0ea5e9'),
    this.emptyUsageChart('Memory Usage (% of request)', 'memory', '#16a34a'),
  ];

  resourceMetrics: ResourceMetric[] = [];

  openExportMenu: string | null = null;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private exportService: ExportService,
    private k8sApi: K8sApiService,
    private dateService: DateService
  ) {}

  ngOnInit(): void {
    this.dateRangeSubscription = this.dateService.date$.subscribe(dates => {
      if (!dates.startdateTime || !dates.enddateTime) return;
      const nextRange = { st: dates.startdateTime, et: dates.enddateTime };
      if (this.dateRange && this.dateRange.st === nextRange.st && this.dateRange.et === nextRange.et) return;
      this.dateRange = nextRange;
      if (this.cluster && this.workload.name !== 'Workload') this.loadWorkload();
    });
    this.route.queryParamMap.subscribe(params => {
      this.workload.name = params.get('name') || params.get('workload') || '-';
      this.workload.namespace = params.get('namespace') || '-';
      this.workload.kind = params.get('type') || params.get('kind') || '-';
      this.cluster = params.get('cluster') || '';
      this.breadcrumbs = [
        'Kubernetes',
        this.cluster || 'Cluster',
        'Namespaces',
        this.workload.namespace,
        'Workloads',
        this.workload.name,
      ];
      this.loadWorkload();
    });
  }

  ngOnDestroy(): void {
    this.dateRangeSubscription.unsubscribe();
  }

  private loadId = 0;

  private loadWorkload(): void {
    const requestId = ++this.loadId;
    const { name, kind, namespace } = this.workload;
    this.loading = true;
    this.loadError = '';
    this.yaml = [];
    this.workload.status = '-';
    this.workload.replicas = '-';
    this.workload.age = '-';
    this.workload.labels = '-';
    this.workload.selector = '-';
    this.setUnavailableState();

    if (!this.cluster || !namespace || namespace === '-' || !name || name === '-' || !kind || kind === '-') {
      this.loading = false;
      this.loadError = 'Cluster, namespace, workload name, and kind are required to load workload details.';
      return;
    }

    const range = this.requestRange;
    forkJoin({
      detail: this.k8sApi.detailsWorkload(this.cluster, namespace, kind, name, range),
      count: this.k8sApi.countWorkload(this.cluster, namespace, kind, name, range),
      chart: this.k8sApi.chartWorkload(this.cluster, namespace, name, kind, range, undefined, this.aggregation),
      pods: this.k8sApi.tableWorkloadPods(this.cluster, namespace, name, kind, range),
      services: this.k8sApi.tableWorkloadServices(this.cluster, namespace, name, kind, range),
      events: this.k8sApi.tableWorkloadEvents(this.cluster, namespace, name, kind, range),
      logs: this.k8sApi.tableWorkloadLogs(this.cluster, namespace, name, kind, range),
    }).subscribe({
      next: response => {
        if (requestId !== this.loadId) return;
        this.loading = false;
        this.applyWorkloadResponse(response);
      },
      error: error => {
        if (requestId !== this.loadId) return;
        console.error('Failed to load Kubernetes workload details', error);
        this.loading = false;
        this.loadError = 'Unable to load workload details. Please try again later.';
        this.setUnavailableState();
      },
    });
  }

  onAggregationChange(): void {
    if (this.cluster && this.workload.name !== 'Workload') this.loadWorkload();
  }

  onViewAsChange(): void {
    this.updateCharts(this.chartResponse, this.chartDetail);
  }

  private applyWorkloadResponse(response: {
    detail: unknown;
    count: unknown;
    chart: unknown;
    pods: unknown;
    services: unknown;
    events: unknown;
    logs: unknown;
  }): void {
    const detail = this.asRecord(response.detail);
    const count = this.asRecord(response.count);
    this.updateSummary(detail, count);
    this.updateCharts(response.chart, detail);

    const detailPods = Array.isArray(detail['pods']) ? detail['pods'] : null;
    const podRows = Array.isArray(response.pods) ? response.pods : detailPods;
    this.podsUnavailable = podRows === null;
    this.pods = podRows ? podRows.map(row => this.mapPod(row)) : [];
    this.servicesUnavailable = !Array.isArray(response.services);
    this.services = Array.isArray(response.services) ? response.services.map(row => this.mapService(row)) : [];
    this.eventsUnavailable = !Array.isArray(response.events);
    this.events = Array.isArray(response.events) ? response.events.map(row => this.mapEvent(row)) : [];
    this.logsUnavailable = !Array.isArray(response.logs);
    this.logs = Array.isArray(response.logs) ? response.logs.map(row => this.mapLog(row)) : [];

    if (count['found'] === false) {
      this.loadError = 'The requested workload was not found.';
    } else if (!response.detail && !response.count) {
      this.loadError = 'Workload summary data is unavailable.';
    }
  }

  private setUnavailableState(): void {
    this.kpis = [
      { label: 'Replicas', value: '-', icon: 'cube', tone: 'tone-blue', sub: 'Unavailable', danger: false },
      { label: 'Total Pods', value: '-', icon: 'pods', tone: 'tone-blue', sub: 'Unavailable', danger: false },
      { label: 'CPU Usage (avg)', value: '-', icon: 'cpu', tone: 'tone-blue', sub: 'Unavailable', danger: false },
      { label: 'Memory Usage (avg)', value: '-', icon: 'memory', tone: 'tone-purple', sub: 'Unavailable', danger: false },
      { label: 'Restarts (total)', value: '-', icon: 'refresh', tone: 'tone-orange', sub: 'Unavailable', danger: false },
      { label: 'Workload Status', value: '-', icon: 'check', tone: 'tone-green', sub: 'Unavailable', danger: false },
    ];
    this.usageCharts = [
      this.emptyUsageChart('CPU Usage (% of request)', 'cpu', '#0ea5e9'),
      this.emptyUsageChart('Memory Usage (% of request)', 'memory', '#16a34a'),
    ];
    this.netChart.series = [];
    this.netChart.times = [];
    this.netChart.maxValue = 100;
    this.netChart.hovered = false;
    this.pods = [];
    this.services = [];
    this.events = [];
    this.logs = [];
    this.resourceMetrics = [];
    this.filesystemUsed = '-';
    this.podsUnavailable = true;
    this.servicesUnavailable = true;
    this.eventsUnavailable = true;
    this.logsUnavailable = true;
  }

  private updateSummary(detail: Record<string, unknown>, count: Record<string, unknown>): void {
    const cpu = this.asRecord(detail['cpu']);
    const memory = this.asRecord(detail['memory']);
    const filesystem = this.asRecord(detail['filesystem']);
    const replicasReady = this.readNumber(count['replicasReady']);
    const replicasDesired = this.readNumber(count['replicasDesired']);
    const totalPods = this.readNumber(count['totalPods']);
    const runningPods = this.readNumber(count['podsRunning']);
    const succeededPods = this.readNumber(count['podsSucceeded']);
    const pendingPods = this.readNumber(count['podsPending']);
    const failedPods = this.readNumber(count['podsFailed']);
    const cpuAvg = this.readNumber(count['cpuMillicoresAvgPerPod']);
    const memoryAvg = this.readNumber(count['memoryBytesAvgPerPod']);
    const restartTotal = this.readNumber(count['restartsTotal']) ??
      this.readNumber(this.asRecord(detail['restarts'])['total']);
    const status = this.displayValue(count['status'] ?? detail['status']);
    const statusReason = this.displayValue(count['statusReason'] ?? detail['statusReason']);
    const resolvedTotalPods = totalPods ?? (Array.isArray(detail['pods']) ? detail['pods'].length : null);

    this.workload.name = this.displayValue(detail['name'] ?? this.workload.name);
    this.workload.kind = this.displayValue(detail['kind'] ?? this.workload.kind);
    this.workload.namespace = this.displayValue(detail['namespace'] ?? this.workload.namespace);
    this.workload.status = status;
    this.workload.replicas = replicasReady !== null && replicasDesired !== null
      ? `${replicasReady} / ${replicasDesired}`
      : '-';
    this.workload.age = this.displayValue(detail['age']);
    this.workload.labels = '-';
    this.workload.selector = '-';
    this.filesystemUsed = this.formatBytes(filesystem['usedBytes']);
    const cpuRequest = this.readNumber(cpu['requestCores']);
    const cpuLimit = this.readNumber(cpu['limitCores']);
    const memoryRequest = this.readNumber(memory['requestBytes']);
    const memoryLimit = this.readNumber(memory['limitBytes']);
    this.resourceMetrics = [
      this.createResourceMetric(
        'CPU allocation', 'cpu', this.readNumber(cpu['usageCores']), cpuRequest, cpuLimit,
        cpuRequest ?? cpuLimit, cpuRequest !== null ? 'Remaining request' : 'Remaining limit',
        value => this.formatCores(value), '#2f80ed'
      ),
      this.createResourceMetric(
        'Memory allocation', 'memory', this.readNumber(memory['workingSetBytes']), memoryRequest, memoryLimit,
        memoryLimit ?? memoryRequest, memoryLimit !== null ? 'Remaining limit' : 'Remaining request',
        value => this.formatBytes(value), '#10b981'
      ),
    ];

    this.kpis = [
      {
        label: 'Replicas', value: this.workload.replicas, icon: 'cube', tone: 'tone-blue',
        sub: this.workload.replicas === '-' ? 'Unavailable' : 'Ready / desired', danger: false,
      },
      {
        label: 'Total Pods', value: resolvedTotalPods === null ? '-' : String(resolvedTotalPods),
        icon: 'pods', tone: 'tone-blue',
        sub: runningPods !== null
          ? `Running ${runningPods} | Succeeded ${succeededPods ?? '-'} | Pending ${pendingPods ?? '-'} | Failed ${failedPods ?? '-'}`
          : 'Phase counts unavailable',
        danger: false,
      },
      {
        label: cpuAvg === null ? 'CPU Usage (total)' : 'CPU Usage (avg)',
        value: cpuAvg === null ? this.formatCores(cpu['usageCores']) : `${this.formatNumber(cpuAvg)} mCores`,
        icon: 'cpu', tone: 'tone-blue',
        sub: cpuAvg === null ? 'Average unavailable' : this.formatPercentText(count['cpuChangePct'], 'change'),
        danger: false,
      },
      {
        label: memoryAvg === null ? 'Memory Usage (total)' : 'Memory Usage (avg)',
        value: memoryAvg === null ? this.formatBytes(memory['workingSetBytes']) : this.formatBytes(memoryAvg),
        icon: 'memory', tone: 'tone-purple',
        sub: memoryAvg === null ? 'Average unavailable' : this.formatPercentText(count['memoryChangePct'], 'change'),
        danger: false,
      },
      {
        label: 'Restarts (total)', value: restartTotal === null ? '-' : String(restartTotal),
        icon: 'refresh', tone: 'tone-orange', sub: this.timeRange, danger: false,
      },
      {
        label: 'Workload Status', value: status,
        icon: 'check',
        tone: ['running', 'healthy', 'completed', 'ready'].includes(status.toLowerCase()) ? 'tone-green' : 'tone-blue',
        sub: statusReason, danger: status.toLowerCase() === 'failed',
      },
    ];
  }

  private createResourceMetric(
    title: string,
    icon: string,
    usage: number | null,
    request: number | null,
    limit: number | null,
    allocation: number | null,
    remainingLabel: string,
    formatValue: (value: number) => string,
    usageColor: string
  ): ResourceMetric {
    const pieSegments: ResourceMetric['pieSegments'] = [];
    let pieStyle = 'conic-gradient(#e2e8f0 0% 100%)';

    if (usage !== null && allocation !== null && allocation > 0) {
      const total = Math.max(usage, allocation);
      const withinAllocation = Math.min(usage, allocation);
      const aboveAllocation = Math.max(usage - allocation, 0);
      const remaining = Math.max(allocation - usage, 0);
      const parts = [
        {
          label: usage > allocation ? 'Within allocation' : 'Usage',
          value: withinAllocation,
          color: usageColor,
        },
        { label: 'Above allocation', value: aboveAllocation, color: '#f59e0b' },
        { label: remainingLabel, value: remaining, color: '#cbd5e1' },
      ].filter(part => part.value > 0);

      let end = 0;
      const stops = parts.map(part => {
        const start = end;
        end += part.value / total * 100;
        pieSegments.push({
          label: part.label,
          text: `${formatValue(part.value)} (${this.formatNumber(part.value / total * 100)}%)`,
          color: part.color,
        });
        return `${part.color} ${start}% ${end}%`;
      });
      pieStyle = `conic-gradient(${stops.join(', ')})`;
    }

    return {
      title,
      icon,
      usage: usage === null ? '-' : formatValue(usage),
      request: request === null ? '-' : formatValue(request),
      limit: limit === null ? '-' : formatValue(limit),
      remaining: usage === null || allocation === null ? '-' : formatValue(Math.max(allocation - usage, 0)),
      remainingLabel,
      hasPie: pieSegments.length > 0,
      pieStyle,
      pieSegments,
    };
  }

  private updateCharts(chartResponse: unknown, detail: Record<string, unknown>): void {
    this.chartResponse = chartResponse;
    this.chartDetail = detail;
    const chart = this.asRecord(chartResponse);
    const rawSeries = chart['series'];
    const points = Array.isArray(rawSeries) ? rawSeries.map(point => this.asRecord(point)) : [];

    const cpu = this.asRecord(detail['cpu']);
    const memory = this.asRecord(detail['memory']);
    const cpuRequest = this.readNumber(chart['cpuRequestCores']) ?? this.readNumber(cpu['requestCores']);
    const cpuLimit = this.readNumber(chart['cpuLimitCores']) ?? this.readNumber(cpu['limitCores']);
    const memoryRequest = this.readNumber(chart['memoryRequestBytes']) ?? this.readNumber(memory['requestBytes']);
    const memoryLimit = this.readNumber(chart['memoryLimitBytes']) ?? this.readNumber(memory['limitBytes']);
    this.usageCharts = [
      this.metricChart(
        'CPU Usage', 'cpu', '#0ea5e9', points, 'cpu_pct_of_request', 'cpu_pct_of_limit',
        'cpu_usage_nanocores', cpuRequest, cpuLimit, 1_000_000, 'mCores',
        '#38bdf8', '#2f80ed', '#c026d3'
      ),
      this.metricChart(
        'Memory Usage', 'memory', '#16a34a', points, 'memory_pct_of_request', 'memory_pct_of_limit',
        'memory_working_set_bytes', memoryRequest, memoryLimit, 1_048_576, 'MiB',
        '#38bdf8', '#c026d3', '#2f80ed'
      ),
    ];

    const networkPoints = points.map(point => ({
      time: this.formatChartTime(point['time_bucket']),
      rx: this.readNumber(point['network_rx_bytes_per_sec']),
      tx: this.readNumber(point['network_tx_bytes_per_sec']),
    }));
    const alignedNetworkPoints = networkPoints.filter(point => point.rx !== null || point.tx !== null);
    const networkTimes = alignedNetworkPoints.map(point => point.time);
    const rx = alignedNetworkPoints.map(point => point.rx === null ? null : point.rx * 8 / 1_000_000);
    const tx = alignedNetworkPoints.map(point => point.tx === null ? null : point.tx * 8 / 1_000_000);
    this.netChart = this.buildChart(
      'Network I/O',
      'network',
      '#2f80ed',
      networkTimes,
      [
        ...(rx.some(value => value !== null) ? [{ name: 'Incoming', color: '#f59e0b', dashed: false, data: rx }] : []),
        ...(tx.some(value => value !== null) ? [{ name: 'Outgoing', color: '#2f80ed', dashed: false, data: tx }] : []),
      ],
      0,
      'Mbps'
    );
  }

  private metricChart(
    title: string,
    icon: string,
    color: string,
    points: Record<string, unknown>[],
    requestPercentKey: string,
    limitPercentKey: string,
    absoluteKey: string,
    request: number | null,
    limit: number | null,
    absoluteDivisor: number,
    absoluteUnit: string,
    usageColor: string,
    requestColor: string,
    limitColor: string
  ): UsageChart {
    const values = points
      .map(point => {
        const requestPercent = this.readNumber(point[requestPercentKey]);
        const limitPercent = this.readNumber(point[limitPercentKey]);
        const absoluteValue = this.readNumber(point[absoluteKey]);
        const value = this.viewAs === 'request'
          ? requestPercent
          : this.viewAs === 'limit'
            ? limitPercent
            : absoluteValue === null ? null : absoluteValue / absoluteDivisor;
        return { value, time: this.formatChartTime(point['time_bucket']) };
      })
      .filter((point): point is { value: number; time: string } => point.value !== null);
    const unit = this.viewAs === 'absolute' ? absoluteUnit : '%';
    const chartTitle = `${title} (${this.viewAs === 'absolute' ? absoluteUnit : `% of ${this.viewAs}`})`;
    const series: UsageSeries[] = [];
    if (values.length) {
      series.push({ name: 'Usage', color: usageColor, dashed: false, data: values.map(point => point.value) });
      if (this.viewAs === 'absolute') {
        if (request !== null && request > 0) {
          series.push({ name: 'Request', color: requestColor, dashed: true, data: values.map(() => request / absoluteDivisor) });
        }
        if (limit !== null && limit > 0) {
          series.push({ name: 'Limit', color: limitColor, dashed: true, data: values.map(() => limit / absoluteDivisor) });
        }
      } else {
        const requestLine = this.viewAs === 'request'
          ? request !== null && request > 0 ? 100 : null
          : request !== null && limit !== null && limit > 0 ? request / limit * 100 : null;
        const limitLine = this.viewAs === 'request'
          ? request !== null && limit !== null && request > 0 ? limit / request * 100 : null
          : limit !== null && limit > 0 ? 100 : null;
        if (requestLine !== null) {
          series.push({ name: 'Request', color: requestColor, dashed: true, data: values.map(() => requestLine) });
        }
        if (limitLine !== null) {
          series.push({ name: 'Limit', color: limitColor, dashed: true, data: values.map(() => limitLine) });
        }
      }
    }
    return this.buildChart(chartTitle, icon, color, values.map(point => point.time), series,
      this.viewAs === 'absolute' ? 0 : 100, unit);
  }

  private buildChart(
    title: string,
    icon: string,
    color: string,
    times: string[],
    series: UsageSeries[],
    minimumScale = 100,
    unit = '%'
  ): UsageChart {
    const maxData = series
      .flatMap(item => item.data)
      .reduce<number>((max, value) => value === null ? max : Math.max(max, value), 0);
    const maxValue = minimumScale === 0
      ? (maxData > 0 ? maxData * 1.1 : 1)
      : Math.max(minimumScale, Math.ceil(maxData / 50) * 50);
    const yTicks = [0, 40, 80, 120].map(y => ({
      y,
      value: Math.round(maxValue * (1 - y / 120)),
    }));
    return { title, icon, color, unit, times, series, maxValue, yTicks };
  }

  private emptyUsageChart(title: string, icon: string, color: string): UsageChart {
    return this.buildChart(title, icon, color, [], []);
  }

  private mapPod(value: unknown): WorkloadPodRow {
    const row = this.asRecord(value);
    const ready = this.displayValue(row['ready']);
    return {
      name: this.displayValue(row['name']),
      status: this.displayValue(row['status']),
      ready,
      restarts: this.displayValue(row['restarts']),
      age: this.displayValue(row['age']),
      node: this.displayValue(row['node']),
      ip: this.displayValue(row['ip']),
      cpu: this.formatMillicores(row['cpuMillicores']),
      mem: this.formatBytes(row['memoryBytes']),
    };
  }

  private mapService(value: unknown): WorkloadServiceRow {
    const row = this.asRecord(value);
    return {
      name: this.displayValue(row['name']),
      type: this.displayValue(row['type']),
      clusterIp: this.displayValue(row['clusterIp']),
      externalIp: this.displayValue(row['externalIp']),
      ports: this.displayValue(row['ports']),
      age: this.displayValue(row['age']),
    };
  }

  private mapEvent(value: unknown): WorkloadEventRow {
    const row = this.asRecord(value);
    return {
      time: this.formatDateTime(row['timestamp']),
      type: this.displayValue(row['type']),
      reason: this.displayValue(row['reason']),
      message: this.displayValue(row['message']),
    };
  }

  private mapLog(value: unknown): WorkloadLogRow {
    const row = this.asRecord(value);
    return {
      time: this.formatDateTime(row['timestamp']),
      pod: String(row['pod'] || ''), container: String(row['container'] || ''),
      ns: String(row['namespace'] || ''), node: String(row['node'] || ''),
      stream: this.displayValue(row['stream']),
      msg: this.displayValue(row['message']),
    };
  }

  private asRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : {};
  }

  private readNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }

  private displayValue(value: unknown): string {
    if (value === null || value === undefined || value === '') return '-';
    return String(value);
  }

  private formatNumber(value: number): string {
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value);
  }

  private formatMillicores(value: unknown): string {
    const number = this.readNumber(value);
    return number === null ? '-' : `${this.formatNumber(number)} mCores`;
  }

  private formatCores(value: unknown): string {
    const number = this.readNumber(value);
    return number === null ? '-' : `${this.formatNumber(number * 1000)} mCores`;
  }

  private formatBytes(value: unknown): string {
    const bytes = this.readNumber(value);
    if (bytes === null) return '-';
    if (Math.abs(bytes) >= 1024 ** 3) return `${this.formatNumber(bytes / (1024 ** 3))} GiB`;
    if (Math.abs(bytes) >= 1024 ** 2) return `${this.formatNumber(bytes / (1024 ** 2))} MiB`;
    if (Math.abs(bytes) >= 1024) return `${this.formatNumber(bytes / 1024)} KiB`;
    return `${this.formatNumber(bytes)} B`;
  }

  private formatPercentText(value: unknown, suffix: string): string {
    const percent = this.readNumber(value);
    return percent === null ? `${suffix} unavailable` : `${this.formatNumber(percent)}% ${suffix}`;
  }

  private formatChartTime(value: unknown): string {
    const parsed = parseK8sTimeBucket(value);
    return parsed ? parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-';
  }

  private formatDateTime(value: unknown): string {
    const parsed = parseK8sTimeBucket(value);
    return parsed ? parsed.toLocaleString() : this.displayValue(value);
  }

  axisLabels(labels: string[]): string[] {
    if (labels.length <= 8) return labels;
    return Array.from({ length: 8 }, (_, index) =>
      labels[Math.round(index * (labels.length - 1) / 7)]
    );
  }

  netChart: UsageChart = {
    title: 'Network I/O',
    icon: 'network',
    color: '#2f80ed',
    unit: 'Mbps',
    series: [],
    times: [],
    maxValue: 1,
    yTicks: [],
  };

  pods: WorkloadPodRow[] = [];
  logFilterText = '';
  isQueryRunning = false;

  services: WorkloadServiceRow[] = [];
  events: WorkloadEventRow[] = [];
  logs: WorkloadLogRow[] = [];

  // Pods pagination
  podSearch = '';
  get filteredPods() {
    const q = this.podSearch.trim().toLowerCase();
    if (!q) return this.pods;
    return this.pods.filter(p =>
      p.name.toLowerCase().includes(q) ||
      p.status.toLowerCase().includes(q) ||
      p.node.toLowerCase().includes(q) ||
      p.ip.toLowerCase().includes(q)
    );
  }
  podItemsPerPage = 10;
  podPage = 1;

  get podTotalPages(): number {
    return Math.max(1, Math.ceil(this.filteredPods.length / (this.podItemsPerPage || 10)));
  }

  get pagedPods() {
    const pageSize = this.podItemsPerPage && this.podItemsPerPage > 0 ? this.podItemsPerPage : 10;
    const start = (this.podPage - 1) * pageSize;
    return this.filteredPods.slice(start, start + pageSize);
  }

  get podStartIndex(): number {
    const pageSize = this.podItemsPerPage && this.podItemsPerPage > 0 ? this.podItemsPerPage : 10;
    return this.filteredPods.length === 0 ? 0 : (this.podPage - 1) * pageSize + 1;
  }

  get podEndIndex(): number {
    const pageSize = this.podItemsPerPage && this.podItemsPerPage > 0 ? this.podItemsPerPage : 10;
    return Math.min(this.podPage * pageSize, this.filteredPods.length);
  }

  onPodItemsPerPageChange(): void {
    if (this.podItemsPerPage === null || this.podItemsPerPage === undefined || this.podItemsPerPage < 1) {
      this.podItemsPerPage = 10;
    }
    this.podPage = 1;
  }

  previousPodPage(): void {
    if (this.podPage > 1) {
      this.podPage--;
    }
  }

  nextPodPage(): void {
    if (this.podPage < this.podTotalPages) {
      this.podPage++;
    }
  }

  goToPodPage(p: any): void {
    if (p !== '...') {
      this.podPage = p;
    }
  }

  get podTotalPagesArray(): (number | string)[] {
    const visiblePages = 3;
    let pages: (number | string)[] = [];
    if (this.podTotalPages <= visiblePages + 2) {
      pages = Array.from({ length: this.podTotalPages }, (_, i) => i + 1);
    } else {
      if (this.podPage <= visiblePages) {
        pages = [...Array.from({ length: visiblePages }, (_, i) => i + 1), '...', this.podTotalPages];
      } else if (this.podPage >= this.podTotalPages - visiblePages + 1) {
        pages = [1, '...', ...Array.from({ length: visiblePages }, (_, i) => this.podTotalPages - visiblePages + i + 1)];
      } else {
        pages = [1, '...', this.podPage - 1, this.podPage, this.podPage + 1, '...', this.podTotalPages];
      }
    }
    return pages;
  }

  // Services pagination
  svcSearch = '';
  get filteredServices() {
    const q = this.svcSearch.trim().toLowerCase();
    if (!q) return this.services;
    return this.services.filter(s =>
      s.name.toLowerCase().includes(q) ||
      s.type.toLowerCase().includes(q) ||
      s.clusterIp.toLowerCase().includes(q) ||
      s.externalIp.toLowerCase().includes(q) ||
      s.ports.toLowerCase().includes(q)
    );
  }
  svcItemsPerPage = 10;
  svcPage = 1;

  get svcTotalPages(): number {
    return Math.max(1, Math.ceil(this.filteredServices.length / (this.svcItemsPerPage || 10)));
  }

  get pagedServices() {
    const pageSize = this.svcItemsPerPage && this.svcItemsPerPage > 0 ? this.svcItemsPerPage : 10;
    const start = (this.svcPage - 1) * pageSize;
    return this.filteredServices.slice(start, start + pageSize);
  }

  get svcStartIndex(): number {
    const pageSize = this.svcItemsPerPage && this.svcItemsPerPage > 0 ? this.svcItemsPerPage : 10;
    return this.filteredServices.length === 0 ? 0 : (this.svcPage - 1) * pageSize + 1;
  }

  get svcEndIndex(): number {
    const pageSize = this.svcItemsPerPage && this.svcItemsPerPage > 0 ? this.svcItemsPerPage : 10;
    return Math.min(this.svcPage * pageSize, this.filteredServices.length);
  }

  onSvcItemsPerPageChange(): void {
    if (this.svcItemsPerPage === null || this.svcItemsPerPage === undefined || this.svcItemsPerPage < 1) {
      this.svcItemsPerPage = 10;
    }
    this.svcPage = 1;
  }

  previousSvcPage(): void {
    if (this.svcPage > 1) {
      this.svcPage--;
    }
  }

  nextSvcPage(): void {
    if (this.svcPage < this.svcTotalPages) {
      this.svcPage++;
    }
  }

  goToSvcPage(p: any): void {
    if (p !== '...') {
      this.svcPage = p;
    }
  }

  get svcTotalPagesArray(): (number | string)[] {
    const visiblePages = 3;
    let pages: (number | string)[] = [];
    if (this.svcTotalPages <= visiblePages + 2) {
      pages = Array.from({ length: this.svcTotalPages }, (_, i) => i + 1);
    } else {
      if (this.svcPage <= visiblePages) {
        pages = [...Array.from({ length: visiblePages }, (_, i) => i + 1), '...', this.svcTotalPages];
      } else if (this.svcPage >= this.svcTotalPages - visiblePages + 1) {
        pages = [1, '...', ...Array.from({ length: visiblePages }, (_, i) => this.svcTotalPages - visiblePages + i + 1)];
      } else {
        pages = [1, '...', this.svcPage - 1, this.svcPage, this.svcPage + 1, '...', this.svcTotalPages];
      }
    }
    return pages;
  }

  // Events pagination & filtering
  evSearch = '';
  evTypeFilter = 'All';
  expandedEventIndex: number | null = null;

  toggleEventExpand(idx: number): void {
    this.expandedEventIndex = this.expandedEventIndex === idx ? null : idx;
  }

  get filteredEvents() {
    const q = this.evSearch.trim().toLowerCase();
    const type = this.evTypeFilter;
    return this.events.filter(e => {
      if (type !== 'All' && e.type.toLowerCase() !== type.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      return (
        e.time.toLowerCase().includes(q) ||
        e.type.toLowerCase().includes(q) ||
        e.reason.toLowerCase().includes(q) ||
        e.message.toLowerCase().includes(q)
      );
    });
  }
  evItemsPerPage = 10;
  evPage = 1;

  get evTotalPages(): number {
    return Math.max(1, Math.ceil(this.filteredEvents.length / (this.evItemsPerPage || 10)));
  }

  get pagedEvents() {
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

  // Logs pagination & filtering
  logSearch = '';

  runLogQuery(): void {
    this.isQueryRunning = true;
    this.logPage = 1;
    setTimeout(() => {
      this.isQueryRunning = false;
    }, 350);
  }

  get filteredLogs() {
    const qTop = this.logSearch.trim().toLowerCase();
    const qInline = this.logFilterText.trim().toLowerCase();
    return this.logs.filter(l => {
      if (qInline && !l.msg.toLowerCase().includes(qInline) && !l.time.toLowerCase().includes(qInline)) {
        return false;
      }
      if (qTop && !l.msg.toLowerCase().includes(qTop) && !l.time.toLowerCase().includes(qTop)) {
        return false;
      }
      return true;
    });
  }
  logItemsPerPage = 10;
  logPage = 1;

  get logTotalPages(): number {
    return Math.max(1, Math.ceil(this.filteredLogs.length / (this.logItemsPerPage || 10)));
  }

  get pagedLogs() {
    const pageSize = this.logItemsPerPage && this.logItemsPerPage > 0 ? this.logItemsPerPage : 10;
    const start = (this.logPage - 1) * pageSize;
    return this.filteredLogs.slice(start, start + pageSize);
  }

  get logStartIndex(): number {
    const pageSize = this.logItemsPerPage && this.logItemsPerPage > 0 ? this.logItemsPerPage : 10;
    return this.filteredLogs.length === 0 ? 0 : (this.logPage - 1) * pageSize + 1;
  }

  get logEndIndex(): number {
    const pageSize = this.logItemsPerPage && this.logItemsPerPage > 0 ? this.logItemsPerPage : 10;
    return Math.min(this.logPage * pageSize, this.filteredLogs.length);
  }

  onLogItemsPerPageChange(): void {
    if (this.logItemsPerPage === null || this.logItemsPerPage === undefined || this.logItemsPerPage < 1) {
      this.logItemsPerPage = 10;
    }
    this.logPage = 1;
  }

  previousLogPage(): void {
    if (this.logPage > 1) {
      this.logPage--;
    }
  }

  nextLogPage(): void {
    if (this.logPage < this.logTotalPages) {
      this.logPage++;
    }
  }

  goToLogPage(p: any): void {
    if (p !== '...') {
      this.logPage = p;
    }
  }

  get logTotalPagesArray(): (number | string)[] {
    const visiblePages = 3;
    let pages: (number | string)[] = [];
    if (this.logTotalPages <= visiblePages + 2) {
      pages = Array.from({ length: this.logTotalPages }, (_, i) => i + 1);
    } else {
      if (this.logPage <= visiblePages) {
        pages = [...Array.from({ length: visiblePages }, (_, i) => i + 1), '...', this.logTotalPages];
      } else if (this.logPage >= this.logTotalPages - visiblePages + 1) {
        pages = [1, '...', ...Array.from({ length: visiblePages }, (_, i) => this.logTotalPages - visiblePages + i + 1)];
      } else {
        pages = [1, '...', this.logPage - 1, this.logPage, this.logPage + 1, '...', this.logTotalPages];
      }
    }
    return pages;
  }

  yaml: string[] = [];
  copiedYaml = false;
  private copyTimeout: any;
  isYamlFullscreen = false;

  copyYaml(): void {
    if (!this.yaml.length) return;
    const text = this.yaml.join('\n');
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        this.triggerCopiedState();
      }).catch(() => {
        this.fallbackCopyText(text);
      });
    } else {
      this.fallbackCopyText(text);
    }
  }

  private fallbackCopyText(text: string): void {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      this.triggerCopiedState();
    } catch (e) {
      console.error('Failed to copy YAML: ', e);
    }
  }

  private triggerCopiedState(): void {
    this.copiedYaml = true;
    if (this.copyTimeout) clearTimeout(this.copyTimeout);
    this.copyTimeout = setTimeout(() => {
      this.copiedYaml = false;
    }, 2000);
  }

  downloadYaml(): void {
    if (!this.yaml.length) return;
    const text = this.yaml.join('\n');
    const blob = new Blob([text], { type: 'text/yaml;charset=utf-8;' });
    const filename = `${this.workload.name || 'manifest'}.yaml`;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  isEventsFullscreen = false;
  isLogsFullscreen = false;

  toggleFullscreenYaml(): void {
    this.isYamlFullscreen = !this.isYamlFullscreen;
  }

  closeFullscreenYaml(): void {
    this.isYamlFullscreen = false;
  }

  toggleFullscreenEvents(): void {
    this.isEventsFullscreen = !this.isEventsFullscreen;
  }

  closeFullscreenEvents(): void {
    this.isEventsFullscreen = false;
  }

  toggleFullscreenLogs(): void {
    this.isLogsFullscreen = !this.isLogsFullscreen;
  }

  closeFullscreenLogs(): void {
    this.isLogsFullscreen = false;
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    if (this.openExportMenu && !target.closest('.k8s-export-wrap')) {
      this.openExportMenu = null;
    }
  }

  toggleExportMenu(name: string): void {
    this.openExportMenu = this.openExportMenu === name ? null : name;
  }

  exportPods(format: 'xlsx' | 'csv'): void {
    this.openExportMenu = null;
    const data = this.filteredPods;
    const columns: ExportColumn<any>[] = [
      { header: 'Pod Name', field: 'name' },
      { header: 'Status', field: 'status' },
      { header: 'Ready', field: 'ready' },
      { header: 'Restarts', field: 'restarts' },
      { header: 'Age', field: 'age' },
      { header: 'Node', field: 'node' },
      { header: 'IP', field: 'ip' },
      { header: 'CPU', field: 'cpu' },
      { header: 'Memory', field: 'mem' }
    ];
    const filename = `Pods_${this.workload.name || 'workload'}`;
    if (format === 'xlsx') {
      this.exportService.exportToExcel(data, columns, filename);
    } else {
      this.exportService.exportToCsv(data, columns, filename);
    }
  }

  exportServices(format: 'xlsx' | 'csv'): void {
    this.openExportMenu = null;
    const data = this.filteredServices;
    const columns: ExportColumn<any>[] = [
      { header: 'Service Name', field: 'name' },
      { header: 'Type', field: 'type' },
      { header: 'Cluster IP', field: 'clusterIp' },
      { header: 'External IP', field: 'externalIp' },
      { header: 'Ports', field: 'ports' },
      { header: 'Age', field: 'age' }
    ];
    const filename = `Services_${this.workload.name || 'workload'}`;
    if (format === 'xlsx') {
      this.exportService.exportToExcel(data, columns, filename);
    } else {
      this.exportService.exportToCsv(data, columns, filename);
    }
  }

  exportEvents(format: 'xlsx' | 'csv'): void {
    this.openExportMenu = null;
    const data = this.filteredEvents;
    const columns: ExportColumn<any>[] = [
      { header: 'Timestamp', field: 'time' },
      { header: 'Type', field: 'type' },
      { header: 'Reason', field: 'reason' },
      { header: 'Message', field: 'message' }
    ];
    const filename = `Events_${this.workload.name || 'workload'}`;
    if (format === 'xlsx') {
      this.exportService.exportToExcel(data, columns, filename);
    } else {
      this.exportService.exportToCsv(data, columns, filename);
    }
  }

  exportLogs(format: 'xlsx' | 'csv'): void {
    this.openExportMenu = null;
    const data = this.filteredLogs;
    const columns: ExportColumn<any>[] = [
      { header: 'Timestamp', field: 'time' },
      { header: 'Pod', field: 'pod' },
      { header: 'Stream', field: 'stream' },
      { header: 'Log Message', field: 'msg' }
    ];
    const filename = `Logs_${this.workload.name || 'workload'}`;
    if (format === 'xlsx') {
      this.exportService.exportToExcel(data, columns, filename);
    } else {
      this.exportService.exportToCsv(data, columns, filename);
    }
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.isYamlFullscreen) {
      this.closeFullscreenYaml();
    }
    if (this.isEventsFullscreen) {
      this.closeFullscreenEvents();
    }
    if (this.isLogsFullscreen) {
      this.closeFullscreenLogs();
    }
  }

  line(data: (number | null)[], w: number, h: number, min = 0, max = 180): string {
    const points = data
      .map((value, index) => value === null ? null : { value, index })
      .filter((point): point is { value: number; index: number } => point !== null);
    if (!points.length) return '';
    const lo = min;
    const hi = max > min ? max : min + 1;
    const point = (value: number, index: number): string => {
      const x = data.length === 1 ? w / 2 : (index / Math.max(data.length - 1, 1)) * w;
      const y = h - ((value - lo) / (hi - lo)) * h;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    };
    if (points.length === 1) {
      const [x, y] = point(points[0].value, points[0].index).split(',').map(Number);
      return `${Math.max(0, x - 1).toFixed(1)},${y.toFixed(1)} ${Math.min(w, x + 1).toFixed(1)},${y.toFixed(1)}`;
    }
    return points.map(item => point(item.value, item.index)).join(' ');
  }

  area(data: (number | null)[], w: number, h: number, min = 0, max = 180): string {
    if (!data.length) return '';
    return `0,${h} ${this.line(data, w, h, min, max)} ${w},${h}`;
  }

  onChartMouseMove(event: MouseEvent, chart: UsageChart): void {
    if (!chart.series.length) return;
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    const mouseX = event.clientX - rect.left;
    const pct = Math.max(0, Math.min(1, mouseX / rect.width));

    const svgX = +((pct * 700).toFixed(1));
    let tooltipPct = pct * 100;
    if (pct > 0.5) {
      tooltipPct = Math.max(2, pct * 100 - 46);
    } else {
      tooltipPct = Math.min(54, pct * 100 + 4);
    }

    this.netChart.hovered = false;
    this.usageCharts.forEach(c => {
      c.hovered = c.series.length > 0;
      if (!c.hovered) return;
      c.hoverCursorX = svgX;
      c.hoverTime = this.getTimeLabelForPct(pct, c.times);
      c.tooltipLeft = tooltipPct;

      c.series.forEach(s => {
        if (!s.data.length) return;
        const val = this.valueAtPercent(s.data, pct);
        if (val === null) return;
        s.hoverVal = +(val.toFixed(1));
        s.hoverY = Math.max(4, Math.min(116, +((120 - (val / c.maxValue) * 120).toFixed(1))));
      });
    });
  }

  onChartMouseLeave(): void {
    this.usageCharts.forEach(c => {
      c.hovered = false;
    });
  }

  onNetMouseMove(event: MouseEvent): void {
    if (!this.netChart.series.length) return;
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    const mouseX = event.clientX - rect.left;
    const pct = Math.max(0, Math.min(1, mouseX / rect.width));

    const svgX = +((pct * 300).toFixed(1));
    const timeLabel = this.getTimeLabelForPct(pct, this.netChart.times);

    let tooltipPct = pct * 100;
    if (pct > 0.45) {
      tooltipPct = Math.max(2, pct * 100 - 58);
    } else {
      tooltipPct = Math.min(48, pct * 100 + 4);
    }

    this.usageCharts.forEach(c => (c.hovered = false));

    this.netChart.hovered = true;
    this.netChart.hoverCursorX = svgX;
    this.netChart.hoverTime = timeLabel;
    this.netChart.tooltipLeft = tooltipPct;

    this.netChart.series.forEach(s => {
      if (!s.data.length) return;
      const val = this.valueAtPercent(s.data, pct);
      if (val === null) return;
      s.hoverVal = +(val.toFixed(4));
      s.hoverY = Math.max(3, Math.min(97, +((100 - (val / this.netChart.maxValue) * 100).toFixed(1))));
    });
  }

  onNetMouseLeave(): void {
    this.netChart.hovered = false;
  }

  private getTimeLabelForPct(pct: number, labels: string[]): string {
    if (!labels.length) return '-';
    const index = Math.round(pct * (labels.length - 1));
    return labels[index] || '-';
  }

  private valueAtPercent(data: (number | null)[], pct: number): number | null {
    const position = pct * (data.length - 1);
    let left = Math.floor(position);
    let right = Math.ceil(position);
    while (left >= 0 && data[left] === null) left--;
    while (right < data.length && data[right] === null) right++;
    if (left < 0) return right < data.length ? data[right] : null;
    if (right >= data.length) return data[left];
    if (left === right) return data[left];
    const fraction = (position - left) / (right - left);
    return data[left]! * (1 - fraction) + data[right]! * fraction;
  }

  goBack(): void {
    this.router.navigate(['/kubernetes-workload']);
  }

  onBreadcrumbClick(crumb: string): void {
    if (crumb === 'Kubernetes') {
      this.router.navigate(['/kubernetes']);
    } else if (crumb === this.cluster) {
      this.router.navigate(['/kubernetes-cluster'], { queryParams: { cluster: this.cluster } });
    } else if (crumb === 'Namespaces') {
      this.router.navigate(['/kubernetes-namespace'], { queryParams: { cluster: this.cluster } });
    } else if (crumb === 'Workloads') {
      this.router.navigate(['/kubernetes-workload'], { queryParams: { cluster: this.cluster, namespace: this.workload.namespace } });
    } else if (crumb === this.workload.namespace) {
      this.router.navigate(['/namespace-details'], {
        queryParams: { namespace: this.workload.namespace, name: this.workload.namespace, cluster: this.cluster }
      });
    }
  }

  onNodeClick(nodeName: string): void {
    this.router.navigate(['/node-details'], { queryParams: { node: nodeName, name: nodeName } });
  }

  onServiceClick(serviceName: string): void {
    this.router.navigate(['/service-details'], {
      queryParams: { service: serviceName, name: serviceName, namespace: this.workload.namespace, cluster: this.cluster }
    });
  }

  onPodClick(podName: string): void {
    this.router.navigate(['/pod-details'], {
      queryParams: {
        pod: podName,
        name: podName,
        namespace: this.workload.namespace,
        cluster: this.cluster
      }
    });
  }

  onNamespaceClick(nsName: string): void {
    this.router.navigate(['/namespace-details'], {
      queryParams: {
        namespace: nsName,
        name: nsName,
        cluster: this.cluster
      }
    });
  }
}