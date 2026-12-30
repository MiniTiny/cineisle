import fs from '@ohos.file.fs';
import { DownloadFailureKind } from '../utils/DownloadFailure';
import { DownloadRecord } from '../model/Models';
import { MediaIdentity } from '../utils/MediaIdentity';
import { completedDownloads } from '../utils/DownloadAvailability';

// The UI root supplies the state publisher; background-only processes retain no UI state.
export class DownloadedMedia {
  private static publisher: ((ids: string[]) => void) | undefined = undefined;
  private static signature: string = '';
  private static ids: string[] = [];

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
    DownloadedMedia.signature = '';
    DownloadedMedia.ids = [];
    DownloadedMedia.publish([]);
  }
  static unbind(publisher: (ids: string[]) => void): void {
    if (DownloadedMedia.publisher !== publisher) { return; }
    DownloadedMedia.publisher = undefined;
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
  static refresh(owner: string, directory: string, records: DownloadRecord[], force: boolean = false): void {
    if (!DownloadedMedia.publisher) { return; }
    const candidates = owner && directory ? completedDownloads(records, directory) : [];
    const signature = JSON.stringify([owner, directory, candidates.map((record: DownloadRecord) => JSON.stringify([record.id, record.path])).sort()]);
    // Progress and subtitle updates do not repeatedly stat every completed video.
    if (!force && signature === DownloadedMedia.signature) { return; }
    // Normalize only after validating each original record and its own file.
    const ids = Array.from(new Set(candidates.filter((record: DownloadRecord) =>
      DownloadedMedia.hasFile(record)).map((record: DownloadRecord) => MediaIdentity.key(record.id)))).sort();
    // An empty signature also represents an unconfirmed clear: retry even an empty ID list.
    if ((DownloadedMedia.signature === '' || JSON.stringify(ids) !== JSON.stringify(DownloadedMedia.ids)) && !DownloadedMedia.publish(ids)) { return; }
    DownloadedMedia.ids = ids;
    DownloadedMedia.signature = signature;
  }
}
