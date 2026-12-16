import { Component, ElementRef, ViewChild, AfterViewChecked, HostBinding, HostListener, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ExportService, ExportColumn } from '../../../services/export.service';
import { K8sApiService, K8sInventoryCluster, K8sInventorySummary } from '../../../services/k8s-api.service';
import { ApplicationService } from '../../../services/application.service';
import { AuthenticationService } from '../../../services/authentication.service';
import { LoggerService } from '../../../services/logger.service';
import { Session } from '../../../models/session';
import { forkJoin, Observable, of } from 'rxjs';
import { catchError, map, switchMap, take } from 'rxjs/operators';

/** Sent as `feature_type` to getFullApplicationData. */
const K8S_FEATURE_TYPE = 'Kubernetes';
/** Sent as `featureName` in the session params (same field the AKS pages fill with 'RUAMBOT'). */
const K8S_FEATURE_NAME = 'PRODUCT';

type Cluster = K8sInventoryCluster;

type ColumnKey = 'provider' | 'applicationTechnology' | 'version' | 'namespaces' | 'workloads' | 'services' | 'alerts' | 'resourcePressure' | 'telemetry' | 'nodes' | 'pods';

interface ColumnDef {
  key: ColumnKey;
  label: string;
  visible: boolean;
}

type SortKey = 'name' | 'status' | 'version' | 'namespaces' | 'workloads' | 'services' | 'alertsCount' | string;

@Component({
  selector: 'app-kubernetes',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './kubernetes.component.html',
  styleUrls: ['./kubernetes.component.css']
})
export class KubernetesComponent implements AfterViewChecked, OnInit {
  @HostBinding('class.dark-theme') get isDark() {
    return this.theme === 'dark';
  }

  @ViewChild('selectAllCheckbox') selectAllCheckboxRef?: ElementRef<HTMLInputElement>;

  theme: 'light' | 'dark' = 'light';
  viewMode: 'list' | 'grid' = 'list';
  exportMenuOpen = false;

  loading = false;
  loadError = '';

  /** Applications registered for the Kubernetes feature (from getFullApplicationData). */
  applications: any[] = [];
  /** applicationTechnology from getFullApplicationData, keyed by lower-cased application name. */
  private technologyByApplication = new Map<string, string>();
  private sessionObject: Session = new Session();

  constructor(
    private router: Router,
    private exportService: ExportService,
    private k8sApi: K8sApiService,
    private applicationService: ApplicationService,
    private authService: AuthenticationService,
    private loggerService: LoggerService
  ) {}

  ngOnInit(): void {
    this.loadClusters();
  }

  /**
   * Calls /application/api/getFullApplicationData the same way the AKS pages do: the user id and
   * feature type go in as query params, and the session object adds featureName, requestURI,
   * loginTime, sessionId, browserName and browserVersion (ApplicationService turns its fields
   * into params).
   *
   * Emits the application ids from the response, or null when the call failed or no user is
   * loaded yet. null means "unknown", so the cluster table falls back to the unscoped inventory
   * instead of staying empty.
   */
  private fetchApplicationIds(): Observable<number[] | null> {
    return this.authService.currentUser.pipe(
      take(1),
      switchMap(user => {
        if (!user) return of(null);
        const browser = this.loggerService.getBrowserNameAndVersion();
        this.sessionObject.featureName = K8S_FEATURE_NAME;
        this.sessionObject.requestURI = this.router.url.split('?')[0];
        this.sessionObject.userId = user.userId;
        this.sessionObject.loginTime = sessionStorage.getItem('loginTime');
        this.sessionObject.sessionId = sessionStorage.getItem('sessionId');
        this.sessionObject.browserName = browser.name;
        this.sessionObject.browserVersion = browser.version;
        user.sessionDTO = this.sessionObject;
        return this.applicationService.getFullApplicationData(user.userId, K8S_FEATURE_TYPE, this.sessionObject);
      }),
      catchError(() => of(null)),
      map((data: any) => {
        if (data?.serviceStatus !== 'Success') {
          this.applications = [];
          this.technologyByApplication = new Map();
          return null;
        }
        this.applications = data.serviceResponse?.applications ?? [];
        this.technologyByApplication = new Map(
          this.applications
            .filter(app => app?.applicationName && app?.applicationTechnology)
            .map(app => [String(app.applicationName).trim().toLowerCase(), String(app.applicationTechnology)] as [string, string])
        );
        const ids = this.applications.map(app => Number(app?.applicationId)).filter(id => Number.isFinite(id));
        return Array.from(new Set(ids));
      })
    );
  }

  /**
   * Technology Type column: the applicationTechnology from getFullApplicationData wins; clusters
   * with no matching application keep what the inventory sent. Called after either request
   * finishes, so the order they arrive in does not matter.
   */
  private applyApplicationTechnology(): void {
    if (!this.technologyByApplication.size) return;
    this.clusters = this.clusters.map(cluster => {
      const technology = this.technologyByApplication.get(String(cluster.name).trim().toLowerCase());
      return technology ? { ...cluster, applicationTechnology: technology } : cluster;
    });
  }

  loadClusters(): void {
    this.loading = true;
    this.loadError = '';
    // The application ids come first: the inventory is asked for exactly those applications, so
    // an application with no nodes still gets a row.
    this.fetchApplicationIds().pipe(
      switchMap(appIds => appIds && appIds.length === 0
        // the user has no Kubernetes applications: nothing to ask the backend for
        ? of({ inventory: { summary: {} as K8sInventorySummary, clusters: [] as Cluster[] }, structure: {} as Record<string, { nodeName: string; hostName: string }[]> })
        : forkJoin({
          inventory: this.k8sApi.inventoryClusters(appIds ?? undefined),
          structure: this.k8sApi.clusters()
        }))
    ).subscribe({
      next: ({ inventory, structure }) => {
        if (!inventory) {
          this.clusters = [];
          this.loadError = 'Could not load clusters';
          this.loading = false;
          return;
        }

        const clusterByHost = new Map<string, string>();
        Object.entries(structure ?? {}).forEach(([clusterName, nodes]) => {
          nodes.forEach(node => {
            if (node.hostName) clusterByHost.set(node.hostName, clusterName);
          });
        });
        const clustersByName = new Map<string, Cluster>();
        (inventory.clusters ?? []).forEach((cluster: Cluster) => {
          const name = clusterByHost.get(cluster.name) ?? cluster.name;
          if (!clustersByName.has(name)) {
            clustersByName.set(name, { ...cluster, name });
          }
        });
        this.clusters = Array.from(clustersByName.values());
        this.applyApplicationTechnology();

        const data = inventory;
        const s = data.summary ?? {};
        this.alertingClusters = s.alertingClusters ?? 0;
        this.criticalAlerts = s.criticalAlerts ?? 0;
        this.warningAlerts = s.warningAlerts ?? 0;
        this.normalAlerts = s.normalAlerts ?? 0;
        this.resourcePressureClusters = s.resourcePressureClusters ?? 0;
        this.cpuPressureCount = s.cpuPressureCount ?? 0;
        this.memoryPressureCount = s.memoryPressureCount ?? 0;
        this.diskPressureCount = s.diskPressureCount ?? 0;
        this.staleTelemetryClusters = s.staleTelemetryClusters ?? 0;
        this.loading = false;
      },
      error: () => {
        this.clusters = [];
        this.loadError = 'Could not load clusters';
        this.loading = false;
      }
    });
  }

  goToCluster(clusterName: string): void {
    this.router.navigate(['/kubernetes-cluster'], { queryParams: { cluster: clusterName } });
  }

  goToNamespaces(clusterName: string): void {
    this.router.navigate(['/kubernetes-namespace'], { queryParams: { cluster: clusterName } });
  }

  goToWorkloads(clusterName: string): void {
    this.router.navigate(['/kubernetes-workload'], { queryParams: { cluster: clusterName } });
  }

  goToNodes(clusterName: string): void {
    this.router.navigate(['/kubernetes-node'], { queryParams: { cluster: clusterName } });
  }

  toggleTheme(): void {
    this.theme = this.theme === 'light' ? 'dark' : 'light';
  }

  clusters: Cluster[] = [];

  // ---- Stats (derived so they stay correct as clusters change) ----
  get totalClusters(): number {
    return this.clusters.length;
  }
  get healthyClusters(): number {
    return this.clusters.filter(c => c.status === 'Healthy').length;
  }
  get issueClusters(): number {
    return this.clusters.filter(c => c.status === 'Issues').length;
  }
  get healthyPercent(): number {
    return this.totalClusters ? Math.round((this.healthyClusters / this.totalClusters) * 100) : 0;
  }
  get issuePercent(): number {
    return this.totalClusters ? Math.round((this.issueClusters / this.totalClusters) * 100) : 0;
  }
  get totalNodes(): number {
    return this.clusters.reduce((sum, c) => sum + c.nodes, 0);
  }
  get totalPods(): number {
    return this.clusters.reduce((sum, c) => sum + c.pods, 0);
  }

  alertingClusters = 0;
  criticalAlerts = 0;
  warningAlerts = 0;
  normalAlerts = 0;

  resourcePressureClusters = 0;
  cpuPressureCount = 0;
  memoryPressureCount = 0;
  diskPressureCount = 0;

  staleTelemetryClusters = 0;

  // ---- Search ----
  searchTerm = '';

  // ---- Column visibility ----
  columns: ColumnDef[] = [
    { key: 'provider', label: 'Provider', visible: true },
    { key: 'applicationTechnology', label: 'Technology Type', visible: true },
    { key: 'version', label: 'Version', visible: true },
    { key: 'namespaces', label: 'Namespaces', visible: true },
    { key: 'workloads', label: 'Workloads', visible: true },
    { key: 'services', label: 'Services', visible: true },
    { key: 'nodes', label: 'Nodes', visible: true },
    { key: 'pods', label: 'Pods', visible: true }
  ];
  columnsMenuOpen = false;

  toggleColumnsMenu(): void {
    this.columnsMenuOpen = !this.columnsMenuOpen;
    this.statusMenuOpen = false;
    this.providerMenuOpen = false;
    this.technologyMenuOpen = false;
  }

  isColumnVisible(key: ColumnKey): boolean {
    return this.columns.find(c => c.key === key)?.visible ?? true;
  }

  toggleColumn(key: ColumnKey): void {
    const col = this.columns.find(c => c.key === key);
    if (col) {
      col.visible = !col.visible;
    }
  }

  // ---- Status & Provider Filters ----
  statusFilter = 'All';
  statusMenuOpen = false;
  statusOptions = ['All', 'Healthy', 'Issues'];

  providerFilter = 'All';
  providerMenuOpen = false;
  providerOptions = ['All', 'Azure', 'AWS', 'GCP', 'Self-managed'];

  // Filter popups are position: fixed so the table's overflow can't clip them; this stores where to draw the open one.
  popupStyle: Record<string, string> = {};

  private placePopup(ev?: Event): void {
    const wrap = (ev?.currentTarget as HTMLElement | null)?.closest('.th-filter-wrap') as HTMLElement | null;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - 200));
    this.popupStyle = { top: `${rect.bottom + 6}px`, left: `${left}px` };
  }

  @HostListener('window:resize')
  closeFilterMenus(): void {
    this.statusMenuOpen = false;
    this.providerMenuOpen = false;
    this.technologyMenuOpen = false;
  }

  toggleStatusMenu(ev?: Event): void {
    this.placePopup(ev);
    this.statusMenuOpen = !this.statusMenuOpen;
    this.providerMenuOpen = false;
    this.technologyMenuOpen = false;
    this.columnsMenuOpen = false;
  }

  setStatusFilter(status?: string): void {
    if (status !== undefined) {
      this.statusFilter = status;
    }
    this.statusMenuOpen = false;
    this.currentPage = 1;
  }

  toggleProviderMenu(ev?: Event): void {
    this.placePopup(ev);
    this.providerMenuOpen = !this.providerMenuOpen;
    this.statusMenuOpen = false;
    this.technologyMenuOpen = false;
    this.columnsMenuOpen = false;
  }

  setProviderFilter(provider?: string): void {
    if (provider !== undefined) {
      this.providerFilter = provider;
    }
    this.providerMenuOpen = false;
    this.currentPage = 1;
  }

  // ---- Technology Type filter (options come from the loaded clusters) ----
  technologyFilter = 'All';
  technologyMenuOpen = false;

  get technologyOptions(): string[] {
    const values = new Set<string>();
    this.clusters.forEach(c => {
      if (c.applicationTechnology) values.add(c.applicationTechnology);
    });
    return ['All', ...Array.from(values).sort((a, b) => a.localeCompare(b))];
  }

  toggleTechnologyMenu(ev?: Event): void {
    this.placePopup(ev);
    this.technologyMenuOpen = !this.technologyMenuOpen;
    this.statusMenuOpen = false;
    this.providerMenuOpen = false;
    this.columnsMenuOpen = false;
  }

  setTechnologyFilter(technology?: string): void {
    if (technology !== undefined) {
      this.technologyFilter = technology;
    }
    this.technologyMenuOpen = false;
    this.currentPage = 1;
  }

  toggleExportMenu(): void {
    this.exportMenuOpen = !this.exportMenuOpen;
  }

  exportClusters(format: 'xlsx' | 'csv'): void {
    this.exportMenuOpen = false;
    const fullDataset = this.sortedClusters;
    const columns: ExportColumn<Cluster>[] = [
      { header: 'Cluster Name', field: 'name' },
      { header: 'Environment', field: 'meta' },
      { header: 'Status', field: 'status' },
      { header: 'Provider', field: 'provider' },
      { header: 'Technology Type', field: 'applicationTechnology' },
      { header: 'Version', field: 'version' },
      { header: 'Namespaces', field: 'namespaces' },
      { header: 'Workloads', field: 'workloads' },
      { header: 'Services', field: 'services' },
      { header: 'Nodes', field: 'nodes' },
      { header: 'Pods', field: 'pods' },
      { header: 'Alerts', valueFormatter: c => `${c.alertsCount ?? 0} (${c.alertsDetail || ''})` },
      { header: 'Resource Pressure', valueFormatter: c => c.resourcePressure?.text || c.resourcePressure?.status || 'Normal' },
      { header: 'Telemetry', field: 'telemetry' }
    ];

    if (format === 'xlsx') {
      this.exportService.exportToExcel(fullDataset, columns, 'Kubernetes_Clusters');
    } else {
      this.exportService.exportToCsv(fullDataset, columns, 'Kubernetes_Clusters');
    }
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    if (this.columnsMenuOpen && !target.closest('.columns-dropdown')) {
      this.columnsMenuOpen = false;
    }
    if (this.statusMenuOpen && !target.closest('.status-filter-wrap')) {
      this.statusMenuOpen = false;
    }
    if (this.providerMenuOpen && !target.closest('.provider-filter-wrap')) {
      this.providerMenuOpen = false;
    }
    if (this.technologyMenuOpen && !target.closest('.technology-filter-wrap')) {
      this.technologyMenuOpen = false;
    }
    if (this.exportMenuOpen && !target.closest('.k8s-export-wrap')) {
      this.exportMenuOpen = false;
    }
  }

  // ---- Sorting ----
  sortColumn: SortKey = 'name';
  sortDirection: 'asc' | 'desc' = 'asc';

  toggleSort(column: SortKey): void {
    if (this.sortColumn === column) {
      this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
    } else {
      this.sortColumn = column;
      this.sortDirection = 'asc';
    }
  }

  ngAfterViewChecked(): void { }

  // ---- Derived list: filter -> sort -> paginate ----
  get filteredClusters(): Cluster[] {
    const term = (this.searchTerm || '').trim().toLowerCase();
    return this.clusters.filter(c => {
      const matchesSearch = !term ||
        (c.name && c.name.toLowerCase().includes(term)) ||
        (c.meta && c.meta.toLowerCase().includes(term)) ||
        (c.provider && c.provider.toLowerCase().includes(term)) ||
        (c.applicationTechnology && c.applicationTechnology.toLowerCase().includes(term));

      const matchesStatus = !this.statusFilter || this.statusFilter === 'All' ||
        (c.status && c.status.trim().toLowerCase() === this.statusFilter.trim().toLowerCase());
      const matchesProvider = !this.providerFilter || this.providerFilter === 'All' ||
        (c.provider && c.provider.trim().toLowerCase() === this.providerFilter.trim().toLowerCase());
      const matchesTechnology = !this.technologyFilter || this.technologyFilter === 'All' ||
        (c.applicationTechnology && c.applicationTechnology.trim().toLowerCase() === this.technologyFilter.trim().toLowerCase());

      return matchesSearch && matchesStatus && matchesProvider && matchesTechnology;
    });
  }

  get sortedClusters(): Cluster[] {
    const list = [...this.filteredClusters];
    const dir = this.sortDirection === 'asc' ? 1 : -1;
    const key = this.sortColumn;
    return list.sort((a, b) => {
      const av = a[key as keyof Cluster];
      const bv = b[key as keyof Cluster];
      if (typeof av === 'number' && typeof bv === 'number') {
        return (av - bv) * dir;
      }
      return String(av).localeCompare(String(bv)) * dir;
    });
  }

  // ---- Pagination ----
  currentPage = 1;
  rowsPerPage = 15;
  rowsPerPageOptions = [5, 15, 25, 50];

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.filteredClusters.length / (this.rowsPerPage || 15)));
  }

  get pagedClusters(): Cluster[] {
    const pageSize = this.rowsPerPage && this.rowsPerPage > 0 ? this.rowsPerPage : 15;
    const start = (this.currentPage - 1) * pageSize;
    return this.sortedClusters.slice(start, start + pageSize);
  }

  get rangeStart(): number {
    const pageSize = this.rowsPerPage && this.rowsPerPage > 0 ? this.rowsPerPage : 15;
    return this.filteredClusters.length === 0 ? 0 : (this.currentPage - 1) * pageSize + 1;
  }

  get rangeEnd(): number {
    const pageSize = this.rowsPerPage && this.rowsPerPage > 0 ? this.rowsPerPage : 15;
    return Math.min(this.currentPage * pageSize, this.filteredClusters.length);
  }

  onRowsPerPageChange(value?: any): void {
    if (value !== undefined) {
      this.rowsPerPage = Number(value);
    }
    this.currentPage = 1;
  }

  onItemsPerPageChange(): void {
    if (this.rowsPerPage === null || this.rowsPerPage === undefined || this.rowsPerPage < 1) {
      this.rowsPerPage = 15;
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

  prevPage(): void {
    this.previousPage();
  }

  onSearchChange(): void {
    this.currentPage = 1;
  }

  // ---- Add cluster ----
  addFormOpen = false;
  newCluster = {
    name: '',
    environment: 'prod',

    provider: 'Azure' as 'Azure' | 'GCP' | 'AWS' | 'Self-managed',
    version: ''
  };

  toggleAddForm(): void {
    this.addFormOpen = !this.addFormOpen;
    this.columnsMenuOpen = false;
  }

  private providerMeta: Record<string, { icon: Cluster['providerIcon']; cluster: Cluster['clusterIcon'] }> = {
    Azure: { icon: 'azure', cluster: 'aks' },
    GCP: { icon: 'gcp', cluster: 'gke' },
    AWS: { icon: 'aws', cluster: 'eks' },
    'Self-managed': { icon: 'generic', cluster: 'cube' }
  };

  submitAddCluster(): void {
    if (!this.newCluster.name.trim()) {
      return;
    }
    const meta = this.providerMeta[this.newCluster.provider];
    this.clusters = [
      ...this.clusters,
      {
        name: this.newCluster.name.trim(),
        meta: `${this.newCluster.environment} | ${this.newCluster.provider}`,
        status: 'Healthy',
        provider: this.newCluster.provider,
        providerIcon: meta.icon,
        clusterIcon: meta.cluster,
        version: this.newCluster.version.trim() || 'v1.29.0',
        namespaces: 1,
        workloads: 0,
        services: 0,
        nodes: 1,
        pods: 0,
        alertsCount: 0,
        alertsDetail: '-',
        resourcePressure: { status: 'normal', text: 'Normal' },
        telemetry: 'Reporting'
      }
    ];
    this.newCluster = { name: '', environment: 'prod', provider: 'Azure', version: '' };
    this.addFormOpen = false;
  }
}