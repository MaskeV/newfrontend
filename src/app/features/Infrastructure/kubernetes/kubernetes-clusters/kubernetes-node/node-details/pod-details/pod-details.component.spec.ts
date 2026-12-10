import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { of } from 'rxjs';
import { DateService } from '../../../../../../../services/date.service';
import { K8sApiService } from '../../../../../../../services/k8s-api.service';
import { CPU_ABSOLUTE_NAMES, CPU_ABSOLUTE_PATTERN, readSeries, toMillicores } from '../../../../../../../services/k8s-data.util';
import { PodDetailsComponent } from './pod-details.component';

describe('PodDetailsComponent', () => {
  let component: PodDetailsComponent;
  let fixture: ComponentFixture<PodDetailsComponent>;
  let api: {
    detailsPod: jest.Mock;
    chartPod: jest.Mock;
    tableContainers: jest.Mock;
    tablePodVolumes: jest.Mock;
    tablePodEvents: jest.Mock;
    tableLogs: jest.Mock;
  };

  beforeEach(async () => {
    api = {
      detailsPod: jest.fn().mockReturnValue(of({
        namespace: 'payments',
        status: 'Running',
        filesystem: { usedBytes: 5 * 1024 ** 3, capacityBytes: 10 * 1024 ** 3 },
        cpu: { requestCores: null, usageCores: null, usagePctOfRequest: null },
        memory: { requestBytes: null, workingSetBytes: null, usagePctOfRequest: null }
      })),
      chartPod: jest.fn().mockReturnValue(of({
        series: [{
          time_bucket: '202612071334',
          cpu_pct_of_request: null,
          memory_pct_of_request: null,
          network_rx_bytes_per_sec: null,
          network_tx_bytes_per_sec: null
        }]
      })),
      tableContainers: jest.fn().mockReturnValue(of([{ name: 'api', image: 'api:v1', state: 'Running' }])),
      tablePodVolumes: jest.fn().mockReturnValue(of([{ name: 'data', mountPath: '/data' }])),
      tablePodEvents: jest.fn().mockReturnValue(of([{ timestamp: '202612071334', type: 'Normal', reason: 'Started' }])),
      tableLogs: jest.fn().mockReturnValue(of([{ timestamp: '202612071334', message: 'started' }]))
    };

    await TestBed.configureTestingModule({
      imports: [PodDetailsComponent],
      providers: [
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of(convertToParamMap({
              cluster: 'prod-cluster',
              namespace: 'payments',
              pod: 'payments-api-123'
            }))
          }
        },
        { provide: Router, useValue: { navigate: jest.fn() } },
        { provide: DateService, useValue: { date$: of({ startdateTime: '202612101030', enddateTime: '202612101100' }) } },
        { provide: K8sApiService, useValue: api }
      ]
    })
    .compileComponents();

    fixture = TestBed.createComponent(PodDetailsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('loads pod sections and keeps null metrics from breaking the page', () => {
    expect(api.detailsPod).toHaveBeenCalledWith(
      'prod-cluster',
      'payments',
      'payments-api-123',
      { st: '202612101030', et: '202612101100' }
    );
    expect(api.chartPod).toHaveBeenCalledWith(
      'prod-cluster',
      'payments',
      'payments-api-123',
      { st: '202612101030', et: '202612101100' },
      undefined,
      'none'
    );
    expect(component.containers).toHaveLength(1);
    expect(component.volumeMounts).toHaveLength(1);
    expect(component.podEvents).toHaveLength(1);
    expect(component.filesystemBreakdown).toHaveLength(2);
    expect(component.cpuUsageSeries).toEqual([]);
    expect(component.memUsageSeries).toEqual([]);
    expect(component.networkIncoming).toEqual([]);
    expect(component.networkOutgoing).toEqual([]);
    expect(component.xLabels).not.toContain('Invalid Date');
    expect(() => fixture.detectChanges()).not.toThrow();
  });

  it('reloads resource charts using the selected aggregation', () => {
    component.aggregation = 'avg';
    component.onAggregationChange();

    expect(api.chartPod).toHaveBeenLastCalledWith(
      'prod-cluster',
      'payments',
      'payments-api-123',
      { st: '202612101030', et: '202612101100' },
      undefined,
      'avg'
    );
  });

  it('uses the pod chart percentage basis and the backend breakdown fields', () => {
    api.detailsPod.mockReturnValue(of({
      status: 'Running',
      cpu: { requestCores: 1, limitCores: 2, usageCores: 0.5 },
      memory: { requestBytes: 100, limitBytes: 200, workingSetBytes: 120 },
      breakdown: {
        cpu: {
          podUsageMillicores: 50,
          otherMillicores: 10,
          containers: [{ container: 'api', usageMillicores: 40, sharePct: 80 }]
        },
        memory: {
          composition: [
            { label: 'Anonymous memory', bytes: 60, pct: 60 },
            { label: 'Active file cache', bytes: 30, pct: 30 },
            { label: 'Inactive file cache', bytes: 10, pct: 10 }
          ]
        },
        filesystem: {
          writableLayerBytes: 2 * 1024 ** 3,
          logsBytes: 1 * 1024 ** 3,
          volumesUsedBytes: 1 * 1024 ** 3,
          totalBytes: 4 * 1024 ** 3
        }
      }
    }));
    api.chartPod.mockReturnValue(of({
      cpuDefaultBasis: 'limit',
      memoryDefaultBasis: 'limit',
      cpuRequestCores: 1,
      cpuLimitCores: 2,
      memoryRequestBytes: 100,
      memoryLimitBytes: 200,
      series: [{
        time_bucket: '202612071334',
        cpu_pct_of_request: null,
        cpu_pct_of_limit: 25,
        memory_pct_of_request: 60,
        memory_pct_of_limit: 30
      }]
    }));

    component.ngOnInit();

    expect(component.cpuUsageSeries).toEqual([25]);
    expect(component.memUsageSeries).toEqual([30]);
    expect(component.cpuBasisLabel).toBe('limit');
    expect(component.memBasisLabel).toBe('limit');
    expect(component.cpuRequestsLine).toBe(50);
    expect(component.cpuLimitsLine).toBe(100);
    expect(component.memRequestsLine).toBe(50);
    expect(component.memLimitsLine).toBe(100);
    expect(component.cpuBreakdown.map(segment => segment.label)).toEqual(['api', 'Other pod usage']);
    expect(component.cpuBreakdown[0].pct).toBe(80);
    expect(component.memBreakdown.map(segment => segment.pct)).toEqual([60, 30, 10]);
    expect(component.filesystemBreakdown.map(segment => segment.pct)).toEqual([50, 25, 25]);
  });

  it('converts nanocore chart samples to millicores without changing core or millicore values', () => {
    const points = readSeries(
      [{ time_bucket: '202612071334', cpu_usage_nanocores: 19_028_800 }],
      CPU_ABSOLUTE_NAMES,
      CPU_ABSOLUTE_PATTERN,
      toMillicores
    );

    expect(points[0].value).toBeCloseTo(19.0288);
    expect(toMillicores(0.0190288, 'cpu_usage_cores')).toBeCloseTo(19.0288);
    expect(toMillicores(19.0288, 'cpu_usage_millicores')).toBe(19.0288);
  });
});
