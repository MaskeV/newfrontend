import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { DateService } from '../../../../../../../services/date.service';
import { K8sApiService } from '../../../../../../../services/k8s-api.service';

import { ServiceDetailsComponent } from './service-details.component';

describe('ServiceDetailsComponent', () => {
  let component: ServiceDetailsComponent;
  let fixture: ComponentFixture<ServiceDetailsComponent>;
  let navigate: jest.SpyInstance;
  let api: {
    tableServiceDetails: jest.Mock;
    tableServices: jest.Mock;
    tableServiceLogs: jest.Mock;
    chartPod: jest.Mock;
  };

  const range = { st: '202612101030', et: '202612101100' };
  const dateRange = new BehaviorSubject({ startdateTime: range.st, enddateTime: range.et });
  
  const logQuery = { cluster: 'cluster-a', namespace: 'default', service: 'api' };
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const links = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('.logs-table a'));
  const create = () => {
    fixture = TestBed.createComponent(ServiceDetailsComponent);
    component = fixture.componentInstance;
    navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture.detectChanges();
  };

  beforeEach(async () => {
    api = {
      tableServiceDetails: jest.fn().mockReturnValue(of({
        service: { name: 'api', type: 'ClusterIP', clusterIp: '10.0.0.1' },
        pods: [{ name: 'api-1', node: 'node-1', ip: '10.1.0.1', status: 'Running', ready: '1/1' }],
        endpoints: [{ ip: '10.1.0.1', ready: true, node: 'node-1', pod: 'api-1' }]
      })),
      tableServices: jest.fn().mockReturnValue(of([{ name: 'api' }, { name: 'worker', type: 'ClusterIP' }])),
      tableServiceLogs: jest.fn().mockReturnValue(of([
        { timestamp: '202612101046', message: 'GET /health 200', pod: 'api-1', container: 'api', namespace: 'default' },
        { timestamp: '202612101045', message: 'proxy ready', pod: 'api-2', container: 'istio-proxy', namespace: 'default' },
        { timestamp: '202612101044', message: 'connection refused', pod: 'api-2', container: 'api', namespace: 'default' }
      ])),
      chartPod: jest.fn().mockReturnValue(of({
        series: [{ time_bucket: '202612101045', network_rx_bytes_per_sec: 125000, network_tx_bytes_per_sec: 250000 }]
      }))
    };

    await TestBed.configureTestingModule({
      imports: [ServiceDetailsComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap(logQuery)) } },
        { provide: DateService, useValue: { date$: dateRange.asObservable() } },
        { provide: K8sApiService, useValue: api }
      ]
    }).compileComponents();
  });

  it('calls each API once on load', () => {
    create();

    expect(api.tableServiceDetails).toHaveBeenCalledTimes(1);
    expect(api.tableServices).toHaveBeenCalledTimes(1);
    // logs of ALL served pods in one call - no pod needs to be picked and nothing re-fetches while filtering
    expect(api.tableServiceLogs).toHaveBeenCalledTimes(1);
    expect(api.tableServiceLogs).toHaveBeenCalledWith('cluster-a', 'default', 'api', range, 1000);
    expect(api.chartPod).toHaveBeenCalledTimes(1);
    expect(api.chartPod).toHaveBeenCalledWith('cluster-a', 'default', 'api-1', range);
  });

  it('shows the header, tables and network traffic', () => {
    create();

    expect(component.type).toBe('ClusterIP');
    expect(component.clusterIp).toBe('10.0.0.1');
    expect(component.endpoints.total).toBe(1);
    expect(component.servedPods.total).toBe(1);
    expect(component.relatedServices.rows.map(s => s.name)).toEqual(['worker']);
    expect(component.networkChart.hasData).toBe(true);
    expect(component.statCards.find(c => c.title === 'Traffic (in)')?.value).toBe('1 Mbps');
    expect(component.statCards.find(c => c.title === 'Traffic (out)')?.value).toBe('2 Mbps');
  });

  it('has no ports, events, connections or request rate', () => {
    create();

    const headings = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('h2'))
      .map(h => h.textContent ?? '').join('|');
    expect(headings).not.toMatch(/Ports|Events|Connections|Request rate/);
    expect(component.statCards.map(c => c.title)).not.toContain('Connections');
  });

  it('links the pod and namespace of each log row', () => {
    create();

    const [pod, container, namespace] = links();
    expect(pod.textContent?.trim()).toBe('api-1');
    expect(pod.getAttribute('href')).toContain('/pod-details?pod=api-1');
    expect(pod.getAttribute('href')).toContain('cluster=cluster-a');
    // the container link opens the pod it belongs to
    expect(container.textContent?.trim()).toBe('api');
    expect(container.getAttribute('href')).toContain('/pod-details?pod=api-1');
    expect(namespace.textContent?.trim()).toBe('default');
    expect(namespace.getAttribute('href')).toContain('/namespace-details?namespace=default');
  });

  it('shows Pod, Container and Namespace columns instead of Source', () => {
    create();

    const headers = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.logs-table th'))
      .map(th => th.textContent?.trim());
    expect(headers).toEqual(['Timestamp', 'Pod', 'Container', 'Namespace', 'Log message']);
    expect(component.logs.total).toBe(3);
  });

  it('filters logs by pod, container and text without calling the API again', () => {
    create();
    expect(component.logs.podOptions).toEqual(['All', 'api-1', 'api-2']);
    expect(component.logs.containerOptions).toEqual(['All', 'api', 'istio-proxy']);

    component.logs.podFilter = 'api-2';
    expect(component.logs.filtered.map(l => l.message)).toEqual(['proxy ready', 'connection refused']);

    component.logs.containerFilter = 'api';
    expect(component.logs.filtered.map(l => l.message)).toEqual(['connection refused']);

    component.logs.podFilter = component.logs.containerFilter = 'All';
    component.logs.search = 'ISTIO';
    expect(component.logs.filtered.map(l => l.pod)).toEqual(['api-2']);

    expect(api.tableServiceLogs).toHaveBeenCalledTimes(1);
  });

  it('pages logs in memory', () => {
    create();
    component.logs.setSize(2);

    expect(component.logs.totalPages).toBe(2);
    expect(component.logs.paged).toHaveLength(2);
    component.logs.page = 2;
    expect(component.logs.paged).toHaveLength(1);
    expect(api.tableServiceLogs).toHaveBeenCalledTimes(1);
  });

  it('reports a failed log request', () => {
    api.tableServiceLogs.mockReturnValue(of(null));
    create();

    expect(component.logsError).toBe(true);
    expect(text()).toContain('Could not load logs for this time range.');
  });

  it('opens the node and pod pages from the tables', () => {
    create();

    component.onNodeClick('node-1');
    expect(navigate).toHaveBeenCalledWith(['/node-details'], {
      queryParams: { node: 'node-1', name: 'node-1', cluster: 'cluster-a' }
    });

    component.onPodClick('api-1');
    expect(navigate).toHaveBeenCalledWith(['/pod-details'], {
      queryParams: { pod: 'api-1', name: 'api-1', namespace: 'default', cluster: 'cluster-a' }
    });
  });
});
