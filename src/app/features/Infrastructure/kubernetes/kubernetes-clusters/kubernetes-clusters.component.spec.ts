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
    countCluster: jest.fn().mockReturnValue(of({
      totalNodes: 1,
      totalPods: 90,
      podsRunning: 83,
      podsPending: 0,
      podsFailed: 1,
      namespaces: 47,
      deployments: 54,
      deploymentsHealthy: 54,
      deploymentsUnhealthy: 0,
      services: 73,
      health: 'Healthy'
    }))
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
    expect(api.countCluster).toHaveBeenCalledWith('openshift-cluster', 'Last 30 minutes');
    expect(component.clusterSummary.totalPods).toBe(90);
  });
});
