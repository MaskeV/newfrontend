import { Component, OnInit, OnDestroy, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { KubernetesTabHeaderComponent } from "../../kubernetes-tab-header/kubernetes-tab-header.component"
import { ExportService, ExportColumn } from '../../../../../services/export.service';
import { DateService } from '../../../../../services/date.service';
import { K8sApiService, K8S_TIME_RANGES, K8sDateRange, K8sTimeRange, num, getK8sChartTickIndexes } from '../../../../../services/k8s-api.service';
import { asRecord, asRows, axisTicks, niceMax, numberOf, pickNumber, readSeries, round, TimedValue } from '../../../../../services/k8s-data.util';
import { Subscription } from 'rxjs';

interface NodeCondition {
  label: string;
  ready: number;
  total: number;
}

interface KubernetesNode {
  name: string;
  status: 'Ready' | 'Warning' | 'NotReady';
  role: string;
  version: string;
  podsUsed: number;
  podsTotal: number;
  cpuUsage: number;
  memoryUsage: number;
  cpuRequests: number;
  memoryRequests: number;
  condition: string;
}

import { forkJoin } from 'rxjs';
import { percentOf, podCounts } from '../../../../../services/k8s-counts.util';

@Component({
  selector: 'app-kubernetes-node',
  standalone: true,
  imports: [CommonModule, FormsModule, KubernetesTabHeaderComponent],
  templateUrl: './kubernetes-node.component.html',
  styleUrls: ['./kubernetes-node.component.css']
})
export class KubernetesNodeComponent implements OnInit, OnDestroy {
  totalNodes = 0;
  healthyNodes = 0;
  healthyNodesPct = 0;
  nodesWithIssues = 0;
  nodesWithIssuesPct = 0;
  totalPods = 0;
  podsRunning = 0;
  podsSucceeded = 0;
  runningPct = 0;
  podsPending = 0;
  podsFailed = 0;
  podCapacity = 0;
  podCapacityUtilizedPct = 0;

  cpuUsagePct = 0;
  cpuUsageUsed = 0;
  cpuUsageTotal = 0;

  memoryUsagePct = 0;
  memoryUsageUsed = 0;
  memoryUsageTotal = 0;

  podsPct = 0;
  podsUsed = 0;
  podsTotal = 0;

  cpuRequestsPct = 0;
  cpuRequestsUsed = 0;
  cpuRequestsTotal = 0;

  clusterCpu = '-';
  clusterMemory = '-';
  clusterPods = 0;

  nodeHealth = [
    { label: 'Ready', count: 0, total: 0, pct: 0, color: '#22c55e' },
    { label: 'NotReady', count: 0, total: 0, pct: 0, color: '#f97316' },
    { label: 'Unknown', count: 0, total: 0, pct: 0, color: '#ef4444' }
  ];

  nodeConditions: NodeCondition[] = [];

  nodes: KubernetesNode[] = [];
  loading = false;
  loadError = false;

  selectedCluster = '';
  clusters: string[] = [];
  timeRanges = K8S_TIME_RANGES;
  timeRange = 'Last 30 minutes';
  private dateRange: K8sDateRange | null = null;
  private dateRangeSubscription = new Subscription();
  private get requestRange(): K8sTimeRange { return this.dateRange ?? this.timeRange; }
  clusterDropdownOpen = false;
  searchTerm = '';

  currentPage = 1;
  itemsPerPage = 10;
  private serverTotalRows = 0;
  private serverTotalPages = 1;
  private tableRequest?: Subscription;

  /** The API has no search/status params, so filtering needs the full list. */
  private get isFiltering(): boolean { return this.statusFilter !== 'All' || !!this.searchTerm?.trim(); }
  private get pageSize(): number { return this.itemsPerPage > 0 ? Math.min(this.itemsPerPage, 500) : 10; }
  get totalRows(): number { return this.isFiltering ? this.filteredNodes.length : this.serverTotalRows; }

  onFilterChange(): void {
    this.currentPage = 1;
    this.loadTable();
  }

  statusFilter = 'All';
  statusMenuOpen = false;
  readonly statusOptions = ['All', 'Ready', 'Warning', 'NotReady'];

  exportMenuOpen = false;

  toggleStatusMenu(): void {
    this.statusMenuOpen = !this.statusMenuOpen;
  }

  setStatusFilter(status: string): void {
    this.statusFilter = status;
    this.statusMenuOpen = false;
    this.onFilterChange();
  }

  toggleExportMenu(): void {
    this.exportMenuOpen = !this.exportMenuOpen;
  }

  exportNodes(format: 'xlsx' | 'csv'): void {
    this.exportMenuOpen = false;
    this.api.tableNodes(this.selectedCluster, this.requestRange).subscribe(rows => {
      if (rows) this.writeExport(format, this.filterNodes(this.toNodes(rows)));
    });
  }

  private writeExport(format: 'xlsx' | 'csv', fullDataset: KubernetesNode[]): void {
    const columns: ExportColumn<KubernetesNode>[] = [
      { header: 'Node Name', field: 'name' },
      { header: 'Status', field: 'status' },
      { header: 'Condition', field: 'condition' },
      { header: 'Role', field: 'role' },
      { header: 'Version', field: 'version' },
      { header: 'Pods Allocated', valueFormatter: n => `${n.podsUsed} / ${n.podsTotal}` },
      { header: 'CPU Usage (%)', field: 'cpuUsage' },
      { header: 'CPU Requests (%)', field: 'cpuRequests' },
      { header: 'Memory Usage (%)', field: 'memoryUsage' },
      { header: 'Memory Requests (%)', field: 'memoryRequests' }
    ];

    const fileName = `Nodes_${this.selectedCluster || 'cluster'}`;
    if (format === 'xlsx') {
      this.exportService.exportToExcel(fullDataset, columns, fileName);
    } else {
      this.exportService.exportToCsv(fullDataset, columns, fileName);
    }
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    if (this.statusMenuOpen && !target.closest('.status-filter-wrap')) {
      this.statusMenuOpen = false;
    }
    if (this.exportMenuOpen && !target.closest('.k8s-export-wrap')) {
      this.exportMenuOpen = false;
    }
  }

  get filteredNodes(): KubernetesNode[] {
    return this.filterNodes(this.nodes);
  }

  private filterNodes(nodes: KubernetesNode[]): KubernetesNode[] {
    return nodes.filter(n => {
      const matchesStatus = this.statusFilter === 'All' || n.status === this.statusFilter;
      if (!this.searchTerm?.trim()) {
        return matchesStatus;
      }
      const term = this.searchTerm.toLowerCase();
      const matchesSearch =
        n.name.toLowerCase().includes(term) ||
        n.role.toLowerCase().includes(term) ||
        n.version.toLowerCase().includes(term) ||
        n.status.toLowerCase().includes(term) ||
        n.condition.toLowerCase().includes(term);
      return matchesStatus && matchesSearch;
    });
  }

  get totalPages(): number {
    return this.isFiltering ? Math.max(1, Math.ceil(this.filteredNodes.length / this.pageSize)) : this.serverTotalPages;
  }

  get pagedNodes(): KubernetesNode[] {
    if (!this.isFiltering) return this.nodes;   // already one page
    const start = (this.currentPage - 1) * this.pageSize;
    return this.filteredNodes.slice(start, start + this.pageSize);
  }

  get startIndex(): number {
    return this.totalRows === 0 ? 0 : (this.currentPage - 1) * this.pageSize + 1;
  }

  get endIndex(): number {
    return Math.min(this.currentPage * this.pageSize, this.totalRows);
  }

  onItemsPerPageChange(): void {
    if (!this.itemsPerPage || this.itemsPerPage < 1) this.itemsPerPage = 10;
    this.onFilterChange();
  }

  previousPage(): void {
    if (this.currentPage > 1) {
      this.goToPage(this.currentPage - 1);
    }
  }

  nextPage(): void {
    if (this.currentPage < this.totalPages) {
      this.goToPage(this.currentPage + 1);
    }
  }

  goToPage(page: any): void {
    if (page !== '...') {
      this.currentPage = page;
      if (!this.isFiltering) this.loadTable();
    }
  }

  get totalPagesArray(): (number | string)[] {
    const visiblePages = 3;
    let pages: (number | string)[] = [];
    if (this.totalPages <= visiblePages + 2) {
      pages = Array.from({ length: this.totalPages }, (_, i) => i + 1);
    } else {
      if (this.currentPage <= visiblePages) {
        pages = [...Array.from({ length: visiblePages }, (_, i) => i + 1), '...', this.totalPages];
      } else if (this.currentPage >= this.totalPages - visiblePages + 1) {
        pages = [1, '...', ...Array.from({ length: visiblePages }, (_, i) => this.totalPages - visiblePages + i + 1)];
      } else {
        pages = [1, '...', this.currentPage - 1, this.currentPage, this.currentPage + 1, '...', this.totalPages];
      }
    }
    return pages;
  }

  // --- Resource Analysis Section ---
  resourceCollapsed = false;
  resourceMenuOpen = false;

  toggleResourceCollapsed(): void {
    this.resourceCollapsed = !this.resourceCollapsed;
  }

  toggleResourceMenu(): void {
    this.resourceMenuOpen = !this.resourceMenuOpen;
  }

  resourceTimeLabels: string[] = [];

  // Chart scale and reference lines (all values come from the API; null = not reported)
  cpuMax = 100;
  cpuTicks = axisTicks(100);
  cpuLimitsPct: number | null = null;
  cpuRequestsPctVal: number | null = null;
  cpuLimitsY: number | null = null;
  cpuRequestsY: number | null = null;

  cpuHovered = false;
  cpuHoverTime = '';
  cpuHoverUsage = 0;
  cpuHoverUsageY = 145;
  cpuHoverCursorX = 52;
  cpuTooltipLeft = 40;

  memMax = 100;
  memTicks = axisTicks(100);
  memLimitsPct: number | null = null;
  memRequestsPctVal: number | null = null;
  memLimitsY: number | null = null;
  memRequestsY: number | null = null;

  memHovered = false;
  memHoverTime = '';
  memHoverUsage = 0;
  memHoverUsageY = 145;
  memHoverCursorX = 52;
  memTooltipLeft = 45;

  cpuLinePath = '';
  cpuAreaPath = '';
  memLinePath = '';
  memAreaPath = '';

  private cpuSeries: TimedValue[] = [];
  private memSeries: TimedValue[] = [];
  chartLoaded = false;

  get hasCpuData(): boolean { return this.cpuSeries.length > 0; }
  get hasMemData(): boolean { return this.memSeries.length > 0; }

  private chartY(value: number, max: number): number {
    return 145 - (value / max) * 125;
  }

  private buildResourcePath(series: TimedValue[], max: number): { line: string; area: string } {
    if (!series.length) return { line: '', area: '' };
    // A single sample is drawn as a flat line so it is still visible.
    const values = series.length === 1 ? [series[0].value, series[0].value] : series.map(p => p.value);
    const step = (525 - 52) / (values.length - 1);
    const points = values.map((v, i) => ({ x: 52 + i * step, y: this.chartY(v, max) }));
    const line = 'M ' + points.map(p => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ');
    return { line, area: `${line} L 525 145 L 52 145 Z` };
  }

  private cpuRequestsCount: number | null = null;
  private memRequestsCount: number | null = null;

  private applyResourceChart(response: unknown): void {
    const payload = asRecord(response);
    const points = asRows(payload['series']);
    this.chartLoaded = true;
    this.cpuSeries = readSeries(points, ['cpu_usage_pct', 'cpu_pct_of_allocatable']);
    this.memSeries = readSeries(points, ['memory_usage_pct', 'memory_pct_of_allocatable']);

    // Request / limit lines: from the chart response when it has them.
    const latest = (names: string[], pattern: RegExp) => {
      const series = readSeries(points, names, pattern);
      return series.length ? series[series.length - 1].value : null;
    };
    const cpuLimit = pickNumber(payload, 'cpuLimitLinePct', 'cpuLimitsPct')
      ?? latest(['cpu_limits_pct_of_allocatable'], /^cpu_limits?.*pct/i);
    const memLimit = pickNumber(payload, 'memoryLimitLinePct', 'memoryLimitsPct')
      ?? latest(['memory_limits_pct_of_allocatable'], /^memory_limits?.*pct/i);
    this.cpuRequestsPctVal = pickNumber(payload, 'cpuRequestLinePct', 'cpuRequestsPct')
      ?? latest(['cpu_requests_pct_of_allocatable'], /^cpu_requests?.*pct/i) ?? this.cpuRequestsCount;
    this.memRequestsPctVal = pickNumber(payload, 'memoryRequestLinePct', 'memoryRequestsPct')
      ?? latest(['memory_requests_pct_of_allocatable'], /^memory_requests?.*pct/i) ?? this.memRequestsCount;
    this.cpuLimitsPct = cpuLimit;
    this.memLimitsPct = memLimit;
    this.drawResourceChart();
  }

  private drawResourceChart(): void {
    this.cpuMax = niceMax([...this.cpuSeries.map(p => p.value), this.cpuLimitsPct ?? 0, this.cpuRequestsPctVal ?? 0], 100);
    this.memMax = niceMax([...this.memSeries.map(p => p.value), this.memLimitsPct ?? 0, this.memRequestsPctVal ?? 0], 100);
    this.cpuTicks = axisTicks(this.cpuMax);
    this.memTicks = axisTicks(this.memMax);
    const y = (v: number | null, max: number) => (v === null ? null : this.chartY(v, max));
    this.cpuLimitsY = y(this.cpuLimitsPct, this.cpuMax);
    this.cpuRequestsY = y(this.cpuRequestsPctVal, this.cpuMax);
    this.memLimitsY = y(this.memLimitsPct, this.memMax);
    this.memRequestsY = y(this.memRequestsPctVal, this.memMax);
    ({ line: this.cpuLinePath, area: this.cpuAreaPath } = this.buildResourcePath(this.cpuSeries, this.cpuMax));
    ({ line: this.memLinePath, area: this.memAreaPath } = this.buildResourcePath(this.memSeries, this.memMax));
    const times = (this.cpuSeries.length ? this.cpuSeries : this.memSeries).map(p => p.time);
    this.resourceTimeLabels = getK8sChartTickIndexes(times.length, 8).map(i => times[i]);
  }

  onChartMouseMove(event: MouseEvent, type: 'cpu' | 'mem'): void {
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    const mouseX = event.clientX - rect.left;
    const pct = Math.max(0, Math.min(1, mouseX / rect.width));

    const svgX = 52 + pct * (525 - 52);
    let tooltipPct = pct * 100;
    if (pct > 0.52) {
      tooltipPct = Math.max(2, pct * 100 - 45);
    } else {
      tooltipPct = Math.min(58, pct * 100 + 4);
    }
    const at = (series: TimedValue[]) => series[Math.round(pct * (series.length - 1))];

    // Synchronize hover state across both charts
    const cpu = at(this.cpuSeries);
    this.cpuHovered = !!cpu;
    if (cpu) {
      this.cpuHoverCursorX = svgX;
      this.cpuTooltipLeft = tooltipPct;
      this.cpuHoverTime = cpu.time;
      this.cpuHoverUsage = round(cpu.value, 1);
      this.cpuHoverUsageY = this.chartY(cpu.value, this.cpuMax);
    }
    const mem = at(this.memSeries);
    this.memHovered = !!mem;
    if (mem) {
      this.memHoverCursorX = svgX;
      this.memTooltipLeft = tooltipPct;
      this.memHoverTime = mem.time;
      this.memHoverUsage = round(mem.value, 1);
      this.memHoverUsageY = this.chartY(mem.value, this.memMax);
    }
  }

  onChartMouseLeave(): void {
    this.cpuHovered = false;
    this.memHovered = false;
  }

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private exportService: ExportService,
    private api: K8sApiService,
    private dateService: DateService
  ) { }

  ngOnInit(): void {
    this.dateRangeSubscription = this.dateService.date$.subscribe(dates => {
      if (!dates.startdateTime || !dates.enddateTime) return;
      const nextRange = { st: dates.startdateTime, et: dates.enddateTime };
      if (this.dateRange && this.dateRange.st === nextRange.st && this.dateRange.et === nextRange.et) return;
      this.dateRange = nextRange;
      if (this.selectedCluster) this.load();
    });
    this.api.clusters().subscribe(res => {
      this.clusters = Object.keys(res ?? {});
      this.route.queryParamMap.subscribe(params => {
        this.selectedCluster = params.get('cluster') || this.selectedCluster || this.clusters[0] || '';
        this.load();
      });
    });
  }

  ngOnDestroy(): void {
    this.dateRangeSubscription.unsubscribe();
  }

  /** Loads the summary cards and the nodes table of the selected cluster. */
  load(): void {
    if (!this.selectedCluster) return;
    this.loadError = false;
    this.currentPage = 1;
    this.loadTable();
    this.cpuRequestsCount = this.memRequestsCount = null;
    this.chartLoaded = false;
    this.api.chartNodes(this.selectedCluster, this.requestRange).subscribe(chart => this.applyResourceChart(chart));
    forkJoin({
      c: this.api.countNodes(this.selectedCluster, this.requestRange),
      workloads: this.api.countWorkloads(this.selectedCluster, this.requestRange)
    }).subscribe(({ c, workloads }) => {
      if (!c) { this.loadError = true; return; }
      this.totalNodes = num(c.totalNodes);
      this.healthyNodes = num(c.healthyNodes);
      this.healthyNodesPct = num(c.healthyNodesPct);
      this.nodesWithIssues = num(c.nodesWithIssues);
      this.nodesWithIssuesPct = num(c.nodesWithIssuesPct);
      const pods = podCounts(workloads, c);
      this.totalPods = pods.total;
      this.podsRunning = pods.running;
      this.podsSucceeded = pods.succeeded;
      this.podsPending = pods.pending;
      this.podsFailed = pods.failed;
      this.runningPct = percentOf(pods.running, pods.total);
      this.podCapacity = num(c.podCapacity);
      this.podCapacityUtilizedPct = num(c.podCapacityUtilizedPct);
      this.cpuUsagePct = num(c.cpuUsagePct);
      this.cpuUsageUsed = num(c.cpuUsageUsedCores);
      this.cpuUsageTotal = num(c.cpuAllocatableCores);
      this.memoryUsagePct = num(c.memoryUsagePct);
      this.memoryUsageUsed = num(c.memoryUsedGiB);
      this.memoryUsageTotal = num(c.memoryAllocatableGiB);
      this.podsPct = num(c.podCapacityUtilizedPct);
      this.podsTotal = num(c.podCapacity);
      this.cpuRequestsPct = num(c.cpuRequestsPct);
      this.cpuRequestsUsed = num(c.cpuRequestsUsedCores);
      this.cpuRequestsTotal = num(c.cpuAllocatableCores);
      this.clusterCpu = `${num(c.cpuAllocatableCores)} vCPU`;
      this.clusterMemory = `${num(c.memoryAllocatableGiB)} GiB`;
      this.clusterPods = num(c.podCapacity);
      const colors: Record<string, string> = { Ready: '#22c55e', NotReady: '#f97316', Unknown: '#ef4444' };
      this.nodeHealth = (c.nodeHealth ?? []).map((h: any) => ({
        label: h.label, count: num(h.count), total: num(h.total), pct: num(h.pct), color: colors[h.label] ?? '#94a3b8'
      }));
      this.nodeConditions = c.nodeConditions ?? [];
      // The two requests may finish in either order, so fill the request lines from the counts too.
      this.cpuRequestsCount = numberOf(c.cpuRequestsPct);
      this.memRequestsCount = numberOf(c.memoryRequestsPct);
      this.cpuRequestsPctVal ??= this.cpuRequestsCount;
      this.memRequestsPctVal ??= this.memRequestsCount;
      this.drawResourceChart();
      this.podsUsed = num(c.podsUsed);
    });
  }

  private loadTable(): void {
    if (!this.selectedCluster) return;
    this.tableRequest?.unsubscribe();   // drop a slower, older page
    this.loading = true;
    const done = (rows: any[] | null) => {
      this.loading = false;
      this.loadError ||= !rows;
      this.nodes = this.toNodes(rows ?? []);
    };
    if (this.isFiltering) {
      this.tableRequest = this.api.tableNodes(this.selectedCluster, this.requestRange).subscribe(done);
      return;
    }
    this.tableRequest = this.api
      .tablePage('nodes', { cluster: this.selectedCluster }, this.requestRange, this.currentPage, this.pageSize)
      .subscribe(res => {
        this.serverTotalRows = res?.totalRows ?? 0;
        this.serverTotalPages = Math.max(1, res?.totalPages ?? 1);
        done(res?.rows ?? null);
      });
  }

  private toNodes(rows: any[]): KubernetesNode[] {
    return rows.map(r => ({
      ...r,
      role: r.role ?? '-',
      version: r.version ?? '-',
      condition: r.condition ?? '-',
      podsUsed: num(r.podsUsed), podsTotal: num(r.podsTotal),
      cpuUsage: num(r.cpuUsage), memoryUsage: num(r.memoryUsage),
      cpuRequests: num(r.cpuRequests), memoryRequests: num(r.memoryRequests)
    }));
  }

  healthCount(label: string): number {
    return this.nodeHealth.find(h => h.label === label)?.count ?? 0;
  }

  onTimeRangeChange(): void {
    this.dateRange = null;
    this.load();
  }

  toggleClusterDropdown(): void {
    this.clusterDropdownOpen = !this.clusterDropdownOpen;
  }

  selectedNode: KubernetesNode | null = null;

  onNodeClick(node: KubernetesNode): void {
    this.selectedNode = node;
    this.router.navigate(['/node-details'], {
      queryParams: {
        node: node.name,
        name: node.name,
        cluster: this.selectedCluster,
        status: node.status,
        role: node.role,
        version: node.version,
        podsUsed: node.podsUsed,
        podsTotal: node.podsTotal
      }
    });
  }

  selectCluster(cluster: string): void {
    this.selectedCluster = cluster;
    this.clusterDropdownOpen = false;
    this.load();
  }

  getCircleDashoffset(pct: number): number {
    return 226.2 * (1 - pct / 100);
  }

  donutStyle(pct: number, color: string): { [key: string]: string } {
    const deg = (pct / 100) * 360;
    return {
      background: `conic-gradient(${color} 0deg ${deg}deg, #e5e7eb ${deg}deg 360deg)`
    };
  }

  cpuUsageBarColor(pct: number): string {
    return pct >= 75 ? '#ef4444' : '#3b82f6';
  }

  memoryUsageBarColor(pct: number): string {
    return pct >= 80 ? '#ef4444' : '#10b981';
  }

  cpuRequestsBarColor(pct: number): string {
    return pct >= 70 ? '#f97316' : '#3b82f6';
  }

  memoryRequestsBarColor(pct: number): string {
    return pct >= 75 ? '#ef4444' : '#3b82f6';
  }

  statusPillClass(status: string): string {
    switch (status) {
      case 'Ready':
        return 'status-ready';
      case 'Warning':
        return 'status-warning';
      case 'NotReady':
        return 'status-notready';
      default:
        return '';
    }
  }

  statusDotClass(status: string): string {
    switch (status) {
      case 'Ready':
        return 'dot-green';
      case 'Warning':
        return 'dot-orange';
      case 'NotReady':
        return 'dot-red';
      default:
        return '';
    }
  }

  conditionDotClass(condition: string): string {
    switch (condition) {
      case 'Ready':
      case 'DiskPressure':
      case 'PIDPressure':
        return 'dot-green';
      case 'MemoryPressure':
        return 'dot-orange';
      case 'NotReady':
        return 'dot-red';
      default:
        return 'dot-green';
    }
  }
}