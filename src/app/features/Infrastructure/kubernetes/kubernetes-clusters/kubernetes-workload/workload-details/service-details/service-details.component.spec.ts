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
    tablePage: jest.Mock;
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
      tablePage: jest.fn().mockImplementation((_path, _params, _range, page: number, size: number) => of({
        rows: Array.from({ length: size }, (_, i) => ({
          timestamp: '202612101045', message: `log ${(page - 1) * size + i}`, pod: 'api-1', namespace: 'default'
        })),
        page, size, totalRows: 23, totalPages: Math.ceil(23 / size)
      })),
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
    expect(api.tablePage).toHaveBeenCalledTimes(1);
    expect(api.tablePage).toHaveBeenCalledWith('serviceLogs', logQuery, range, 1, 10);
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

    const [pod, namespace] = links();
    expect(pod.textContent?.trim()).toBe('api-1');
    expect(pod.getAttribute('href')).toContain('/pod-details?pod=api-1');
    expect(pod.getAttribute('href')).toContain('cluster=cluster-a');
    expect(namespace.textContent?.trim()).toBe('default');
    expect(namespace.getAttribute('href')).toContain('/namespace-details?namespace=default');
  });

  it('asks the server for one page of logs at a time', () => {
    create();
    expect(component.logs).toHaveLength(10);
    expect(component.logsTotalPages).toBe(3);

    component.goToLogsPage(2);
    expect(api.tablePage).toHaveBeenLastCalledWith('serviceLogs', logQuery, range, 2, 10);

    component.setLogsPerPage(5);
    expect(component.logsPage).toBe(1);
    expect(component.logs).toHaveLength(5);
    expect(api.tablePage).toHaveBeenCalledTimes(3);
  });

  it('ignores pages outside the range', () => {
    create();

    component.goToLogsPage(0);
    component.goToLogsPage(4);
    expect(api.tablePage).toHaveBeenCalledTimes(1);
  });

  it('reports a failed log request', () => {
    api.tablePage.mockReturnValue(of(null));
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
