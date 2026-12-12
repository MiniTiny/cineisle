import { HomeSection, LibraryMembership, LibrarySnapshot, MediaItem } from '../model/Models';
import { CatalogPeople } from './CatalogPeople';
import { applyPending, ExperienceState } from './Experience';
import { MediaIdentity } from './MediaIdentity';

interface HomeRecord {
  item: MediaItem;
  key: string;
  addedAt: number;
  playedAt: number;
}

// Cache queries are local catalog reads. Their limits differ from the online feed requests.
export class CachedHome {
  private static readonly resumeLimit: number = 30;
  private static readonly episodeWindow: number = 200;
  private static readonly seriesLimit: number = 20;
  private static readonly latestLimit: number = 20;

  private static millis(value?: string): number {
    if (!value) { return 0; }
    // The catalog stores Jellyfin's zone-less dates as UTC.
    const utc = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(value) ? value + 'Z' : value;
    const time = Date.parse(utc);
    return Number.isFinite(time) ? time : 0;
  }

  private static identity(a: HomeRecord, b: HomeRecord): number {
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  }

  private static byAdded(a: HomeRecord, b: HomeRecord): number {
    return b.addedAt - a.addedAt || CachedHome.identity(a, b);
  }

  private static readable(item: MediaItem): boolean {
    return item.Type !== 'Episode' || (!!item.SeriesId && !!item.SeasonId);
  }

  private static resume(records: HomeRecord[]): MediaItem[] {
    return records.filter((row: HomeRecord) => (row.item.Type === 'Movie' || row.item.Type === 'Episode') &&
      (row.item.UserData?.PlaybackPositionTicks ?? 0) > 0)
      .sort((a: HomeRecord, b: HomeRecord) => b.playedAt - a.playedAt || CachedHome.identity(a, b))
      .slice(0, CachedHome.resumeLimit).map((row: HomeRecord) => row.item).filter(CachedHome.readable);
  }

  private static nextUp(records: HomeRecord[]): MediaItem[] {
    // Limit before mapping and grouping. An in-progress episode establishes series order,
    // but only a zero-position episode can be the next card.
    const groups = new Map<string, MediaItem[]>();
    records.filter((row: HomeRecord) => row.item.Type === 'Episode' && !row.item.UserData?.Played)
      .sort(CachedHome.byAdded).slice(0, CachedHome.episodeWindow).forEach((row: HomeRecord) => {
        const item = row.item;
        if (!CachedHome.readable(item)) { return; }
        const series = MediaIdentity.key(item.SeriesId!);
        const episodes = groups.get(series) ?? [];
        episodes.push(item);
        groups.set(series, episodes);
      });
    const next: MediaItem[] = [];
    groups.forEach((episodes: MediaItem[]) => {
      if (next.length >= CachedHome.seriesLimit) { return; }
      const first = episodes.sort((a: MediaItem, b: MediaItem) =>
        (a.ParentIndexNumber ?? 0) - (b.ParentIndexNumber ?? 0) || (a.IndexNumber ?? 0) - (b.IndexNumber ?? 0))
        .find((item: MediaItem) => (item.UserData?.PlaybackPositionTicks ?? 0) === 0);
      if (first) { next.push(first); }
    });
    return next;
  }

  static sections(snapshot: LibrarySnapshot, libraries: MediaItem[], state?: ExperienceState): HomeSection[] {
    if (!snapshot.syncedAt) { return []; }
    const visible = snapshot.personCache === undefined ? snapshot.items :
      new CatalogPeople(snapshot.personCache).visibleItems(snapshot.items);
    const items = state && (state.pending.length || state.positions.length) ?
      applyPending(visible, state.pending, state.positions) : visible;
    const index = new Map<string, HomeRecord>();
    items.forEach((item: MediaItem) => {
      if (item.Type !== 'Movie' && item.Type !== 'Series' && item.Type !== 'Episode') { return; }
      const key = MediaIdentity.key(item.Id);
      if (!index.has(key)) {
        index.set(key, { item: item, key: key, addedAt: CachedHome.millis(item.DateCreated),
          playedAt: Math.max(0, CachedHome.millis(item.UserData?.LastPlayedDate)) });
      }
    });
    const records = Array.from(index.values());
    const sections: HomeSection[] = [];
    const resume = CachedHome.resume(records);
    const next = CachedHome.nextUp(records);
    if (resume.length) { sections.push({ id: 'resume', kind: 'resume', name: '', libraryId: '', items: resume }); }
    if (next.length) { sections.push({ id: 'nextup', kind: 'nextup', name: '', libraryId: '', items: next }); }
    if (!snapshot.libraries.length) {
      // Pre-index snapshots have no reliable library ownership. Preserve their flat browsing entry.
      const flat = records.filter((row: HomeRecord) => row.item.Type !== 'Episode').map((row: HomeRecord) => row.item)
        .sort((a: MediaItem, b: MediaItem) => a.Name.localeCompare(b.Name) || a.Id.localeCompare(b.Id));
      if (flat.length) { sections.push({ id: 'cached', kind: 'cached', name: '', libraryId: '', items: flat }); }
      return sections;
    }
    const memberships = new Map<string, string[]>();
    snapshot.memberships.forEach((entry: LibraryMembership) => memberships.set(MediaIdentity.key(entry.libraryId), entry.itemIds));
    libraries.forEach((library: MediaItem) => {
      const ids = memberships.get(MediaIdentity.key(library.Id));
      if (!ids) { return; }
      const unique = new Set<string>();
      const works: HomeRecord[] = [];
      ids.forEach((id: string) => {
        const row = index.get(MediaIdentity.key(id));
        if (!row || row.item.Type === 'Episode' || unique.has(row.key)) { return; }
        unique.add(row.key);
        works.push(row);
      });
      if (!works.length) { return; }
      const latest = works.sort(CachedHome.byAdded).slice(0, CachedHome.latestLimit).map((row: HomeRecord) => row.item);
      const dated = snapshot.personCache?.catalogComplete === true || works.some((row: HomeRecord) => row.addedAt !== 0);
      sections.push({ id: 'library-' + library.Id, kind: dated ? 'latest' : 'cached', name: library.Name,
        libraryId: library.Id, collectionType: library.CollectionType, items: latest });
    });
    return sections;
  }
}
