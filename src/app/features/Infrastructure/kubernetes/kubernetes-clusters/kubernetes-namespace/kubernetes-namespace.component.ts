import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { KubernetesTabHeaderComponent } from "../../kubernetes-tab-header/kubernetes-tab-header.component";
import { ExportService, ExportColumn } from '../../../../../services/export.service';
import { DateService } from '../../../../../services/date.service';
import { K8sApiService, K8S_TIME_RANGES, K8sDateRange, K8sTimeRange, num } from '../../../../../services/k8s-api.service';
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
    this.api.tableNamespaces(this.selectedCluster, this.requestRange).subscribe(rows => {
      this.loading = false;
      if (!rows) { this.loadError = true; this.namespaces = []; return; }
      this.namespaces = rows.map(r => ({
        ...r,
        cluster: this.selectedCluster,   // the API's "cluster" field is not the name; use the selected one
        podsUsed: num(r.podsUsed), podsTotal: num(r.podsTotal),
        deployments: num(r.deployments), services: num(r.services),
        cpu: num(r.cpu), memory: num(r.memory),
        alertLevel: r.alertLevel ?? 'none'
      }));
      this.currentPage = 1;
    });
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
    this.currentPage = 1;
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
    const fullDataset = this.filteredNamespaces;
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

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.filteredNamespaces.length / (this.itemsPerPage || 10)));
  }

  get pagedNamespaces(): NamespaceRow[] {
    const pageSize = this.itemsPerPage && this.itemsPerPage > 0 ? this.itemsPerPage : 10;
    const start = (this.currentPage - 1) * pageSize;
    return this.filteredNamespaces.slice(start, start + pageSize);
  }

  get startIndex(): number {
    const pageSize = this.itemsPerPage && this.itemsPerPage > 0 ? this.itemsPerPage : 10;
    return this.filteredNamespaces.length === 0 ? 0 : (this.currentPage - 1) * pageSize + 1;
  }

  get endIndex(): number {
    const pageSize = this.itemsPerPage && this.itemsPerPage > 0 ? this.itemsPerPage : 10;
    return Math.min(this.currentPage * pageSize, this.filteredNamespaces.length);
  }

  onItemsPerPageChange(): void {
    if (this.itemsPerPage === null || this.itemsPerPage === undefined || this.itemsPerPage < 1) {
      this.itemsPerPage = 10;
    }
    this.currentPage = 1;
  }

  previousPage(): void {
    if (this.currentPage > 1) {
      this.currentPage--;
    }
  }

  nextPage(): void {
    if (this.currentPage < this.totalPages) {
      this.currentPage++;
    }
  }

  goToPage(page: any): void {
    if (page !== '...') {
      this.currentPage = page;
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