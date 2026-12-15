import { Component, OnInit, OnDestroy, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { forkJoin, Subscription } from 'rxjs';
import { DateService } from '../../../../../../services/date.service';
import {
  dash,
  getK8sChartTickIndexes,
  K8sApiService,
  K8S_TIME_RANGES,
  K8sDateRange,
  K8sTimeRange,
  parseK8sTimeBucket
} from '../../../../../../services/k8s-api.service';
import { trimTrailingEmpty, asRecord, asRows, axisTicks, formatClock, niceMax, pickNumber, readSeries } from '../../../../../../services/k8s-data.util';
import { ExportService, ExportColumn } from '../../../../../../services/export.service';

interface Series {
  name: string;
  color: string;
  dash?: boolean;
  area?: boolean;
  data: number[];
  path?: string;
  areaPath?: string;
  hoverVal?: number;
  hoverY?: number;
}
interface Chart {
  integer?: boolean;   // counts: whole-number axis and tooltip
  title: string;
  icon: string;
  iconColor: string;
  max: number;
  unit: string;
  ticks: number[];
  series: Series[];
  yTicks?: { y: number; label: string }[];
  xTicks?: { x: number; label: string }[];
  hovered?: boolean;
  hoverCursorX?: number;
  hoverTime?: string;
  tooltipLeft?: number;
  timeLabels?: string[];
  tooltipTimeLabels?: string[];
}

@Component({
  selector: 'app-node-details',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './node-details.component.html',
  styleUrls: ['./node-details.component.css']
})
export class NodeDetailsComponent implements OnInit, OnDestroy {
  node = {
    name: '', status: '-', cluster: '', ip: '-', kubelet: '-', created: '-', podCount: null as number | null
  };

  tabs = ['Overview', 'Pods', 'Node events', 'Logs', 'YAML'];
  activeTab = 'Overview';
  aggregation = 'none';
  private dateRange: K8sDateRange | null = null;
  private dateRangeSubscription = new Subscription();
  private loadId = 0;
  private get requestRange(): K8sTimeRange { return this.dateRange ?? K8S_TIME_RANGES[1]; }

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
    more: 'M5 12h.01 M12 12h.01 M19 12h.01'
  };

  kpis: any[] = [];

  charts: Chart[] = [];
  donuts: any[] = [];
  conditions: any[] = [];
  pods: any[] = [];
  private podNamespaces: string[] = [];
  private podServer = { total: 0, pages: 1 };
  private evServer = { total: 0, pages: 1 };
  private podRequest?: Subscription;
  private evRequest?: Subscription;
  // Search is not supported by the API, so searching loads the full list.
  get podTotal(): number { return this.search.trim() ? this.filteredPods.length : this.podServer.total; }
  get evTotal(): number { return this.evSearch.trim() ? this.filteredEvents.length : this.evServer.total; }
  events: any[] = [];
  unavailableSections: string[] = [];

  private _search: string = '';
  get search(): string { return this._search; }
  set search(v: string) { this._search = v; this.podPage = 1; }
  statusFilter = 'All';
  private _nsFilter: string = 'All';
  get nsFilter(): string { return this._nsFilter; }
  set nsFilter(v: string) { this._nsFilter = v; this.podPage = 1; }

  // Pods pagination
  podItemsPerPage = 10;
  private _podPage: number = 1;
  get podPage(): number { return this._podPage; }
  set podPage(v: number) { this._podPage = v; this.loadPods(); }

  // Backward compatibility alias for page
  get page(): number { return this.podPage; }
  set page(val: number) { this.podPage = val; }

  get filteredPods() {
    const q = this.search.trim().toLowerCase();
    return this.pods.filter(p =>
      (!q || p.name.toLowerCase().includes(q)) &&
      (this.statusFilter === 'All' || p.status === this.statusFilter) &&
      (this.nsFilter === 'All' || p.ns === this.nsFilter));
  }

  get namespaceOptions(): string[] {
    return this.podNamespaces;
  }

  get podTotalPages(): number {
    return this.search.trim() ? Math.max(1, Math.ceil(this.filteredPods.length / (this.podItemsPerPage || 10))) : this.podServer.pages;
  }

  get pagedPods() {
    const pageSize = this.podItemsPerPage && this.podItemsPerPage > 0 ? this.podItemsPerPage : 10;
    const start = (this.podPage - 1) * pageSize;
    return this.search.trim() ? this.filteredPods.slice(start, start + pageSize) : this.filteredPods;
  }

  get podStartIndex(): number {
    const pageSize = this.podItemsPerPage && this.podItemsPerPage > 0 ? this.podItemsPerPage : 10;
    return this.podTotal === 0 ? 0 : (this.podPage - 1) * pageSize + 1;
  }

  get podEndIndex(): number {
    const pageSize = this.podItemsPerPage && this.podItemsPerPage > 0 ? this.podItemsPerPage : 10;
    return Math.min(this.podPage * pageSize, this.podTotal);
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

  // Node Events pagination
  private _evSearch: string = '';
  get evSearch(): string { return this._evSearch; }
  set evSearch(v: string) { this._evSearch = v; this.evPage = 1; }
  get filteredEvents() {
    const q = this.evSearch.trim().toLowerCase();
    if (!q) return this.events;
    return this.events.filter(e => e.time.toLowerCase().includes(q) || e.type.toLowerCase().includes(q) || e.reason.toLowerCase().includes(q) || e.msg.toLowerCase().includes(q));
  }
  evItemsPerPage = 10;
  private _evPage: number = 1;
  get evPage(): number { return this._evPage; }
  set evPage(v: number) { this._evPage = v; this.loadEvents(); }

  get evTotalPages(): number {
    return this.evSearch.trim() ? Math.max(1, Math.ceil(this.filteredEvents.length / (this.evItemsPerPage || 10))) : this.evServer.pages;
  }

  get pagedEvents() {
    const pageSize = this.evItemsPerPage && this.evItemsPerPage > 0 ? this.evItemsPerPage : 10;
    const start = (this.evPage - 1) * pageSize;
    return this.evSearch.trim() ? this.filteredEvents.slice(start, start + pageSize) : this.filteredEvents;
  }

  get evStartIndex(): number {
    const pageSize = this.evItemsPerPage && this.evItemsPerPage > 0 ? this.evItemsPerPage : 10;
    return this.evTotal === 0 ? 0 : (this.evPage - 1) * pageSize + 1;
  }

  get evEndIndex(): number {
    const pageSize = this.evItemsPerPage && this.evItemsPerPage > 0 ? this.evItemsPerPage : 10;
    return Math.min(this.evPage * pageSize, this.evTotal);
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

  // Node conditions pagination
  condSearch = '';
  get filteredConditions() {
    const q = this.condSearch.trim().toLowerCase();
    if (!q) return this.conditions;
    return this.conditions.filter(c => c.name.toLowerCase().includes(q) || c.status.toLowerCase().includes(q) || c.since.toLowerCase().includes(q));
  }
  condItemsPerPage = 10;
  condPage = 1;

  get condTotalPages(): number {
    return Math.max(1, Math.ceil(this.filteredConditions.length / (this.condItemsPerPage || 10)));
  }

  get pagedConditions() {
    const pageSize = this.condItemsPerPage && this.condItemsPerPage > 0 ? this.condItemsPerPage : 10;
    const start = (this.condPage - 1) * pageSize;
    return this.filteredConditions.slice(start, start + pageSize);
  }

  get condStartIndex(): number {
    const pageSize = this.condItemsPerPage && this.condItemsPerPage > 0 ? this.condItemsPerPage : 10;
    return this.filteredConditions.length === 0 ? 0 : (this.condPage - 1) * pageSize + 1;
  }

  get condEndIndex(): number {
    const pageSize = this.condItemsPerPage && this.condItemsPerPage > 0 ? this.condItemsPerPage : 10;
    return Math.min(this.condPage * pageSize, this.filteredConditions.length);
  }

  onCondItemsPerPageChange(): void {
    if (this.condItemsPerPage === null || this.condItemsPerPage === undefined || this.condItemsPerPage < 1) {
      this.condItemsPerPage = 10;
    }
    this.condPage = 1;
  }

  previousCondPage(): void {
    if (this.condPage > 1) {
      this.condPage--;
    }
  }

  nextCondPage(): void {
    if (this.condPage < this.condTotalPages) {
      this.condPage++;
    }
  }

  goToCondPage(p: any): void {
    if (p !== '...') {
      this.condPage = p;
    }
  }

  get condTotalPagesArray(): (number | string)[] {
    const visiblePages = 3;
    let pages: (number | string)[] = [];
    if (this.condTotalPages <= visiblePages + 2) {
      pages = Array.from({ length: this.condTotalPages }, (_, i) => i + 1);
    } else {
      if (this.condPage <= visiblePages) {
        pages = [...Array.from({ length: visiblePages }, (_, i) => i + 1), '...', this.condTotalPages];
      } else if (this.condPage >= this.condTotalPages - visiblePages + 1) {
        pages = [1, '...', ...Array.from({ length: visiblePages }, (_, i) => this.condTotalPages - visiblePages + i + 1)];
      } else {
        pages = [1, '...', this.condPage - 1, this.condPage, this.condPage + 1, '...', this.condTotalPages];
      }
    }
    return pages;
  }

  openExportMenu: string | null = null;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private exportService: ExportService,
    private api: K8sApiService,
    private dateService: DateService
  ) { }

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

  exportConditions(format: 'xlsx' | 'csv'): void {
    this.openExportMenu = null;
    const data = this.filteredConditions;
    const columns: ExportColumn<any>[] = [
      { header: 'Condition', field: 'name' },
      { header: 'Status', field: 'status' },
      { header: 'Last Transition', field: 'since' }
    ];
    const filename = `Conditions_${this.node.name || 'node'}`;
    if (format === 'xlsx') {
      this.exportService.exportToExcel(data, columns, filename);
    } else {
      this.exportService.exportToCsv(data, columns, filename);
    }
  }

  exportPods(format: 'xlsx' | 'csv'): void {
    this.openExportMenu = null;
    const data = this.filteredPods;
    const columns: ExportColumn<any>[] = [
      { header: 'Pod Name', field: 'name' },
      { header: 'Namespace', field: 'ns' },
      { header: 'Status', field: 'status' },
      { header: 'Ready', field: 'ready' },
      { header: 'Restarts', field: 'restarts' },
      { header: 'CPU Usage', field: 'cpu' },
      { header: 'Memory Usage', field: 'mem' },
      { header: 'Age', field: 'age' }
    ];
    const filename = `Pods_${this.node.name || 'node'}`;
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
      { header: 'Message', field: 'msg' }
    ];
    const filename = `Events_${this.node.name || 'node'}`;
    if (format === 'xlsx') {
      this.exportService.exportToExcel(data, columns, filename);
    } else {
      this.exportService.exportToCsv(data, columns, filename);
    }
  }

  resetFilters() {
    this.search = '';
    this.statusFilter = 'All';
    this.nsFilter = 'All';
    this.podPage = 1;
  }

  ngOnInit(): void {
    this.dateRangeSubscription = this.dateService.date$.subscribe(dates => {
      if (!dates.startdateTime || !dates.enddateTime) return;
      const nextRange = { st: dates.startdateTime, et: dates.enddateTime };
      if (this.dateRange && this.dateRange.st === nextRange.st && this.dateRange.et === nextRange.et) return;
      this.dateRange = nextRange;
      if (this.node.name) this.loadNode();
    });
    this.route.queryParamMap.subscribe(params => {
      this.node.name = params.get('name') || params.get('node') || '';
      this.node.cluster = params.get('cluster') || '';
      if (this.node.name) this.loadNode();
    });
  }

  ngOnDestroy(): void {
    this.dateRangeSubscription.unsubscribe();
  }

  private loadNode(): void {
    const requestId = ++this.loadId;
    const range = this.requestRange;
    this.unavailableSections = [];
    this.podPage = 1;   // the setters load page 1
    this.evPage = 1;
    this.api.tablePods(this.node.name, range).subscribe(rows =>
      this.podNamespaces = [...new Set((rows ?? []).map((r: any) => r.namespace).filter(Boolean))] as string[]);
    forkJoin({
      details: this.api.detailsNode(this.node.name, range),
      chart: this.api.chartNode(this.node.name, range, undefined, this.aggregation),
      conditions: this.api.tableNodeConditions(this.node.name, range)
    }).subscribe(data => {
      if (requestId !== this.loadId) return;
      if (!data.details) this.unavailableSections.push('Node summary');
      if (!data.chart) this.unavailableSections.push('Resource charts');
      if (!data.conditions) this.unavailableSections.push('Conditions');

      const details: any = data.details || {};
      const cpu = details.cpu || {};
      const memory = details.memory || {};
      const filesystem = details.filesystem || {};
      const podStats = details.pods || {};
      this.node = {
        ...this.node,
        status: dash(details.status),
        kubelet: dash(details.version),
        podCount: typeof podStats.running === 'number' ? podStats.running : null
      };
      // healthy = Ready is True, and every other condition is not True
      const condRows = ((data.conditions || []) as any[]).map(row => {
        const name = dash(row.name ?? row.type), status = dash(row.status);
        const healthy = name === 'Ready' ? status === 'True' : status !== 'True';
        return { name, status: status === '-' ? 'Not reported' : status, healthy };
      });
      const badCount = condRows.filter(r => !r.healthy).length;
      const cond = {
        value: condRows.length === 0 ? '-' : badCount === 0 ? 'Healthy' : `${badCount} Unhealthy`,
        sub: condRows.length === 0 ? 'No conditions reported' : `${condRows.length - badCount} of ${condRows.length} conditions OK`,
        tone: badCount === 0 ? 'tone-green' : 'tone-red',
        bad: badCount, rows: condRows
      };
      this.kpis = [
        { icon: 'cpu', tip: 'CPU this node can allocate to pods, with current usage as a percentage of it.', label: 'CPU (Allocatable)', value: this.format(cpu.allocatableCores, ' Cores'), sub: `Usage ${this.format(cpu.usagePctOfAllocatable, '%')}`, tone: 'tone-blue' },
        { icon: 'memory', tip: 'Memory this node can allocate to pods, with current usage as a percentage of it.', label: 'Memory (Allocatable)', value: this.bytes(memory.allocatableBytes), sub: `Usage ${this.format(memory.usagePctOfAllocatable, '%')}`, tone: 'tone-purple' },
        { icon: 'pods', tip: 'Running pods out of the number of pods this node can hold.', label: 'Pods', value: `${dash(podStats.running)} / ${dash(podStats.allocatable)}`, sub: 'Running / Allocatable', tone: 'tone-blue' },
        { icon: 'network', tip: 'Container restarts collected for pods on this node in the selected range.', label: 'Restarts', value: dash(details.restarts?.total), sub: 'Collected container restarts', tone: 'tone-orange' },
        { icon: 'disk', tip: 'Root filesystem used on this node, as a percentage and in bytes.', label: 'Disk Usage (Root)', value: this.format(filesystem.usedPct, '%'), sub: `${this.bytes(filesystem.usedBytes)} / ${this.bytes(filesystem.capacityBytes)}`, tone: 'tone-blue' },
        { icon: 'check', label: 'Node Conditions', value: cond.value, sub: cond.sub, tone: cond.tone, danger: cond.bad > 0, tip: 'Health of this node by condition. Ready should be True; the pressure and unavailable conditions should be False.', tipRows: cond.rows }
      ];
      this.conditions = (data.conditions || []).map((row: any) => ({
        name: dash(row.name ?? row.type),
        status: dash(row.status),
        since: dash(row.lastTransitionTime ?? row.since)
      }));
      this.charts = this.buildCharts(data.chart);
      this.donuts = this.buildDonuts(cpu, memory, filesystem);
    });
  }

  placeTip(ev: MouseEvent): void {
    const host = ev.currentTarget as HTMLElement;
    const tip = host.querySelector('.tile-tip') as HTMLElement | null;
    if (!tip) { return; }
    const r = host.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const left = Math.max(8, Math.min(window.innerWidth - tip.offsetWidth - 8, cx - 28));
    let top = r.top - tip.offsetHeight - 10;
    const below = top < 8;
    if (below) { top = r.bottom + 10; }
    tip.classList.toggle('below', below);
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
    tip.style.setProperty('--ax', `${cx - left}px`);
  }

  private loadPods(): void {
    if (!this.node.name) return;
    this.podRequest?.unsubscribe();
    const range = this.requestRange;
    const namespace = this.nsFilter === 'All' ? undefined : this.nsFilter;
    const set = (rows: any[] | null) => this.pods = (rows ?? []).map(row => ({
      name: dash(row.name), ns: dash(row.namespace), status: dash(row.status),
      ready: dash(row.ready), restarts: dash(row.restarts),
      cpu: row.cpuMillicores == null ? '-' : `${row.cpuMillicores} mCores`,
      mem: this.bytes(row.memoryBytes), age: dash(row.age)
    }));
    this.podRequest = this.search.trim()
      ? this.api.tablePods(this.node.name, range, namespace).subscribe(set)
      : this.api.tablePage('pods', { node: this.node.name, namespace }, range, this.podPage, this.podItemsPerPage || 10).subscribe(res => {
          this.podServer = { total: res?.totalRows ?? 0, pages: Math.max(1, res?.totalPages ?? 1) };
          set(res?.rows ?? null);
        });
  }

  private loadEvents(): void {
    if (!this.node.name) return;
    this.evRequest?.unsubscribe();
    const range = this.requestRange;
    const set = (rows: any[] | null) => this.events = (rows ?? []).map(row => ({
      time: dash(row.timestamp), type: dash(row.type), reason: dash(row.reason), msg: dash(row.message)
    }));
    this.evRequest = this.evSearch.trim()
      ? this.api.tableNodeEvents(this.node.name, range).subscribe(set)
      : this.api.tablePage('nodeEvents', { node: this.node.name }, range, this.evPage, this.evItemsPerPage || 10).subscribe(res => {
          this.evServer = { total: res?.totalRows ?? 0, pages: Math.max(1, res?.totalPages ?? 1) };
          set(res?.rows ?? null);
        });
  }

  onAggregationChange(): void {
    if (this.node.name) this.loadNode();
  }

  private format(value: unknown, suffix = ''): string {
    return typeof value === 'number' && Number.isFinite(value) ? `${Number(value.toFixed(2))}${suffix}` : '-';
  }

  private bytes(value: unknown): string {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '-';
    const gib = value / (1024 ** 3);
    return `${Number(gib.toFixed(2))} GiB`;
  }

  private formatCount(value: unknown): string {
    return Array.isArray(value) ? String(value.length) : '-';
  }

  private buildCharts(response: any): Chart[] {
    const payload = asRecord(asRecord(response)['serviceResponse'] ?? response);
    const points = trimTrailingEmpty(asRows(payload['series']));
    const make = (title: string, icon: string, color: string, field: string, unit: string, scale = 1, integer = false): Chart | null => {
      const rows = points.filter((point: any) => typeof point[field] === 'number');
      if (!rows.length) return null;
      const values = rows.map((point: any) => point[field] / scale);
      const max = unit === ' %' ? 100 : integer ? Math.max(3, Math.ceil(Math.max(...values) / 3) * 3) : Math.max(1, Math.ceil(Math.max(...values) / 4) * 4);
      const ticks = [0, max / 3, 2 * max / 3, max];
      const chart: Chart = {
        title, icon, iconColor: color, max, unit, ticks, integer,
        series: [{ name: title, color, area: true, data: values }],
        timeLabels: rows.map((point: any) => formatClock(point.time_bucket)),
        tooltipTimeLabels: rows.map((point: any) =>
          parseK8sTimeBucket(point.time_bucket)?.toLocaleString() ?? '-'
        )
      };
      this.buildChart(chart);
      return chart;
    };
    const charts = [
      make('CPU Usage (% of allocatable)', 'cpu', '#1d8fe1', 'cpu_pct_of_allocatable', ' %'),
      make('Memory Usage (% of allocatable)', 'memory', '#12b76a', 'memory_pct_of_allocatable', ' %'),
      make('Pods', 'pods', '#7c3aed', 'pods', '', 1, true),
      make('Network receive (MiB/s)', 'network', '#f97316', 'network_rx_bytes_per_sec', '', 1024 ** 2),
      make('Filesystem Usage (% used)', 'disk', '#3b82f6', 'filesystem_used_pct', ' %')
    ];
    const networkTx = make('Network transmit (MiB/s)', 'network', '#22b8cf', 'network_tx_bytes_per_sec', '', 1024 ** 2);
    if (networkTx) charts.splice(4, 0, networkTx);

    const latest = (names: string[], pattern: RegExp): number | null => {
      const values = readSeries(points, names, pattern);
      return values.length ? values[values.length - 1].value : null;
    };
    const addReferenceLines = (
      chart: Chart | null,
      references: { name: string; color: string; value: number | null }[]
    ): void => {
      if (!chart) return;
      references
        .forEach(reference => {
          if (reference.value === null) return;
          chart.series.push({
            name: reference.name,
            color: reference.color,
            dash: true,
            data: Array(chart.series[0].data.length).fill(reference.value)
          });
        });
      if (chart.series.length > 1) {
        chart.max = niceMax(chart.series.flatMap(item => item.data), 100);
        chart.ticks = axisTicks(chart.max);
        this.buildChart(chart);
      }
    };

    addReferenceLines(charts[0], [
      {
        name: 'CPU Requests',
        color: '#a855f7',
        value: pickNumber(payload, 'cpuRequestLinePct', 'cpuRequestsPct')
          ?? latest(['cpu_requests_pct_of_allocatable'], /^cpu_requests?.*pct/i)
      },
      {
        name: 'CPU Limits',
        color: '#3b82f6',
        value: pickNumber(payload, 'cpuLimitLinePct', 'cpuLimitsPct')
          ?? latest(['cpu_limits_pct_of_allocatable'], /^cpu_limits?.*pct/i)
      }
    ]);
    addReferenceLines(charts[1], [
      {
        name: 'Memory Requests',
        color: '#a855f7',
        value: pickNumber(payload, 'memoryRequestLinePct', 'memoryRequestsPct')
          ?? latest(['memory_requests_pct_of_allocatable'], /^memory_requests?.*pct/i)
      },
      {
        name: 'Memory Limits',
        color: '#3b82f6',
        value: pickNumber(payload, 'memoryLimitLinePct', 'memoryLimitsPct')
          ?? latest(['memory_limits_pct_of_allocatable'], /^memory_limits?.*pct/i)
      }
    ]);

    return charts.filter((chart): chart is Chart => chart !== null);
  }

  private buildDonuts(cpu: any, memory: any, filesystem: any): any[] {
    const make = (title: string, icon: string, used: unknown, capacity: unknown, bytes = false) => {
      if (typeof used !== 'number' || typeof capacity !== 'number' || capacity <= 0) return null;
      const usedPct = Math.max(0, Math.min(100, used / capacity * 100));
      const circumference = 2 * Math.PI * 44;
      const formatValue = (value: number) => bytes ? this.bytes(value) : `${this.format(value)} Cores`;
      return {
        title, icon, iconColor: '#1d8fe1', color: '#2f80ed',
        dash: `${(usedPct / 100) * circumference} ${circumference}`,
        center: bytes ? this.bytes(capacity).replace(' GiB', '') : this.format(capacity),
        unit: bytes ? 'GiB' : 'Cores',
        rows: [
          { label: 'Used', value: `${formatValue(used)} (${this.format(usedPct, '%')})`, color: '#2f80ed' },
          { label: 'Available', value: formatValue(Math.max(0, capacity - used)), color: '#c9ced6' },
          { label: 'Allocatable', value: formatValue(capacity), color: '#8f98a6' }
        ]
      };
    };
    return [
      make('CPU Breakdown', 'cpu', cpu.usageCores, cpu.allocatableCores),
      make('Memory Breakdown', 'memory', memory.workingSetBytes, memory.allocatableBytes, true),
      make('Disk Usage (Root Filesystem)', 'disk', filesystem.usedBytes, filesystem.capacityBytes, true)
    ].filter(Boolean);
  }

  private buildChart(c: Chart): void {
    const L = 48, R = 436, T = 8, B = 118, W = R - L, H = B - T;
    const y = (v: number) => B - (v / c.max) * H;
    c.yTicks = c.ticks.map(t => ({ y: y(t), label: t + c.unit }));
    const labels = c.timeLabels || [];
    c.xTicks = getK8sChartTickIndexes(labels.length).map(i => ({
      x: labels.length <= 1 ? L + W / 2 : L + (i * W) / (labels.length - 1),
      label: labels[i]
    }));
    c.series.forEach(s => {
      const pts = s.data.map((v, i) => `${(s.data.length <= 1 ? L + W / 2 : L + (i * W) / (s.data.length - 1)).toFixed(1)} ${y(v).toFixed(1)}`);
      if (!pts.length) return;
      s.path = 'M' + pts.join(' L');
      s.areaPath = `${s.path} L${R} ${B} L${L} ${B} Z`;
    });
  }

  onChartMouseMove(event: MouseEvent, hoveredChart: Chart): void {
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    const mouseX = event.clientX - rect.left;
    const pct = Math.max(0, Math.min(1, mouseX / rect.width));

    const L = 48, W = 388;
    const svgX = +((L + pct * W).toFixed(1));
    const timeLabel = this.getTimeLabelForPct(pct, hoveredChart.tooltipTimeLabels || []);

    let tooltipPct = pct * 100;
    if (pct > 0.5) {
      tooltipPct = Math.max(2, pct * 100 - 46);
    } else {
      tooltipPct = Math.min(54, pct * 100 + 4);
    }

    const targetCharts = [hoveredChart];

    targetCharts.forEach(c => {
      c.hovered = true;
      c.hoverCursorX = svgX;
      c.hoverTime = timeLabel;
      c.tooltipLeft = tooltipPct;

      c.series.forEach(s => {
        let val: number;
        if (!s.data || s.data.length === 0) {
          val = 0;
        } else if (s.data.length === 1 || s.data.length === 2) {
          val = s.data[0];
        } else {
          const idxFloat = pct * (s.data.length - 1);
          const idxLow = Math.floor(idxFloat);
          const idxHigh = Math.min(s.data.length - 1, Math.ceil(idxFloat));
          const fraction = idxFloat - idxLow;
          val = s.data[idxLow] * (1 - fraction) + s.data[idxHigh] * fraction;
        }
        s.hoverVal = c.integer ? Math.round(val) : +(val.toFixed(1));
        s.hoverY = Math.max(6, Math.min(120, +((118 - (s.hoverVal / c.max) * 110).toFixed(1))));
      });
    });
  }

  onChartMouseLeave(): void {
    this.charts.forEach(c => {
      c.hovered = false;
    });
  }

  private getTimeLabelForPct(pct: number, labels: string[]): string {
    if (!labels.length) return '-';
    const index = Math.min(labels.length - 1, Math.round(pct * (labels.length - 1)));
    return labels[index];
  }

  goToKubernetes(): void {
    this.router.navigate(['/kubernetes']);
  }

  goToCluster(): void {
    this.router.navigate(['/kubernetes-cluster'], { queryParams: { cluster: this.node.cluster || undefined } });
  }

  goBackToNodes(): void {
    this.router.navigate(['/kubernetes-node']);
  }

  onPodClick(pod: any): void {
    this.router.navigate(['/pod-details'], {
      queryParams: { pod: pod.name, name: pod.name, namespace: pod.ns, cluster: this.node.cluster }
    });
  }

  onNamespaceClick(nsName: string): void {
    this.router.navigate(['/namespace-details'], {
      queryParams: { namespace: nsName, name: nsName, cluster: this.node.cluster }
    });
  }
}