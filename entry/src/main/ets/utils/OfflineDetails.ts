import { DownloadRecord, MediaItem } from '../model/Models';
import { validDownloadParents } from './Cache';
import { offlineEpisodes } from './OfflineEpisodes';

// Downloads supplement local detail navigation; they never replace the catalogue or create parent metadata.
export function offlineDetailItems(items: MediaItem[], downloads: DownloadRecord[]): MediaItem[] {
  const result = new Map<string, MediaItem>();
  for (const item of items) {
    if (!result.has(item.Id)) { result.set(item.Id, item); }
  }
  for (const episode of offlineEpisodes(items, downloads)) {
    if (!result.has(episode.Id)) { result.set(episode.Id, episode); }
  }
  for (const record of downloads) {
    if (record.state !== 'complete' || record.id !== record.item.Id || !record.parents ||
      !validDownloadParents(record.item, record.parents)) { continue; }
    for (const parent of [record.parents.series, record.parents.season]) {
      if (!result.has(parent.Id)) { result.set(parent.Id, parent); }
    }
  }
  return Array.from(result.values());
}
