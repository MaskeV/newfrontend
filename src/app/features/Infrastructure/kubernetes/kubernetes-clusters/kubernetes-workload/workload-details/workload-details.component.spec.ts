import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, ParamMap, Router } from '@angular/router';
import { of, Subject } from 'rxjs';
import { DateService } from '../../../../../../services/date.service';
import { ExportService } from '../../../../../../services/export.service';
import { K8sApiService } from '../../../../../../services/k8s-api.service';
import { WorkloadDetailsComponent } from './workload-details.component';

describe('WorkloadDetailsComponent', () => {
  let component: WorkloadDetailsComponent;
  let fixture: ComponentFixture<WorkloadDetailsComponent>;
  let navigate: jest.Mock;
  let k8sApi: Record<string, jest.Mock>;
  let routeParams: Subject<ParamMap>;

  beforeEach(async () => {
    navigate = jest.fn();
    routeParams = new Subject<ParamMap>();
    k8sApi = {
      detailsWorkload: jest.fn().mockReturnValue(of({
        name: 'payments-api',
        kind: 'Deployment',
        namespace: 'payments',
        status: 'Healthy',
        statusReason: null,
        age: null,
        cpu: { usageCores: 0.1, requestCores: 0.5, limitCores: 1 },
        memory: { workingSetBytes: 1048576, requestBytes: 2097152, limitBytes: 4194304 },
        pods: []
      })),
      countWorkload: jest.fn().mockReturnValue(of({
        found: true,
        replicasReady: 2,
        replicasDesired: 3,
        totalPods: 4,
        podsRunning: 3,
        podsSucceeded: 0,
        podsPending: 1,
        podsFailed: 0,
        cpuMillicoresAvgPerPod: 125,
        memoryBytesAvgPerPod: 1048576,
        cpuChangePct: null,
        memoryChangePct: null,
        restartsTotal: 2,
        status: 'Healthy',
        statusReason: null
      })),
      chartWorkload: jest.fn().mockReturnValue(of({
        series: [{
          time_bucket: '202501011200',
          cpu_pct_of_request: 25,
          cpu_pct_of_limit: 12.5,
          cpu_usage_nanocores: 125000000,
          memory_pct_of_request: 50,
          memory_pct_of_limit: 25,
          memory_working_set_bytes: 1048576,
          network_rx_bytes_per_sec: 1000,
          network_tx_bytes_per_sec: 2000
        }],
        cpuRequestCores: 0.5,
        cpuLimitCores: 1,
        cpuLimitLinePct: 200,
        memoryRequestBytes: 2097152,
        memoryLimitBytes: 4194304,
        memoryLimitLinePct: 200
      })),
      tableWorkloadPods: jest.fn().mockReturnValue(of([{
        name: 'payments-api-123',
        status: 'Running',
        ready: '1/1',
        restarts: 2,
        age: '5m',
        node: 'worker-1',
        ip: '10.0.0.1',
        cpuMillicores: 125,
        memoryBytes: 1048576
      }])),
      tableWorkloadServices: jest.fn().mockReturnValue(of([])),
      tableWorkloadEvents: jest.fn().mockReturnValue(of([])),
      tableWorkloadLogs: jest.fn().mockReturnValue(of([{
        timestamp: '202501011200',
        pod: 'payments-api-123',
        stream: 'stderr',
        message: 'request failed'
      }]))
    };
    await TestBed.configureTestingModule({
      imports: [WorkloadDetailsComponent],
      providers: [
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: routeParams.asObservable()
          }
        },
        { provide: Router, useValue: { navigate } },
        { provide: ExportService, useValue: {} },
        { provide: DateService, useValue: { date$: of({ startdateTime: '202612101030', enddateTime: '202612101100' }) } },
        { provide: K8sApiService, useValue: k8sApi }
      ]
    })
    .compileComponents();

    fixture = TestBed.createComponent(WorkloadDetailsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    routeParams.next(convertToParamMap({
      cluster: 'prod-cluster',
      namespace: 'payments',
      name: 'payments-api',
      kind: 'Deployment'
    }));
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('passes the selected cluster and namespace when opening pod details', () => {
    component.onPodClick('payments-api-123');

    expect(navigate).toHaveBeenCalledWith(['/pod-details'], {
      queryParams: {
        pod: 'payments-api-123',
        name: 'payments-api-123',
        namespace: 'payments',
        cluster: 'prod-cluster'
      }
    });
  });

  it('uses live workload metrics and table data without generated manifest content', () => {
    expect(component.kpis.find(kpi => kpi.label === 'Replicas')?.value).toBe('2 / 3');
    expect(component.kpis.find(kpi => kpi.label === 'Total Pods')?.sub)
      .toBe('Running 3 | Succeeded 0 | Pending 1 | Failed 0');
    expect(component.kpis.find(kpi => kpi.label === 'CPU Usage (avg)')?.value).toBe('125 mCores');
    expect(component.pods[0].name).toBe('payments-api-123');
    expect(component.logs[0].stream).toBe('stderr');
    expect(component.eventsUnavailable).toBe(false);
    expect(component.events).toEqual([]);
    expect(component.usageCharts[0].series[0].data).toEqual([25]);
    expect(component.netChart.series[0].data[0]).toBe(0.008);
    expect(component.netChart.maxValue).toBeCloseTo(0.0088);
    expect(component.line(component.netChart.series[0].data, 300, 100, 0, component.netChart.maxValue)).toContain(' ');
    expect(component.resourceMetrics.every(metric => metric.hasPie)).toBe(true);
    expect(component.yaml).toEqual([]);
    expect(k8sApi.countWorkload).toHaveBeenCalledWith(
      'prod-cluster',
      'payments',
      'Deployment',
      'payments-api',
      { st: '202612101030', et: '202612101100' }
    );
    expect(k8sApi.chartWorkload).toHaveBeenLastCalledWith(
      'prod-cluster',
      'payments',
      'payments-api',
      'Deployment',
      { st: '202612101030', et: '202612101100' },
      undefined,
      'none'
    );
  });

  it('reloads workload charts using the selected aggregation', () => {
    component.aggregation = 'max';
    component.onAggregationChange();

    expect(k8sApi.chartWorkload).toHaveBeenLastCalledWith(
      'prod-cluster',
      'payments',
      'payments-api',
      'Deployment',
      { st: '202612101030', et: '202612101100' },
      undefined,
      'max'
    );
  });

  it('shows View as and Aggregation controls and switches resource chart units', () => {
    expect(fixture.nativeElement.querySelector('[aria-label="View resource charts as"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('[aria-label="Aggregation"]')).toBeTruthy();

    component.viewAs = 'limit';
    component.onViewAsChange();
    expect(component.usageCharts[0].series[0].data).toEqual([12.5]);
    expect(component.usageCharts[0].unit).toBe('%');

    component.viewAs = 'absolute';
    component.onViewAsChange();
    expect(component.usageCharts[0].series[0].data).toEqual([125]);
    expect(component.usageCharts[0].unit).toBe('mCores');
    expect(component.usageCharts[1].series[0].data).toEqual([1]);
    expect(component.usageCharts[1].unit).toBe('MiB');
  });

  it('shows unavailable states when chart and allocation values are null', () => {
    k8sApi.detailsWorkload.mockReturnValueOnce(of({
      cpu: { usageCores: null, requestCores: null, limitCores: null },
      memory: { workingSetBytes: null, requestBytes: null, limitBytes: null },
      filesystem: { usedBytes: null },
    }));
    k8sApi.chartWorkload.mockReturnValueOnce(of({
      series: [{
        time_bucket: '202501011200',
        cpu_pct_of_request: null,
        memory_pct_of_request: null,
        network_rx_bytes_per_sec: null,
        network_tx_bytes_per_sec: null,
      }],
    }));

    routeParams.next(convertToParamMap({
      cluster: 'prod-cluster',
      namespace: 'payments',
      name: 'payments-api',
      kind: 'Deployment'
    }));
    fixture.detectChanges();

    expect(component.usageCharts.every(chart => chart.series.length === 0)).toBe(true);
    expect(component.netChart.series).toEqual([]);
    expect(component.resourceMetrics.every(metric => !metric.hasPie)).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Usage data is not available.');
    expect(fixture.nativeElement.textContent).toContain('Network data is not available.');
  });
});
