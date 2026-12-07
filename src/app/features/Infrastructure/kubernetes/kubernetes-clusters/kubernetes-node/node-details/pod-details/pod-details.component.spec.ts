import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { of } from 'rxjs';
import { K8sApiService } from '../../../../../../../services/k8s-api.service';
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
      'Last 30 minutes'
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
});
