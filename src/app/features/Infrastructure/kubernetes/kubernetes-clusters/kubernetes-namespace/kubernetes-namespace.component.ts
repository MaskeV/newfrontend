import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { KubernetesTabHeaderComponent } from "../../kubernetes-tab-header/kubernetes-tab-header.component";
import { ExportService, ExportColumn } from '../../../../../services/export.service';
import { DateService } from '../../../../../services/date.service';
import { K8sApiService, K8S_TIME_RANGES, K8sDateRange, K8sPaginatedResponse, K8sTimeRange, num } from '../../../../../services/k8s-api.service';
import { Subscription } from 'rxjs';

type Severity = 'high' | 'med' | '';
type AlertLevel = 'critical' | 'warning' | 'none';

interface Metric {
  value: number | null;
  sev: Severity;
}

interface NamespaceRow {
  name: string;
  cluster: string;
  status: 'Healthy' | 'Warning';
  podsUsed: number;
  podsTotal: number;
  deployments: number;
  services: number;
  cpu: number;
  memory: number;
  storage: number | null;
  restarts: Metric;
  unhealthyPods: Metric;
  cpuThrottling: Metric;
  oomKills: Metric;
  alerts: number | null;
  alertLevel: AlertLevel;
}

@Component({
  selector: 'app-kubernetes-namespace',
  standalone: true,
  imports: [CommonModule, FormsModule, KubernetesTabHeaderComponent],
  templateUrl: './kubernetes-namespace.component.html',
  styleUrls: ['./kubernetes-namespace.component.css']
})
export class KubernetesNamespaceComponent implements OnInit, OnDestroy {
  selectedCluster = '';
  clusters: string[] = [];
  loading = false;
  loadError = false;
  searchTerm = '';
  statusFilter = 'All';
  statusMenuOpen = false;
  statusOptions = ['All', 'Healthy', 'Warning'];
  labelFilter = 'All';
  rowsPerPage = 10;
  itemsPerPage = 10;
  currentPage = 1;
  pageSizeOptions = [5, 10, 20, 50];

  timeRanges = K8S_TIME_RANGES;
  timeRange = 'Last 30 minutes';
  private dateRange: K8sDateRange | null = null;
  private dateRangeSubscription = new Subscription();
  private get requestRange(): K8sTimeRange { return this.dateRange ?? this.timeRange; }

  // Server-side paging: used while no search / status filter is active (the API cannot filter yet).
  private serverPaged = false;
  private serverTotal = 0;
  private serverTotalPages = 1;
  private namespaceRequest?: Subscription;
  private exportRequest?: Subscription;

  columnsMenuOpen = false;
  columns = [
    { key: 'pods', label: 'Pods' },
    { key: 'deployments', label: 'Deployments' },
    { key: 'services', label: 'Services' },
    { key: 'cpu', label: 'CPU Usage' },
    { key: 'memory', label: 'Memory Usage' },
    { key: 'restarts', label: 'Restarts' },
    { key: 'unhealthy', label: 'Unhealthy Pods' },
    { key: 'throttling', label: 'CPU Throttling' },
    { key: 'oom', label: 'OOM Kills' },
    { key: 'alerts', label: 'Alerts' }
  ];
  visibleCols: Record<string, boolean> = {
    pods: true, deployments: true, services: true, cpu: true, memory: true,
    restarts: true, unhealthy: true, throttling: true, oom: true, alerts: true
  };

  exportMenuOpen = false;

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
    this.namespaceRequest?.unsubscribe();
    this.exportRequest?.unsubscribe();
  }

  selectCluster(cluster: string): void {
    this.selectedCluster = cluster;
    this.load();
  }

  onTimeRangeChange(): void {
    this.dateRange = null;
    this.load();
  }

  /** Loads the stat tiles and the namespaces table of the selected cluster. */
  load(): void {
    if (!this.selectedCluster) return;
    this.loading = true;
    this.loadError = false;
    this.api.countNamespaces(this.selectedCluster, this.requestRange).subscribe(c => {
      if (!c) { this.loadError = true; return; }
      this.totalNamespaces = num(c.totalNamespaces);
      this.namespacesWithIssues = num(c.namespacesWithIssues);
      this.issuesPercent = num(c.issuesPercent);
      this.totalPods = num(c.totalPods);
      this.runningPods = num(c.podsRunning);
      this.pendingPods = num(c.podsPending);
      this.succeededPods = num(c.podsSucceeded);
      this.failedPods = num(c.podsFailed);
      this.podsUsagePercent = num(c.podsUsagePercent);
      this.cpuUsagePercent = num(c.cpuUsagePercent);
      this.cpuDetail = `${num(c.cpuUsedCores)} / ${num(c.cpuAllocatableCores)} vCPU`;
      this.memoryUsagePercent = num(c.memoryUsagePercent);
      this.memoryDetail = `${num(c.memoryUsedGiB)} / ${num(c.memoryAllocatableGiB)} GiB`;
      // PVC usage is not collected; show what is requested instead
      this.storageUsagePercent = num(c.storageUsagePercent);
      this.storageDetail = c.storageRequestedGiB == null ? '-' : `${c.storageRequestedGiB} GiB requested`;
    });
    this.currentPage = 1;
    this.loadNamespaces();
  }

  private hasClientSideFilters(): boolean {
    return Boolean(this.searchTerm.trim() || this.statusFilter !== 'All');
  }

  private mapNamespaces(rows: any[]): NamespaceRow[] {
    return rows.map(r => ({
      ...r,
      cluster: this.selectedCluster,   // the API's "cluster" field is not the name; use the selected one
      podsUsed: num(r.podsUsed), podsTotal: num(r.podsTotal),
      deployments: num(r.deployments), services: num(r.services),
      cpu: num(r.cpu), memory: num(r.memory),
      alertLevel: r.alertLevel ?? 'none'
    }));
  }

  /**
   * One page from the server while no search / status filter is active. With a filter the whole list is read once
   * and filtered and paged here, because the API has no filter parameters.
   */
  private loadNamespaces(): void {
    if (!this.selectedCluster) return;
    this.namespaceRequest?.unsubscribe();
    this.loading = true;
    const useServerPagination = !this.hasClientSideFilters();

    const fail = (): void => {
      this.loading = false;
      this.loadError = true;
      this.namespaces = [];
      this.serverPaged = useServerPagination;
      this.serverTotal = 0;
      this.serverTotalPages = 1;
    };

    if (useServerPagination) {
      this.namespaceRequest = this.api.tableNamespacesPage(
        this.selectedCluster, this.requestRange, this.currentPage, this.itemsPerPage
      ).subscribe(res => {
        if (!res || !Array.isArray(res.rows)) { fail(); return; }
        if (res.rows.length === 0 && res.totalPages > 0 && res.page > res.totalPages) {
          this.currentPage = res.totalPages;     // the list got shorter while the page was open
          this.loadNamespaces();
          return;
        }
        this.loading = false;
        this.serverPaged = true;
        this.serverTotal = res.totalRows;
        this.serverTotalPages = res.totalPages;
        this.currentPage = res.page;
        this.namespaces = this.mapNamespaces(res.rows);
      });
    } else {
      this.namespaceRequest = this.api.tableNamespaces(this.selectedCluster, this.requestRange).subscribe(rows => {
        if (!rows) { fail(); return; }
        this.loading = false;
        this.serverPaged = false;
        this.namespaces = this.mapNamespaces(rows);
      });
    }
  }

  /** Search or status changed: back to page 1, and switch between server and local paging when needed. */
  onFilterChange(): void {
    this.currentPage = 1;
    if (this.hasClientSideFilters() === this.serverPaged) this.loadNamespaces();
  }

  onNamespaceClick(ns: NamespaceRow): void {
    this.router.navigate(['/namespace-details'], {
      queryParams: {
        namespace: ns.name,
        name: ns.name,
        cluster: this.selectedCluster,
        status: ns.status,
        podsUsed: ns.podsUsed,
        podsTotal: ns.podsTotal,
        cpu: ns.cpu,
        memory: ns.memory,
        storage: ns.storage
      }
    });
  }

  toggleStatusMenu(): void {
    this.statusMenuOpen = !this.statusMenuOpen;
    this.columnsMenuOpen = false;
  }

  setStatusFilter(status: string): void {
    this.statusFilter = status;
    this.statusMenuOpen = false;
    this.onFilterChange();
  }

  toggleColumnsMenu(): void {
    this.columnsMenuOpen = !this.columnsMenuOpen;
    this.statusMenuOpen = false;
  }

  toggleColumn(key: string): void {
    this.visibleCols[key] = !this.visibleCols[key];
  }

  toggleExportMenu(): void {
    this.exportMenuOpen = !this.exportMenuOpen;
    this.statusMenuOpen = false;
    this.columnsMenuOpen = false;
  }

  exportNamespaces(format: 'xlsx' | 'csv'): void {
    this.exportMenuOpen = false;
    if (this.serverPaged) {
      // only one page is in memory: read the whole list for the file
      this.exportRequest?.unsubscribe();
      this.exportRequest = this.api.tableNamespaces(this.selectedCluster, this.requestRange).subscribe(rows => {
        if (rows) this.downloadNamespaces(this.mapNamespaces(rows), format);
      });
      return;
    }
    this.downloadNamespaces(this.filteredNamespaces, format);
  }

  private downloadNamespaces(fullDataset: NamespaceRow[], format: 'xlsx' | 'csv'): void {
    const columns: ExportColumn<NamespaceRow>[] = [
      { header: 'Namespace Name', field: 'name' },
      { header: 'Cluster', field: 'cluster' },
      { header: 'Status', field: 'status' },
      { header: 'Pods Allocated', valueFormatter: ns => `${ns.podsUsed} / ${ns.podsTotal}` },
      { header: 'Deployments', field: 'deployments' },
      { header: 'Services', field: 'services' },
      { header: 'CPU Usage (%)', field: 'cpu' },
      { header: 'Memory Usage (%)', field: 'memory' },
      { header: 'Storage Usage (%)', field: 'storage' },
      { header: 'Restarts', valueFormatter: ns => ns.restarts?.value ?? 0 },
      { header: 'Unhealthy Pods', valueFormatter: ns => ns.unhealthyPods?.value ?? 0 },
      { header: 'CPU Throttling (%)', valueFormatter: ns => ns.cpuThrottling?.value ?? 0 },
      { header: 'OOM Kills', valueFormatter: ns => ns.oomKills?.value ?? 0 },
      { header: 'Alerts', field: 'alerts' }
    ];

    const fileName = `Namespaces_${this.selectedCluster || 'cluster'}`;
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
    if (this.columnsMenuOpen && !target.closest('.columns-wrap')) {
      this.columnsMenuOpen = false;
    }
    if (this.exportMenuOpen && !target.closest('.k8s-export-wrap')) {
      this.exportMenuOpen = false;
    }
  }

  // Stat tiles
  totalNamespaces = 0;
  namespacesWithIssues = 0;
  issuesPercent = 0;

  /** Share of namespaces without issues, calculated here instead of hardcoded. */
  get activeNamespacesPercent(): number {
    return this.totalNamespaces > 0 ? (this.totalNamespaces - this.namespacesWithIssues) / this.totalNamespaces * 100 : 0;
  }

  /** Share of pods that are Running or Succeeded. */
  get healthyPodsPercent(): number {
    return this.totalPods > 0 ? (this.runningPods + this.succeededPods) / this.totalPods * 100 : 0;
  }

  /** Ring length, kept within 0-100 so it can never run past the circle. */
  ringDash(percent: number): string {
    const p = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
    return `${p} 100`;
  }

  /** Short label for inside the ring (44%, 2.5%): the exact value stays in the tile. */
  ringLabel(percent: number): string {
    const p = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
    return p >= 10 ? String(Math.round(p)) : String(Number(p.toFixed(1)));
  }

  totalPods = 0;
  runningPods = 0;
  pendingPods = 0;
  failedPods = 0;
  succeededPods= 0;
  podsUsagePercent = 0;

  cpuUsagePercent = 0;
  cpuDetail = '-';
  memoryUsagePercent = 0;
  memoryDetail = '-';
  storageUsagePercent = 0;
  storageDetail = '-';

  namespaces: NamespaceRow[] = [];

  get filteredNamespaces(): NamespaceRow[] {
    return this.namespaces.filter(ns => {
      const matchesSearch = ns.name.toLowerCase().includes(this.searchTerm.toLowerCase());
      const matchesStatus = this.statusFilter === 'All' || ns.status === this.statusFilter;
      return matchesSearch && matchesStatus;
    });
  }

  /** Rows of the whole list (all pages). */
  get totalRows(): number {
    return this.serverPaged ? this.serverTotal : this.filteredNamespaces.length;
  }

  get totalPages(): number {
    return this.serverPaged
      ? Math.max(1, this.serverTotalPages)
      : Math.max(1, Math.ceil(this.filteredNamespaces.length / (this.itemsPerPage || 10)));
  }

  get pagedNamespaces(): NamespaceRow[] {
    if (this.serverPaged) return this.namespaces;     // the server already sent just this page
    const pageSize = this.itemsPerPage && this.itemsPerPage > 0 ? this.itemsPerPage : 10;
    const start = (this.currentPage - 1) * pageSize;
    return this.filteredNamespaces.slice(start, start + pageSize);
  }

  get startIndex(): number {
    const pageSize = this.itemsPerPage && this.itemsPerPage > 0 ? this.itemsPerPage : 10;
    return this.totalRows === 0 ? 0 : (this.currentPage - 1) * pageSize + 1;
  }

  get endIndex(): number {
    const pageSize = this.itemsPerPage && this.itemsPerPage > 0 ? this.itemsPerPage : 10;
    return Math.min(this.currentPage * pageSize, this.totalRows);
  }

  /** Page changed: ask the server for it, or just re-slice the rows already in memory. */
  private pageChanged(): void {
    if (this.serverPaged) this.loadNamespaces();
  }

  onItemsPerPageChange(): void {
    if (this.itemsPerPage === null || this.itemsPerPage === undefined || this.itemsPerPage < 1) {
      this.itemsPerPage = 10;
    }
    this.currentPage = 1;
    this.pageChanged();
  }

  previousPage(): void {
    if (this.currentPage > 1) {
      this.currentPage--;
      this.pageChanged();
    }
  }

  nextPage(): void {
    if (this.currentPage < this.totalPages) {
      this.currentPage++;
      this.pageChanged();
    }
  }

  goToPage(page: any): void {
    if (page !== '...' && page !== this.currentPage) {
      this.currentPage = page;
      this.pageChanged();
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

  downloadCsv(): void {
    const header = [
      'Namespace', 'Status', 'Pods', 'Deployments', 'Services', 'CPU %', 'Memory %',
      'Restarts', 'Unhealthy Pods', 'CPU Throttling %', 'OOM Kills', 'Alerts'
    ];
    const rows = this.filteredNamespaces.map(ns => [
      ns.name, ns.status, `${ns.podsUsed}/${ns.podsTotal}`, ns.deployments, ns.services, ns.cpu, ns.memory,
      ns.restarts.value, ns.unhealthyPods.value, ns.cpuThrottling.value, ns.oomKills.value, ns.alerts
    ]);
    const csv = [header, ...rows].map(r => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'namespaces.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  resetFilters(): void {
    this.searchTerm = '';
    this.statusFilter = 'All';
    this.labelFilter = 'All';
    this.currentPage = 1;
  }
}