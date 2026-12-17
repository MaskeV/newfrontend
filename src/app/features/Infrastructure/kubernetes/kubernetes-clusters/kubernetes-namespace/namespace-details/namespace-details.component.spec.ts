import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { DateService } from '../../../../../../services/date.service';
import { ExportService } from '../../../../../../services/export.service';
import { K8sApiService } from '../../../../../../services/k8s-api.service';

import { NamespaceDetailsComponent } from './namespace-details.component';

describe('NamespaceDetailsComponent', () => {
  let component: NamespaceDetailsComponent;
  let fixture: ComponentFixture<NamespaceDetailsComponent>;

  const api = {
    detailsNamespace: jest.fn().mockReturnValue(of({ status: 'Active' })),
    countNamespace: jest.fn().mockReturnValue(of({})),
    chartNamespace: jest.fn().mockReturnValue(of({ series: [] })),
    tableWorkloads: jest.fn().mockReturnValue(of([])),
    tableServices: jest.fn().mockReturnValue(of([{ name: 'api', type: 'ClusterIP' }])),
    tablePvcs: jest.fn().mockReturnValue(of([])),
    tableLogs: jest.fn().mockReturnValue(of([
      { timestamp: '202612161000', message: 'started', pod: 'api-7d9f8b6c5d-x2k4p', container: 'server', namespace: 'default' },
      { timestamp: '202612161001', message: 'ready', pod: 'worker-0', container: 'worker', namespace: 'default' }
    ]))
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [NamespaceDetailsComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({ namespace: 'default', cluster: 'demo' })) } },
        { provide: ExportService, useValue: {} },
        { provide: DateService, useValue: { date$: of({ startdateTime: '202612160930', enddateTime: '202612161030' }) } },
        { provide: K8sApiService, useValue: api }
      ]
    })
      .compileComponents();

    fixture = TestBed.createComponent(NamespaceDetailsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  const logLinks = (row: number): (string | null)[] =>
    Array.from<HTMLAnchorElement>(fixture.nativeElement.querySelectorAll('table.logs tbody tr')[row].querySelectorAll('a'))
      .map(a => a.getAttribute('href'));

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('links pod and container, with no service column, in the log table', () => {
    const [pod, container, ...rest] = logLinks(0);

    expect(pod).toContain('/pod-details?pod=api-7d9f8b6c5d-x2k4p');
    expect(container).toBe(pod);
    expect(rest).toEqual([]);
  });

  it('filters logs by pod, container and search text', () => {
    component.logPodFilter = 'worker-0';
    expect(component.filteredLogs.map(l => l.msg)).toEqual(['ready']);

    component.logPodFilter = 'All';
    component.logContainerFilter = 'server';
    expect(component.filteredLogs.map(l => l.msg)).toEqual(['started']);

    component.logContainerFilter = 'All';
    component.logSearch = 'worker';
    expect(component.filteredLogs.map(l => l.msg)).toEqual(['ready']);
  });

  it('shows no quotas, events, created or age in the page header', () => {
    const headings = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('h3')).map(h => h.textContent?.trim());

    expect(headings).not.toContain('Quotas');
    expect(headings).not.toContain('Events');
    expect(fixture.nativeElement.querySelector('.ns-meta').textContent).not.toMatch(/Created|Age/);
  });
});