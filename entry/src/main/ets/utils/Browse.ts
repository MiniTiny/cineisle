import { MediaIdentity } from './MediaIdentity';
import { catalogMillis } from './CatalogTime';
import { CatalogPeople } from './CatalogPeople';
import { LibrarySnapshot, MediaItem, QueryParam } from '../model/Models';

export class BrowseRequestLimits {
  static readonly pageItems: number = 60;
  static readonly allItemsPageItems: number = 200;
}

export interface BrowseChoice { value: string; caption: string }
export const librarySortChoices: BrowseChoice[] = [
  { value: 'SortName', caption: 'sort_name' },
  { value: 'CommunityRating', caption: 'sort_rating' },
  { value: 'CriticRating', caption: 'sort_critic' },
  { value: 'DateCreated', caption: 'sort_added' },
  { value: 'DatePlayed', caption: 'sort_played' },
  { value: 'PremiereDate', caption: 'sort_premiere' },
];
export const searchTypeChoices: BrowseChoice[] = [
  { value: '', caption: 'search_type_all' },
  { value: 'Movie', caption: 'media_movie' },
  { value: 'Series', caption: 'media_series' },
  { value: 'Episode', caption: 'media_episode' },
];
export const librarySortFields: string[] = librarySortChoices.map((choice: BrowseChoice) => choice.value);
export const searchTypes: string[] = searchTypeChoices.map((choice: BrowseChoice) => choice.value);
// The online root can also contain non-library items. Only explicit collection types qualify.
export function supportedRootLibrary(library: MediaItem): boolean {
  return ['movies', 'tvshows', 'boxsets'].includes(library.CollectionType ?? '');
}

function libraryItemTypes(collectionType: string): string[] {
  if (collectionType === 'movies') { return ['Movie']; }
  if (collectionType === 'tvshows') { return ['Series']; }
  if (collectionType === 'boxsets') { return ['BoxSet']; }
  return ['Movie', 'Series'];
}

function searchItemTypes(type: string): string[] {
  const all = searchTypes.slice(1);
  return all.includes(type) ? [type] : all;
}

// The first two grid cells are the form and result summary. History is accounted for by the page.
// An append extends each group at its end, so only earlier groups can move the current cell.
export function searchAppendPosition(first: number, current: MediaItem[], appended: MediaItem[]): number {
  if (first < 2 || !appended.length) { return first; }
  let start = 2;
  let inserted = 0;
  for (const type of searchTypes.slice(1)) {
    const count = current.filter((item: MediaItem) => item.Type === type).length;
    if (count > 0) {
      start += 1 + count;
      if (first < start) { return first + inserted; }
    }
    const extra = appended.filter((item: MediaItem) => item.Type === type).length;
    if (extra > 0) { inserted += extra + (count > 0 ? 0 : 1); }
  }
  // Never chase the footer to the end of the newly loaded page.
  return first;
}

function readableSearchItem(item: MediaItem): boolean {
  return item.Type !== 'Episode' || MediaIdentity.hasEpisodeParents(item.Id, item.SeriesId, item.SeasonId);
}

export function searchPage(current: MediaItem[], page: MediaItem[], total: number, type: string = '',
  hidden: Set<string> = new Set<string>()): MediaItem[] {
  return checkedPage(current, page, total, searchItemTypes(type), hidden);
}

// Count consumed server positions independently of the cards still visible after a DELETE.
function checkedPage(current: MediaItem[], page: MediaItem[], total: number, types: string[], hidden: Set<string>): MediaItem[] {
  const values = current.concat(page);
  const ids = new Set<string>(hidden);
  const start = current.length + hidden.size;
  if (!Number.isSafeInteger(total) || total < start + page.length || (!page.length && total > start)) {
    throw new Error('api_response_invalid');
  }
  for (const item of values) {
    const key = MediaIdentity.key(item.Id);
    if (!item.Id || ids.has(key) || !types.includes(item.Type)) {
      throw new Error('api_response_invalid');
    }
    ids.add(key);
  }
  return values;
}

// One submitted query or library listing. Never subtract a deletion outside the loaded prefix.
export class BrowsePagination {
  private readonly libraryTypes: string[] | undefined;
  private removed: Set<string> = new Set<string>();
  private hidden: Set<string> = new Set<string>();
  // Unlinked episodes occupy server positions even when a confirmed deletion shifts later pages.
  private unlinked: Map<number, MediaItem> = new Map<number, MediaItem>();

  constructor(collectionType?: string) {
    this.libraryTypes = collectionType === undefined ? undefined : libraryItemTypes(collectionType);
  }

  private validate(current: MediaItem[], page: MediaItem[], total: number, type: string, hidden: Set<string>): MediaItem[] {
    if (this.libraryTypes) { return checkedPage(current, page, total, this.libraryTypes, hidden); }
    return searchPage(current, page, total, type, hidden);
  }

  prefixSize(visible: number): number { return visible + this.unlinked.size; }
  offset(loaded: number): number { return this.prefixSize(loaded) + this.hidden.size; }
  visibleTotal(total: number): number { return total - this.hidden.size - this.unlinked.size; }
  hasDeletedRows(): boolean { return this.hidden.size > 0; }

  // A manual offline switch can replace a partially loaded grid without starting a new query.
  // Preserve confirmed removal identities, but no server positions belong to the cache.
  discardServerPositions(): void {
    this.unlinked.clear();
    this.hidden.clear();
  }

  // Merge skipped positions with the latest cards, including any local edits made during the read.
  prefix(items: MediaItem[]): MediaItem[] {
    if (!this.unlinked.size) { return items; }
    const rows: MediaItem[] = [];
    const length = this.prefixSize(items.length);
    let next = 0;
    for (let index = 0; index < length; index++) {
      rows.push(this.unlinked.get(index) ?? items[next++]);
    }
    return rows;
  }

  private cards(rows: MediaItem[]): MediaItem[] {
    if (this.libraryTypes) { return rows; }
    this.unlinked.clear();
    return rows.filter((item: MediaItem, index: number) => {
      if (readableSearchItem(item)) { return true; }
      this.unlinked.set(index, item);
      return false;
    });
  }

  remove(items: MediaItem[], id: string): MediaItem[] {
    this.removed.add(MediaIdentity.key(id));
    if (this.unlinked.size) { return this.cards(this.visible(this.prefix(items))); }
    return this.visible(items);
  }

  visible(items: MediaItem[]): MediaItem[] {
    if (!this.removed.size) { return items; }
    return items.filter((item: MediaItem) => {
      const key = MediaIdentity.key(item.Id);
      if (!this.removed.has(key)) { return true; }
      this.hidden.add(key);
      return false;
    });
  }

  // Reuse only a stable listing. A changed page must not be grafted onto an older prefix.
  resumePage(previous: MediaItem[], previousTotal: number, start: number, page: MediaItem[], total: number,
    type: string): MediaItem[] | undefined {
    if (this.removed.size || previousTotal !== total ||
      page.length !== Math.min(BrowseRequestLimits.pageItems, total - start) || start + page.length > previous.length) {
      return undefined;
    }
    for (let index = 0; index < page.length; index++) {
      const before = previous[start + index];
      if (before.Type !== page[index].Type || !MediaIdentity.same(before.Id, page[index].Id) ||
        readableSearchItem(before) !== readableSearchItem(page[index])) { return undefined; }
    }
    const rows = previous.slice();
    rows.splice(start, page.length, ...page);
    return this.append([], rows, total, type, false);
  }

  // A live catalog may already have closed the holes in the loaded prefix.
  shifted(current: MediaItem[], visibleTotal: number, page: MediaItem[], total: number, type: string): boolean {
    if (!this.hidden.size || total !== this.prefixSize(visibleTotal)) { return false; }
    // The original offset can now be beyond the end. Only an empty tail is valid there.
    if (page.length || total >= this.offset(current.length)) {
      this.validate(this.prefix(current), page, total, type, this.hidden);
    }
    return true;
  }

  append(current: MediaItem[], page: MediaItem[], total: number, type: string, shifted: boolean): MediaItem[] {
    if (shifted && page.some((item: MediaItem) => this.hidden.has(MediaIdentity.key(item.Id)))) {
      throw new Error('api_response_invalid');
    }
    const hidden = shifted ? new Set<string>() : this.hidden;
    const values = this.validate(this.prefix(current), page, total, type, hidden);
    // A failed read or invalid page leaves the previous offset available for retry.
    this.hidden = hidden;
    return this.cards(this.visible(values));
  }
}

export function browseParams(mode: string, search: string, parentId: string, personId: string, sort: string = 'SortName', descending: boolean = false, collectionType: string = '', searchType: string = ''): QueryParam[] {
  const library = mode === 'library' || mode === 'offline-library';
  const types = library ? libraryItemTypes(collectionType) :
    mode === 'search' || mode === 'favorites' ? searchItemTypes(mode === 'search' ? searchType : '') : ['Movie', 'Series'];
  const params: QueryParam[] = [{ key: 'IncludeItemTypes', value: types.join(',') }];
  if (mode === 'search') {
    // Let Jellyfin rank the matches before it slices each page.
    params.push({ key: 'SearchTerm', value: search.trim() });
  } else {
    params.push({ key: 'SortBy', value: library && librarySortFields.includes(sort) ? sort : 'SortName' },
      { key: 'SortOrder', value: library && descending ? 'Descending' : 'Ascending' });
  }
  if (mode === 'favorites') { params.push({ key: 'Filters', value: 'IsFavorite' }); }
  if (parentId) { params.push({ key: 'ParentId', value: parentId }); }
  if (personId) { params.push({ key: 'PersonIds', value: personId }); }
  return params;
}

export function cachedItems(snapshot: LibrarySnapshot, mode: string, search: string, parentId: string, personId: string, sort: string = 'SortName', descending: boolean = false, searchType: string = '', collectionType: string = '',
  project?: (rows: MediaItem[]) => MediaItem[]): MediaItem[] {
  const people = personId && snapshot.personCache !== undefined ? new CatalogPeople(snapshot.personCache) : undefined;
  const members = people ? people.visibleItems(snapshot.items) : CatalogPeople.visibleSnapshotItems(snapshot);
  // An episode outside the visible type or library can still change the parent series.
  let items = (project ? project(members) : members).filter((item: MediaItem) =>
    item.Type === 'Movie' || item.Type === 'Series' || ((mode === 'search' || mode === 'favorites') && item.Type === 'Episode'));
  if (parentId) {
    const membership = (snapshot.memberships ?? []).find((entry) => MediaIdentity.same(entry.libraryId, parentId));
    if (!membership) { throw new Error('cache_library_unavailable'); }
    const ids = new Set(membership.itemIds);
    items = items.filter((item: MediaItem) => ids.has(item.Id));
    if (mode === 'library') {
      const types = libraryItemTypes(collectionType);
      items = items.filter((item: MediaItem) => types.includes(item.Type));
    }
  }
  if (personId) { items = items.filter((item: MediaItem) => people ? people.hasCredit(item, personId) : (item.People ?? []).some((person) => person.Id === personId)); }
  if (mode === 'favorites') { items = items.filter((item: MediaItem) => item.UserData?.IsFavorite === true); }
  if (mode === 'search') {
    const term = search.trim().toLocaleLowerCase();
    items = items.filter((item: MediaItem) => readableSearchItem(item) &&
      item.Name.toLocaleLowerCase().includes(term) && (!searchTypes.slice(1).includes(searchType) || item.Type === searchType));
    return sortCachedRows(items, 'Name', false);
  }
  if (mode === 'library' || mode === 'offline-library') {
    return sortCachedRows(items, librarySortFields.includes(sort) ? sort : 'SortName', descending);
  }
  return items.sort((a: MediaItem, b: MediaItem) => a.Name.localeCompare(b.Name) || a.Id.localeCompare(b.Id));
}

// CachedMediaBrowser orders names with SQLite NOCASE. Only ASCII A-Z fold.
function catalogNameCode(code: number): number {
  return code >= 0x41 && code <= 0x5A ? code + 0x20 : code;
}

function utf8SuffixLength(text: string, start: number): number {
  let bytes = 0;
  for (let i = start; i < text.length;) {
    const code = text.codePointAt(i)!;
    bytes += code <= 0x7F ? 1 : code <= 0x7FF ? 2 : code <= 0xFFFF ? 3 : 4;
    i += code > 0xFFFF ? 2 : 1;
  }
  return bytes;
}

function compareCatalogNames(left: string, right: string): number {
  if (left === right) { return 0; }
  // UTF-8 byte order follows code points, including characters outside the BMP.
  const common = Math.min(left.length, right.length);
  for (let i = 0; i < common;) {
    const a = catalogNameCode(left.codePointAt(i)!);
    const b = catalogNameCode(right.codePointAt(i)!);
    if (a !== b) { return a - b; }
    // At a shared NUL SQLite stops comparing content and breaks ties by byte length.
    if (a === 0) { return utf8SuffixLength(left, i + 1) - utf8SuffixLength(right, i + 1); }
    i += a > 0xFFFF ? 2 : 1;
  }
  return left.length - right.length;
}

function sortCachedRows(items: MediaItem[], field: string, descending: boolean): MediaItem[] {
  const direction = descending ? -1 : 1;
  const names = field === 'Name' || field === 'SortName';
  const title = (item: MediaItem): string => field === 'SortName' ? item.SortName ?? item.Name : item.Name;
  // Parse dates only for visible rows, once per sort. Missing values stay last in both directions.
  const values = new Map<MediaItem, number>();
  if (!names) {
    items.forEach((item: MediaItem) => {
      const value = sortValue(item, field);
      if (value !== undefined) { values.set(item, value); }
    });
  }
  // Room stores UUIDs as canonical text. Resolve ties once per ID without rewriting the cache.
  const keys = new Map<string, string>();
  const key = (id: string): string => {
    let value = keys.get(id);
    if (value === undefined) {
      value = MediaIdentity.key(id);
      keys.set(id, value);
    }
    return value;
  };
  return items.sort((a: MediaItem, b: MediaItem) => {
    if (names) {
      const order = compareCatalogNames(title(a), title(b));
      if (order !== 0) { return direction * order; }
    } else {
      const x = values.get(a), y = values.get(b);
      if (x !== y) {
        if (x === undefined) { return 1; }
        if (y === undefined) { return -1; }
        return direction * (x - y);
      }
    }
    // The primary direction never reverses the identity tie-break.
    const left = key(a.Id);
    const right = key(b.Id);
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

function sortValue(item: MediaItem, field: string): number | undefined {
  if (field === 'CommunityRating' || field === 'CriticRating') {
    const score = field === 'CommunityRating' ? item.CommunityRating : item.CriticRating;
    return Number.isFinite(score) ? score : undefined;
  }
  const value = field === 'DateCreated' ? item.DateCreated : field === 'DatePlayed' ? item.UserData?.LastPlayedDate : item.PremiereDate;
  return catalogMillis(value);
}
