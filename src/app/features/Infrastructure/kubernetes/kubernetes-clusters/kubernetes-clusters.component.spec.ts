import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { DateService } from '../../../../services/date.service';
import { K8sApiService, k8sRange } from '../../../../services/k8s-api.service';

import { KubernetesClustersComponent } from './kubernetes-clusters.component';

describe('KubernetesClustersComponent', () => {
  let component: KubernetesClustersComponent;
  let fixture: ComponentFixture<KubernetesClustersComponent>;
  const dateRange = new BehaviorSubject({ startdateTime: '202612101030', enddateTime: '202612101100' });
  const router = { navigate: jest.fn() };
  const api = {
    clusters: jest.fn().mockReturnValue(of({
      'openshift-cluster': [{ nodeName: 'crc', hostName: 'crc' }]
    })),
    inventoryClusters: jest.fn().mockReturnValue(of({
      summary: {},
      clusters: [{
        name: 'openshift-cluster',
        meta: 'OpenShift',
        status: 'Healthy',
        provider: 'OpenShift',
        providerIcon: 'generic',
        clusterIcon: 'cube',
        version: 'v1.29.0',
        distribution: 'OpenShift',
        namespaces: 47,
        workloads: 71,
        services: 73,
        nodes: 1,
        pods: 90,
        alertsCount: null,
        alertsDetail: '-',
        resourcePressure: { status: 'normal', text: 'Normal' },
        telemetry: 'Reporting'
      }]
    })),
    countCluster: jest.fn().mockReturnValue(of({
      totalNodes: 1,
      totalPods: 120,
      podsRunning: 120,
      podsPending: 0,
      podsFailed: 0,
      namespaces: 47,
      deployments: 54,
      deploymentsHealthy: 54,
      deploymentsUnhealthy: 0,
      services: 73,
      health: 'Healthy'
    })),
    countWorkloads: jest.fn().mockReturnValue(of({
      totalWorkloads: 71,
      healthyWorkloads: 71,
      healthyPct: 100,
      workloadsWithIssues: 0,
      issuesPct: 0,
      updatingWorkloads: 0,
      updatingPct: 0,
      totalPods: 90,
      podsRunning: 83,
      podsPending: 0,
      podsFailed: 1,
      podsSucceeded: 6,
      podsUnknown: 0,
      byType: { Deployment: 54, DaemonSet: 17 },
      byStatus: { Healthy: 71 },
      byNamespace: [{ name: 'netraa-layered', workloads: 5 }]
    })),
    chartCluster: jest.fn().mockReturnValue(of({
      series: [{
        time_bucket: '202612071334',
        cpu_pct_of_allocatable: 49.91,
        memory_pct_of_allocatable: 62.95
      }]
    })),
    tableNodes: jest.fn().mockReturnValue(of([{
      name: 'crc', condition: 'Ready', podsUsed: 83, podsTotal: 250,
      cpuUsage: 49.91, memoryUsage: 62.95
    }])),
    tableWorkloads: jest.fn().mockReturnValue(of([{
      name: 'api', type: 'Deployment', namespace: 'default', cpuMillicores: 500, memoryBytes: 1073741824,
      cpuRequestMillicores: 250, cpuLimitMillicores: 1500,
      memoryRequestBytes: 1610612736, memoryLimitBytes: 2147483648
    }])),
    tableTopNamespaces: jest.fn().mockReturnValue(of({
      serviceResponse: {
        pods: { total: 120, rows: [{ name: 'default', value: 30, pct: 25 }] },
        memory: { total: 4 * 1024 ** 3, rows: [{ name: 'netraa-layered', value: 2 * 1024 ** 3, pct: 50 }] },
        restarts: { total: 8, rows: [{ name: 'default', value: 4, pct: 50 }] }
      }
    })),
    chartApiServer: jest.fn().mockReturnValue(of({
      series: [{ time_bucket: '202612071334', requests_per_sec: 12.5 }]
    }))
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [KubernetesClustersComponent],
      providers: [
        { provide: ActivatedRoute, useValue: { queryParams: of({ cluster: 'demo-kspm' }) } },
        { provide: Router, useValue: router },
        { provide: DateService, useValue: { date$: dateRange.asObservable() } },
        { provide: K8sApiService, useValue: api }
      ]
    })
      .compileComponents();

    fixture = TestBed.createComponent(KubernetesClustersComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('replaces an invalid cluster query with a live backend cluster', () => {
    expect(component.clusters).toEqual(['openshift-cluster']);
    expect(component.selectedCluster).toBe('openshift-cluster');
    expect(component.currentClusterInfo.provider).toBe('OpenShift');
    expect(component.currentClusterInfo.version).toBe('v1.29.0');
    expect(api.countCluster).toHaveBeenCalledWith('openshift-cluster', { st: '202612101030', et: '202612101100' });
    expect(component.clusterSummary.totalPods).toBe(90);
    expect(api.countWorkloads).toHaveBeenCalledWith('openshift-cluster', { st: '202612101030', et: '202612101100' });
    expect(component.workloadSummary.totalWorkloads).toBe(71);
    expect(component.workloadSummary.podsRunning).toBe(83);
    expect(component.nsRows).toEqual([{ name: 'netraa-layered', value: 5, percent: 7 }]);
    component.activeNsTab = 'Pods';
    expect(component.nsRows).toEqual([{ name: 'default', value: 30, percent: 25 }]);
    expect(component.nsMeta.total).toBe('120');
    component.activeNsTab = 'Memory';
    expect(component.nsRows).toEqual([{ name: 'netraa-layered', value: '2.00 GiB', percent: 50 }]);
    expect(component.nsMeta.total).toBe('4.00 GiB');
    component.activeNsTab = 'Restarts';
    expect(component.nsRows).toEqual([{ name: 'default', value: 4, percent: 50 }]);
    expect(component.nsMeta.total).toBe('8');
    component.activeNsTab = 'Workloads';
    expect(component.trendCharts[0].hasData).toBe(true);
    expect(component.trendCharts[0].series[0].data.filter(v => v !== null)).toEqual([49.91]);
    expect(component.consumers[0].items[0].name).toBe('api');
    expect(component.consumers[0].items[0].request).toBe('0.25 cores');
    expect(component.consumers[0].items[0].limit).toBe('1.50 cores');
    expect(component.consumers[1].items[0].request).toBe('1.50 GiB');
    expect(component.consumers[1].items[0].limit).toBe('2.00 GiB');
    expect(component.podsPerNode[0].name).toBe('crc');
    expect(api.chartApiServer).toHaveBeenCalledWith('openshift-cluster', { st: '202612101030', et: '202612101100' });
    expect(component.apiServerCharts[0].hasData).toBe(true);
  });

  it('reloads Kubernetes requests with the global date-picker range', () => {
    const nextRange = { startdateTime: '202612031200', enddateTime: '202612101200' };
    dateRange.next(nextRange);

    expect(api.countCluster).toHaveBeenLastCalledWith('openshift-cluster', { st: nextRange.startdateTime, et: nextRange.enddateTime });
    expect(api.chartCluster).toHaveBeenLastCalledWith('openshift-cluster', { st: nextRange.startdateTime, et: nextRange.enddateTime });
    expect(api.tableTopNamespaces).toHaveBeenLastCalledWith('openshift-cluster', { st: nextRange.startdateTime, et: nextRange.enddateTime });
    expect(k8sRange({ st: nextRange.startdateTime, et: nextRange.enddateTime })).toEqual({
      st: nextRange.startdateTime,
      et: nextRange.enddateTime
    });
  });

  it('navigates from workload and namespace names in the top-consumer tables', () => {
    router.navigate.mockClear();
    const links: NodeListOf<HTMLButtonElement> = fixture.nativeElement.querySelectorAll(
      '.row-consumers table tbody tr:first-child button.link'
    );

    links[0].click();
    expect(router.navigate).toHaveBeenCalledWith(['/workload-details'], {
      queryParams: {
        workload: 'api',
        name: 'api',
        type: 'Deployment',
        namespace: 'default',
        cluster: 'openshift-cluster'
      }
    });

    router.navigate.mockClear();
    links[1].click();
    expect(router.navigate).toHaveBeenCalledWith(['/namespace-details'], {
      queryParams: { namespace: 'default', name: 'default', cluster: 'openshift-cluster' }
    });
  });

  it('opens the namespaces page from the Namespaces summary card', () => {
    router.navigate.mockClear();
    fixture.nativeElement.querySelector('.clickable-card').click();
    expect(router.navigate).toHaveBeenCalledWith(['/kubernetes-namespace'], {
      queryParams: { cluster: 'openshift-cluster' }
    });
  });
});