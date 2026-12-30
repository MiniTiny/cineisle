import { DownloadRecord } from '../model/Models';
import { MediaIdentity } from './MediaIdentity';
import { safeItemId } from './Protocol';

// Existing downloads.json source-label format, independent of a platform notification title.
export class DownloadMetadataLimits {
  static readonly maxSourceNameCodeUnits: number = 256;
}

// Legacy records keep their original paths. New transfers own an opaque file stem, never a source URL.
export function downloadStem(record: DownloadRecord): string {
  return record.fileId ? 'download-' + record.fileId : safeItemId(record.id);
}
// Cleanup is optional metadata. A damaged entry must never invalidate the current downloads.
export function replacedDownloadStem(record: DownloadRecord, records: DownloadRecord[]): string | undefined {
  const files = record.replacedFiles;
  if (!files || !record.fileId || typeof files.accepted !== 'boolean' ||
    typeof files.extension !== 'string' || !/^[a-zA-Z0-9]+$/.test(files.extension) ||
    !Array.isArray(files.tracks) || !files.tracks.every((index: number) => Number.isSafeInteger(index) && index >= 0) ||
    new Set<number>(files.tracks).size !== files.tracks.length) { return undefined; }
  let stem: string;
  if (files.fileId !== undefined) {
    if (typeof files.fileId !== 'string' || !/^[a-f0-9]{32}$/.test(files.fileId)) { return undefined; }
    stem = 'download-' + files.fileId;
  } else {
    // Legacy stems are item IDs and share the account directory with indexes and locks.
    if (!/^(mp4|m4v|mkv|mov|webm|avi|ts|m2ts|mpg|mpeg|wmv|flv|3gp|ogv|media)$/i.test(files.extension)) { return undefined; }
    stem = safeItemId(record.id);
  }
  const key = stem.toLowerCase();
  return records.some((row: DownloadRecord) => downloadStem(row).toLowerCase() === key) ? undefined : stem;
}

export function downloadKey(record: DownloadRecord): string { return record.path; }
export function sameDownload(record: DownloadRecord, id: string, sourceId: string): boolean {
  return MediaIdentity.same(record.id, id) && (record.mediaSourceId ?? '') === sourceId;
}
export function downloadVersion(record: DownloadRecord): string {
  return record.sourceName || record.item.MediaSources?.find((source) => source.Id === record.mediaSourceId)?.Name || record.mediaSourceId || '';
}

export function canRetryDownload(record: DownloadRecord | undefined): boolean {
  return record?.state === 'failed' || record?.state === 'interrupted' || record?.state === 'missing';
}

export function canStopDownload(record: DownloadRecord | undefined): boolean {
  return record?.state === 'downloading' || record?.state === 'queued';
}

// Callbacks update records in place. Progress and the first legacy poll may arrive while a dialog is open.
export function downloadRemovalGuard(record: DownloadRecord): () => boolean {
  const id = record.id; const source = record.mediaSourceId; const path = record.path;
  const file = record.fileId; const agent = record.agentId; const task = record.taskId; const state = record.state;
  return (): boolean => record.id === id && record.mediaSourceId === source && record.path === path &&
    record.fileId === file && record.agentId === agent && (task === undefined || record.taskId === task) &&
    record.state === state;
}
