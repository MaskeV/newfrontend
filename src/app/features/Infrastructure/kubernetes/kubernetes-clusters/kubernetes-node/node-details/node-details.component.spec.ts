import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { of } from 'rxjs';
import { ExportService } from '../../../../../../services/export.service';
import { K8sApiService } from '../../../../../../services/k8s-api.service';
import { NodeDetailsComponent } from './node-details.component';
import { getK8sChartTickIndexes, parseK8sTimeBucket } from '../../../../../../services/k8s-api.service';

describe('NodeDetailsComponent', () => {
  let component: NodeDetailsComponent;
  let fixture: ComponentFixture<NodeDetailsComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [NodeDetailsComponent],
      providers: [
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({})) } },
        { provide: Router, useValue: { navigate: jest.fn() } },
        { provide: ExportService, useValue: {} },
        { provide: K8sApiService, useValue: {} }
      ]
    })
    .compileComponents();

    fixture = TestBed.createComponent(NodeDetailsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('parses compact Kubernetes time buckets', () => {
    const date = parseK8sTimeBucket('202612071334');

    expect(date).not.toBeNull();
    expect(date?.getFullYear()).toBe(2026);
    expect(date?.getMonth()).toBe(11);
    expect(date?.getDate()).toBe(7);
    expect(date?.getHours()).toBe(13);
    expect(date?.getMinutes()).toBe(34);
  });

  it('rejects invalid time buckets instead of producing Invalid Date labels', () => {
    expect(parseK8sTimeBucket('202613321399')).toBeNull();
    expect(parseK8sTimeBucket('not-a-date')).toBeNull();
  });

  it('limits chart timeline labels to readable, evenly-spaced ticks', () => {
    expect(getK8sChartTickIndexes(11)).toEqual([0, 3, 5, 8, 10]);
    expect(getK8sChartTickIndexes(2)).toEqual([0, 1]);
  });
});
