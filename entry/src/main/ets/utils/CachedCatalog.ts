import { LibrarySnapshot, MediaItem } from '../model/Models';
import { CatalogPeople } from './CatalogPeople';
import { applyPending, ExperienceState } from './Experience';
import { MediaIdentity } from './MediaIdentity';

export interface CatalogRecord {
  item: MediaItem;
  key: string;
  addedAt: number;
  playedAt: number;
}

// Synchronized catalog reads. Local files alone do not establish catalog membership.
export class CachedCatalog {
  private static readonly episodeWindow: number = 200;
  private static readonly seriesLimit: number = 20;

  static items(snapshot: LibrarySnapshot, state?: ExperienceState, people?: CatalogPeople): MediaItem[] {
    const catalog = people ?? (snapshot.personCache === undefined ? undefined : new CatalogPeople(snapshot.personCache));
    const visible = catalog ? catalog.visibleItems(snapshot.items) : snapshot.items;
    return state && (state.pending.length || state.positions.length) ?
      applyPending(visible, state.pending, state.positions) : visible;
  }

  private static millis(value?: string): number {
    if (!value) { return 0; }
    // The catalog stores Jellyfin's zone-less dates as UTC.
    const utc = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(value) ? value + 'Z' : value;
    const time = Date.parse(utc);
    return Number.isFinite(time) ? time : 0;
  }

  static identity(a: CatalogRecord, b: CatalogRecord): number {
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  }

  static byAdded(a: CatalogRecord, b: CatalogRecord): number {
    return b.addedAt - a.addedAt || CachedCatalog.identity(a, b);
  }

  static readable(item: MediaItem): boolean {
    return item.Type !== 'Episode' || (!!item.SeriesId && !!item.SeasonId);
  }

  static index(items: MediaItem[]): Map<string, CatalogRecord> {
    const index = new Map<string, CatalogRecord>();
    items.forEach((item: MediaItem) => {
      if (item.Type !== 'Movie' && item.Type !== 'Series' && item.Type !== 'Episode') { return; }
      const key = MediaIdentity.key(item.Id);
      if (!index.has(key)) {
        index.set(key, { item: item, key: key, addedAt: CachedCatalog.millis(item.DateCreated),
          playedAt: Math.max(0, CachedCatalog.millis(item.UserData?.LastPlayedDate)) });
      }
    });
    return index;
  }

  static seriesNextUp(items: MediaItem[], seriesId: string): MediaItem | undefined {
    if (!seriesId) { return undefined; }
    // Android filters by series in SQL, before the global 200-row window.
    const episodes = items.filter((item: MediaItem) => item.Type === 'Episode' && MediaIdentity.same(item.SeriesId, seriesId));
    return CachedCatalog.nextUp(Array.from(CachedCatalog.index(episodes).values()))[0];
  }

  static nextUp(records: CatalogRecord[]): MediaItem[] {
    // Limit before mapping and grouping. An in-progress episode establishes series order,
    // but only a zero-position episode can be the next card.
    const groups = new Map<string, MediaItem[]>();
    records.filter((row: CatalogRecord) => row.item.Type === 'Episode' && !row.item.UserData?.Played)
      .sort(CachedCatalog.byAdded).slice(0, CachedCatalog.episodeWindow).forEach((row: CatalogRecord) => {
        const item = row.item;
        if (!CachedCatalog.readable(item)) { return; }
        const series = MediaIdentity.key(item.SeriesId!);
        const episodes = groups.get(series) ?? [];
        episodes.push(item);
        groups.set(series, episodes);
      });
    const next: MediaItem[] = [];
    groups.forEach((episodes: MediaItem[]) => {
      if (next.length >= CachedCatalog.seriesLimit) { return; }
      const first = episodes.sort((a: MediaItem, b: MediaItem) =>
        (a.ParentIndexNumber ?? 0) - (b.ParentIndexNumber ?? 0) || (a.IndexNumber ?? 0) - (b.IndexNumber ?? 0))
        .find((item: MediaItem) => (item.UserData?.PlaybackPositionTicks ?? 0) === 0);
      if (first) { next.push(first); }
    });
    return next;
  }
}
