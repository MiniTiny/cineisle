import fs from '@ohos.file.fs';
import { DownloadRecord } from '../model/Models';
import { MediaIdentity } from '../utils/MediaIdentity';
import { completedDownloads } from '../utils/DownloadAvailability';

// The UI root supplies the state publisher; background-only processes retain no UI state.
export class DownloadedMedia {
  private static publisher: ((ids: string[]) => void) | undefined = undefined;
  private static signature: string = '';
  private static ids: string[] = [];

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
    const ids = Array.from(new Set(candidates.filter((record: DownloadRecord) => {
      try { return fs.statSync(record.path).isFile(); } catch (e) { return false; }
    }).map((record: DownloadRecord) => MediaIdentity.key(record.id)))).sort();
    // An empty signature also represents an unconfirmed clear: retry even an empty ID list.
    if ((DownloadedMedia.signature === '' || JSON.stringify(ids) !== JSON.stringify(DownloadedMedia.ids)) && !DownloadedMedia.publish(ids)) { return; }
    DownloadedMedia.ids = ids;
    DownloadedMedia.signature = signature;
  }
}
