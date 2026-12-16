import { DownloadRecord, MediaItem } from '../model/Models';

// The catalog owns newer order, progress and permissions. Completed downloads fill
// episode identities that have not been synchronized, without creating a catalog.
export function offlineEpisodes(items: MediaItem[], downloads: DownloadRecord[]): MediaItem[] {
  const episodes = new Map<string, MediaItem>();
  for (const item of items) {
    if (item.Type === 'Episode' && !episodes.has(item.Id)) { episodes.set(item.Id, item); }
  }
  for (const record of downloads) {
    if (record.state === 'complete' && record.item.Type === 'Episode' && record.id === record.item.Id && !episodes.has(record.id)) {
      episodes.set(record.id, record.item);
    }
  }
  return Array.from(episodes.values());
}
