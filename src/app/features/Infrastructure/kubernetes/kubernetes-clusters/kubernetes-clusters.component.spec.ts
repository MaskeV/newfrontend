import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { of } from 'rxjs';
import { ExportService } from '../../../../services/export.service';
import { K8sApiService } from '../../../../services/k8s-api.service';

import { KubernetesClustersComponent } from './kubernetes-clusters.component';

describe('KubernetesClustersComponent', () => {
  let component: KubernetesClustersComponent;
  let fixture: ComponentFixture<KubernetesClustersComponent>;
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
      name: 'api', namespace: 'default', cpuMillicores: 500, memoryBytes: 1073741824
    }])),
    tableNamespaces: jest.fn().mockReturnValue(of([])),
    tableClusterEvents: jest.fn().mockReturnValue(of([{
      timestamp: '202612071334', type: 'Warning', reason: 'BackOff',
      object: 'Pod/api-0', namespace: 'default', message: 'Restarting container'
    }]))
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [KubernetesClustersComponent],
      providers: [
        { provide: ActivatedRoute, useValue: { queryParams: of({ cluster: 'demo-kspm' }) } },
        { provide: Router, useValue: { navigate: jest.fn() } },
        { provide: ExportService, useValue: {} },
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
    expect(api.countCluster).toHaveBeenCalledWith('openshift-cluster', 'Last 30 minutes');
    expect(component.clusterSummary.totalPods).toBe(90);
    expect(api.countWorkloads).toHaveBeenCalledWith('openshift-cluster', 'Last 30 minutes');
    expect(component.workloadSummary.totalWorkloads).toBe(1); // counted from the table rows
    expect(component.workloadSummary.podsRunning).toBe(83);
    expect(component.nsRows).toEqual([{ name: 'default', value: 1, percent: 100 }]);
    expect(component.trendCharts[0].values).toEqual([49.91]);
    expect(component.consumers[0].items[0].name).toBe('api');
    expect(component.podsPerNode[0].name).toBe('crc');
    expect(component.events[0].reason).toBe('BackOff');
  });
});
