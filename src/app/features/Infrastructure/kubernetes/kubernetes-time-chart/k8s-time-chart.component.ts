import {
  AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, Input, OnChanges, OnDestroy, ViewChild
} from '@angular/core';
import Highcharts from 'highcharts';
import { axisLabelFormat, bucketTooltipFormat, DAY_MS, HOUR_MS } from '../../../../services/k8s-time-grid.util';

export interface K8sTimeSeries {
  name: string;
  color: string;
  /** Dashed line, used for request / limit reference lines. */
  dash?: boolean;
  /** Filled area under the line. */
  area?: boolean;
  /** One value per entry of `times`; null where the bucket has no data. */
  data: (number | null)[];
}

/**
 * One time-series chart for the Kubernetes pages.
 * X positions come from real timestamps, so a missing bucket is a gap and never squeezes the line.
 */
@Component({
  selector: 'app-k8s-time-chart',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<div #host class="k8s-time-chart"></div>',
  styles: [':host { display: block; width: 100%; min-width: 0; } .k8s-time-chart { width: 100%; }']
})
export class K8sTimeChartComponent implements AfterViewInit, OnChanges, OnDestroy {
  /** Bucket start times in epoch ms, evenly spaced by `stepMs`. */
  @Input({ required: true }) times: number[] = [];
  @Input({ required: true }) series: K8sTimeSeries[] = [];
  @Input() stepMs = 60_000;
  @Input() unit = '';
  /** Window shown on the x axis. Without it the axis covers the first to last bucket. */
  @Input() windowStart: number | null = null;
  @Input() windowEnd: number | null = null;
  /** The first / last bucket only partly lies inside the window; the tooltip says so. */
  @Input() partialFirst = false;
  @Input() partialLast = false;
  /** Y axis shows at least up to this value. */
  @Input() yMax: number | null = null;
  /** Counts: whole numbers on the axis and in the tooltip. */
  @Input() integer = false;
  @Input() height = 150;

  @ViewChild('host', { static: true }) private host!: ElementRef<HTMLElement>;
  private chart: Highcharts.Chart | null = null;

  ngAfterViewInit(): void {
    this.render();
  }

  ngOnChanges(): void {
    if (this.chart || this.host) this.render();
  }

  ngOnDestroy(): void {
    this.chart?.destroy();
    this.chart = null;
  }

  private render(): void {
    if (!this.host?.nativeElement) return;
    this.chart?.destroy();

    const times = this.times;
    // The first bucket starts at or before the window start (e.g. a day bucket starts at midnight),
    // so the axis must begin there, or that point is cut off.
    const min = times.length ? Math.min(this.windowStart ?? times[0], times[0]) : this.windowStart ?? undefined;
    const max = this.windowEnd ?? (times.length ? times[times.length - 1] + this.stepMs : undefined);
    const windowMs = min !== undefined && max !== undefined ? max - min : 0;
    const unit = this.unit;
    const integer = this.integer;
    const tooltipFormat = bucketTooltipFormat(this.stepMs);
    const lastTime = times[times.length - 1];
    const firstTime = times[0];
    const partialFirst = this.partialFirst;
    const partialLast = this.partialLast;

    const options: Highcharts.Options = {
      chart: { type: 'area', height: this.height, backgroundColor: 'transparent', spacing: [8, 6, 4, 6], animation: false },
      // Highcharts 12 shows UTC unless told otherwise. Use the browser's timezone, the same one the
      // bucket times were parsed in (parseK8sTimeBucket builds local Dates).
      time: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, timezoneOffset: undefined },
      title: { text: undefined },
      credits: { enabled: false },
      legend: { enabled: false },
      exporting: { enabled: false },
      xAxis: {
        type: 'datetime',
        min, max,
        // ~one label per 80px, snapped to round times, so the axis stays tidy at any window.
        tickPixelInterval: 80,
        minTickInterval: this.stepMs,
        // Whole days for week windows, so a label is never between two day buckets.
        ...(windowMs > DAY_MS + 3_600_000 ? { minTickInterval: DAY_MS } : {}),
        labels: {
          // Always horizontal; midnight shows the date, so a 24 hour axis says which day it is.
          rotation: 0,
          style: { color: '#64748b', fontSize: '10px' },
          formatter: function (this: any) {
            const time = this.axis.chart.time;
            const midnight = windowMs > 6 * HOUR_MS && time.dateFormat('%H:%M', this.value) === '00:00';
            return time.dateFormat(midnight ? '%e %b' : axisLabelFormat(windowMs), this.value);
          }
        },
        lineColor: '#e2e8f0', tickColor: '#e2e8f0',
        crosshair: { color: '#94a3b8', dashStyle: 'ShortDash', width: 1 }
      },
      yAxis: {
        min: 0,
        softMax: this.yMax ?? undefined,
        allowDecimals: !integer,
        title: { text: undefined },
        gridLineDashStyle: 'Dash',
        gridLineColor: '#f1f5f9',
        labels: { format: `{value}${unit}`, style: { color: '#64748b', fontSize: '10px' } }
      },
      plotOptions: {
        series: {
          animation: false,
          marker: { enabled: false, states: { hover: { enabled: true, radius: 4 } } },
          lineWidth: 1.6,
          // A bucket with no data is a gap in the line, not a line drawn across it.
          connectNulls: false,
          // Points sit at the bucket start; the line must not be pushed half a bucket sideways.
          pointPlacement: 0,
          states: { inactive: { opacity: 1 } }
        },
        area: { fillOpacity: 0.18, threshold: 0 }
      },
      tooltip: {
        shared: true,
        useHTML: true,
        backgroundColor: 'rgba(255,255,255,0.98)',
        borderColor: '#e2e8f0',
        style: { fontSize: '11px' },
        formatter: function (this: any) {
          const x: number = this.x;
          let note = '';
          if (partialLast && x === lastTime) note = ' <i>(so far)</i>';
          else if (partialFirst && x === firstTime) note = ' <i>(partial)</i>';
          let html = `<b>${this.series.chart.time.dateFormat(tooltipFormat, x)}</b>${note}<br/>`;
          for (const point of this.points ?? []) {
            const value = point.y === null || point.y === undefined
              ? 'No data'
              : `${integer ? Math.round(point.y) : Number(point.y.toFixed(2))}${unit}`;
            html += `<span style="color:${point.color}">●</span> ${point.series.name}: <b>${value}</b><br/>`;
          }
          return html;
        }
      },
      series: this.series.map(s => ({
        type: s.area ? 'area' : 'line',
        name: s.name,
        color: s.color,
        dashStyle: s.dash ? 'Dash' : 'Solid',
        data: times.map((t, i) => [t, s.data[i] ?? null] as [number, number | null])
      })) as Highcharts.SeriesOptionsType[]
    };

    this.chart = Highcharts.chart(this.host.nativeElement, options);
  }
}