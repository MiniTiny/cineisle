import { DownloadRecord, MediaItem } from '../model/Models';
import { MediaIdentity } from './MediaIdentity';

// The catalog owns newer order, progress and permissions. Completed downloads fill
// episode identities that have not been synchronized, without creating a catalog.
export function offlineEpisodes(items: MediaItem[], downloads: DownloadRecord[]): MediaItem[] {
  const episodes = new Map<string, MediaItem>();
  for (const item of items) {
    if (item.Type !== 'Episode') { continue; }
    const key = MediaIdentity.key(item.Id);
    const existing = episodes.get(key);
    // A legacy snapshot can contain both spellings. Never discard a playback denial.
    if (!existing || (item.PlayAccess === 'None' && existing.PlayAccess !== 'None')) {
      episodes.set(key, item);
    }
  }
  for (const record of downloads) {
    if (record.state !== 'complete' || record.item.Type !== 'Episode' || record.id !== record.item.Id) { continue; }
    const key = MediaIdentity.key(record.id);
    if (!episodes.has(key)) { episodes.set(key, record.item); }
  }
  return Array.from(episodes.values());
}
