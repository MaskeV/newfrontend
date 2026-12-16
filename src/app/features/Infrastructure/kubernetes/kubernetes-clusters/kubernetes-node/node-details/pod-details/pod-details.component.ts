import { RouterLink } from '@angular/router';
import { PagedTable } from '../../../../../../../services/paged-table';
import { Component, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { forkJoin, Subscription } from 'rxjs';
import { DateService } from '../../../../../../../services/date.service';
import {
  dash,
  getK8sChartTickIndexes,
  K8S_TIME_RANGES,
  K8sApiService,
  K8sDateRange,
  K8sTimeRange,
  parseK8sTimeBucket
} from '../../../../../../../services/k8s-api.service';
import {
  asRows, axisTicks, CPU_ABSOLUTE_NAMES, CPU_ABSOLUTE_PATTERN, formatBytes, formatClock, formatCpu, MEM_ABSOLUTE_NAMES,
  MEM_ABSOLUTE_PATTERN, niceMax, numberOf, readSeries, round, toMiB, toMillicores
} from '../../../../../../../services/k8s-data.util';

interface Container {
  name: string;
  image: string;
  state: string;
  ready: string;
  restarts: number | string;
  cpuUsage: string;
  memUsage: string;
}

interface ProcessRow {
  pid: number;
  process: string;
  cpu: string;
  memory: string;
  cpuPct: string;
  memPct: string;
}

interface VolumeMount {
  name: string;
  path: string;
  type: string;
  source: string;
  readOnly: string;
}

interface PodEvent {
  timestamp: string;
  type: string;
  reason: string;
  message: string;
}

interface LogRow { container?: string; ns?: string; node?: string; pod?: string; open?: boolean;
  timestamp: string;
  message: string;
}

interface DonutSegment {
  label: string;
  value: string;
  pct: number;
  color: string;
}

const format = (value: unknown, suffix = '') =>
        typeof value === 'number' && Number.isFinite(value) ? `${Number(value.toFixed(2))}${suffix}` : '-';
const bytes = (value: unknown, unit: 'MiB' | 'GiB' = 'MiB') => {
        if (typeof value !== 'number' || !Number.isFinite(value)) return '-';
        const divisor = unit === 'GiB' ? 1024 ** 3 : 1024 ** 2;
        return `${Number((value / divisor).toFixed(2))} ${unit}`;
      };

/** Picks a readable unit, so small sizes don't show as "0 GiB". */
const size = (value: number | null | undefined) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return '-';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const i = value > 0 ? Math.max(0, Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)))) : 0;
  return `${Number((value / 1024 ** i).toFixed(2))} ${units[i]}`;
};

@Component({
  selector: 'app-pod-details',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './pod-details.component.html',
  styleUrls: ['./pod-details.component.css']
})
export class PodDetailsComponent implements OnInit, OnDestroy {
  private containerTable = new PagedTable(
    () => !!this.containerSearch.trim(),
    () => this.api.tableContainers(this.cluster, this.podMeta.namespace, this.podName, this.requestRange),
    () => this.api.tablePage('containers', { cluster: this.cluster, namespace: this.podMeta.namespace, pod: this.podName }, this.requestRange, this.containerPage, this.containerSize),
    rows => this.containers = rows.map((row: any) => ({
        name: dash(row.name), image: dash(row.image), state: dash(row.state),
        ready: row.ready == null ? '-' : row.ready ? 'Ready' : 'Not ready',
        restarts: dash(row.restarts),
        cpuUsage: row.cpuMillicores == null ? '-' : `${format(row.cpuMillicores)} mCores`,
        memUsage: bytes(row.memoryBytes)
      })));
  private get containerSize(): number { return this.containerItemsPerPage > 0 ? this.containerItemsPerPage : 10; }
  get containerTotal(): number { return (!!this.containerSearch.trim()) ? this.filteredContainers.length : this.containerTable.total; }
  private vmTable = new PagedTable(
    () => !!this.vmSearch.trim(),
    () => this.api.tablePodVolumes(this.cluster, this.podMeta.namespace, this.podName, this.requestRange),
    () => this.api.tablePage('podVolumes', { cluster: this.cluster, namespace: this.podMeta.namespace, pod: this.podName }, this.requestRange, this.vmPage, this.vmSize),
    rows => this.volumeMounts = rows.map((row: any) => ({
        name: dash(row.name), path: dash(row.mountPath ?? row.path), type: dash(row.type),
        source: dash(row.source), readOnly: row.readOnly == null ? '-' : row.readOnly ? 'Yes' : 'No'
      })));
  private get vmSize(): number { return this.vmItemsPerPage > 0 ? this.vmItemsPerPage : 10; }
  get vmTotal(): number { return (!!this.vmSearch.trim()) ? this.filteredVolumeMounts.length : this.vmTable.total; }
  private peTable = new PagedTable(
    () => !!this.peSearch.trim(),
    () => this.api.tablePodEvents(this.cluster, this.podMeta.namespace, this.podName, this.requestRange),
    () => this.api.tablePage('podEvents', { cluster: this.cluster, namespace: this.podMeta.namespace, pod: this.podName }, this.requestRange, this.pePage, this.peSize),
    rows => this.podEvents = rows.map((row: any) => ({
        timestamp: dash(row.timestamp), type: dash(row.type), reason: dash(row.reason), message: dash(row.message), open: false,
        container: row.container || '', ns: row.namespace || '', node: row.node || ''
      })));
  private get peSize(): number { return this.peItemsPerPage > 0 ? this.peItemsPerPage : 10; }
  get peTotal(): number { return (!!this.peSearch.trim()) ? this.filteredPodEvents.length : this.peTable.total; }
  private logTable = new PagedTable(
    () => this.logFiltering,
    () => this.api.tableLogs(this.cluster, this.podMeta.namespace, this.podName, this.requestRange),
    () => this.api.tablePage('logs', { cluster: this.cluster, namespace: this.podMeta.namespace, pod: this.podName }, this.requestRange, this.logPage, this.logSize),
    rows => this.logs = rows.map((row: any) => ({
        timestamp: dash(row.timestamp), message: dash(row.message), open: false,
        container: row.container || '',
        ns: row.namespace || this.podMeta.namespace || '',
        // the log API has no node, but this pod runs on exactly one
        node: this.node.name && this.node.name !== '-' ? this.node.name : ''
      })));
  private get logSize(): number { return this.logItemsPerPage > 0 ? this.logItemsPerPage : 10; }
  get logTotal(): number { return (this.logFiltering) ? this.filteredLogs.length : this.logTable.total; }
  breadcrumbs = ['Kubernetes', '', 'Namespaces', '', 'Pods'];
  podName = '';
  cluster = '';
  aggregation = 'none';
  viewAs: 'request' | 'limit' | 'absolute' = 'request';
  onViewAsChange(): void { this.onAggregationChange(); }
  unavailableSections: string[] = [];
  private dateRange: K8sDateRange | null = null;
  private dateRangeSubscription = new Subscription();
  private loadId = 0;
  private get requestRange(): K8sTimeRange { return this.dateRange ?? K8S_TIME_RANGES[1]; }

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
      if (this.podName && this.podMeta.namespace && this.cluster) this.loadPod();
    });
    this.route.queryParamMap.subscribe(params => {
      const name = params.get('name') || params.get('pod');
      this.podName = name || '';
      this.cluster = params.get('cluster') || '';
      this.podMeta.namespace = params.get('namespace') || '';
      this.breadcrumbs = ['Kubernetes', this.cluster, 'Namespaces', this.podMeta.namespace, 'Pods'];
      if (this.podName && this.podMeta.namespace && this.cluster) this.loadPod();
    });
  }

  ngOnDestroy(): void {
    this.dateRangeSubscription.unsubscribe();
  }

  private loadPod(): void {
    const requestId = ++this.loadId;
    const range = this.requestRange;
    this.unavailableSections = [];
    this._containerPage = 1; this.containerTable.load();
    this._vmPage = 1; this.vmTable.load();
    this._pePage = 1; this.peTable.load();
    this._logPage = 1; this.logTable.load();
    forkJoin({
      details: this.api.detailsPod(this.cluster, this.podMeta.namespace, this.podName, range),
      chart: this.api.chartPod(this.cluster, this.podMeta.namespace, this.podName, range, undefined, this.aggregation),
      containers: this.api.tableContainers(this.cluster, this.podMeta.namespace, this.podName, range),
    }).subscribe(data => {
      if (requestId !== this.loadId) return;
      if (!data.details) this.unavailableSections.push('Pod summary');
      if (!data.chart) this.unavailableSections.push('Resource charts');
      if (!data.containers) this.unavailableSections.push('Containers');
      this.unavailableSections.push('Processes (not collected)');

      const details: any = data.details || {};
      const cpu = details.cpu || {};
      const memory = details.memory || {};


      this.status = { state: dash(details.status), detail: dash(details.qosClass) };
      this.podMeta = {
        namespace: dash(details.namespace),
        workload: dash(typeof details.owner === 'string' ? details.owner : details.owner?.name),
        type: dash(details.owner?.kind),
        node: dash(details.node),
        ip: dash(details.ip),
        created: dash(details.created),
        age: typeof details.ageSeconds === 'number' ? `${Math.floor(details.ageSeconds / 3600)}h` : '-'
      };
      this.node = { name: dash(details.node), ip: dash(details.hostIp) };
      this.cpuAllocated = {
        value: format(cpu.requestCores == null ? null : cpu.requestCores * 1000),
        unit: 'mCores',
        usagePct: typeof cpu.usagePctOfRequest === 'number' ? cpu.usagePctOfRequest : null
      };
      this.memAllocated = {
        value: bytes(memory.requestBytes),
        unit: '',
        usagePct: typeof memory.usagePctOfRequest === 'number' ? memory.usagePctOfRequest : null
      };
      this.containersSummary = {
        ready: dash(details.containers?.ready),
        total: dash(details.containers?.total),
        status: dash(details.status)
      };
      const restartWindow = typeof range === 'string'
        ? range
        : `${parseK8sTimeBucket(range.st)?.toLocaleString() ?? range.st} to ${parseK8sTimeBucket(range.et)?.toLocaleString() ?? range.et}`;
      this.restarts = { count: dash(details.restarts?.total ?? details.restarts?.count), window: restartWindow };
      const containerRows = asRows(data.containers);
      const sumOf = (key: string) => {
        const values = containerRows.map(row => numberOf(row[key])).filter((v): v is number => v !== null);
        return values.length ? values.reduce((a, b) => a + b, 0) : null;
      };
      // Pod-level usage can be missing while the container rows have it.
      const cpuUsed = numberOf(cpu.usageCores) !== null ? cpu.usageCores * 1000 : sumOf('cpuMillicores');
      const memUsed = numberOf(memory.workingSetBytes) ?? sumOf('memoryBytes');
      const cpuRef = this.reference(cpu.requestCores, cpu.limitCores, 1000);
      const memRef = this.reference(memory.requestBytes, memory.limitBytes, 1);
      const millicores = (v: number) => formatCpu(v);
      const podBreakdown = details.breakdown || {};
      const cpuBreakdown = podBreakdown.cpu || {};
      const cpuContainerRows = (Array.isArray(cpuBreakdown.containers) ? cpuBreakdown.containers : [])
        .filter((row: any) => numberOf(row.usageMillicores) !== null);
      const cpuOtherRaw = numberOf(cpuBreakdown.otherMillicores);
      const cpuOther = cpuOtherRaw !== null && cpuOtherRaw > 0 ? cpuOtherRaw : 0;
      // Share = slice / sum of slices, so the ring always adds up to 100%. The backend's sharePct divides by a
      // pod-level sample taken separately from the containers, which can push a share above 100%.
      const cpuSegmentTotal = cpuContainerRows.reduce((t: number, row: any) => t + row.usageMillicores, 0) + cpuOther;
      const cpuShare = (m: number) => cpuSegmentTotal > 0 ? Math.min(100, Math.max(0, m / cpuSegmentTotal * 100)) : 0;
      const cpuContainerSegments: DonutSegment[] = cpuContainerRows.map((row: any, index: number) => ({
        label: dash(row.container),
        value: `${millicores(row.usageMillicores)} (${round(cpuShare(row.usageMillicores))}%)`,
        pct: cpuShare(row.usageMillicores),
        color: ['#2E6BE6', '#22A06B', '#F97316', '#7C3AED', '#16A0AE'][index % 5]
      }));
      if (cpuOther > 0) {
        cpuContainerSegments.push({
          label: 'Other pod usage',
          value: `${millicores(cpuOther)} (${round(cpuShare(cpuOther))}%)`,
          pct: cpuShare(cpuOther),
          color: '#D9E2EC'
        });
      }
      this.cpuBreakdown = cpuContainerSegments.length ? cpuContainerSegments : this.breakdown(cpuUsed, cpuRef, millicores);
      this.cpuBreakdownTitle = this.breakdownTitle('CPU Breakdown', this.cpuBreakdown);
      // Centre = the sum of the slices, so centre, ring and legend always agree
      const cpuCenterMilli = cpuSegmentTotal > 0 ? cpuSegmentTotal : (numberOf(cpuBreakdown.podUsageMillicores) ?? cpuUsed);
      const cpuCenterText = cpuCenterMilli === null ? ['-', ''] : formatCpu(cpuCenterMilli).split(' ');
      this.cpuBreakdownCenter = {
        value: cpuCenterText[0],
        unit: cpuCenterText[1] ?? '',
        pct: cpuCenterMilli !== null && cpuRef ? `${round(cpuCenterMilli / cpuRef.value * 100, 1)}% of ${cpuRef.label}` : ''
      };
      const memoryComposition = Array.isArray(podBreakdown.memory?.composition) ? podBreakdown.memory.composition : [];
      this.memBreakdown = memoryComposition
        .filter((slice: any) => numberOf(slice.pct) !== null && numberOf(slice.bytes) !== null)
        .map((slice: any, index: number) => ({
          label: dash(slice.label),
          value: `${formatBytes(slice.bytes)} (${round(slice.pct)}%)`,
          pct: Math.max(0, numberOf(slice.pct) ?? 0),
          color: ['#2E6BE6', '#22A06B', '#F97316'][index % 3]
        }));
      if (!this.memBreakdown.length) this.memBreakdown = this.breakdown(memUsed, memRef, formatBytes);
        this.memBreakdownTitle = this.breakdownTitle('Memory Breakdown', this.memBreakdown);
      this.memBreakdownCenter = {
        value: memUsed === null ? '-' : formatBytes(memUsed).split(' ')[0],
        unit: memUsed === null ? '' : formatBytes(memUsed).split(' ')[1],
        pct: memUsed !== null && memRef ? `${round(memUsed / memRef.value * 100, 1)}% of ${memRef.label}` : ''
      };

      const chart: any = data.chart || {};
      const chartSeries = chart.series ?? chart.serviceResponse?.series;
      const points: any[] = Array.isArray(chartSeries) ? chartSeries : [];
      const series = (field: string) => points
        .filter(point => typeof point[field] === 'number' && Number.isFinite(point[field]))
        .map(point => point[field] as number);

      const filesystemBreakdown = podBreakdown.filesystem || {};
      const filesystemParts = [
        { label: 'Writable layer', bytes: numberOf(filesystemBreakdown.writableLayerBytes), color: '#2E6BE6' },
        { label: 'Container logs', bytes: numberOf(filesystemBreakdown.logsBytes), color: '#22A06B' },
        { label: 'Volumes', bytes: numberOf(filesystemBreakdown.volumesUsedBytes), color: '#F97316' }
      ].filter(part => part.bytes !== null);
      const filesystemTotal = numberOf(filesystemBreakdown.totalBytes) ??
        filesystemParts.reduce((total, part) => total + (part.bytes ?? 0), 0);
      this.filesystemBreakdown = filesystemTotal > 0
        ? filesystemParts.map(part => ({
          label: part.label,
          value: `${size(part.bytes)} (${format((part.bytes ?? 0) / filesystemTotal * 100, '%')})`,
          pct: Math.max(0, Math.min(100, (part.bytes ?? 0) / filesystemTotal * 100)),
          color: part.color
        }))
        : [];
      if (!this.filesystemBreakdown.length) {
        const latestPoint = points[points.length - 1] || {};
        const legacyFilesystem = details.filesystem || {};
        const usedBytes = numberOf(legacyFilesystem.usedBytes) ?? numberOf(latestPoint.filesystem_used_bytes);
        const capacityBytes = numberOf(legacyFilesystem.capacityBytes) ?? numberOf(latestPoint.filesystem_capacity_bytes);
        const reportedPct = numberOf(legacyFilesystem.usedPct) ?? numberOf(latestPoint.filesystem_used_pct);
        if (usedBytes !== null && capacityBytes !== null && capacityBytes > 0) {
          const usedPct = Math.max(0, Math.min(100, usedBytes / capacityBytes * 100));
          this.filesystemBreakdown = [
            { label: 'Used', value: `${bytes(usedBytes, 'GiB')} (${format(usedPct, '%')})`, pct: usedPct, color: '#2E6BE6' },
            { label: 'Available', value: bytes(Math.max(0, capacityBytes - usedBytes), 'GiB'), pct: 100 - usedPct, color: '#D9E2EC' }
          ];
        } else if (reportedPct !== null) {
          const usedPct = Math.max(0, Math.min(100, reportedPct));
          this.filesystemBreakdown = [
            { label: 'Used', value: format(usedPct, '%'), pct: usedPct, color: '#2E6BE6' },
            { label: 'Available', value: format(100 - usedPct, '%'), pct: 100 - usedPct, color: '#D9E2EC' }
          ];
        }
      }
      this.filesystemCenter = filesystemTotal > 0
        ? { value: size(filesystemTotal).split(' ')[0], unit: size(filesystemTotal).split(' ')[1], pct: 'Used' }
        : this.filesystemBreakdown.length === 2 && this.filesystemBreakdown[0].label === 'Used'
          ? {
            value: '-',
            unit: '',
            pct: `(${format(this.filesystemBreakdown[0].pct, '%')})`
          }
          : { value: '-', unit: '', pct: '' };
      this.filesystemBreakdownTitle = this.breakdownTitle('Filesystem Breakdown', this.filesystemBreakdown);

      const rows = asRows(chartSeries);
      const basis = (preferred: unknown, request: unknown, limit: unknown): 'request' | 'limit' | null => {
        if (preferred === 'request' || preferred === 'limit') return preferred;
        if ((numberOf(request) ?? 0) > 0) return 'request';
        if ((numberOf(limit) ?? 0) > 0) return 'limit';
        return null;
      };
      const usage = (
        resource: 'cpu' | 'memory',
        preferredBasis: unknown,
        request: unknown,
        limit: unknown,
        names: string[],
        pattern: RegExp,
        scale: (v: number, key: string) => number,
        unit: string
      ) => {
        const selectedBasis = basis(preferredBasis, request, limit);
        const candidateBases: ('request' | 'limit')[] = selectedBasis
          ? [selectedBasis, selectedBasis === 'request' ? 'limit' : 'request']
          : ['request', 'limit'];
        for (const candidate of this.viewAs === 'absolute' ? [] : candidateBases) {
          const pct = readSeries(rows, [`${resource}_pct_of_${candidate}`]);
          if (pct.length) return { unit: '%', basis: candidate, points: pct };
        }
        return { unit, basis: null, points: readSeries(rows, names, pattern, scale) };
      };
      const cpuUsage = usage('cpu', this.viewAs === 'absolute' ? null : this.viewAs, chart.cpuRequestCores, chart.cpuLimitCores,
        CPU_ABSOLUTE_NAMES, CPU_ABSOLUTE_PATTERN, toMillicores, 'mCores');
      const memUsage = usage('memory', this.viewAs === 'absolute' ? null : this.viewAs, chart.memoryRequestBytes, chart.memoryLimitBytes,
        MEM_ABSOLUTE_NAMES, MEM_ABSOLUTE_PATTERN, toMiB, 'MiB');
      this.cpuUnit = cpuUsage.unit;
      this.memUnit = memUsage.unit;
      this.cpuBasisLabel = cpuUsage.basis ?? '';
      this.memBasisLabel = memUsage.basis ?? '';
      this.cpuUsageSeries = cpuUsage.points.map(p => round(p.value));
      this.memUsageSeries = memUsage.points.map(p => round(p.value));
      // pick Kbps/Mbps from the data, so small traffic doesn't round down to 0
      const rxBits = series('network_rx_bytes_per_sec').map(v => v * 8);
      const txBits = series('network_tx_bytes_per_sec').map(v => v * 8);
      const peak = Math.max(0, ...rxBits, ...txBits);
      const [netDiv, netUnit] = peak >= 1e6 ? [1e6, 'Mbps'] : peak >= 1e3 ? [1e3, 'Kbps'] : [1, 'bps'];
      this.networkUnit = netUnit as string;
      this.networkIncoming = rxBits.map(v => Number((v / (netDiv as number)).toFixed(3)));
      this.networkOutgoing = txBits.map(v => Number((v / (netDiv as number)).toFixed(3)));
      this.xLabels = getK8sChartTickIndexes(points.length).map(index => formatClock(points[index].time_bucket));
      this.cpuRequestsLine = this.referenceLine(this.cpuUnit, this.cpuBasisLabel, chart.cpuRequestCores, chart.cpuLimitCores, 'request');
      this.cpuLimitsLine = this.referenceLine(this.cpuUnit, this.cpuBasisLabel, chart.cpuRequestCores, chart.cpuLimitCores, 'limit');
      this.memRequestsLine = this.referenceLine(this.memUnit, this.memBasisLabel, chart.memoryRequestBytes, chart.memoryLimitBytes, 'request');
      this.memLimitsLine = this.referenceLine(this.memUnit, this.memBasisLabel, chart.memoryRequestBytes, chart.memoryLimitBytes, 'limit');
      this.chartHover.cpu.requests = this.cpuRequestsLine ?? 0;
      this.chartHover.cpu.limits = this.cpuLimitsLine ?? 0;
      this.chartHover.mem.requests = this.memRequestsLine ?? 0;
      this.chartHover.mem.limits = this.memLimitsLine ?? 0;
      this.cpuYMax = niceMax([...this.cpuUsageSeries, this.cpuLimitsLine ?? 0], this.cpuUnit === '%' ? 100 : 0);
      this.memYMax = niceMax([...this.memUsageSeries, this.memLimitsLine ?? 0], this.memUnit === '%' ? 100 : 0);
      this.cpuYTicks = axisTicks(this.cpuYMax);
      this.memYTicks = axisTicks(this.memYMax);
      this.networkYMax = niceMax([...this.networkIncoming, ...this.networkOutgoing]);
      this.networkYTicks = axisTicks(this.networkYMax);





      this.processes = [];
      this.logContainer = dash(this.containers[0]?.name);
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

  onAggregationChange(): void {
    if (this.podName && this.podMeta.namespace && this.cluster) this.loadPod();
  }

  /** What usage is compared against: the request, else the limit. */
  private reference(request: unknown, limit: unknown, scale: number): { label: string; value: number } | null {
    const r = numberOf(request);
    if (r !== null && r > 0) return { label: 'request', value: r * scale };
    const l = numberOf(limit);
    return l !== null && l > 0 ? { label: 'limit', value: l * scale } : null;
  }

  private referenceLine(
    unit: string,
    basis: string,
    request: unknown,
    limit: unknown,
    target: 'request' | 'limit'
  ): number | null {
    if (unit !== '%' || !basis) return null;
    if (basis === target) {
      const denominator = numberOf(target === 'request' ? request : limit);
      return denominator !== null && denominator > 0 ? 100 : null;
    }
    return basis === 'request' ? this.percentOf(limit, request) : this.percentOf(request, limit);
  }

  private percentOf(numerator: unknown, denominator: unknown): number | null {
    const n = numberOf(numerator);
    const d = numberOf(denominator);
    return n !== null && d !== null && d > 0 ? n / d * 100 : null;
  }

  private breakdownTitle(title: string, segments: DonutSegment[]): string {
    const values = segments.map(segment => `${segment.label} (${segment.value})`).join(', ');
    return values ? `${title}: ${values}` : `${title}: unavailable`;
  }

  private breakdown(used: number | null, ref: { label: string; value: number } | null, format: (v: number) => string): DonutSegment[] {
    if (used === null) return [];
    if (!ref) return [{ label: 'Used (no request or limit set)', value: format(used), pct: 100, color: '#2E6BE6' }];
    const usedPct = Math.max(0, Math.min(100, used / ref.value * 100));
    return [
      { label: 'Used', value: `${format(used)} (${round(usedPct)}%)`, pct: usedPct, color: '#2E6BE6' },
      { label: `Available within ${ref.label}`, value: format(Math.max(0, ref.value - used)), pct: 100 - usedPct, color: '#D9E2EC' }
    ];
  }

  onBreadcrumbClick(crumb: string): void {
    if (crumb === 'Kubernetes') {
      this.router.navigate(['/kubernetes']);
    } else if (crumb === this.cluster) {
      this.router.navigate(['/kubernetes-cluster'], { queryParams: { cluster: this.cluster } });
    } else if (crumb === 'Namespaces') {
      this.router.navigate(['/kubernetes-namespace'], { queryParams: { cluster: this.cluster } });
    } else if (crumb === this.podMeta.namespace) {
      this.router.navigate(['/namespace-details'], {
        queryParams: { namespace: this.podMeta.namespace, name: this.podMeta.namespace, cluster: this.cluster }
      });
    } else if (crumb === 'Pods' || crumb === 'Workloads') {
      this.router.navigate(['/kubernetes-workload'], { queryParams: { cluster: this.cluster } });
    }
  }

  onNamespaceClick(nsName: string): void {
    this.router.navigate(['/namespace-details'], {
      queryParams: { namespace: nsName, name: nsName, cluster: this.cluster }
    });
  }

  podMeta = {
    namespace: '',
    workload: '-',
    type: '-',
    node: '-',
    ip: '-',
    created: '-',
    age: '-'
  };

  tabs = ['Overview', 'Containers', 'Processes', 'Events', 'Logs', 'YAML'];
  activeTab = 'Overview';

  // ---- Summary cards ----
  cpuAllocated = { value: '-', unit: '', usagePct: null as number | null };
  memAllocated = { value: '-', unit: '', usagePct: null as number | null };
  containersSummary = { ready: '-', total: '-', status: '-' };
  restarts = { count: '-', window: 'Reported by backend' };
  status = { state: '-', detail: '-' };
  node = { name: '-', ip: '-' };

  // ---- Line chart series (values are % of allocated, plotted on a 0-360 scale) ----
  cpuUnit = '%';
  memUnit = '%';
  cpuBasisLabel = 'request';
  memBasisLabel = 'request';
  cpuUsageSeries: number[] = [];
  cpuRequestsLine: number | null = null;
  cpuLimitsLine: number | null = null;
  cpuYMax = 360;
  cpuYTicks = [0, 120, 240, 360];

  memUsageSeries: number[] = [];
  memRequestsLine: number | null = null;
  memLimitsLine: number | null = null;
  memYMax = 180;
  memYTicks = [0, 60, 120, 180];

  networkUnit = 'Mbps';
  networkIncoming: number[] = [];
  networkOutgoing: number[] = [];
  networkYMax = 200;
  networkYTicks = [0, 100, 200];

  xLabels: string[] = [];

  // ---- Hover tooltips state ----
  chartHover = {
    hovered: false,
    hoverCursorX: 0,
    time: '',
    tooltipLeft: 0,
    activeChart: 'cpu' as 'cpu' | 'mem' | 'net',
    cpu: {
      usage: 0,
      requests: 0,
      limits: 0,
      y: 0
    },
    mem: {
      usage: 0,
      requests: 0,
      limits: 0,
      y: 0
    },
    net: {
      incoming: 0,
      outgoing: 0,
      incomingY: 0,
      outgoingY: 0
    }
  };

  onChartMouseMove(event: MouseEvent, chartType: 'cpu' | 'mem' | 'net'): void {
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    const mouseX = event.clientX - rect.left;
    const pct = Math.max(0, Math.min(1, mouseX / (rect.width || 1)));

    const W = 500;
    const svgX = +((pct * W).toFixed(1));
    const timeLabel = this.getTimeLabelForPct(pct);

    let tooltipPct = pct * 100;
    if (pct > 0.5) {
      tooltipPct = Math.max(2, pct * 100 - 44);
    } else {
      tooltipPct = Math.min(56, pct * 100 + 4);
    }

    this.chartHover.hovered = true;
    this.chartHover.activeChart = chartType;
    this.chartHover.hoverCursorX = svgX;
    this.chartHover.time = timeLabel;
    this.chartHover.tooltipLeft = tooltipPct;

    // CPU interpolated
    const cpuVal = this.interpolateSeries(this.cpuUsageSeries, pct);
    this.chartHover.cpu.usage = +(cpuVal.toFixed(1));
    this.chartHover.cpu.y = +(this.lineY(this.chartHover.cpu.usage, this.cpuYMax).toFixed(1));

    // Mem interpolated
    const memVal = this.interpolateSeries(this.memUsageSeries, pct);
    this.chartHover.mem.usage = +(memVal.toFixed(1));
    this.chartHover.mem.y = +(this.lineY(this.chartHover.mem.usage, this.memYMax).toFixed(1));

    // Net incoming & outgoing interpolated
    const inVal = this.interpolateSeries(this.networkIncoming, pct);
    const outVal = this.interpolateSeries(this.networkOutgoing, pct);
    this.chartHover.net.incoming = +(inVal.toFixed(2));
    this.chartHover.net.outgoing = +(outVal.toFixed(2));
    this.chartHover.net.incomingY = +(this.lineY(this.chartHover.net.incoming, this.networkYMax).toFixed(1));
    this.chartHover.net.outgoingY = +(this.lineY(this.chartHover.net.outgoing, this.networkYMax).toFixed(1));
  }

  onChartMouseLeave(): void {
    this.chartHover.hovered = false;
  }

  private interpolateSeries(series: number[], pct: number): number {
    if (!series || series.length === 0) return 0;
    if (series.length === 1) return series[0];
    const idxFloat = pct * (series.length - 1);
    const idxLow = Math.floor(idxFloat);
    const idxHigh = Math.min(series.length - 1, Math.ceil(idxFloat));
    const fraction = idxFloat - idxLow;
    return series[idxLow] * (1 - fraction) + series[idxHigh] * fraction;
  }

  private getTimeLabelForPct(pct: number): string {
    if (!this.xLabels.length) return '-';
    const index = Math.min(this.xLabels.length - 1, Math.round(pct * (this.xLabels.length - 1)));
    return this.xLabels[index];
  }

  // ---- Donuts ----
  cpuBreakdown: DonutSegment[] = [];
  cpuBreakdownTitle = 'CPU Breakdown';
  cpuBreakdownCenter = { value: '-', unit: '', pct: '' };

  memBreakdown: DonutSegment[] = [];
  memBreakdownTitle = 'Memory Breakdown';
  memBreakdownCenter = { value: '-', unit: '', pct: '' };

  filesystemBreakdown: DonutSegment[] = [];
  filesystemBreakdownTitle = 'Filesystem Breakdown';
  filesystemCenter = { value: '-', unit: '', pct: '' };

  // ---- Containers table ----
  containers: Container[] = [];

  // ---- Processes table ----
  processes: ProcessRow[] = [];

  // ---- Volume mounts ----
  volumeMounts: VolumeMount[] = [];

  // ---- Pod events ----
  podEvents: PodEvent[] = [];

  // ---- Logs ----
  logContainer = '';
  logs: LogRow[] = [];

  // Containers pagination
  private _containerSearch: string = '';
  get containerSearch(): string { return this._containerSearch; }
  set containerSearch(v: string) { this._containerSearch = v; this._containerPage = 1; this.containerTable.load(); }
  get filteredContainers() {
    const q = this.containerSearch.trim().toLowerCase();
    if (!q) return this.containers;
    return this.containers.filter(c =>
      c.name.toLowerCase().includes(q) ||
      c.image.toLowerCase().includes(q) ||
      c.state.toLowerCase().includes(q) ||
      c.cpuUsage.toLowerCase().includes(q) ||
      c.memUsage.toLowerCase().includes(q)
    );
  }
  containerItemsPerPage = 10;
  private _containerPage: number = 1;
  get containerPage(): number { return this._containerPage; }
  set containerPage(v: number) { this._containerPage = v; if (!(!!this.containerSearch.trim())) this.containerTable.load(); }
  get totalContainerPages(): number { return Math.max(1, Math.ceil(this.containerTotal / (this.containerItemsPerPage || 10))); }
  get pagedContainers() {
    if (!(!!this.containerSearch.trim())) return this.filteredContainers;   // already one server page
    const ps = this.containerItemsPerPage && this.containerItemsPerPage > 0 ? this.containerItemsPerPage : 10;
    return this.filteredContainers.slice((this.containerPage - 1) * ps, this.containerPage * ps);
  }
  get containerStartIndex(): number {
    const ps = this.containerItemsPerPage && this.containerItemsPerPage > 0 ? this.containerItemsPerPage : 10;
    return this.containerTotal === 0 ? 0 : (this.containerPage - 1) * ps + 1;
  }
  get containerEndIndex(): number {
    const ps = this.containerItemsPerPage && this.containerItemsPerPage > 0 ? this.containerItemsPerPage : 10;
    return Math.min(this.containerPage * ps, this.containerTotal);
  }
  onContainerItemsPerPageChange(): void { if (!this.containerItemsPerPage || this.containerItemsPerPage < 1) this.containerItemsPerPage = 10; this.containerPage = 1; }
  previousContainerPage(): void { if (this.containerPage > 1) this.containerPage--; }
  nextContainerPage(): void { if (this.containerPage < this.totalContainerPages) this.containerPage++; }
  goToContainerPage(p: any): void { if (p !== '...') this.containerPage = p; }
  get containerTotalPagesArray(): (number | string)[] {
    const v = 3; let p: (number | string)[] = [];
    if (this.totalContainerPages <= v + 2) p = Array.from({ length: this.totalContainerPages }, (_, i) => i + 1);
    else if (this.containerPage <= v) p = [...Array.from({ length: v }, (_, i) => i + 1), '...', this.totalContainerPages];
    else if (this.containerPage >= this.totalContainerPages - v + 1) p = [1, '...', ...Array.from({ length: v }, (_, i) => this.totalContainerPages - v + i + 1)];
    else p = [1, '...', this.containerPage - 1, this.containerPage, this.containerPage + 1, '...', this.totalContainerPages];
    return p;
  }

  // Processes pagination
  procSearch = '';
  get filteredProcesses() {
    const q = this.procSearch.trim().toLowerCase();
    if (!q) return this.processes;
    return this.processes.filter(p =>
      p.process.toLowerCase().includes(q) ||
      p.pid.toString().includes(q) ||
      p.cpu.toLowerCase().includes(q) ||
      p.memory.toLowerCase().includes(q)
    );
  }
  procItemsPerPage = 10;
  procPage = 1;
  get totalProcPages(): number { return Math.max(1, Math.ceil(this.filteredProcesses.length / (this.procItemsPerPage || 10))); }
  get pagedProcesses() {
    const ps = this.procItemsPerPage && this.procItemsPerPage > 0 ? this.procItemsPerPage : 10;
    return this.filteredProcesses.slice((this.procPage - 1) * ps, this.procPage * ps);
  }
  get procStartIndex(): number {
    const ps = this.procItemsPerPage && this.procItemsPerPage > 0 ? this.procItemsPerPage : 10;
    return this.filteredProcesses.length === 0 ? 0 : (this.procPage - 1) * ps + 1;
  }
  get procEndIndex(): number {
    const ps = this.procItemsPerPage && this.procItemsPerPage > 0 ? this.procItemsPerPage : 10;
    return Math.min(this.procPage * ps, this.filteredProcesses.length);
  }
  onProcItemsPerPageChange(): void { if (!this.procItemsPerPage || this.procItemsPerPage < 1) this.procItemsPerPage = 10; this.procPage = 1; }
  previousProcPage(): void { if (this.procPage > 1) this.procPage--; }
  nextProcPage(): void { if (this.procPage < this.totalProcPages) this.procPage++; }
  goToProcPage(p: any): void { if (p !== '...') this.procPage = p; }
  get procTotalPagesArray(): (number | string)[] {
    const v = 3; let p: (number | string)[] = [];
    if (this.totalProcPages <= v + 2) p = Array.from({ length: this.totalProcPages }, (_, i) => i + 1);
    else if (this.procPage <= v) p = [...Array.from({ length: v }, (_, i) => i + 1), '...', this.totalProcPages];
    else if (this.procPage >= this.totalProcPages - v + 1) p = [1, '...', ...Array.from({ length: v }, (_, i) => this.totalProcPages - v + i + 1)];
    else p = [1, '...', this.procPage - 1, this.procPage, this.procPage + 1, '...', this.totalProcPages];
    return p;
  }

  // Volume mounts pagination
  private _vmSearch: string = '';
  get vmSearch(): string { return this._vmSearch; }
  set vmSearch(v: string) { this._vmSearch = v; this._vmPage = 1; this.vmTable.load(); }
  get filteredVolumeMounts() {
    const q = this.vmSearch.trim().toLowerCase();
    if (!q) return this.volumeMounts;
    return this.volumeMounts.filter(v =>
      v.name.toLowerCase().includes(q) ||
      v.path.toLowerCase().includes(q) ||
      v.type.toLowerCase().includes(q) ||
      v.source.toLowerCase().includes(q)
    );
  }
  vmItemsPerPage = 10;
  private _vmPage: number = 1;
  get vmPage(): number { return this._vmPage; }
  set vmPage(v: number) { this._vmPage = v; if (!(!!this.vmSearch.trim())) this.vmTable.load(); }
  get totalVmPages(): number { return Math.max(1, Math.ceil(this.vmTotal / (this.vmItemsPerPage || 10))); }
  get pagedVolumeMounts() {
    if (!(!!this.vmSearch.trim())) return this.filteredVolumeMounts;   // already one server page
    const ps = this.vmItemsPerPage && this.vmItemsPerPage > 0 ? this.vmItemsPerPage : 10;
    return this.filteredVolumeMounts.slice((this.vmPage - 1) * ps, this.vmPage * ps);
  }
  get vmStartIndex(): number {
    const ps = this.vmItemsPerPage && this.vmItemsPerPage > 0 ? this.vmItemsPerPage : 10;
    return this.vmTotal === 0 ? 0 : (this.vmPage - 1) * ps + 1;
  }
  get vmEndIndex(): number {
    const ps = this.vmItemsPerPage && this.vmItemsPerPage > 0 ? this.vmItemsPerPage : 10;
    return Math.min(this.vmPage * ps, this.vmTotal);
  }
  onVmItemsPerPageChange(): void { if (!this.vmItemsPerPage || this.vmItemsPerPage < 1) this.vmItemsPerPage = 10; this.vmPage = 1; }
  previousVmPage(): void { if (this.vmPage > 1) this.vmPage--; }
  nextVmPage(): void { if (this.vmPage < this.totalVmPages) this.vmPage++; }
  goToVmPage(p: any): void { if (p !== '...') this.vmPage = p; }
  get vmTotalPagesArray(): (number | string)[] {
    const v = 3; let p: (number | string)[] = [];
    if (this.totalVmPages <= v + 2) p = Array.from({ length: this.totalVmPages }, (_, i) => i + 1);
    else if (this.vmPage <= v) p = [...Array.from({ length: v }, (_, i) => i + 1), '...', this.totalVmPages];
    else if (this.vmPage >= this.totalVmPages - v + 1) p = [1, '...', ...Array.from({ length: v }, (_, i) => this.totalVmPages - v + i + 1)];
    else p = [1, '...', this.vmPage - 1, this.vmPage, this.vmPage + 1, '...', this.totalVmPages];
    return p;
  }

  // Pod events pagination
  private _peSearch: string = '';
  get peSearch(): string { return this._peSearch; }
  set peSearch(v: string) { this._peSearch = v; this._pePage = 1; this.peTable.load(); }
  get filteredPodEvents() {
    const q = this.peSearch.trim().toLowerCase();
    if (!q) return this.podEvents;
    return this.podEvents.filter(e =>
      e.timestamp.toLowerCase().includes(q) ||
      e.type.toLowerCase().includes(q) ||
      e.reason.toLowerCase().includes(q) ||
      e.message.toLowerCase().includes(q)
    );
  }
  peItemsPerPage = 10;
  private _pePage: number = 1;
  get pePage(): number { return this._pePage; }
  set pePage(v: number) { this._pePage = v; if (!(!!this.peSearch.trim())) this.peTable.load(); }
  get totalPePages(): number { return Math.max(1, Math.ceil(this.peTotal / (this.peItemsPerPage || 10))); }
  get pagedPodEvents() {
    if (!(!!this.peSearch.trim())) return this.filteredPodEvents;   // already one server page
    const ps = this.peItemsPerPage && this.peItemsPerPage > 0 ? this.peItemsPerPage : 10;
    return this.filteredPodEvents.slice((this.pePage - 1) * ps, this.pePage * ps);
  }
  get peStartIndex(): number {
    const ps = this.peItemsPerPage && this.peItemsPerPage > 0 ? this.peItemsPerPage : 10;
    return this.peTotal === 0 ? 0 : (this.pePage - 1) * ps + 1;
  }
  get peEndIndex(): number {
    const ps = this.peItemsPerPage && this.peItemsPerPage > 0 ? this.peItemsPerPage : 10;
    return Math.min(this.pePage * ps, this.peTotal);
  }
  onPeItemsPerPageChange(): void { if (!this.peItemsPerPage || this.peItemsPerPage < 1) this.peItemsPerPage = 10; this.pePage = 1; }
  previousPePage(): void { if (this.pePage > 1) this.pePage--; }
  nextPePage(): void { if (this.pePage < this.totalPePages) this.pePage++; }
  goToPePage(p: any): void { if (p !== '...') this.pePage = p; }
  get peTotalPagesArray(): (number | string)[] {
    const v = 3; let p: (number | string)[] = [];
    if (this.totalPePages <= v + 2) p = Array.from({ length: this.totalPePages }, (_, i) => i + 1);
    else if (this.pePage <= v) p = [...Array.from({ length: v }, (_, i) => i + 1), '...', this.totalPePages];
    else if (this.pePage >= this.totalPePages - v + 1) p = [1, '...', ...Array.from({ length: v }, (_, i) => this.totalPePages - v + i + 1)];
    else p = [1, '...', this.pePage - 1, this.pePage, this.pePage + 1, '...', this.totalPePages];
    return p;
  }

  // Logs pagination
  private _logSearch: string = '';
  get logSearch(): string { return this._logSearch; }
  set logSearch(v: string) { this._logSearch = v; this._logPage = 1; this.logTable.load(); }
  private _logContainerFilter = 'All';
  get logContainerFilter(): string { return this._logContainerFilter; }
  set logContainerFilter(v: string) { this._logContainerFilter = v; this._logPage = 1; this.logTable.load(); }
  get logContainerOptions(): string[] { return ['All', ...this.containers.map(c => String(c.name))]; }
  get logFiltering(): boolean { return !!this.logSearch.trim() || this._logContainerFilter !== 'All'; }

  get filteredLogs() {
    const q = this.logSearch.trim().toLowerCase();
    const byContainer = this._logContainerFilter === 'All' ? this.logs : this.logs.filter(l => l.container === this._logContainerFilter);
    if (!q) return byContainer;
    return byContainer.filter(l =>
      l.timestamp.toLowerCase().includes(q) ||
      l.message.toLowerCase().includes(q)
    );
  }
  logItemsPerPage = 10;
  private _logPage: number = 1;
  get logPage(): number { return this._logPage; }
  set logPage(v: number) { this._logPage = v; if (!(this.logFiltering)) this.logTable.load(); }
  get totalLogPages(): number { return Math.max(1, Math.ceil(this.logTotal / (this.logItemsPerPage || 10))); }
  get pagedLogs() {
    if (!(this.logFiltering)) return this.filteredLogs;   // already one server page
    const ps = this.logItemsPerPage && this.logItemsPerPage > 0 ? this.logItemsPerPage : 10;
    return this.filteredLogs.slice((this.logPage - 1) * ps, this.logPage * ps);
  }
  get logStartIndex(): number {
    const ps = this.logItemsPerPage && this.logItemsPerPage > 0 ? this.logItemsPerPage : 10;
    return this.logTotal === 0 ? 0 : (this.logPage - 1) * ps + 1;
  }
  get logEndIndex(): number {
    const ps = this.logItemsPerPage && this.logItemsPerPage > 0 ? this.logItemsPerPage : 10;
    return Math.min(this.logPage * ps, this.logTotal);
  }
  onLogItemsPerPageChange(): void { if (!this.logItemsPerPage || this.logItemsPerPage < 1) this.logItemsPerPage = 10; this.logPage = 1; }
  previousLogPage(): void { if (this.logPage > 1) this.logPage--; }
  nextLogPage(): void { if (this.logPage < this.totalLogPages) this.logPage++; }
  goToLogPage(p: any): void { if (p !== '...') this.logPage = p; }
  get logTotalPagesArray(): (number | string)[] {
    const v = 3; let p: (number | string)[] = [];
    if (this.totalLogPages <= v + 2) p = Array.from({ length: this.totalLogPages }, (_, i) => i + 1);
    else if (this.logPage <= v) p = [...Array.from({ length: v }, (_, i) => i + 1), '...', this.totalLogPages];
    else if (this.logPage >= this.totalLogPages - v + 1) p = [1, '...', ...Array.from({ length: v }, (_, i) => this.totalLogPages - v + i + 1)];
    else p = [1, '...', this.logPage - 1, this.logPage, this.logPage + 1, '...', this.totalLogPages];
    return p;
  }

  // ---- Helpers ----
  buildPolyline(series: number[], yMax: number, width = 500, height = 150): string {
    if (!series.length) return '';
    return series
      .map((v, i) => {
        const x = series.length === 1 ? 0 : (i * width) / (series.length - 1);
        const y = height - (v / yMax) * height;
        // A single sample is drawn as a flat line so it is still visible.
        return series.length === 1 ? `0,${y.toFixed(1)} ${width},${y.toFixed(1)}` : `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }

  buildAreaPath(series: number[], yMax: number, width = 500, height = 150): string {
    const line = this.buildPolyline(series, yMax, width, height);
    return line ? `0,${height} ${line} ${width},${height}` : '';
  }

  lineY(value: number | null, yMax: number, height = 150): number {
    return value == null ? 0 : height - (value / yMax) * height;
  }

  /** Shrinks the centre number as it gets longer, so it never spills out of the hole. */
  centerFontSize(value: string): number {
    const len = (value ?? '').length;
    return len > 8 ? 11 : len > 6 ? 13 : len > 4 ? 15 : 17;
  }

  conicGradient(segments: DonutSegment[]): string {
    if (!segments.length) return 'conic-gradient(#e2e8f0 0% 100%)';
    let acc = 0;
    // keep very small slices visible; the legend still shows the real percentage
    const widths = segments.map(s => s.pct > 0 ? Math.max(s.pct, 1.5) : 0);
    const sum = widths.reduce((a, b) => a + b, 0);
    const scale = sum > 100 ? 100 / sum : 1;
    const parts = segments.map((s, i) => {
      const start = acc;
      acc += widths[i] * scale;
      return `${s.color} ${start}% ${acc}%`;
    });
    return `conic-gradient(${parts.join(', ')})`;
  }
}