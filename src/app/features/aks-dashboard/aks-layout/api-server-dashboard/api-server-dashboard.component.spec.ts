import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { DateService } from '../../../../services/date.service';
import { KubernetesService } from '../../../../services/kubernetes.service';

import { ApiServerDashboardComponent } from './api-server-dashboard.component';

describe('ApiServerDashboardComponent', () => {
  let component: ApiServerDashboardComponent;
  let fixture: ComponentFixture<ApiServerDashboardComponent>;
  let kubernetesService: {
    getApiserverRawMetricsText: jest.Mock;
    getApiserverEtcdObjectCountText: jest.Mock;
  };

  beforeEach(async () => {
    kubernetesService = {
      getApiserverRawMetricsText: jest.fn().mockReturnValue(of({})),
      getApiserverEtcdObjectCountText: jest.fn().mockReturnValue(of([]))
    };

    await TestBed.configureTestingModule({
      imports: [ApiServerDashboardComponent],
      providers: [
        { provide: KubernetesService, useValue: kubernetesService },
        { provide: DateService, useValue: {} }
      ]
    })
    .compileComponents();

    fixture = TestBed.createComponent(ApiServerDashboardComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('renders resource request counts returned as JSON', () => {
    kubernetesService.getApiserverRawMetricsText.mockReturnValue(of({
      'probes.monitoring.coreos.com': [
        { time_bucket: '202612021432', request_count: 2 },
        { time_bucket: '202612021433', request_count: 3 }
      ],
      secrets: [
        { time_bucket: '202612021432', request_count: 5 }
      ]
    }));
    component['startTime'] = 202612021432;
    component['endTime'] = 202612021502;

    component['loadResourceRequestPercentage']();

    expect((component.resourceRequestChartOptions as any).xAxis.categories).toEqual([
      'probes.monitoring.coreos.com',
      'secrets'
    ]);
    expect((component.resourceRequestChartOptions as any).series[0].data).toEqual([50, 50]);
  });

  it('renders stored object counts returned as a JSON array', () => {
    kubernetesService.getApiserverEtcdObjectCountText.mockReturnValue(of([
      { name: 'secrets', count: 540 },
      { name: 'configmaps', count: 524 }
    ]));
    component['startTime'] = 202612021432;
    component['endTime'] = 202612021502;

    component['loadStoredObjects']();

    expect((component.storedObjectsChartOptions as any).series[0].data).toEqual([
      { name: 'secrets (540)', y: 540 },
      { name: 'configmaps (524)', y: 524 }
    ]);
  });
});
