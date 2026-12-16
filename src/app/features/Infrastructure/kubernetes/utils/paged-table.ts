import { Observable, Subscription } from 'rxjs';
import type { K8sPaginatedResponse } from '../../../../services/k8s-api.service';

/** Loads one server page, or the full list while the user is searching (the API has no search). */
export class PagedTable {
  total = 0;
  loading = false;
  private sub?: Subscription;

  constructor(
    private filtering: () => boolean,
    private full: () => Observable<any[] | null>,
    private page: () => Observable<K8sPaginatedResponse<any> | null>,
    private set: (rows: any[]) => void
  ) {}

  /** Runs an export while the table holds every row, then restores the current page. */
  withAll(run: () => void): void {
    if (this.filtering()) return run();
    this.full().subscribe(rows => {
      if (!rows) return;
      this.set(rows);
      run();
      this.load();
    });
  }

  load(): void {
    this.sub?.unsubscribe();
    this.loading = true;
    this.sub = this.filtering()
      ? this.full().subscribe(rows => { this.loading = false; this.set(rows ?? []); })
      : this.page().subscribe(res => {
          this.loading = false;
          this.total = res?.totalRows ?? 0;
          this.set(res?.rows ?? []);
        });
  }
}