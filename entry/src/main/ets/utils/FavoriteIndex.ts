import { MediaItem } from '../model/Models';
import { catalogTextOrder, catalogTrim, catalogCaseKey, catalogLowercase, catalogIgnoreCase } from './CatalogText';
import { MediaIdentity } from './MediaIdentity';

export interface FavoriteFilter { category: string; genre: string; query: string; unwatched: boolean; order: string }

interface FavoriteTitle {
  item: MediaItem;
  id: string;
  name: string;
}

function byTitle(a: FavoriteTitle, b: FavoriteTitle): number {
  return catalogTextOrder(a.name, b.name) || catalogTextOrder(a.id, b.id);
}

interface FavoriteEntry extends FavoriteTitle {
  search: string;
  genres: string[];
  played: boolean;
  continuing: boolean;
}

class FavoriteCategory {
  count: number = 0;
  private labels: Map<string, string> = new Map<string, string>();
  private ordered: string[] = [];

  addGenre(key: string, value: string): void {
    if (!this.labels.has(key)) { this.labels.set(key, value); }
  }
  prepare(): void {
    this.ordered = Array.from(this.labels.keys()).sort(catalogTextOrder).map((key: string) => this.labels.get(key)!);
    this.labels.clear();
  }
  genres(): string[] { return this.ordered.slice(); }
}

// A draft belongs to a single, unpublished snapshot. Keep first-seen labels and IDs across slices.
class FavoriteRows {
  readonly categories: Map<string, FavoriteCategory> = new Map<string, FavoriteCategory>();
  readonly names: FavoriteEntry[] = [];
  private seen: Set<string> = new Set<string>();
  private all: FavoriteCategory = new FavoriteCategory();

  constructor() { this.categories.set('', this.all); }

  append(items: MediaItem[], begin: number, end: number): void {
    for (let i = begin; i < end; i++) {
      const item = items[i];
      const id = MediaIdentity.key(item.Id);
      if (this.seen.has(id)) { continue; }
      this.seen.add(id);
      let category = this.categories.get(item.Type);
      if (!category) {
        category = new FavoriteCategory();
        this.categories.set(item.Type, category);
      }
      ++this.all.count;
      ++category.count;
      const genres: string[] = [];
      if (item.Type !== 'Episode') {
        for (const raw of item.Genres ?? []) {
          const label = catalogTrim(raw);
          if (!label) { continue; }
          const key = catalogLowercase(label);
          this.all.addGenre(key, label);
          category.addGenre(key, label);
          // Kotlin distinctBy(lowercase) and equals(ignoreCase) have different Unicode semantics.
          genres.push(catalogCaseKey(label));
        }
      }
      const title = item.Name;
      const search = [title, item.OriginalTitle ?? '', item.Type === 'Episode' ? item.SeriesName ?? '' : ''].join('\n');
      const played = item.UserData?.Played === true;
      this.names.push({ item, id, name: catalogLowercase(title), search: catalogLowercase(search), genres, played,
        continuing: !played && (item.UserData?.PlaybackPositionTicks ?? 0) > 0 });
    }
  }
}

// One page owns one immutable input snapshot. Replacing the list invalidates all derived data together.
export class FavoriteIndex {
  private categories: Map<string, FavoriteCategory>;
  private names: FavoriteEntry[];
  private continuing: FavoriteEntry[];
  readonly source: MediaItem[];

  // Android's initial cache query reads up to 200 favorites by name, before applying UI filters.
  static readonly previewItems: number = 200;

  static cachePreview(items: MediaItem[]): MediaItem[] {
    const limit = FavoriteIndex.previewItems;
    const titles: FavoriteTitle[] = [];
    const seen = new Set<string>();
    // The local catalog is not ordered. Merge one window at a time without indexing every genre and alias.
    for (const item of items) {
      const id = MediaIdentity.key(item.Id);
      if (seen.has(id)) { continue; }
      seen.add(id);
      titles.push({ item: item, id: id, name: catalogLowercase(item.Name) });
      if (titles.length === limit * 2) {
        titles.sort(byTitle);
        titles.splice(limit);
      }
    }
    return titles.sort(byTitle).slice(0, limit).map((title: FavoriteTitle) => title.item);
  }

  // Bound metadata normalization per turn. Small previews still commit synchronously.
  static readonly sliceItems: number = 200;

  static async prepare(items: MediaItem[], resume: () => Promise<boolean>): Promise<FavoriteIndex | undefined> {
    const rows = new FavoriteRows();
    for (let start = 0; start < items.length; start += FavoriteIndex.sliceItems) {
      rows.append(items, start, Math.min(items.length, start + FavoriteIndex.sliceItems));
      if (!await resume()) { return undefined; }
    }
    return new FavoriteIndex(items, rows);
  }

  constructor(items: MediaItem[], prepared?: FavoriteRows) {
    this.source = items;
    const rows = prepared ?? new FavoriteRows();
    if (!prepared) { rows.append(items, 0, items.length); }
    this.categories = rows.categories;
    this.names = rows.names;
    this.categories.forEach((category: FavoriteCategory) => category.prepare());
    this.names.sort(byTitle);
    // Stable partitions retain the name and identity order within each playback group.
    const started = this.names.filter((row: FavoriteEntry) => row.continuing);
    const unwatched = this.names.filter((row: FavoriteEntry) => !row.played && !row.continuing);
    this.continuing = started.concat(unwatched, this.names.filter((row: FavoriteEntry) => row.played));
  }

  count(category: string): number { return this.categories.get(category)?.count ?? 0; }
  genres(category: string, active: string = ''): string[] {
    const labels = this.categories.get(category)?.genres() ?? [];
    if (!active || labels.includes(active)) { return labels; }
    // Keep the active filter visible across snapshots without offering a second spelling of the same choice.
    const match = labels.findIndex((label: string) => catalogIgnoreCase(label, active));
    if (match < 0) { labels.push(active); }
    else { labels[match] = active; }
    return labels;
  }

  filter(filter: FavoriteFilter): MediaItem[] {
    const query = catalogLowercase(catalogTrim(filter.query));
    const genre = filter.genre ? catalogCaseKey(filter.genre) : '';
    const rows = filter.order === 'continue' ? this.continuing : this.names;
    const result: MediaItem[] = [];
    for (const row of rows) {
      if (filter.category && row.item.Type !== filter.category) { continue; }
      if (filter.unwatched && row.played) { continue; }
      if (filter.genre && !row.genres.includes(genre)) { continue; }
      if (query && !row.search.includes(query)) { continue; }
      result.push(row.item);
    }
    return filter.order === 'nameDesc' ? result.reverse() : result;
  }
}

export function favoriteGenres(items: MediaItem[], category: string): string[] {
  return new FavoriteIndex(items).genres(category);
}

export function filterFavorites(items: MediaItem[], filter: FavoriteFilter): MediaItem[] {
  return new FavoriteIndex(items).filter(filter);
}
