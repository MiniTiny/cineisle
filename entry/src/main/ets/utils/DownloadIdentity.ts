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
