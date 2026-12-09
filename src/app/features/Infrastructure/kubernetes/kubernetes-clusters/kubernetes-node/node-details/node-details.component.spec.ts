import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { of } from 'rxjs';
import { ExportService } from '../../../../../../services/export.service';
import { K8sApiService } from '../../../../../../services/k8s-api.service';
import { NodeDetailsComponent } from './node-details.component';
import { getK8sChartTickIndexes, parseK8sTimeBucket } from '../../../../../../services/k8s-api.service';

describe('NodeDetailsComponent', () => {
  let component: NodeDetailsComponent;
  let fixture: ComponentFixture<NodeDetailsComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [NodeDetailsComponent],
      providers: [
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({})) } },
        { provide: Router, useValue: { navigate: jest.fn() } },
        { provide: ExportService, useValue: {} },
        { provide: K8sApiService, useValue: {} }
      ]
    })
    .compileComponents();

    fixture = TestBed.createComponent(NodeDetailsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('parses compact Kubernetes time buckets', () => {
    const date = parseK8sTimeBucket('202612071334');

    expect(date).not.toBeNull();
    expect(date?.getFullYear()).toBe(2026);
    expect(date?.getMonth()).toBe(11);
    expect(date?.getDate()).toBe(7);
    expect(date?.getHours()).toBe(13);
    expect(date?.getMinutes()).toBe(34);
  });

  it('rejects invalid time buckets instead of producing Invalid Date labels', () => {
    expect(parseK8sTimeBucket('202613321399')).toBeNull();
    expect(parseK8sTimeBucket('not-a-date')).toBeNull();
  });

  it('limits chart timeline labels to readable, evenly-spaced ticks', () => {
    expect(getK8sChartTickIndexes(11)).toEqual([0, 3, 5, 8, 10]);
    expect(getK8sChartTickIndexes(2)).toEqual([0, 1]);
  });

  it('shows CPU and memory requests and limits as chart reference lines when reported', () => {
    const charts = component['buildCharts']({
      cpuRequestLinePct: 45,
      cpuLimitLinePct: 120,
      series: [
        {
          time_bucket: '202612071334',
          cpu_pct_of_allocatable: 30,
          memory_pct_of_allocatable: 40,
          memory_requests_pct_of_allocatable: 55,
          memory_limits_pct_of_allocatable: 110
        },
        {
          time_bucket: '202612071335',
          cpu_pct_of_allocatable: 35,
          memory_pct_of_allocatable: 45,
          memory_requests_pct_of_allocatable: 60,
          memory_limits_pct_of_allocatable: 115
        }
      ]
    });

    expect(charts[0].series.map(series => series.name)).toEqual(['CPU Usage (% of allocatable)', 'CPU Requests', 'CPU Limits']);
    expect(charts[0].series[1].data).toEqual([45, 45]);
    expect(charts[0].series[2].data).toEqual([120, 120]);
    expect(charts[1].series.map(series => series.name)).toEqual(['Memory Usage (% of allocatable)', 'Memory Requests', 'Memory Limits']);
    expect(charts[1].series[1].data).toEqual([60, 60]);
    expect(charts[1].series[2].data).toEqual([115, 115]);
    expect(charts[0].max).toBeGreaterThanOrEqual(120);
    expect(charts[1].max).toBeGreaterThanOrEqual(115);
  });
});
