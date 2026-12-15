import { RouterLink } from '@angular/router';
import { PagedTable } from '../../../../../../services/paged-table';
import { Component, OnInit, OnDestroy, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ExportService, ExportColumn } from '../../../../../../services/export.service';
import { forkJoin, Subscription } from 'rxjs';
import { DateService } from '../../../../../../services/date.service';
import { getK8sChartTickIndexes, K8sApiService, K8sDateRange, K8sTimeRange } from '../../../../../../services/k8s-api.service';
import {
  asRecord, asRows, axisTicks, CPU_ABSOLUTE_NAMES, CPU_ABSOLUTE_PATTERN, formatBytes, formatDateTime, MEM_ABSOLUTE_NAMES,
  MEM_ABSOLUTE_PATTERN, niceMax, numberOf, pick, pickNumber, readSeries, Rec, round, textOf, TimedValue, toMbps, toMiB,
  toMillicores,
} from '../../../../../../services/k8s-data.util';

interface Series {
  name: string;
  color: string;
  d: string;
  data?: number[];
  max?: number;
  hoverVal?: number | string;
  hoverY?: number;
  areaD?: string;
  dashed?: boolean;
  marker?: boolean;
}

interface LineChart {
  title: string;
  icon: string;
  color: string;
  unit?: string;
  y: string[];
  x: string[];
  times: string[];
  series: Series[];
  hovered?: boolean;
  hoverCursorX?: number;
  hoverTime?: string;
  tooltipLeft?: number;
}

interface DonutSeg {
  color: string;
  dash: string;
  offset: string;
}

interface DonutChart {
  title: string;
  icon: string;
  color: string;
  big: string;
  unit: string;
  sub: string;
  segs: DonutSeg[];
  legend: { label: string; value: string; color: string }[];
}

/* ---------- chart helpers ---------- */
const CIRCUMFERENCE = 2 * Math.PI * 40;
const SLICE_COLORS = ['#2f80ed', '#10b981', '#f59e0b', '#a855f7', '#ec4899', '#cbd5e1'];

const linePath = (vals: number[], max: number): string => {
  // A single sample is drawn as a flat line so it is still visible.
  const points = vals.length === 1 ? [vals[0], vals[0]] : vals;
  // NaN = no value in that bucket: leave a gap and start a new segment after it.
  return points
    .map((v, i) => {
      if (!Number.isFinite(v)) return '';
      const x = (i / (points.length - 1)) * 100;
      const y = 100 - Math.min(Math.max(v / max, 0), 1) * 100;
      return `${i && Number.isFinite(points[i - 1]) ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(' ');
};

interface ChartInput {
  name: string;
  color: string;
  points: TimedValue[];
  dashed?: boolean;
  area?: boolean;
}

const makeChart = (title: string, icon: string, color: string, unit: string, inputs: ChartInput[], floor = 0): LineChart => {
  const present = inputs.filter(i => i.points.some(p => Number.isFinite(p.value)));
  const max = niceMax(present.flatMap(i => i.points.map(p => p.value)).filter(Number.isFinite), floor);
  const longest = present.reduce<TimedValue[]>((a, i) => (i.points.length > a.length ? i.points : a), []);
  const times = longest.map(p => p.time);
  return {
    title,
    icon,
    color,
    unit,
    y: present.length ? axisTicks(max).reverse().map(t => (unit ? `${t} ${unit}` : `${t}`)) : [],
    x: getK8sChartTickIndexes(times.length, 6).map(i => times[i]),
    times,
    series: present.map(input => {
      const data = input.points.map(p => p.value);
      const d = linePath(data, max);
      return {
        name: input.name, color: input.color, d, data, max,
        dashed: input.dashed,
        areaD: input.area ? `${d} L100,100 L0,100 Z` : undefined,
      };
    }),
  };
};

/** Ring chart from named amounts; zero and missing slices are left out. */
const makeDonut = (
  title: string, icon: string, big: string, unit: string, sub: string,
  parts: { label: string; v: number; color: string }[], format: (v: number) => string,
): DonutChart => {
  const used = parts.filter(p => p.v > 0);
  const total = used.reduce((sum, p) => sum + p.v, 0);
  let acc = 0;
  return {
    title, icon, color: '#1e88e5', big, unit, sub,
    segs: used.map(p => {
      const len = (p.v / total) * CIRCUMFERENCE;
      const seg = {
        color: p.color,
        dash: `${len.toFixed(2)} ${(CIRCUMFERENCE - len).toFixed(2)}`,
        offset: (-acc).toFixed(2),
      };
      acc += len;
      return seg;
    }),
    legend: used.map(p => ({ label: p.label, value: `${format(p.v)} (${round(p.v / total * 100, 1)}%)`, color: p.color })),
  };
};

/** Five largest consumers plus "Others". */
const topSlices = (rows: Rec[], key: string): { label: string; v: number; color: string }[] => {
  const sorted = rows
    .map(r => ({ label: textOf(r['name']), v: numberOf(r[key]) ?? 0 }))
    .filter(r => r.v > 0)
    .sort((a, b) => b.v - a.v);
  const top = sorted.slice(0, 5);
  const rest = sorted.slice(5).reduce((sum, r) => sum + r.v, 0);
  if (rest > 0) top.push({ label: 'Others', v: rest });
  return top.map((r, i) => ({ ...r, color: SLICE_COLORS[i] }));
};

const millicores = (v: number) => `${round(v)} mCores`;

const emptyChart = (title: string, icon: string, color: string) => makeChart(title, icon, color, '', []);
const emptyDonut = (title: string, icon: string) => makeDonut(title, icon, '-', '', '', [], String);

@Component({
  selector: 'app-namespace-details',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './namespace-details.component.html',
  styleUrls: ['./namespace-details.component.css'],
})
export class NamespaceDetailsComponent implements OnInit, OnDestroy {
  private wlTable = new PagedTable(
    () => !!this.wlSearch.trim(),
    () => this.api.tableWorkloads(this.ns.cluster, this.requestRange, this.ns.name),
    () => this.api.tablePage('workloads', { cluster: this.ns.cluster, namespace: this.ns.name }, this.requestRange, this.wlPage, this.wlSize),
    rows => this.workloads = asRows(rows).map(r => {
      const status = textOf(r['status']);
      return {
        name: textOf(r['name']), type: textOf(r['type']), pods: textOf(pick(r, 'readyText', 'pods')),
        cpu: numberOf(r['cpuMillicores']) === null ? '-' : millicores(r['cpuMillicores'] as number),
        mem: formatBytes(r['memoryBytes']), age: textOf(r['age']), status,
        ok: ['Running', 'Healthy', 'Completed', 'Ready'].includes(status),
      };
    }));
  private get wlSize(): number { return this.wlItemsPerPage > 0 ? this.wlItemsPerPage : 10; }
  get wlTotal(): number { return (!!this.wlSearch.trim()) ? this.filteredWorkloads.length : this.wlTable.total; }
  private svcTable = new PagedTable(
    () => !!this.svcSearch.trim(),
    () => this.api.tableServices(this.ns.cluster, this.ns.name, this.requestRange),
    () => this.api.tablePage('services', { cluster: this.ns.cluster, namespace: this.ns.name }, this.requestRange, this.svcPage, this.svcSize),
    rows => this.services = asRows(rows).map(r => ({
      name: textOf(pick(r, 'name', 'service')), type: textOf(r['type']), clusterIp: textOf(pick(r, 'clusterIp', 'clusterIP')),
      externalIp: textOf(pick(r, 'externalIp', 'externalIP')), ports: textOf(r['ports']), age: textOf(r['age']),
    })));
  private get svcSize(): number { return this.svcItemsPerPage > 0 ? this.svcItemsPerPage : 10; }
  get svcTotal(): number { return (!!this.svcSearch.trim()) ? this.filteredServices.length : this.svcTable.total; }
  private pvcTable = new PagedTable(
    () => !!this.pvcSearch.trim(),
    () => this.api.tablePvcs(this.ns.cluster, this.ns.name, this.requestRange),
    () => this.api.tablePage('pvcs', { cluster: this.ns.cluster, namespace: this.ns.name }, this.requestRange, this.pvcPage, this.pvcSize),
    rows => this.pvcs = asRows(rows).map(r => ({
      name: textOf(r['name']), status: textOf(pick(r, 'status', 'phase')),
      capacity: formatBytes(pick(r, 'capacityBytes', 'capacity')), used: formatBytes(pick(r, 'usedBytes', 'used')),
      storageClass: textOf(pick(r, 'storageClass', 'storageClassName')), age: textOf(r['age']),
    })));
  private get pvcSize(): number { return this.pvcItemsPerPage > 0 ? this.pvcItemsPerPage : 10; }
  get pvcTotal(): number { return (!!this.pvcSearch.trim()) ? this.filteredPvcs.length : this.pvcTable.total; }
  private quotaTable = new PagedTable(
    () => !!this.quotaSearch.trim(),
    () => this.api.tableQuotas(this.ns.cluster, this.ns.name, this.requestRange),
    () => this.api.tablePage('quotas', { cluster: this.ns.cluster, namespace: this.ns.name }, this.requestRange, this.quotaPage, this.quotaSize),
    rows => this.quotas = asRows(rows).map(r => ({
      name: textOf(r['name']), type: textOf(pick(r, 'type', 'resource')),
      used: textOf(r['used']), hard: textOf(pick(r, 'hard', 'limit')),
    })));
  private get quotaSize(): number { return this.quotaItemsPerPage > 0 ? this.quotaItemsPerPage : 10; }
  get quotaTotal(): number { return (!!this.quotaSearch.trim()) ? this.filteredQuotas.length : this.quotaTable.total; }
  private evTable = new PagedTable(
    () => !!this.evSearch.trim(),
    () => this.api.tableNamespaceEvents(this.ns.cluster, this.ns.name, this.requestRange),
    () => this.api.tablePage('namespaceEvents', { cluster: this.ns.cluster, namespace: this.ns.name }, this.requestRange, this.evPage, this.evSize),
    rows => this.events = asRows(rows).map(r => ({
      time: formatDateTime(r['timestamp']), type: textOf(r['type']), reason: textOf(r['reason']), message: textOf(r['message']),
    })));
  private get evSize(): number { return this.evItemsPerPage > 0 ? this.evItemsPerPage : 10; }
  get evTotal(): number { return (!!this.evSearch.trim()) ? this.filteredEvents.length : this.evTable.total; }
  private logTable = new PagedTable(
    () => !!this.logSearch.trim(),
    () => this.api.tableLogs(this.ns.cluster, this.ns.name, undefined, this.requestRange),
    () => this.api.tablePage('logs', { cluster: this.ns.cluster, namespace: this.ns.name }, this.requestRange, this.logPage, this.logSize),
    rows => this.logs = asRows(rows).map(r => ({ time: formatDateTime(r['timestamp']), msg: textOf(r['message']), open: false, pod: String(r['pod'] || ''), container: String(r['container'] || ''), ns: String(r['namespace'] || ''), node: String(r['node'] || '') })));
  private get logSize(): number { return this.logItemsPerPage > 0 ? this.logItemsPerPage : 10; }
  get logTotal(): number { return (!!this.logSearch.trim()) ? this.filteredLogs.length : this.logTable.total; }
  gridLines = [0, 33.33, 66.66, 100];

  crumbs = ['Kubernetes', 'aks-live', 'Namespaces'];

  ns = { name: '', status: '-', cluster: '', created: '-', age: '-', labels: '' };
  timeRange = 'Last 30 minutes';
  private dateRange: K8sDateRange | null = null;
  private dateRangeSubscription = new Subscription();
  private get requestRange(): K8sTimeRange { return this.dateRange ?? this.timeRange; }
  loading = false;
  unavailableSections: string[] = [];

  get labelList(): { key: string; val: string }[] {
    if (!this.ns?.labels) return [];
    return this.ns.labels.split(',').map(l => {
      const parts = l.trim().split('=');
      return {
        key: parts[0]?.trim() || '',
        val: parts.slice(1).join('=')?.trim() || ''
      };
    }).filter(item => item.key.length > 0);
  }

  /* ---------- summary cards ---------- */
  stats: { label: string; value: string; sub: string; ok: boolean; icon: string; bg: string; color: string }[] = [];

  /* ---------- charts ---------- */
  cpuChart: LineChart = emptyChart('CPU Usage', 'cpu', '#1e88e5');
  memChart: LineChart = emptyChart('Memory Usage', 'memory', '#22a45d');
  podsChart: LineChart = emptyChart('Pods', 'cube', '#8b3ff0');
  netChart: LineChart = emptyChart('Network I/O', 'network', '#1e88e5');
  resourceView: 'request' | 'limit' | 'absolute' = 'request';
  aggregation = 'none';
  private chartData: Rec = {};
  cpuDonut: DonutChart = emptyDonut('CPU by workload', 'cpu');
  memDonut: DonutChart = emptyDonut('Memory by workload', 'memory');
  fsDonut: DonutChart = emptyDonut('Persistent storage', 'disk');

  /* ---------- tables ---------- */
  wlItemsPerPage = 5;
  private _wlPage: number = 1;
  get wlPage(): number { return this._wlPage; }
  set wlPage(v: number) { this._wlPage = v; if (!(!!this.wlSearch.trim())) this.wlTable.load(); }
  workloads: { name: string; type: string; pods: string; cpu: string; mem: string; age: string; status: string; ok: boolean }[] = [];

  svcItemsPerPage = 5;
  private _svcPage: number = 1;
  get svcPage(): number { return this._svcPage; }
  set svcPage(v: number) { this._svcPage = v; if (!(!!this.svcSearch.trim())) this.svcTable.load(); }
  services: { name: string; type: string; clusterIp: string; externalIp: string; ports: string; age: string }[] = [];

  // Workloads pagination
  private _wlSearch: string = '';
  get wlSearch(): string { return this._wlSearch; }
  set wlSearch(v: string) { this._wlSearch = v; this._wlPage = 1; this.wlTable.load(); }
  get filteredWorkloads() {
    const q = this.wlSearch.trim().toLowerCase();
    if (!q) return this.workloads;
    return this.workloads.filter(w => w.name.toLowerCase().includes(q) || w.type.toLowerCase().includes(q) || w.status.toLowerCase().includes(q));
  }

  get wlTotalPages(): number {
    return Math.max(1, Math.ceil(this.wlTotal / (this.wlItemsPerPage || 5)));
  }

  get pagedWorkloads() {
    if (!(!!this.wlSearch.trim())) return this.filteredWorkloads;   // already one server page
    const pageSize = this.wlItemsPerPage && this.wlItemsPerPage > 0 ? this.wlItemsPerPage : 5;
    const start = (this.wlPage - 1) * pageSize;
    return this.filteredWorkloads.slice(start, start + pageSize);
  }

  get wlStartIndex(): number {
    const pageSize = this.wlItemsPerPage && this.wlItemsPerPage > 0 ? this.wlItemsPerPage : 5;
    return this.wlTotal === 0 ? 0 : (this.wlPage - 1) * pageSize + 1;
  }

  get wlEndIndex(): number {
    const pageSize = this.wlItemsPerPage && this.wlItemsPerPage > 0 ? this.wlItemsPerPage : 5;
    return Math.min(this.wlPage * pageSize, this.wlTotal);
  }

  onWlItemsPerPageChange(): void {
    if (this.wlItemsPerPage === null || this.wlItemsPerPage === undefined || this.wlItemsPerPage < 1) {
      this.wlItemsPerPage = 5;
    }
    this.wlPage = 1;
  }

  previousWlPage(): void {
    if (this.wlPage > 1) {
      this.wlPage--;
    }
  }

  nextWlPage(): void {
    if (this.wlPage < this.wlTotalPages) {
      this.wlPage++;
    }
  }

  goToWlPage(p: any): void {
    if (p !== '...') {
      this.wlPage = p;
    }
  }

  get wlTotalPagesArray(): (number | string)[] {
    const visiblePages = 3;
    let pages: (number | string)[] = [];
    if (this.wlTotalPages <= visiblePages + 2) {
      pages = Array.from({ length: this.wlTotalPages }, (_, i) => i + 1);
    } else {
      if (this.wlPage <= visiblePages) {
        pages = [...Array.from({ length: visiblePages }, (_, i) => i + 1), '...', this.wlTotalPages];
      } else if (this.wlPage >= this.wlTotalPages - visiblePages + 1) {
        pages = [1, '...', ...Array.from({ length: visiblePages }, (_, i) => this.wlTotalPages - visiblePages + i + 1)];
      } else {
        pages = [1, '...', this.wlPage - 1, this.wlPage, this.wlPage + 1, '...', this.wlTotalPages];
      }
    }
    return pages;
  }

  // Services pagination
  private _svcSearch: string = '';
  get svcSearch(): string { return this._svcSearch; }
  set svcSearch(v: string) { this._svcSearch = v; this._svcPage = 1; this.svcTable.load(); }
  get filteredServices() {
    const q = this.svcSearch.trim().toLowerCase();
    if (!q) return this.services;
    return this.services.filter(s => s.name.toLowerCase().includes(q) || s.type.toLowerCase().includes(q) || s.clusterIp.toLowerCase().includes(q) || s.ports.toLowerCase().includes(q));
  }

  get svcTotalPages(): number {
    return Math.max(1, Math.ceil(this.svcTotal / (this.svcItemsPerPage || 5)));
  }

  get pagedServices() {
    if (!(!!this.svcSearch.trim())) return this.filteredServices;   // already one server page
    const pageSize = this.svcItemsPerPage && this.svcItemsPerPage > 0 ? this.svcItemsPerPage : 5;
    const start = (this.svcPage - 1) * pageSize;
    return this.filteredServices.slice(start, start + pageSize);
  }

  get svcStartIndex(): number {
    const pageSize = this.svcItemsPerPage && this.svcItemsPerPage > 0 ? this.svcItemsPerPage : 5;
    return this.svcTotal === 0 ? 0 : (this.svcPage - 1) * pageSize + 1;
  }

  get svcEndIndex(): number {
    const pageSize = this.svcItemsPerPage && this.svcItemsPerPage > 0 ? this.svcItemsPerPage : 5;
    return Math.min(this.svcPage * pageSize, this.svcTotal);
  }

  onSvcItemsPerPageChange(): void {
    if (this.svcItemsPerPage === null || this.svcItemsPerPage === undefined || this.svcItemsPerPage < 1) {
      this.svcItemsPerPage = 5;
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

  // Events pagination
  private _evSearch: string = '';
  get evSearch(): string { return this._evSearch; }
  set evSearch(v: string) { this._evSearch = v; this._evPage = 1; this.evTable.load(); }
  get filteredEvents() {
    const q = this.evSearch.trim().toLowerCase();
    if (!q) return this.events;
    return this.events.filter(e => e.time.toLowerCase().includes(q) || e.type.toLowerCase().includes(q) || e.reason.toLowerCase().includes(q) || e.message.toLowerCase().includes(q));
  }
  evItemsPerPage = 10;
  private _evPage: number = 1;
  get evPage(): number { return this._evPage; }
  set evPage(v: number) { this._evPage = v; if (!(!!this.evSearch.trim())) this.evTable.load(); }

  get evTotalPages(): number {
    return Math.max(1, Math.ceil(this.evTotal / (this.evItemsPerPage || 10)));
  }

  get pagedEvents() {
    if (!(!!this.evSearch.trim())) return this.filteredEvents;   // already one server page
    const pageSize = this.evItemsPerPage && this.evItemsPerPage > 0 ? this.evItemsPerPage : 10;
    const start = (this.evPage - 1) * pageSize;
    return this.filteredEvents.slice(start, start + pageSize);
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

  pvcs: { name: string; status: string; capacity: string; used: string; storageClass: string; age: string }[] = [];
  quotas: { name: string; type: string; used: string; hard: string }[] = [];
  events: { time: string; type: string; reason: string; message: string }[] = [];
  logs: { time: string; msg: string; container?: string; ns?: string; node?: string; pod?: string; open?: boolean; }[] = [];

  // PVCs pagination
  private _pvcSearch: string = '';
  get pvcSearch(): string { return this._pvcSearch; }
  set pvcSearch(v: string) { this._pvcSearch = v; this._pvcPage = 1; this.pvcTable.load(); }
  get filteredPvcs() {
    const q = this.pvcSearch.trim().toLowerCase();
    if (!q) return this.pvcs;
    return this.pvcs.filter(p => p.name.toLowerCase().includes(q) || p.status.toLowerCase().includes(q) || p.capacity.toLowerCase().includes(q) || p.storageClass.toLowerCase().includes(q));
  }
  pvcItemsPerPage = 10;
  private _pvcPage: number = 1;
  get pvcPage(): number { return this._pvcPage; }
  set pvcPage(v: number) { this._pvcPage = v; if (!(!!this.pvcSearch.trim())) this.pvcTable.load(); }

  get pvcTotalPages(): number {
    return Math.max(1, Math.ceil(this.pvcTotal / (this.pvcItemsPerPage || 10)));
  }

  get pagedPvcs() {
    if (!(!!this.pvcSearch.trim())) return this.filteredPvcs;   // already one server page
    const pageSize = this.pvcItemsPerPage && this.pvcItemsPerPage > 0 ? this.pvcItemsPerPage : 10;
    const start = (this.pvcPage - 1) * pageSize;
    return this.filteredPvcs.slice(start, start + pageSize);
  }

  get pvcStartIndex(): number {
    const pageSize = this.pvcItemsPerPage && this.pvcItemsPerPage > 0 ? this.pvcItemsPerPage : 10;
    return this.pvcTotal === 0 ? 0 : (this.pvcPage - 1) * pageSize + 1;
  }

  get pvcEndIndex(): number {
    const pageSize = this.pvcItemsPerPage && this.pvcItemsPerPage > 0 ? this.pvcItemsPerPage : 10;
    return Math.min(this.pvcPage * pageSize, this.pvcTotal);
  }

  onPvcItemsPerPageChange(): void {
    if (this.pvcItemsPerPage === null || this.pvcItemsPerPage === undefined || this.pvcItemsPerPage < 1) {
      this.pvcItemsPerPage = 10;
    }
    this.pvcPage = 1;
  }

  previousPvcPage(): void {
    if (this.pvcPage > 1) {
      this.pvcPage--;
    }
  }

  nextPvcPage(): void {
    if (this.pvcPage < this.pvcTotalPages) {
      this.pvcPage++;
    }
  }

  goToPvcPage(p: any): void {
    if (p !== '...') {
      this.pvcPage = p;
    }
  }

  get pvcTotalPagesArray(): (number | string)[] {
    const visiblePages = 3;
    let pages: (number | string)[] = [];
    if (this.pvcTotalPages <= visiblePages + 2) {
      pages = Array.from({ length: this.pvcTotalPages }, (_, i) => i + 1);
    } else {
      if (this.pvcPage <= visiblePages) {
        pages = [...Array.from({ length: visiblePages }, (_, i) => i + 1), '...', this.pvcTotalPages];
      } else if (this.pvcPage >= this.pvcTotalPages - visiblePages + 1) {
        pages = [1, '...', ...Array.from({ length: visiblePages }, (_, i) => this.pvcTotalPages - visiblePages + i + 1)];
      } else {
        pages = [1, '...', this.pvcPage - 1, this.pvcPage, this.pvcPage + 1, '...', this.pvcTotalPages];
      }
    }
    return pages;
  }

  // Quotas pagination
  private _quotaSearch: string = '';
  get quotaSearch(): string { return this._quotaSearch; }
  set quotaSearch(v: string) { this._quotaSearch = v; this._quotaPage = 1; this.quotaTable.load(); }
  get filteredQuotas() {
    const q = this.quotaSearch.trim().toLowerCase();
    if (!q) return this.quotas;
    return this.quotas.filter(qObj => qObj.name.toLowerCase().includes(q) || qObj.type.toLowerCase().includes(q));
  }
  quotaItemsPerPage = 10;
  private _quotaPage: number = 1;
  get quotaPage(): number { return this._quotaPage; }
  set quotaPage(v: number) { this._quotaPage = v; if (!(!!this.quotaSearch.trim())) this.quotaTable.load(); }

  get quotaTotalPages(): number {
    return Math.max(1, Math.ceil(this.quotaTotal / (this.quotaItemsPerPage || 10)));
  }

  get pagedQuotas() {
    if (!(!!this.quotaSearch.trim())) return this.filteredQuotas;   // already one server page
    const pageSize = this.quotaItemsPerPage && this.quotaItemsPerPage > 0 ? this.quotaItemsPerPage : 10;
    const start = (this.quotaPage - 1) * pageSize;
    return this.filteredQuotas.slice(start, start + pageSize);
  }

  get quotaStartIndex(): number {
    const pageSize = this.quotaItemsPerPage && this.quotaItemsPerPage > 0 ? this.quotaItemsPerPage : 10;
    return this.quotaTotal === 0 ? 0 : (this.quotaPage - 1) * pageSize + 1;
  }

  get quotaEndIndex(): number {
    const pageSize = this.quotaItemsPerPage && this.quotaItemsPerPage > 0 ? this.quotaItemsPerPage : 10;
    return Math.min(this.quotaPage * pageSize, this.quotaTotal);
  }

  onQuotaItemsPerPageChange(): void {
    if (this.quotaItemsPerPage === null || this.quotaItemsPerPage === undefined || this.quotaItemsPerPage < 1) {
      this.quotaItemsPerPage = 10;
    }
    this.quotaPage = 1;
  }

  previousQuotaPage(): void {
    if (this.quotaPage > 1) {
      this.quotaPage--;
    }
  }

  nextQuotaPage(): void {
    if (this.quotaPage < this.quotaTotalPages) {
      this.quotaPage++;
    }
  }

  goToQuotaPage(p: any): void {
    if (p !== '...') {
      this.quotaPage = p;
    }
  }

  get quotaTotalPagesArray(): (number | string)[] {
    const visiblePages = 3;
    let pages: (number | string)[] = [];
    if (this.quotaTotalPages <= visiblePages + 2) {
      pages = Array.from({ length: this.quotaTotalPages }, (_, i) => i + 1);
    } else {
      if (this.quotaPage <= visiblePages) {
        pages = [...Array.from({ length: visiblePages }, (_, i) => i + 1), '...', this.quotaTotalPages];
      } else if (this.quotaPage >= this.quotaTotalPages - visiblePages + 1) {
        pages = [1, '...', ...Array.from({ length: visiblePages }, (_, i) => this.quotaTotalPages - visiblePages + i + 1)];
      } else {
        pages = [1, '...', this.quotaPage - 1, this.quotaPage, this.quotaPage + 1, '...', this.quotaTotalPages];
      }
    }
    return pages;
  }

  // Logs pagination
  private _logSearch: string = '';
  get logSearch(): string { return this._logSearch; }
  set logSearch(v: string) { this._logSearch = v; this._logPage = 1; this.logTable.load(); }
  get filteredLogs() {
    const q = this.logSearch.trim().toLowerCase();
    if (!q) return this.logs;
    return this.logs.filter(l => l.time.toLowerCase().includes(q) || l.msg.toLowerCase().includes(q));
  }
  logItemsPerPage = 10;
  private _logPage: number = 1;
  get logPage(): number { return this._logPage; }
  set logPage(v: number) { this._logPage = v; if (!(!!this.logSearch.trim())) this.logTable.load(); }

  get logTotalPages(): number {
    return Math.max(1, Math.ceil(this.logTotal / (this.logItemsPerPage || 10)));
  }

  get pagedLogs() {
    if (!(!!this.logSearch.trim())) return this.filteredLogs;   // already one server page
    const pageSize = this.logItemsPerPage && this.logItemsPerPage > 0 ? this.logItemsPerPage : 10;
    const start = (this.logPage - 1) * pageSize;
    return this.filteredLogs.slice(start, start + pageSize);
  }

  get logStartIndex(): number {
    const pageSize = this.logItemsPerPage && this.logItemsPerPage > 0 ? this.logItemsPerPage : 10;
    return this.logTotal === 0 ? 0 : (this.logPage - 1) * pageSize + 1;
  }

  get logEndIndex(): number {
    const pageSize = this.logItemsPerPage && this.logItemsPerPage > 0 ? this.logItemsPerPage : 10;
    return Math.min(this.logPage * pageSize, this.logTotal);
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

  /* ---------- icon paths (24x24, stroke based) ---------- */
  icons: Record<string, string> = {
    cube: 'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z M3.3 7l8.7 5 8.7-5 M12 22V12',
    layers: 'M12 2L2 7l10 5 10-5-10-5z M2 17l10 5 10-5 M2 12l10 5 10-5',
    database: 'M3 5c0-1.1 4-2 9-2s9 .9 9 2-4 2-9 2-9-.9-9-2z M3 5v14c0 1.1 4 2 9 2s9-.9 9-2V5 M3 12c0 1.1 4 2 9 2s9-.9 9-2',
    gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
    calendar: 'M8 2v4 M16 2v4 M3 10h18 M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
    calendarCheck: 'M8 2v4 M16 2v4 M3 10h18 M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M9 16l2 2 4-4',
    network: 'M12 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M5 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M19 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M12 9v3 M12 12l-5.5 3.5 M12 12l5.5 3.5',
    cpu: 'M6 6h12v12H6z M9 9h6v6H9z M9 2v4 M15 2v4 M9 18v4 M15 18v4 M2 9h4 M2 15h4 M18 9h4 M18 15h4',
    memory: 'M3 6h18v12H3z M7 10h1 M12 10h1 M17 10h0 M7 18v3 M12 18v3 M17 18v3',
    drive: 'M22 12H2 M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z M6 16h.01 M10 16h.01',
    disk: 'M5 4h14v16H5zM5 14h14M9 17h.01',
    pie: 'M21.21 15.89A10 10 0 1 1 8 2.83 M22 12A10 10 0 0 0 12 2v10z',
    bell: 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9 M13.73 21a2 2 0 0 1-3.46 0',
    file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M16 13H8 M16 17H8 M10 9H8',
    search: 'M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16z M21 21l-4.35-4.35',
    refresh: 'M23 4v6h-6 M1 20v-6h6 M3.5 9a9 9 0 0 1 14.85-3.36L23 10 M1 14l4.65 4.36A9 9 0 0 0 20.5 15',
    thumb: 'M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3',
    helm: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v6 M12 16v6 M2 12h6 M16 12h6 M4.9 4.9l4.3 4.3 M14.8 14.8l4.3 4.3 M19.1 4.9l-4.3 4.3 M9.2 14.8l-4.3 4.3',
    play: 'M6 4l13 8-13 8z',
    more: 'M5 12h.01 M12 12h.01 M19 12h.01',
    chevDown: 'M6 9l6 6 6-6',
    chevRight: 'M9 18l6-6-6-6',
    chevLeft: 'M15 18l-6-6 6-6',
  };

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

  exportWorkloads(format: 'xlsx' | 'csv'): void {
    this.openExportMenu = null;
    this.wlTable.withAll(() => {
    const data = this.filteredWorkloads;
    const columns: ExportColumn<any>[] = [
      { header: 'Workload Name', field: 'name' },
      { header: 'Type', field: 'type' },
      { header: 'Status', field: 'status' },
            { header: 'Pods', field: 'pods' },
      { header: 'CPU', field: 'cpu' },
      { header: 'Memory', field: 'mem' },
      { header: 'Age', field: 'age' }
    ];
    const filename = `Workloads_${this.ns.name || 'namespace'}`;
    if (format === 'xlsx') {
      this.exportService.exportToExcel(data, columns, filename);
    } else {
      this.exportService.exportToCsv(data, columns, filename);
    }
    });
  }

  exportServices(format: 'xlsx' | 'csv'): void {
    this.openExportMenu = null;
    this.svcTable.withAll(() => {
    const data = this.filteredServices;
    const columns: ExportColumn<any>[] = [
      { header: 'Service Name', field: 'name' },
      { header: 'Type', field: 'type' },
      { header: 'Cluster IP', field: 'clusterIp' },
      { header: 'External IP', field: 'externalIp' },
      { header: 'Ports', field: 'ports' },
      { header: 'Age', field: 'age' }
    ];
    const filename = `Services_${this.ns.name || 'namespace'}`;
    if (format === 'xlsx') {
      this.exportService.exportToExcel(data, columns, filename);
    } else {
      this.exportService.exportToCsv(data, columns, filename);
    }
    });
  }

  exportPvcs(format: 'xlsx' | 'csv'): void {
    this.openExportMenu = null;
    this.pvcTable.withAll(() => {
    const data = this.filteredPvcs;
    const columns: ExportColumn<any>[] = [
      { header: 'PVC Name', field: 'name' },
      { header: 'Status', field: 'status' },
      { header: 'Capacity', field: 'capacity' },
      { header: 'Used', field: 'used' },
      { header: 'Storage Class', field: 'storageClass' },
      { header: 'Age', field: 'age' }
    ];
    const filename = `PVCs_${this.ns.name || 'namespace'}`;
    if (format === 'xlsx') {
      this.exportService.exportToExcel(data, columns, filename);
    } else {
      this.exportService.exportToCsv(data, columns, filename);
    }
    });
  }

  exportQuotas(format: 'xlsx' | 'csv'): void {
    this.openExportMenu = null;
    this.quotaTable.withAll(() => {
    const data = this.filteredQuotas;
    const columns: ExportColumn<any>[] = [
      { header: 'Quota Name', field: 'name' },
      { header: 'Resource Type', field: 'type' },
      { header: 'Used', field: 'used' },
      { header: 'Hard Limit', field: 'hard' }
    ];
    const filename = `Quotas_${this.ns.name || 'namespace'}`;
    if (format === 'xlsx') {
      this.exportService.exportToExcel(data, columns, filename);
    } else {
      this.exportService.exportToCsv(data, columns, filename);
    }
    });
  }

  exportEvents(format: 'xlsx' | 'csv'): void {
    this.openExportMenu = null;
    this.evTable.withAll(() => {
    const data = this.filteredEvents;
    const columns: ExportColumn<any>[] = [
      { header: 'Timestamp', field: 'time' },
      { header: 'Type', field: 'type' },
      { header: 'Reason', field: 'reason' },
      { header: 'Message', field: 'message' }
    ];
    const filename = `Events_${this.ns.name || 'namespace'}`;
    if (format === 'xlsx') {
      this.exportService.exportToExcel(data, columns, filename);
    } else {
      this.exportService.exportToCsv(data, columns, filename);
    }
    });
  }

  exportLogs(format: 'xlsx' | 'csv'): void {
    this.openExportMenu = null;
    this.logTable.withAll(() => {
    const data = this.filteredLogs;
    const columns: ExportColumn<any>[] = [
      { header: 'Timestamp', field: 'time' },
      { header: 'Log Message', field: 'msg' }
    ];
    const filename = `Logs_${this.ns.name || 'namespace'}`;
    if (format === 'xlsx') {
      this.exportService.exportToExcel(data, columns, filename);
    } else {
      this.exportService.exportToCsv(data, columns, filename);
    }
    });
  }

  ngOnInit(): void {
    this.dateRangeSubscription = this.dateService.date$.subscribe(dates => {
      if (!dates.startdateTime || !dates.enddateTime) return;
      const nextRange = { st: dates.startdateTime, et: dates.enddateTime };
      if (this.dateRange && this.dateRange.st === nextRange.st && this.dateRange.et === nextRange.et) return;
      this.dateRange = nextRange;
      if (this.ns.cluster && this.ns.name) this.load();
    });
    this.route.queryParamMap.subscribe(params => {
      const status = params.get('status');
      this.ns = {
        name: params.get('namespace') || params.get('name') || '',
        cluster: params.get('cluster') || '',
        status: status === 'Healthy' ? 'Active' : status || '-',
        created: '-', age: '-', labels: '',
      };
      this.crumbs = ['Kubernetes', this.ns.cluster, 'Namespaces'];
      this.load();
    });
  }

  ngOnDestroy(): void {
    this.dateRangeSubscription.unsubscribe();
  }

  private loadId = 0;

  load(): void {
    const { cluster, name } = this.ns;
    if (!cluster || !name) return;
    const id = ++this.loadId;
    const range = this.requestRange;
    this.loading = true;
    this.apply({});
    this._wlPage = 1; this.wlTable.load();
    this._svcPage = 1; this.svcTable.load();
    this._pvcPage = 1; this.pvcTable.load();
    this._quotaPage = 1; this.quotaTable.load();
    this._evPage = 1; this.evTable.load();
    this._logPage = 1; this.logTable.load();
    forkJoin({
      details: this.api.detailsNamespace(cluster, name, range),
      counts: this.api.countNamespace(cluster, name, range),
      chart: this.api.chartNamespace(cluster, name, range, undefined, this.aggregation),
      workloads: this.api.tableWorkloads(cluster, range, name),
      services: this.api.tableServices(cluster, name, range),
      pvcs: this.api.tablePvcs(cluster, name, range),
    }).subscribe(data => {
      if (id !== this.loadId) return;
      this.loading = false;
      this.apply(data);
      this.unavailableSections = Object.entries(data).filter(([, v]) => v === null).map(([k]) => k);
    });
  }

  private apply(data: Partial<Record<'details' | 'counts' | 'chart' | 'workloads' | 'services' | 'pvcs' | 'quotas' | 'events' | 'logs', unknown>>): void {
    this.unavailableSections = [];
    const info: Rec = { ...asRecord(data.counts), ...asRecord(data.details) };
    const workloadRows = asRows(data.workloads).filter(r => !r['namespace'] || r['namespace'] === this.ns.name);

    this.ns.status = textOf(pick(info, 'status', 'phase') ?? this.ns.status);
    this.ns.created = formatDateTime(pick(info, 'created', 'creationTimestamp'));
    const ageSeconds = pickNumber(info, 'ageSeconds');
    this.ns.age = ageSeconds === null ? textOf(info['age']) : `${Math.floor(ageSeconds / 86400)} d ${Math.floor(ageSeconds % 86400 / 3600)} h`;
    const labels = textOf(info['labels']);
    this.ns.labels = labels === '-' ? '' : labels;





    const pvcRows = asRows(data.pvcs);






    
    this.buildStats(workloadRows, data);
    this.buildCharts(asRecord(data.chart));
    this.buildDonuts(workloadRows, pvcRows);
  }

  private buildStats(workloadRows: Rec[], data: { details?: unknown; counts?: unknown; workloads?: unknown; services?: unknown; pvcs?: unknown }): void {
    const haveWorkloads = Array.isArray(data.workloads);
    /** ready / total pods parsed from each workload's "1/1" text. */
    const readiness = workloadRows.map(r => {
      const match = String(r['readyText'] ?? '').match(/(\d+)\s*\/\s*(\d+)/);
      return { type: String(r['type'] ?? ''), ready: match ? +match[1] : 0, desired: match ? +match[2] : 0 };
    });
    const card = (label: string, icon: string, bg: string, color: string, value: string, sub: string, ok = false) =>
      ({ label, icon, bg, color, value, sub, ok });
    const byKind = (label: string, types: string[], icon: string, bg: string, color: string) => {
      const items = readiness.filter(r => types.includes(r.type));
      const ready = items.filter(r => r.ready >= r.desired).length;
      return card(label, icon, bg, color, haveWorkloads ? `${ready} / ${items.length}` : '-',
        items.length ? 'Ready' : '-', items.length > 0 && ready === items.length);
    };

    const pods = asRecord(asRecord(data.details)['pods']);
    const counts = asRecord(data.counts);
    const runningPods = numberOf(counts['podsRunning']) ?? numberOf(pods['running']);
    const succeededPods = numberOf(counts['podsSucceeded']) ?? numberOf(pods['succeeded']);
    const pendingPods = numberOf(counts['podsPending']) ?? numberOf(pods['pending']);
    const failedPods = numberOf(counts['podsFailed']) ?? numberOf(pods['failed']);
    const allPods = numberOf(counts['totalPods']) ?? numberOf(pods['total']);
    const podStatusSummary = `Running ${runningPods ?? '-'} | Succeeded ${succeededPods ?? '-'} | Pending ${pendingPods ?? '-'} | Failed ${failedPods ?? '-'}`;

    const typeCounts = asRows(data.services).reduce<Record<string, number>>((acc, s) => ({ ...acc, [String(s['type'])]: (acc[String(s['type'])] ?? 0) + 1 }), {});

    this.stats = [
      card('Total Pods', 'cube', '#e6f1fd', '#1e88e5', runningPods===null || allPods===null ? '-' : `${runningPods} / ${allPods}`, podStatusSummary, allPods !== null && allPods>0 && runningPods=== allPods),
      byKind('Deployments', ['Deployment'], 'layers', '#e3f7ea', '#22a45d'),
      byKind('StatefulSets', ['StatefulSet'], 'database', '#fdeee0', '#f28c28'),
      byKind('DaemonSets', ['DaemonSet'], 'gear', '#f1e8fd', '#8b3ff0'),
      byKind('Jobs / CronJobs', ['Job', 'CronJob'], 'calendarCheck', '#e3f7ea', '#22a45d'),
      card('Services', 'network', '#e6f1fd', '#1e88e5', Array.isArray(data.services) ? String(asRows(data.services).length) : '-',
        Object.entries(typeCounts).map(([type, n]) => `${n} ${type}`).join(', ') || '-'),
      card('Persistent Volume Claims', 'database', '#e3f7ea', '#22a45d', Array.isArray(data.pvcs) ? String(asRows(data.pvcs).length) : '-',
        asRows(data.pvcs).length ? `${asRows(data.pvcs).filter(p => (p['status'] ?? p['phase']) === 'Bound').length} Bound` : '-'),
    ];
  }

  private buildCharts(chart: Rec): void {
    this.chartData = chart;
    const points = asRows(chart['series']);
    const usage = (title: string, icon: string, color: string, line: string, label: string, pctName: string,
      names: string[], pattern: RegExp, scale: (v: number, key: string) => number, unit: string,
      usageKey: string, request: [string, string], limit: [string, string], factor: number) => {
      const isAbsolute = this.resourceView === 'absolute';
      const values = isAbsolute
        ? readSeries(points, names, pattern, scale)
        : readSeries(points, [`${pctName}_of_${this.resourceView}`]);
      const viewLabel = isAbsolute ? unit : `% of ${this.resourceView}`;
      // Rows behind the usage points, so all three lines share the same time positions.
      const rows = points.filter(p => numberOf(p[isAbsolute ? usageKey : `${pctName}_of_${this.resourceView}`]) !== null);
      // Per-bucket value; the single current value is used only if the API has no per-bucket field.
      const amount = (row: Rec, [bucketKey, currentKey]: [string, string]) =>
        numberOf(bucketKey in row ? row[bucketKey] : chart[currentKey]);
      const reference = (keys: [string, string]) => values.map((point, i) => {
        const value = amount(rows[i], keys);
        const base = isAbsolute ? null : amount(rows[i], this.resourceView === 'request' ? request : limit);
        const y = value === null ? NaN
          : isAbsolute ? value * factor
            : base ? value / base * 100 : NaN;
        return { ...point, value: round(y) };
      });
      return makeChart(`${title} (${viewLabel})`, icon, color, isAbsolute ? unit : '%', [
        { name: label, color: line, area: true, points: values.map(p => ({ ...p, value: round(p.value) })) },
        { name: 'Request', color: '#f59e0b', dashed: true, points: reference(request) },
        { name: 'Limit', color: '#ef4444', dashed: true, points: reference(limit) },
      ]);
    };
    this.cpuChart = usage('CPU Usage', 'cpu', '#1e88e5', '#38a9f0', 'CPU usage', 'cpu_pct',
      CPU_ABSOLUTE_NAMES, CPU_ABSOLUTE_PATTERN, toMillicores, 'mCores', 'cpu_usage_nanocores',
      ['cpu_request_cores', 'cpuRequestCores'], ['cpu_limit_cores', 'cpuLimitCores'], 1000);
    this.memChart = usage('Memory Usage', 'memory', '#22a45d', '#2fc26f', 'Memory usage', 'memory_pct',
      MEM_ABSOLUTE_NAMES, MEM_ABSOLUTE_PATTERN, toMiB, 'MiB', 'memory_working_set_bytes',
      ['memory_request_bytes', 'memoryRequestBytes'], ['memory_limit_bytes', 'memoryLimitBytes'], 1 / 1024 ** 2);
    this.podsChart = makeChart('Pods', 'cube', '#8b3ff0', '', [
      { name: 'Desired pods', color: '#9b3cf0', points: readSeries(points, ['pods_desired', 'desired_pods']) },
      { name: 'Running pods', color: '#1fc3e6', points: readSeries(points, ['pods_running', 'running_pods'], /^(pod_count|pods)$/i) },
    ]);
    this.netChart = makeChart('Network I/O', 'network', '#1e88e5', 'Mbps', [
      { name: 'Incoming', color: '#f59e0b', points: readSeries(points, ['network_rx_bytes_per_sec'], undefined, toMbps) },
      { name: 'Outgoing', color: '#2f80ed', points: readSeries(points, ['network_tx_bytes_per_sec'], undefined, toMbps) },
    ]);
  }

  onAggregationChange(): void {
    this.load();
  }

  onResourceViewChange(): void {
    this.buildCharts(this.chartData);
  }

  private buildDonuts(workloadRows: Rec[], pvcRows: Rec[]): void {
    const total = (key: string) => workloadRows.reduce((sum, r) => sum + (numberOf(r[key]) ?? 0), 0);
    const cpu = total('cpuMillicores');
    const memory = total('memoryBytes');
    this.cpuDonut = makeDonut('CPU by workload', 'cpu', cpu ? String(round(cpu, 1)) : '-', cpu ? 'mCores' : '', '',
      topSlices(workloadRows, 'cpuMillicores'), millicores);
    this.memDonut = makeDonut('Memory by workload', 'memory', memory ? formatBytes(memory).split(' ')[0] : '-',
      memory ? formatBytes(memory).split(' ')[1] : '', '', topSlices(workloadRows, 'memoryBytes'), formatBytes);

    // Used vs. free when the API reports usage, otherwise capacity per claim.
    const measured = pvcRows.filter(r => numberOf(r['usedBytes']) !== null && numberOf(r['capacityBytes']) !== null);
    const used = measured.reduce((sum, r) => sum + (r['usedBytes'] as number), 0);
    const capacity = measured.reduce((sum, r) => sum + (r['capacityBytes'] as number), 0);
    const all = pvcRows.reduce((sum, r) => sum + (numberOf(r['capacityBytes']) ?? 0), 0);
    const big = (v: number) => (v ? formatBytes(v).split(' ') : ['-', '']);
    this.fsDonut = capacity > 0
      ? makeDonut('Persistent storage', 'disk', big(used)[0], big(used)[1], `(${round(used / capacity * 100, 1)}%)`,
        [{ label: 'Used', v: used, color: '#2f80ed' }, { label: 'Available', v: Math.max(0, capacity - used), color: '#cbd5e1' }], formatBytes)
      : makeDonut('Persistent storage', 'disk', big(all)[0], big(all)[1], all ? 'capacity' : '',
        topSlices(pvcRows, 'capacityBytes'), formatBytes);
  }

  onBreadcrumbClick(c: string): void {
    if (c === 'Kubernetes') {
      this.router.navigate(['/kubernetes']);
    } else if (c === 'Namespaces') {
      this.router.navigate(['/kubernetes-namespace'], { queryParams: { cluster: this.ns.cluster } });
    } else if (c === this.ns.cluster) {
      this.router.navigate(['/kubernetes-cluster'], { queryParams: { cluster: this.ns.cluster } });
    }
  }

  onWorkloadClick(w: any): void {
    this.router.navigate(['/workload-details'], {
      queryParams: {
        workload: w.name,
        name: w.name,
        type: w.type,
        status: w.status,
        pods: w.pods,
        namespace: this.ns.name,
        cluster: this.ns.cluster
      }
    });
  }

  onServiceClick(s: any): void {
    this.router.navigate(['/service-details'], {
      queryParams: {
        service: s.name,
        name: s.name,
        namespace: this.ns.name,
        cluster: this.ns.cluster
      }
    });
  }

  onChartMouseMove(event: MouseEvent, chart: LineChart): void {
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    const mouseX = event.clientX - rect.left;
    const pct = Math.max(0, Math.min(1, mouseX / rect.width));
    const svgX = +((pct * 100).toFixed(1));
    const timeLabel = chart.times[Math.round(pct * (chart.times.length - 1))] ?? '';
    if (!chart.series.length) return;

    let tooltipPct = pct * 100;
    if (pct > 0.5) {
      tooltipPct = Math.max(2, pct * 100 - 58);
    } else {
      tooltipPct = Math.min(48, pct * 100 + 4);
    }

    // Synchronize CPU Usage and Memory Usage graphs simultaneously at the same time view
    if (chart === this.cpuChart || chart === this.memChart) {
      this.podsChart.hovered = false;
      this.netChart.hovered = false;
      [this.cpuChart, this.memChart].filter(c => c.series.length).forEach(c => this.updateChartHoverState(c, pct, svgX, timeLabel, tooltipPct));
    } else {
      // Keep pods separate (and netChart separate)
      this.cpuChart.hovered = false;
      this.memChart.hovered = false;
      if (chart === this.podsChart) {
        this.netChart.hovered = false;
      } else {
        this.podsChart.hovered = false;
      }
      this.updateChartHoverState(chart, pct, svgX, timeLabel, tooltipPct);
    }
  }

  onChartMouseLeave(chart: LineChart): void {
    if (chart === this.cpuChart || chart === this.memChart) {
      this.cpuChart.hovered = false;
      this.memChart.hovered = false;
    } else {
      chart.hovered = false;
    }
  }

  private updateChartHoverState(c: LineChart, pct: number, svgX: number, timeLabel: string, tooltipPct: number): void {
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
      s.hoverVal = c.unit ? +(val.toFixed(1)) : (val >= 10 ? Math.round(val) : +(val.toFixed(1)));
      if (!Number.isFinite(val)) s.hoverVal = '-';
      const max = s.max || 100;
      s.hoverY = Math.max(3, Math.min(97, +((100 - Math.min(Math.max(val / max, 0), 1) * 100).toFixed(1))));
    });
  }
}