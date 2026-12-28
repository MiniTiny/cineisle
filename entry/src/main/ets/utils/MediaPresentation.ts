import { MediaItem } from '../model/Models';
export interface PosterTarget { id: string; tag: string; backdrop: boolean }

// Older shelf snapshots may omit access. Playback preparation still checks the current source.
export function canQuickPlay(item: MediaItem): boolean {
  return item.PlayAccess !== 'None';
}

export function posterTarget(item: MediaItem, wide: boolean = false): PosterTarget {
  const seriesPoster = !wide && !!item.SeriesId && (item.Type === 'Episode' || (item.Type === 'Season' && !item.ImageTags?.Primary));
  return { id: seriesPoster ? item.SeriesId! : item.Id, tag: seriesPoster ? '' :
    (wide && item.Type === 'Movie' ? item.BackdropImageTags?.[0] ?? '' : item.ImageTags?.Primary ?? ''), backdrop: wide && item.Type === 'Movie' };
}

export function playbackPercent(item: MediaItem): number {
  const duration = item.RunTimeTicks ?? 0, position = item.UserData?.PlaybackPositionTicks ?? 0;
  return Number.isFinite(duration) && duration > 0 && Number.isFinite(position) ? Math.max(0, Math.min(100, position / duration * 100)) : 0;
}

export function unplayedCount(item: MediaItem): number {
  const count = item.UserData?.UnplayedItemCount;
  return (item.Type === 'Series' || item.Type === 'Season') && Number.isSafeInteger(count) && (count ?? 0) > 0 ? count! : 0;
}

// Numbered episode names are presentation only; ordering and media identity
// continue to use the existing series, season, starting index and item ID.
export function episodeTitle(item: MediaItem, format: (key: string, ...args: Array<string | number>) => string): string {
  const season = item.ParentIndexNumber, start = item.IndexNumber, end = item.IndexNumberEnd;
  if (item.Type !== 'Episode' || !Number.isSafeInteger(season) || (season ?? -1) < 0 ||
    !Number.isSafeInteger(start) || (start ?? -1) < 0) { return item.Name; }
  if (Number.isSafeInteger(end) && (end ?? -1) >= 0) {
    return format('episode_range_label', season!, start!, end!, item.Name);
  }
  return format('episode_label', season!, start!, item.Name);
}
