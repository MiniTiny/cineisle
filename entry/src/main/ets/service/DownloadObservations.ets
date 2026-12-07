import { DownloadRecord } from '../model/Models';

// Queries may finish after a newer event or query. Weak keys do not retain old account records.
export class DownloadObservations {
  private static version: number = 0;
  private static reads: WeakMap<DownloadRecord, number> = new WeakMap();
  private static revisions: WeakMap<DownloadRecord, number> = new WeakMap();

  static begin(record: DownloadRecord): number {
    const version = ++DownloadObservations.version;
    DownloadObservations.reads.set(record, version);
    DownloadObservations.revisions.set(record, version);
    return version;
  }
  static current(record: DownloadRecord, version: number): boolean { return DownloadObservations.reads.get(record) === version; }
  static end(record: DownloadRecord, version: number): void {
    if (DownloadObservations.current(record, version)) { DownloadObservations.reads.delete(record); }
  }
  static revision(record: DownloadRecord): number { return DownloadObservations.revisions.get(record) ?? 0; }
  static invalidate(record: DownloadRecord): void {
    DownloadObservations.reads.delete(record);
    DownloadObservations.revisions.set(record, ++DownloadObservations.version);
  }
}
