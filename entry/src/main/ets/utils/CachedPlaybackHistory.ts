import { MediaIdentity } from './MediaIdentity';
import { catalogMillis } from './CatalogTime';
import { MediaItem } from '../model/Models';

// Cache recency is independent from played state and resume position, as in cached_catalog.playedAt.
export class CachedPlaybackHistory {
  static validViewedAt(value: number): boolean {
    return Number.isSafeInteger(value) && value >= 0 && Number.isFinite(new Date(value).getTime());
  }

  static latestDate(current?: string, previous?: string): string | undefined {
    const left = catalogMillis(current) ?? 0;
    const right = catalogMillis(previous) ?? 0;
    if (Math.max(left, right) < 0) { return new Date(0).toISOString(); }
    return right > left ? previous : current;
  }

  static retain(items: MediaItem[], previous: MediaItem[]): MediaItem[] {
    const dates = new Map<string, string | undefined>();
    previous.forEach((item: MediaItem) => {
      const key = MediaIdentity.key(item.Id);
      dates.set(key, CachedPlaybackHistory.latestDate(dates.get(key), item.UserData?.LastPlayedDate));
    });
    return items.map((item: MediaItem): MediaItem => {
      const date = CachedPlaybackHistory.latestDate(item.UserData?.LastPlayedDate, dates.get(MediaIdentity.key(item.Id)));
      if (date === item.UserData?.LastPlayedDate) { return item; }
      return { ...item, UserData: { ...item.UserData, LastPlayedDate: date } };
    });
  }
}
