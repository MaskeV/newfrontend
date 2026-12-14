import { Component, OnInit, OnDestroy, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { KubernetesTabHeaderComponent } from "../../kubernetes-tab-header/kubernetes-tab-header.component";
import { ExportService, ExportColumn } from '../../../../../services/export.service';
import { DateService } from '../../../../../services/date.service';
import { K8sApiService, K8S_TIME_RANGES, K8sDateRange, K8sPaginatedResponse, K8sTimeRange, K8sWorkloadSummary, num } from '../../../../../services/k8s-api.service';
import { Subscription } from 'rxjs';


type WorkloadType = 'Deployment' | 'StatefulSet' | 'DaemonSet' | 'Job' | 'CronJob' | 'ReplicaSet';
type WorkloadStatus = 'Healthy' | 'Degraded' | 'Completed' | 'Updating';
type Tone = 'blue' | 'green' | 'orange' | 'purple';

interface StatCard {
  label: string;
  value: string;
  sub: string;
  tone: Tone;
  icon: 'cube' | 'check' | 'alert' | 'refresh' | 'database';
  danger?: boolean;
}

interface TypeStat {
  label: string;
  type: WorkloadType;
  count: number;
  color: string;
}

interface StatusStat {
  label: string;
  count: number;
  color: string;
}

interface NamespaceStat {
  name: string;
  workloads: number;
  color: string;
}

interface TypeTab {
  label: string;
  type: WorkloadType | null;
  count: number;
}

interface Workload {
  name: string;
  type: WorkloadType;
  namespace: string;
  status: WorkloadStatus;
  pods: string;
  cpu: number;
  memory: number;
  cpuLabel: string;
  memoryLabel: string;
  age: string;
  version: string;
}

/** Largest page the API returns (the backend cuts size to 500). */
const MAX_PAGE_SIZE = 500;

@Component({
  selector: 'app-kubernetes-workload',
  standalone: true,
  imports: [CommonModule, FormsModule, KubernetesTabHeaderComponent],
  templateUrl: './kubernetes-workload.component.html',
  styleUrls: ['./kubernetes-workload.component.css']
})
export class KubernetesWorkloadComponent implements OnInit, OnDestroy {
  // ---- Header ----
  clusters: string[] = [];
  selectedCluster = '';
  timeRange = 'Last 30 minutes';
  readonly timeRanges = K8S_TIME_RANGES;
  private dateRange: K8sDateRange | null = null;
  private dateRangeSubscription = new Subscription();
  private workloadRequest?: Subscription;
  private exportRequest?: Subscription;
  private get requestRange(): K8sTimeRange { return this.dateRange ?? this.timeRange; }
  loading = false;
  loadError = false;
  searchTerm = '';

  // ---- Summary data (replace with API data) ----
  totalWorkloads = 0;
  summary: K8sWorkloadSummary | null = null;

  stats: StatCard[] = [];

  private readonly typeMeta: { label: string; type: WorkloadType; color: string }[] = [
    { label: 'Deployments', type: 'Deployment', color: '#2f6df6' },
    { label: 'StatefulSets', type: 'StatefulSet', color: '#1fb85b' },
    { label: 'DaemonSets', type: 'DaemonSet', color: '#8b5cf6' },
    { label: 'Jobs', type: 'Job', color: '#f7941d' },
    { label: 'CronJobs', type: 'CronJob', color: '#ef3b3b' },
    { label: 'ReplicaSets', type: 'ReplicaSet', color: '#cbd2df' }
  ];
  typeStats: TypeStat[] = this.typeMeta.map(t => ({ ...t, count: 0 }));

  statusStats: StatusStat[] = [];

  namespaces: NamespaceStat[] = [];

  // ---- Donut ----
  private readonly circumference = 2 * Math.PI * 51;
  donutSegments = this.buildDonut();

  // ---- Type tabs ----
  tabs: TypeTab[] = [{ label: 'All Types', type: null, count: 0 }];
  activeType: WorkloadType | null = null;

  // ---- Table data (replace with API data) ----
  private workloads: Workload[] = [];

  // ---- Sorting / pagination state ----
  sortDir: 'asc' | 'desc' | null = null;
  readonly pageSizes = [10, 25, 50, 100];
  pageSize = 10;
  page = 1;

  get itemsPerPage(): number {
    return this.pageSize;
  }
  set itemsPerPage(val: number) {
    this.pageSize = val;
  }

  get currentPage(): number {
    return this.page;
  }
  set currentPage(val: number) {
    this.page = val;
  }

  rows: Workload[] = [];
  total = 0;
  private serverTotalPages = 1;
  private serverPaged = false;

  exportMenuOpen = false;
  exportError = '';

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
      this.route.queryParams.subscribe(params => {
        this.selectedCluster = params['cluster'] || this.selectedCluster || this.clusters[0] || '';
        this.load();
      });
    });
  }

  ngOnDestroy(): void {
    this.dateRangeSubscription.unsubscribe();
    this.workloadRequest?.unsubscribe();
    this.exportRequest?.unsubscribe();
  }

  /** Loads stat cards, type/status/namespace breakdowns and the workloads table. */
  load(): void {
    if (!this.selectedCluster) return;
    this.loading = true;
    this.loadError = false;
    this.summary = null;

    this.api.countWorkloads(this.selectedCluster, this.requestRange).subscribe(c => {
      if (!c) { this.loadError = true; return; }
      this.summary = c;
      const total = num(c.totalWorkloads);
      this.totalWorkloads = total;
      this.stats = [
        { label: 'Total Workloads', value: `${total}`, sub: 'Across all namespaces', tone: 'blue', icon: 'cube' },
        { label: 'Healthy Workloads', value: `${num(c.healthyWorkloads)}`, sub: `${num(c.healthyPct)}% of total`, tone: 'green', icon: 'check' },
        { label: 'Workloads with Issues', value: `${num(c.workloadsWithIssues)}`, sub: `${num(c.issuesPct)}% of total`, tone: 'orange', icon: 'alert', danger: true },
        { label: 'Updating Workloads', value: `${num(c.updatingWorkloads)}`, sub: `${num(c.updatingPct)}% of total`, tone: 'purple', icon: 'refresh' },
        { label: 'Total Pods', value: `${num(c.totalPods)}`, sub: `Running ${num(c.podsRunning)} | Succeeded ${num(c.podsSucceeded)} | Pending ${num(c.podsPending)} | Failed ${num(c.podsFailed)}`, tone: 'blue', icon: 'database' }
      ];
      const byType = c.byType ?? {};
      this.typeStats = this.typeMeta.map(t => ({ ...t, count: num(byType[t.type]) }));
      this.tabs = [{ label: 'All Types', type: null, count: total },
        ...this.typeStats.map(t => ({ label: t.label, type: t.type, count: t.count }))];
      this.donutSegments = this.buildDonut();
      // workload statuses (same values as the table), not pod phases
      const byStatus = c.byStatus ?? {};
      this.statusStats = [
        { label: 'Healthy', count: num(byStatus['Healthy']), color: '#1fb85b' },
        { label: 'Degraded', count: num(byStatus['Degraded']), color: '#ef3b3b' },
        { label: 'Updating', count: num(byStatus['Updating']), color: '#8b5cf6' },
        { label: 'Completed', count: num(byStatus['Completed']), color: '#94a3b8' }
      ];
      const palette = ['#2f6df6', '#1fb85b', '#f7941d', '#8b5cf6', '#cbd2df'];
      this.namespaces = (c.byNamespace ?? []).slice(0, 5)
        .map((n: any, i: number) => ({ name: n.name, workloads: num(n.workloads), color: palette[i] }));
    });

    this.page = 1;
    this.loadWorkloads();
  }

  get totalPages(): number {
    return this.serverPaged
      ? Math.max(1, this.serverTotalPages)
      : Math.max(1, Math.ceil(this.total / (this.pageSize || 10)));
  }

  get rangeStart(): number {
    const size = this.pageSize && this.pageSize > 0 ? this.pageSize : 10;
    return this.total === 0 ? 0 : (this.page - 1) * size + 1;
  }

  get rangeEnd(): number {
    const size = this.pageSize && this.pageSize > 0 ? this.pageSize : 10;
    return Math.min(this.page * size, this.total);
  }

  get totalPagesArray(): (number | string)[] {
    const visiblePages = 3;
    let pages: (number | string)[] = [];
    if (this.totalPages <= visiblePages + 2) {
      pages = Array.from({ length: this.totalPages }, (_, i) => i + 1);
    } else {
      if (this.page <= visiblePages) {
        pages = [...Array.from({ length: visiblePages }, (_, i) => i + 1), '...', this.totalPages];
      } else if (this.page >= this.totalPages - visiblePages + 1) {
        pages = [1, '...', ...Array.from({ length: visiblePages }, (_, i) => this.totalPages - visiblePages + i + 1)];
      } else {
        pages = [1, '...', this.page - 1, this.page, this.page + 1, '...', this.totalPages];
      }
    }
    return pages;
  }

  onItemsPerPageChange(): void {
    if (this.pageSize === null || this.pageSize === undefined || this.pageSize < 1) {
      this.pageSize = 10;
    }
    this.pageSize = Math.min(this.pageSize, MAX_PAGE_SIZE);   // the API never sends more than this per page
    this.page = 1;
    this.refreshPage();
  }

  // ---- Handlers ----
  onClusterChange(cluster: string): void {
    this.selectedCluster = cluster;
    this.load();
  }

  onSearch(value: string): void {
    this.searchTerm = value;
    this.onFilterChange();
  }

  selectType(type: WorkloadType | null): void {
    this.activeType = type;
    this.onFilterChange();
  }

  toggleSort(): void {
    this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc';
    this.onFilterChange();
  }

  /**
   * A filter or sort changed. The list is only read again when the paging mode flips (server page <-> whole list);
   * otherwise the rows already in memory are filtered again. Before, every keystroke in the search box reloaded the list.
   */
  private onFilterChange(): void {
    this.page = 1;
    if (this.hasClientSideFilters() === this.serverPaged) {
      this.loadWorkloads();
    } else {
      this.applyFilters();
    }
  }

  onPageSizeChange(value: string): void {
    this.pageSize = Math.min(Math.max(1, +value || 10), MAX_PAGE_SIZE);
    this.page = 1;
    this.refreshPage();
  }

  previousPage(): void {
    if (this.page > 1) {
      this.page--;
      this.refreshPage();
    }
  }

  nextPage(): void {
    if (this.page < this.totalPages) {
      this.page++;
      this.refreshPage();
    }
  }

  goToPage(page: number | string): void {
    if (typeof page === 'number' && page !== this.page) {
      this.page = page;
      this.refreshPage();
    }
  }

  prevPage(): void {
    this.previousPage();
  }

  onAddWorkload(): void {
    // TODO: open the add-workload flow
  }

  goToNamespace(nsName: string): void {
    this.router.navigate(['/namespace-details'], {
      queryParams: {
        namespace: nsName,
        name: nsName,
        cluster: this.selectedCluster
      }
    });
  }

  onViewDetails(workload: Workload): void {
    this.router.navigate(['/workload-details'], {
      queryParams: {
        workload: workload.name,
        name: workload.name,
        type: workload.type,
        namespace: workload.namespace,
        cluster: this.selectedCluster,
        status: workload.status,
        pods: workload.pods,
        age: workload.age
      }
    });
  }

  usageClass(value: number, base: 'cpu' | 'memory'): string {
    return value >= 70 ? 'danger' : base;
  }

  countDifference(total: number | null | undefined, count: number | null | undefined): number | '-' {
    return total == null || count == null ? '-' : Math.max(total - count, 0);
  }

  countPercent(count: number | null | undefined, total: number | null | undefined): number | null {
    return count == null || total == null || total <= 0
      ? null
      : Math.min(Math.max((count / total) * 100, 0), 100);
  }

  percentDash(percent: number | null | undefined): string {
    return percent == null ? '0 100' : `${Math.min(Math.max(percent, 0), 100)} 100`;
  }

  formatPercent(percent: number | null | undefined): string {
    return percent == null ? '-' : `${Math.round(percent)}%`;
  }

  trackByName(_: number, workload: Workload): string {
    return workload.name;
  }

  statusFilter: string = 'All';
  statusMenuOpen: boolean = false;
  readonly statusOptions: string[] = ['All', 'Healthy', 'Degraded', 'Completed', 'Updating'];

  typeMenuOpen: boolean = false;
  readonly typeOptions: string[] = ['All', 'Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob', 'ReplicaSet'];

  toggleStatusMenu(): void {
    this.statusMenuOpen = !this.statusMenuOpen;
    if (this.statusMenuOpen) {
      this.typeMenuOpen = false;
    }
  }

  setStatusFilter(status: string): void {
    this.statusFilter = status;
    this.statusMenuOpen = false;
    this.onFilterChange();
  }

  toggleTypeMenu(): void {
    this.typeMenuOpen = !this.typeMenuOpen;
    if (this.typeMenuOpen) {
      this.statusMenuOpen = false;
    }
  }

  setTypeFilter(type: string): void {
    this.typeMenuOpen = false;
    this.selectType(type === 'All' ? null : (type as WorkloadType));
  }

  toggleExportMenu(): void {
    this.exportMenuOpen = !this.exportMenuOpen;
  }

  exportWorkloads(format: 'xlsx' | 'csv'): void {
    this.exportError = '';
    if (this.serverPaged) {
      this.exportRequest?.unsubscribe();
      this.exportMenuOpen = false;
      this.exportRequest = this.api.tableWorkloads(this.selectedCluster, this.requestRange).subscribe(rows => {
        if (!rows) {
          this.exportError = 'Could not load workloads for export';
          this.exportMenuOpen = true;
          return;
        }
        this.downloadWorkloads(this.getFilteredWorkloads(this.mapWorkloads(rows)), format);
      });
      return;
    }

    this.exportMenuOpen = false;
    this.downloadWorkloads(this.getFilteredWorkloads(), format);
  }

  private downloadWorkloads(fullDataset: Workload[], format: 'xlsx' | 'csv'): void {
    const columns: ExportColumn<Workload>[] = [
      { header: 'Workload Name', field: 'name' },
      { header: 'Type', field: 'type' },
      { header: 'Namespace', field: 'namespace' },
      { header: 'Status', field: 'status' },
      { header: 'Pods', field: 'pods' },
      { header: 'CPU Usage (%)', field: 'cpu' },
      { header: 'Memory Usage (%)', field: 'memory' },
      { header: 'Age', field: 'age' },
      { header: 'Version', field: 'version' }
    ];

    const fileName = `Workloads_${this.selectedCluster || 'cluster'}`;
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
    if (this.typeMenuOpen && !target.closest('.type-filter-wrap')) {
      this.typeMenuOpen = false;
    }
    if (this.exportMenuOpen && !target.closest('.k8s-export-wrap')) {
      this.exportMenuOpen = false;
    }
  }

  // ---- Internals ----
  getFilteredWorkloads(workloads: Workload[] = this.workloads): Workload[] {
    const term = this.searchTerm.trim().toLowerCase();

    const filtered = workloads
      .filter(w => !this.activeType || w.type === this.activeType)
      .filter(w => this.statusFilter === 'All' || w.status === this.statusFilter)
      .filter(w => !term || [w.name, w.namespace, w.type].some(v => v.toLowerCase().includes(term)));

    if (this.sortDir) {
      const dir = this.sortDir === 'asc' ? 1 : -1;
      filtered.sort((a, b) => a.name.localeCompare(b.name) * dir);
    }
    return filtered;
  }

  private applyFilters(): void {
    const filtered = this.getFilteredWorkloads();
    if (this.serverPaged) {
      this.total = this.workloadTotal;
      this.rows = filtered;
      return;
    }

    this.total = filtered.length;
    this.page = Math.min(this.page, this.totalPages);
    const start = (this.page - 1) * this.pageSize;
    this.rows = filtered.slice(start, start + this.pageSize);
  }

  private workloadTotal = 0;

  private refreshPage(): void {
    if (this.serverPaged) {
      this.loadWorkloads();
    } else {
      this.applyFilters();
    }
  }

  private loadWorkloads(): void {
    if (!this.selectedCluster) return;

    this.loading = true;
    this.loadError = false;
    this.rows = [];
    this.workloadRequest?.unsubscribe();

    const useServerPagination = !this.hasClientSideFilters();
    const handleResponse = (response: K8sPaginatedResponse<any> | any[] | null): void => {
      this.loading = false;
      if (useServerPagination) {
        const pageResponse = response as K8sPaginatedResponse<any> | null;
        if (!pageResponse || !Array.isArray(pageResponse.rows)) {
          this.loadError = true;
          this.workloads = [];
          this.workloadTotal = 0;
          this.serverTotalPages = 1;
          this.serverPaged = true;
          this.applyFilters();
          return;
        }
        if (pageResponse.rows.length === 0 && pageResponse.totalPages > 0 && pageResponse.page > pageResponse.totalPages) {
          this.page = pageResponse.totalPages;   // the list got shorter while the page was open
          this.loadWorkloads();
          return;
        }
        this.serverPaged = true;
        this.workloadTotal = pageResponse.totalRows;
        this.serverTotalPages = pageResponse.totalPages;
        this.page = pageResponse.page;
        this.workloads = this.mapWorkloads(pageResponse.rows);
      } else {
        if (!Array.isArray(response)) {
          this.loadError = true;
          this.workloads = [];
          this.workloadTotal = 0;
          this.serverPaged = false;
          this.applyFilters();
          return;
        }
        this.serverPaged = false;
        this.workloadTotal = response.length;
        this.workloads = this.mapWorkloads(response);
      }
      this.applyFilters();
    };

    this.workloadRequest = useServerPagination
      ? this.api.tableWorkloadsPage(this.selectedCluster, this.requestRange, this.page, this.pageSize)
        .subscribe(handleResponse)
      : this.api.tableWorkloads(this.selectedCluster, this.requestRange)
        .subscribe(handleResponse);
  }

  private hasClientSideFilters(): boolean {
    return Boolean(
      this.searchTerm.trim() ||
      this.activeType ||
      this.statusFilter !== 'All' ||
      this.sortDir
    );
  }

  private mapWorkloads(rows: any[]): Workload[] {
    return rows.map(r => ({
      name: r.name,
      type: r.type as WorkloadType,
      namespace: r.namespace,
      status: (['Healthy', 'Degraded', 'Updating', 'Completed'].includes(r.status) ? r.status : 'Degraded'),
      pods: r.readyText ?? '-',
      // API gives absolute usage (not %), so the bars stay empty and the raw value is shown
      cpu: 0,
      memory: 0,
      cpuLabel: r.cpuMillicores == null ? '-' : `${r.cpuMillicores}m`,
      memoryLabel: r.memoryBytes == null ? '-' : `${Math.round(r.memoryBytes / 1048576)} MiB`,
      age: r.age ?? '-',
      version: r.version ?? '-'
    }));
  }

  hoveredType: WorkloadType | null = null;

  onSegmentHover(type: WorkloadType): void {
    this.hoveredType = type;
  }

  onSegmentLeave(): void {
    this.hoveredType = null;
  }

  get displayedCount(): number {
    if (this.hoveredType) {
      const stat = this.typeStats.find(t => t.type === this.hoveredType);
      return stat ? stat.count : this.totalWorkloads;
    }
    return this.totalWorkloads;
  }

  get displayedLabel(): string {
    if (this.hoveredType) {
      const stat = this.typeStats.find(t => t.type === this.hoveredType);
      return stat ? stat.label : 'Total';
    }
    return 'Total';
  }

  private buildDonut(): { color: string; dash: string; offset: number; type: WorkloadType; label: string; count: number }[] {
    const gap = 2;
    let travelled = 0;

    return this.typeStats.map(t => {
      const length = (t.count / this.totalWorkloads) * this.circumference;
      const segment = {
        color: t.color,
        dash: `${Math.max(length - gap, 0)} ${this.circumference}`,
        offset: -(travelled + gap / 2),
        type: t.type,
        label: t.label,
        count: t.count
      };
      travelled += length;
      return segment;
    });
  }
}