import fs from '@ohos.file.fs';
import { DownloadFailureKind } from '../utils/DownloadFailure';
import { DownloadRecord, MediaItem } from '../model/Models';
import { MediaIdentity } from '../utils/MediaIdentity';
import { completedDownloads } from '../utils/DownloadAvailability';

// The UI root supplies the state publisher; background-only processes retain no UI state.
export class DownloadedMedia {
  private static publisher: ((ids: string[]) => void) | undefined = undefined;
  private static signature: string = '';
  private static ids: string[] = [];
  private static directory: string = '';
  private static measurements: Map<string, number> = new Map<string, number>();

  private static fileKey(record: DownloadRecord): string {
    return JSON.stringify([record.id, record.path, record.mediaSourceId, record.fileId]);
  }

  // A zero means the completed file was checked but unavailable. No UI owner means no observation.
  static measuredBytes(record: DownloadRecord, directory: string): number | undefined {
    if (!DownloadedMedia.publisher || !directory || directory !== DownloadedMedia.directory || record.state !== 'complete') {
      return undefined;
    }
    return DownloadedMedia.measurements.get(DownloadedMedia.fileKey(record)) ?? 0;
  }

  // Menus use the last observation. Opening a file still requires a fresh check by AppService.
  static playbackCandidate(record: DownloadRecord, item: MediaItem, directory: string): boolean {
    return record.state === 'complete' && record.item.Type === item.Type &&
      item.PlayAccess !== 'None' && record.item.PlayAccess !== 'None' &&
      MediaIdentity.same(record.id, item.Id) && MediaIdentity.same(record.item.Id, item.Id) &&
      DownloadedMedia.measuredBytes(record, directory) !== 0;
  }

  private static videoBytes(record: DownloadRecord): number {
    if (!fs.accessSync(record.path)) { return 0; }
    const stat = fs.statSync(record.path);
    return stat.isFile() && stat.size > 0 ? stat.size : 0;
  }

  static fileBytes(record: DownloadRecord, directory: string): number | undefined {
    if (!directory || !completedDownloads([record], directory).length) { return undefined; }
    try {
      const bytes = DownloadedMedia.videoBytes(record);
      return bytes > 0 && Number.isSafeInteger(bytes) ? bytes : undefined;
    } catch (_) { return undefined; }
  }

  static hasFile(record: DownloadRecord): boolean {
    try { return DownloadedMedia.videoBytes(record) > 0; }
    catch (_) { return false; }
  }

  // A terminal transfer can outlive its destination. Keep an inaccessible file distinct from an absent video.
  static confirmCompletion(record: DownloadRecord): void {
    try {
      if (DownloadedMedia.videoBytes(record) > 0) {
        if (record.state !== 'complete') { record.state = 'complete'; record.progress = 1; }
        return;
      }
      record.state = 'missing';
      record.failureKind = undefined;
    } catch (_) {
      record.state = 'failed';
      record.failureKind = DownloadFailureKind.Storage;
    }
    record.progress = 0;
    record.activity = undefined;
    record.failure = undefined;
  }

  static bind(publisher: (ids: string[]) => void): void {
    DownloadedMedia.publisher = publisher;
    DownloadedMedia.directory = '';
    DownloadedMedia.measurements.clear();
    DownloadedMedia.signature = '';
    DownloadedMedia.ids = [];
    DownloadedMedia.publish([]);
  }
  static unbind(publisher: (ids: string[]) => void): void {
    if (DownloadedMedia.publisher !== publisher) { return; }
    DownloadedMedia.publisher = undefined;
    DownloadedMedia.directory = '';
    DownloadedMedia.measurements.clear();
    DownloadedMedia.signature = '';
    DownloadedMedia.ids = [];
  }
  private static publish(ids: string[]): boolean {
    try { DownloadedMedia.publisher?.([...ids]); return true; }
    catch (e) {
      // A UI failure cannot change task/file persistence or roll back a download.
      DownloadedMedia.signature = '';
      DownloadedMedia.ids = [];
      try { DownloadedMedia.publisher?.([]); } catch (ignored) {}
      return false;
    }
  }
  static refresh(owner: string, directory: string, records: DownloadRecord[], force: boolean = false): boolean {
    if (!DownloadedMedia.publisher) { return false; }
    const candidates = owner && directory ? completedDownloads(records, directory) : [];
    const keys = candidates.map((record: DownloadRecord) => DownloadedMedia.fileKey(record));
    const signature = JSON.stringify([owner, directory, keys.slice().sort()]);
    // Progress and subtitle updates do not repeatedly stat every completed video.
    if (!force && signature === DownloadedMedia.signature) { return false; }
    const measurements = new Map<string, number>();
    const available = new Set<string>();
    let changed = candidates.length !== DownloadedMedia.measurements.size || directory !== DownloadedMedia.directory;
    candidates.forEach((record: DownloadRecord, index: number) => {
      let bytes = 0;
      try { bytes = DownloadedMedia.videoBytes(record); } catch (_) { /* Recheck on the next visit. */ }
      if (bytes > 0) { available.add(MediaIdentity.key(record.id)); }
      measurements.set(keys[index], bytes);
      if (DownloadedMedia.measurements.get(keys[index]) !== bytes) { changed = true; }
    });
    DownloadedMedia.measurements = measurements;
    DownloadedMedia.directory = directory;
    const ids = Array.from(available).sort();
    // An empty signature also represents an unconfirmed clear: retry even an empty ID list.
    if ((DownloadedMedia.signature === '' || JSON.stringify(ids) !== JSON.stringify(DownloadedMedia.ids)) && !DownloadedMedia.publish(ids)) { return changed; }
    DownloadedMedia.ids = ids;
    DownloadedMedia.signature = signature;
    return changed;
  }
}
