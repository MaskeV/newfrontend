import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { DateService } from '../../../../../../../services/date.service';
import { K8sApiService } from '../../../../../../../services/k8s-api.service';

import { ServiceDetailsComponent } from './service-details.component';

describe('ServiceDetailsComponent', () => {
  let component: ServiceDetailsComponent;
  let fixture: ComponentFixture<ServiceDetailsComponent>;
  const dateRange = new BehaviorSubject({ startdateTime: '202612101030', enddateTime: '202612101100' });
  const routeParams: Record<string, string> = { cluster: 'cluster-a', namespace: 'default', service: 'api' };
  const api = {
    tableServiceDetails: jest.fn().mockReturnValue(of({})),
    tableServices: jest.fn().mockReturnValue(of([])),
    tableServiceEvents: jest.fn().mockReturnValue(of([])),
    tableServiceLogs: jest.fn().mockReturnValue(of(
      Array.from({ length: 23 }, (_, index) => ({ timestamp: `2026121010${String(index).padStart(2, '0')}`, message: `log ${index}` }))
    ))
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ServiceDetailsComponent],
      providers: [
        {
          provide: ActivatedRoute,
          useValue: { queryParamMap: of({ get: (key: string) => routeParams[key] ?? null }) }
        },
        { provide: Router, useValue: { navigate: jest.fn() } },
        { provide: DateService, useValue: { date$: dateRange.asObservable() } },
        { provide: K8sApiService, useValue: api }
      ]
    })
    .compileComponents();

    fixture = TestBed.createComponent(ServiceDetailsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('loads logs automatically and paginates the returned rows', () => {
    expect(api.tableServiceLogs).toHaveBeenCalledWith(
      'cluster-a', 'default', 'api',
      { st: '202612101030', et: '202612101100' },
      100
    );
    expect(component.logs).toHaveLength(23);
    expect(component.pagedLogs).toHaveLength(10);
    expect(component.logsStartIndex).toBe(1);
    expect(component.logsEndIndex).toBe(10);

    component.nextLogsPage();
    expect(component.logsPage).toBe(2);
    expect(component.pagedLogs).toHaveLength(10);
    expect(component.logsStartIndex).toBe(11);

    component.logsItemsPerPage = 5;
    component.onLogsItemsPerPageChange();
    expect(component.logsPage).toBe(1);
    expect(component.pagedLogs).toHaveLength(5);
  });
});
