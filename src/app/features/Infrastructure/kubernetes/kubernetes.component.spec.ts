import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import { ExportService } from '../../../services/export.service';
import { K8sApiService } from '../../../services/k8s-api.service';

import { KubernetesComponent } from './kubernetes.component';

describe('KubernetesComponent', () => {
  let component: KubernetesComponent;
  let fixture: ComponentFixture<KubernetesComponent>;
  const api = {
    inventoryClusters: jest.fn().mockReturnValue(of({
      summary: {
        criticalAlerts: 0,
        warningAlerts: 0,
        normalAlerts: 0
      },
      clusters: [{
        name: 'crc',
        meta: 'OpenShift',
        status: 'Healthy',
        provider: 'Self-managed',
        providerIcon: 'generic',
        clusterIcon: 'cube',
        version: 'v1.34.6',
        namespaces: 5,
        workloads: 71,
        services: 73,
        nodes: 1,
        pods: 90,
        alertsCount: 0,
        alertsDetail: '-',
        resourcePressure: { status: 'normal', text: 'Normal' },
        telemetry: 'Reporting'
      }]
    })),
    clusters: jest.fn().mockReturnValue(of({
      'openshift-cluster': [{ nodeName: 'crc', hostName: 'crc' }]
    }))
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [KubernetesComponent],
      providers: [
        { provide: K8sApiService, useValue: api },
        { provide: ExportService, useValue: {} },
        { provide: Router, useValue: { navigate: jest.fn() } }
      ]
    })
    .compileComponents();

    fixture = TestBed.createComponent(KubernetesComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('uses the backend cluster name for inventory navigation', () => {
    expect(component.clusters.map(cluster => cluster.name)).toEqual(['openshift-cluster']);
  });

  it('displays critical, warning, and normal alert totals in the Alerts column header', () => {
    expect(component.criticalAlerts).toBe(0);
    expect(component.warningAlerts).toBe(0);
    expect(component.normalAlerts).toBe(0);
    const alertSummary = (fixture.nativeElement.querySelector('.th-alert-summary')?.textContent ?? '').replace(/\s+/g, '');
    expect(alertSummary).toContain('0C/0W/0N');
  });

  it('shows zero alerts as a severity breakdown instead of a zero count and dash', () => {
    const alertCell = fixture.nativeElement.querySelector('.td-alerts').textContent.replace(/\s+/g, '');
    expect(alertCell).toContain('0C/0W/0N');
    expect(alertCell).not.toContain('0-');
  });
});
