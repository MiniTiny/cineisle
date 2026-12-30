import { MediaIdentity } from './MediaIdentity';
import { catalogMillis } from './CatalogTime';
import { CatalogPeople } from './CatalogPeople';
import { catalogTextOrder, catalogTrim, catalogCaseKey, catalogLowercase, inRanges } from './CatalogText';
import { ActorThemeData } from './ActorThemeData';
import { MainTab, persistedTabs } from './Navigation';
import { SearchHistoryRules } from './SearchHistory';
import { favoriteCategories, favoriteOrders, FavoriteChoice, defaultFavoriteCategory, defaultFavoriteOrder } from './FavoriteOptions';
import { librarySortFields } from './Browse';
import { actorOrders, ActorOrderChoice, defaultActorOrder } from './ActorOrder';
import { DiscoveryRules } from './DiscoveryRules';
import { ActorProfileRules } from './ActorProfileRules';
import { CatalogPersonState, MediaItem, Person, UserData } from '../model/Models';
import { PlayerOptions, validPlayerOptions } from './PlayerOptions';
export { connectionFailure, authorizationFailure } from './Failures';
export { FavoriteFilter, favoriteGenres, filterFavorites } from './FavoriteIndex';
import { SyncRetryPolicy } from './SyncPolicy';
import { CatalogEditTracking } from './CatalogEdits';
import { CachedPlaybackHistory } from './CachedPlaybackHistory';

export interface PendingEdit { id: string; field: string; value: boolean; revision: number; item?: MediaItem; localOnly?: boolean }
export interface PlaybackPoint { id: string; ticks: number; revision: number }
export interface PendingPosition extends PlaybackPoint {
  item: MediaItem;
  viewedAt?: number;
  checkpointOnly?: boolean;
  liveDownload?: boolean;
  reportedProgress?: PlaybackPoint;
}

// While the session is alive a failed Progress must not become a synthetic Stopped.
export enum ProgressRecovery { Retry = 'retry', Blocked = 'blocked' }
export interface OnlineCheckpoint extends PlaybackPoint { recovery?: ProgressRecovery }

export function onlinePositions(state: ExperienceState): OnlineCheckpoint[] {
  if (!Array.isArray(state.onlineProgress)) { return []; }
  return state.onlineProgress.filter((p: PlaybackPoint) => !!p && typeof p.id === 'string' && p.id.trim().length > 0 &&
    Number.isSafeInteger(p.ticks) && p.ticks >= 0 && Number.isSafeInteger(p.revision) && p.revision > 0);
}

function playbackTicks(positions: PlaybackPoint[]): Map<string, number> {
  const ticks = new Map<string, number>();
  positions.forEach((p: PlaybackPoint) => ticks.set(MediaIdentity.key(p.id), p.ticks));
  return ticks;
}

export function applyPlaybackPositions(items: MediaItem[], positions: PlaybackPoint[]): void {
  if (!positions.length) { return; }
  const ticks = playbackTicks(positions);
  items.forEach((item: MediaItem) => {
    const value = ticks.get(MediaIdentity.key(item.Id));
    if (value !== undefined) {
      item.UserData = item.UserData ?? {};
      item.UserData.PlaybackPositionTicks = value;
    }
  });
}

export interface Follow { id: string; acknowledged: string[] }
export class ExperienceState {
  // Optional task-scoped journal. Its corruption must not discard the independent user-edit outbox.
  catalogTracking?: CatalogEditTracking;
  onlineProgress?: OnlineCheckpoint[];
  // A retained download or outbox entry can outlive the server movie it describes.
  deletedSeedIds?: string[];
  playerUi?: PlayerOptions;
  syncAttempts?: number;
  syncNextAt?: number;
  syncBlocked?: boolean;
  downloadMobile?: boolean = false;
  downloadRoaming?: boolean = false;
  librarySort?: string = 'SortName';
  libraryDescending?: boolean = false;
  autoNextMode?: string = 'server';
  serverAutoNext?: boolean;
  version: number = 1;
  searches: string[] = [];
  tab: number = MainTab.Home;
  offline: boolean = false;
  actorOrder: string = defaultActorOrder;
  showTags: boolean = true;
  followedOnly: boolean = false;
  follows: Follow[] = [];
  pending: PendingEdit[] = [];
  positions: PendingPosition[] = [];
  sourcePreference: string = '';
  rememberDownloadSource: boolean = true;
  favoriteCategory: string = defaultFavoriteCategory;
  favoriteGenre: string = '';
  favoriteQuery: string = '';
  favoriteUnwatched: boolean = false;
  favoriteOrder: string = defaultFavoriteOrder;
}
// A malformed auxiliary list must never invalidate the independent edit and playback journals.
export function deletedSeedKeys(state: ExperienceState): Set<string> {
  const keys = new Set<string>();
  if (Array.isArray(state.deletedSeedIds)) {
    for (const id of state.deletedSeedIds) {
      if (typeof id === 'string' && id.trim()) { keys.add(MediaIdentity.key(id)); }
    }
  }
  return keys;
}

export interface ActorTag { key: string; title: string; theme: boolean; works: MediaItem[] }
export interface ActorProfile {
  person: Person; works: MediaItem[]; watched: number; unplayed: number; favorite: number;
  playCount: number; lastViewed: number; tags: ActorTag[]; followed: boolean; newCount: number;
}
export interface Discovery { item: MediaItem; actors: string[]; genres: string[]; score: number }

const aliases: Map<string, string> = new Map([
  ['crime', 'crime'], ['犯罪', 'crime'], ['mystery', 'mystery'], ['悬疑', 'mystery'],
  ['thriller', 'thriller'], ['惊悚', 'thriller'], ['comedy', 'comedy'], ['喜剧', 'comedy'],
  ['action', 'action'], ['动作', 'action'], ['romance', 'romance'], ['爱情', 'romance'],
  ['science fiction', 'scifi'], ['sci-fi', 'scifi'], ['科幻', 'scifi'], ['fantasy', 'fantasy'], ['奇幻', 'fantasy'],
  ['family', 'family'], ['家庭', 'family'], ['horror', 'horror'], ['恐怖', 'horror']
]);
function genreAlias(key: string): string { return aliases.get(key) ?? key; }
export function genreKey(value: string): string { return genreAlias(value.trim().toLowerCase()); }
interface ThemeRule { key: string; chinese: RegExp; english: RegExp }
const themes: ThemeRule[] = [
  // Android folds both ST ligatures in "investigation". Its dot excludes all seven line terminators.
  { key: 'investigation', chinese: /侦探|探案|刑侦|破案/, english: /detective|inve(?:st|[\uFB05\uFB06])igation/giu },
  { key: 'revenge', chinese: /复仇|报仇/, english: /revenge/giu },
  { key: 'time_travel', chinese: /时间旅行|时空穿越/, english: /time travel/giu },
  { key: 'growth', chinese: /成长|青春/, english: /coming[^\n\r\v\f\u0085\u2028\u2029]of[^\n\r\v\f\u0085\u2028\u2029]age/giu }
];

// Android skips extending and format characters when looking back, but never breaks immediately before one.
function startsThemeWord(text: string, index: number): boolean {
  while (index > 0) {
    index--;
    if (index > 0 && text.codePointAt(index - 1)! > 0xFFFF) { index--; }
    const code = text.codePointAt(index)!;
    if (!inRanges(code, ActorThemeData.ignoredRanges)) {
      return !inRanges(code, ActorThemeData.wordRanges);
    }
  }
  return true;
}

function endsThemeWord(text: string, index: number): boolean {
  if (index === text.length) { return true; }
  const code = text.codePointAt(index)!;
  return !inRanges(code, ActorThemeData.ignoredRanges) && !inRanges(code, ActorThemeData.wordRanges);
}

function matchesTheme(text: string, rule: ThemeRule): boolean {
  if (rule.chinese.test(text)) { return true; }
  const pattern = rule.english;
  pattern.lastIndex = 0;
  let match = pattern.exec(text);
  while (match !== null) {
    if (startsThemeWord(text, match.index) && endsThemeWord(text, pattern.lastIndex)) {
      pattern.lastIndex = 0;
      return true;
    }
    match = pattern.exec(text);
  }
  return false;
}

export function uniqueWorks(items: MediaItem[]): MediaItem[] {
  const seen = new Set<string>();
  return items.filter((item: MediaItem) => { if (seen.has(MediaIdentity.key(item.Id))) { return false; } seen.add(MediaIdentity.key(item.Id)); return true; });
}
// A legacy outbox can contain multiple UUID spellings for one work. Keep the raw
// entries for acknowledgement and choose the same newest values for display and replay.
export class PendingWork {
  readonly edits: PendingEdit[] = [];
  readonly positions: PendingPosition[] = [];
  played?: PendingEdit;
  favorite?: PendingEdit;
  position?: PendingPosition;
  constructor(readonly id: string) {}

  // A confirmed Progress keeps the local checkpoint available until the player stops or the owner reloads.
  static reported(position: PendingPosition): boolean {
    const report = position.reportedProgress;
    return position.liveDownload === true && position.viewedAt === undefined && !!report &&
      report.id === position.id && report.revision === position.revision && report.ticks === position.ticks;
  }

  // Android's sync summary counts user data rows keyed by user and item. The store already scopes the account.
  static countItems(state: ExperienceState): number {
    const ids = new Set<string>();
    for (const edit of state.pending) {
      if (edit.localOnly !== true) { ids.add(MediaIdentity.key(edit.id)); }
    }
    for (const position of state.positions) {
      if (!PendingWork.reported(position)) { ids.add(MediaIdentity.key(position.id)); }
    }
    return ids.size;
  }

  static playingOnline(state: ExperienceState, id: string): boolean {
    return onlinePositions(state).some((point: PlaybackPoint) => MediaIdentity.same(point.id, id));
  }

  // Both marking an item unplayed and sending Stopped can reset a newer stream's position.
  private blockedByPlayback(online: boolean): boolean {
    return this.position?.liveDownload === true || (online && (!!this.position || !!this.played));
  }

  static replayReady(state: ExperienceState): boolean {
    const online = new Set<string>(onlinePositions(state).map((point: PlaybackPoint) => MediaIdentity.key(point.id)));
    if (!online.size && !state.positions.some((p: PendingPosition) => p.liveDownload === true)) {
      return state.pending.length > 0 || state.positions.length > 0;
    }
    const groups = PendingWork.group(state.pending, state.positions);
    return Array.from(groups.values()).some((work: PendingWork) => !work.blockedByPlayback(online.has(MediaIdentity.key(work.id))));
  }

  static group(edits: PendingEdit[], positions: PendingPosition[]): Map<string, PendingWork> {
    const groups = new Map<string, PendingWork>();
    const group = (id: string): PendingWork => {
      const key = MediaIdentity.key(id);
      let item = groups.get(key);
      if (!item) { item = new PendingWork(id); groups.set(key, item); }
      return item;
    };
    positions.forEach((position: PendingPosition) => {
      const work = group(position.id);
      work.positions.push(position);
      if (!work.position || work.position.revision <= position.revision) { work.position = position; }
    });
    edits.forEach((edit: PendingEdit) => {
      const work = group(edit.id);
      work.edits.push(edit);
      if (edit.field === 'played') {
        if (!work.played || work.played.revision <= edit.revision) { work.played = edit; }
      } else if (!work.favorite || work.favorite.revision <= edit.revision) { work.favorite = edit; }
    });
    return groups;
  }

  static read(state: ExperienceState, id: string): PendingWork | undefined {
    const edits = state.pending.filter((edit: PendingEdit) => MediaIdentity.same(edit.id, id));
    const positions = state.positions.filter((p: PendingPosition) => MediaIdentity.same(p.id, id));
    return PendingWork.group(edits, positions).get(MediaIdentity.key(id));
  }

  static samePosition(position: PendingPosition, expected: PendingPosition): boolean {
    return position.id === expected.id && position.revision === expected.revision && position.ticks === expected.ticks &&
      position.liveDownload === expected.liveDownload && PendingWork.reported(position) === PendingWork.reported(expected) &&
      position.viewedAt === expected.viewedAt && position.item.Type === expected.item.Type &&
      position.item.SeriesId === expected.item.SeriesId && position.item.UserData?.LastPlayedDate === expected.item.UserData?.LastPlayedDate;
  }

  heldForPlayback(state: ExperienceState): boolean {
    return this.blockedByPlayback(PendingWork.playingOnline(state, this.id));
  }

  matches(state: ExperienceState): boolean {
    if (this.heldForPlayback(state)) { return false; }
    const current = PendingWork.read(state, this.id);
    if (!current || current.edits.length !== this.edits.length || current.positions.length !== this.positions.length) { return false; }
    return current.edits.every((edit: PendingEdit, index: number) => {
      const expected = this.edits[index];
      return edit.id === expected.id && edit.field === expected.field && edit.revision === expected.revision &&
        edit.value === expected.value && edit.localOnly === expected.localOnly;
    }) && current.positions.every((position: PendingPosition, index: number) => {
      return PendingWork.samePosition(position, this.positions[index]);
    });
  }
}

export function applyPending(items: MediaItem[], pending: PendingEdit[], positions: PendingPosition[] = [],
  live: PlaybackPoint[] = []): MediaItem[] {
  if (!pending.length && !positions.length && !live.length) { return items.slice(); }
  const checkpoints = live.length ? playbackTicks(live) : undefined;
  const groups = PendingWork.group(pending, positions);
  const viewed = new Map<string, number>(), seriesViewed = new Map<string, number>();
  positions.forEach((position: PendingPosition) => {
    if (position.viewedAt === undefined || !CachedPlaybackHistory.validViewedAt(position.viewedAt)) { return; }
    const key = MediaIdentity.key(position.id);
    viewed.set(key, Math.max(viewed.get(key) ?? 0, position.viewedAt));
    if (position.item.Type === 'Episode' && position.item.SeriesId) {
      const parent = MediaIdentity.key(position.item.SeriesId);
      seriesViewed.set(parent, Math.max(seriesViewed.get(parent) ?? 0, position.viewedAt));
    }
  });
  const changedCounts = new Set<string>(), playedSeries = new Set<string>();
  const unresolved = new Set<string>();
  const invalidateParents = (key: string, edited: MediaItem): void => {
    if (edited.SeriesId) { changedCounts.add(MediaIdentity.key(edited.SeriesId)); }
    if (edited.SeasonId) { changedCounts.add(MediaIdentity.key(edited.SeasonId)); }
    if (edited.Type === 'Series') { playedSeries.add(key); }
  };
  for (const edit of pending) {
    if (edit.field !== 'played') { continue; }
    const key = MediaIdentity.key(edit.id);
    changedCounts.add(key);
    if (edit.item) { invalidateParents(key, edit.item); }
    else { unresolved.add(key); }
  }
  // Older edits lack a media snapshot. Match the first catalog row for each ID, as a single lookup would.
  for (const item of items) {
    if (unresolved.size === 0) { break; }
    const key = MediaIdentity.key(item.Id);
    if (unresolved.delete(key)) { invalidateParents(key, item); }
  }
  return items.map((item: MediaItem) => {
    const key = MediaIdentity.key(item.Id), work = groups.get(key), position = work?.position;
    // A partial cache cannot recompute a server aggregate after a played edit.
    const countUnknown = item.UserData?.UnplayedItemCount != undefined &&
      (item.Type === 'Series' || item.Type === 'Season') &&
      (changedCounts.has(key) || (item.Type === 'Season' && playedSeries.has(MediaIdentity.key(item.SeriesId ?? ''))));
    const viewedAt = Math.max(viewed.get(key) ?? -1, item.Type === 'Series' ? seriesViewed.get(key) ?? -1 : -1);
    const checkpoint = checkpoints?.get(key);
    if (!work && !countUnknown && viewedAt < 0 && checkpoint === undefined) { return item; }
    const copy = JSON.parse(JSON.stringify(item)) as MediaItem; copy.UserData = copy.UserData ?? {};
    if (countUnknown) { copy.UserData.UnplayedItemCount = undefined; }
    if (position) {
      copy.UserData.PlaybackPositionTicks = position.ticks;
      copy.UserData.LastPlayedDate = CachedPlaybackHistory.latestDate(copy.UserData.LastPlayedDate, position.item.UserData?.LastPlayedDate);
    }
    if (viewedAt >= 0) {
      copy.UserData.LastPlayedDate = CachedPlaybackHistory.latestDate(copy.UserData.LastPlayedDate, new Date(viewedAt).toISOString());
    }
    // Live progress overrides the queued stop position without replacing its viewing history.
    if (checkpoint !== undefined) { copy.UserData.PlaybackPositionTicks = checkpoint; }
    if (work?.favorite) { copy.UserData.IsFavorite = work.favorite.value; }
    if (work?.played) { copy.UserData.Played = work.played.value; }
    return copy;
  });
}

// Compare only account data used by projectAccountItems and actorProfiles. Never serialize full media seeds.
// The page compares inputs only after a successful local write.
export function actorProfileInputs(state?: ExperienceState): string {
  if (!state) { return ''; }
  const edits = (state.pending ?? []).map((edit: PendingEdit) =>
    [edit.id, edit.field, edit.value, edit.revision, edit.item?.Type, edit.item?.SeriesId, edit.item?.SeasonId]);
  const positions = (state.positions ?? []).map((position: PendingPosition) =>
    [position.id, position.revision, position.ticks, position.viewedAt, position.item.Type,
      position.item.SeriesId, position.item.UserData?.LastPlayedDate]);
  return JSON.stringify([state.follows, edits, positions, onlinePositions(state)]);
}

// Read the account's current view without consuming the journal or changing shared metadata.
export function projectAccountItems(items: MediaItem[], state?: ExperienceState): MediaItem[] {
  if (!state) { return items; }
  const live = onlinePositions(state);
  const pending = state.pending ?? [];
  const positions = state.positions ?? [];
  return pending.length || positions.length || live.length ? applyPending(items, pending, positions, live) : items;
}

// A flag acknowledgement updates one field. The catalog can be older and less complete than the open detail.
export function detailAfterFlag(item: MediaItem, favorite: boolean, value: boolean, state?: ExperienceState): MediaItem {
  const detail = JSON.parse(JSON.stringify(item)) as MediaItem;
  detail.UserData = detail.UserData ?? {};
  if (favorite) {
    detail.UserData.IsFavorite = value;
  } else {
    detail.UserData.Played = value;
    if (item.Type === 'Series' || item.Type === 'Season') { detail.UserData.UnplayedItemCount = undefined; }
  }
  return projectAccountItems([detail], state)[0];
}

// A partial actor read can retain online works while the user visits their details.
// Refresh only matching work state, keeping the original order, IDs and credits.
export function refreshActorWorkData(works: MediaItem[], catalog: MediaItem[]): MediaItem[] {
  if (!works.length || !catalog.length) { return works; }
  const key = (item: MediaItem): string => item.Type + ':' + MediaIdentity.key(item.Id);
  const wanted = new Set<string>(works.map(key));
  const matches = new Map<string, MediaItem>();
  for (const item of catalog) {
    const id = key(item);
    if (wanted.delete(id)) { matches.set(id, item); }
    if (!wanted.size) { break; }
  }
  return works.map((item: MediaItem): MediaItem => {
    const cached = matches.get(key(item));
    return cached?.UserData ? { ...item, UserData: { ...cached.UserData } } : item;
  });
}

function emptyActorProfile(person: Person): ActorProfile {
  return { person: person, works: [], watched: 0, unplayed: 0, favorite: 0, playCount: 0, lastViewed: 0, tags: [], followed: false, newCount: 0 };
}

function profileWorks(items: MediaItem[], people?: CatalogPeople): MediaItem[] {
  return uniqueWorks(people ? people.visibleItems(items) : items)
    .filter((item: MediaItem) => item.Type === 'Movie' || item.Type === 'Series');
}

// Only the selected person needs statistics on the detail page. A canonical index owns
// both membership and credits, including the absence of a removed person.
export function actorDetailProfile(personId: string, items: MediaItem[], follows: Follow[], people?: CatalogPeople): ActorProfile | undefined {
  const canonical = people?.person(personId);
  if (people && !canonical) { return undefined; }
  let actor = canonical ? emptyActorProfile(canonical) : undefined;
  for (const work of profileWorks(items, people)) {
    if (people) {
      if (people.hasCredit(work, personId)) { actor?.works.push(work); }
      continue;
    }
    const credit = work.People?.find((p: Person) => p.Type === 'Actor' && MediaIdentity.same(p.Id, personId));
    if (!credit) { continue; }
    if (!actor) { actor = emptyActorProfile(credit); }
    actor.works.push(work);
  }
  if (actor && people && !people.includesActorProfile(actor.works.length)) { return undefined; }
  if (actor) { summarizeActor(actor, follows); }
  return actor;
}

export function actorProfiles(items: MediaItem[], follows: Follow[] = [], personCache?: CatalogPersonState): ActorProfile[] {
  const actors = new Map<string, ActorProfile>();
  const people = personCache === undefined ? undefined : new CatalogPeople(personCache);
  people?.persons().forEach((person: Person) => actors.set(MediaIdentity.key(person.Id), emptyActorProfile(person)));
  profileWorks(items, people).forEach((work: MediaItem) => {
    const seen = new Set<string>();
    (people ? people.actorsFor(work) : (work.People ?? []).filter((p: Person) => p.Type === 'Actor')).forEach((p: Person) => {
      if (seen.has(MediaIdentity.key(p.Id))) { return; } seen.add(MediaIdentity.key(p.Id));
      let actor = actors.get(MediaIdentity.key(p.Id));
      if (!actor) { actor = emptyActorProfile(p); actors.set(MediaIdentity.key(p.Id), actor); }
      actor.works.push(work);
    });
  });
  const profiles = Array.from(actors.values()).filter((actor: ActorProfile) =>
    !people || people.includesActorProfile(actor.works.length));
  profiles.forEach((actor: ActorProfile) => summarizeActor(actor, follows));
  return profiles;
}

function summarizeActor(actor: ActorProfile, follows: Follow[]): void {
  actor.watched = actor.works.filter((work: MediaItem) => work.UserData?.Played === true).length;
  actor.unplayed = actor.works.length - actor.watched;
  actor.favorite = actor.works.filter((work: MediaItem) => work.UserData?.IsFavorite === true).length;
  actor.playCount = actor.works.reduce((sum: number, work: MediaItem) => sum + Math.max(0, work.UserData?.PlayCount ?? 0), 0);
  actor.lastViewed = actor.works.reduce((last: number, work: MediaItem) => Math.max(last, catalogMillis(work.UserData?.LastPlayedDate) ?? 0), 0);
  const supporting = new Map<string, ActorTag>();
  actor.works.forEach((work: MediaItem) => {
    const add = (key: string, title: string, theme: boolean): void => {
      const tag = supporting.get(key);
      if (tag) {
        tag.title = title;
        tag.works.push(work);
      } else {
        supporting.set(key, { key: key, title: title, theme: theme, works: [work] });
      }
    };
    // Android's associateBy keeps the last spelling but counts each work once per genre.
    const genres = new Map<string, string>();
    (work.Genres ?? []).forEach((genre: string) => {
      const title = catalogTrim(genre);
      if (!title) { return; }
      const key = genreAlias(catalogLowercase(title));
      if (key !== 'drama' && key !== '剧情') { genres.set(key, title); }
    });
    genres.forEach((title: string, key: string) => add('genre:' + key, title, false));
    themes.forEach((rule: ThemeRule) => { if (matchesTheme(work.Overview ?? '', rule)) { add('theme:' + rule.key, rule.key, true); } });
  });
  const minimum = ActorProfileRules.minimumSupport(actor.works.length);
  actor.tags = Array.from(supporting.values()).filter((tag: ActorTag) => tag.works.length >= minimum)
    .sort((a: ActorTag, b: ActorTag) => b.works.length - a.works.length || catalogTextOrder(a.key, b.key)).slice(0, ActorProfileRules.maximumTags);
  const matchingFollows = follows.filter((follow: Follow) => MediaIdentity.same(follow.id, actor.person.Id));
  const acknowledged = new Set<string>(matchingFollows.flatMap((follow: Follow) => follow.acknowledged.map((id: string) => MediaIdentity.key(id))));
  actor.followed = matchingFollows.length > 0;
  actor.newCount = actor.followed ? actor.works.filter((work: MediaItem) => !acknowledged.has(MediaIdentity.key(work.Id))).length : 0;
}
export function sortActors(actors: ActorProfile[], order: string, query: string, tag: string, followed: boolean): ActorProfile[] {
  const score = (actor: ActorProfile): number => {
    switch (order) {
      case 'watched': return actor.watched;
      case 'unplayed': return actor.unplayed;
      case 'works': return actor.works.length;
      case 'recent': return actor.lastViewed;
      case 'recommended': return ActorProfileRules.recommendationScore(actor.favorite, actor.watched, actor.unplayed);
      default: return actor.playCount;
    }
  };
  const term = catalogCaseKey(catalogTrim(query));
  const filtered = actors.filter((a: ActorProfile) => (!followed || a.followed) &&
    (!term || catalogCaseKey(a.person.Name).includes(term)) && (!tag || a.tags.some((t: ActorTag) => t.key === tag)));
  // Prepare each key once; data-driven Unicode mapping must not repeat at every comparison.
  const names = new Map<ActorProfile, string>();
  filtered.forEach((actor: ActorProfile) => { names.set(actor, catalogLowercase(actor.person.Name)); });
  // Android compares UUID.toString() on ties. Normalize legacy spellings only for tied names.
  const ids = new Map<ActorProfile, string>();
  const idKey = (actor: ActorProfile): string => {
    const known = ids.get(actor);
    if (known !== undefined) { return known; }
    const id = MediaIdentity.key(actor.person.Id);
    ids.set(actor, id);
    return id;
  };
  return filtered.sort((a: ActorProfile, b: ActorProfile) => (order === 'name' ? 0 : score(b) - score(a)) ||
    (order === 'recommended' ? b.unplayed - a.unplayed : 0) || catalogTextOrder(names.get(a)!, names.get(b)!) ||
    catalogTextOrder(idKey(a), idKey(b)));
}
export function discovery(items: MediaItem[], signals: MediaItem[], follows: Follow[], people: Person[] = [], personCache?: CatalogPersonState): Discovery[] {
  const authority = personCache === undefined ? undefined : new CatalogPeople(personCache);
  const followed = new Set(follows.map((f: Follow) => MediaIdentity.key(f.id)));
  const isWork = (item: MediaItem): boolean => item.Type === 'Movie' || item.Type === 'Series';
  const firstById = uniqueWorks(items);
  const candidates = firstById.filter((i: MediaItem) => i.UserData?.Played !== true && isWork(i));
  const candidateIds = new Set(candidates.map((i: MediaItem) => MediaIdentity.key(i.Id)));
  const cached = new Map<string, MediaItem>();
  const genres = new Set<string>();
  const rawGenreKey = (value: string): string => catalogLowercase(catalogTrim(value));
  (authority ? authority.visibleItems(signals) : signals).forEach((i: MediaItem) => {
    if (!isWork(i)) { return; }
    if (candidateIds.has(MediaIdentity.key(i.Id)) && !cached.has(MediaIdentity.key(i.Id))) { cached.set(MediaIdentity.key(i.Id), i); }
    if (i.UserData?.IsFavorite) { (i.Genres ?? []).forEach((g: string) => genres.add(rawGenreKey(g))); }
  });
  const personNames = new Map<string, string>();
  (authority ? authority.persons() : people).forEach((p: Person) => { if (followed.has(MediaIdentity.key(p.Id))) { personNames.set(MediaIdentity.key(p.Id), p.Name); } });
  const ranked = rankDiscoveries(candidates.map((i: MediaItem): Discovery => {
    // Online credits match followed IDs across roles. Only an empty result uses the cached Actor profile.
    let names = Array.from(new Set((i.People ?? []).filter((p: Person) => followed.has(MediaIdentity.key(p.Id))).map((p: Person) => p.Name)));
    if (!names.length) {
      const work = cached.get(MediaIdentity.key(i.Id));
      const credits = (authority ? (work ? authority.actorsFor(work) : []) : (work?.People ?? []).filter((p: Person) => p.Type === 'Actor'))
        .filter((p: Person) => followed.has(MediaIdentity.key(p.Id)));
      names = Array.from(new Set(credits.map((p: Person) => personNames.get(MediaIdentity.key(p.Id)) ?? p.Name)));
    }
    // The fixed Android baseline scores raw repeated genre entries, independently of display aliases.
    const matching = (i.Genres ?? []).filter((g: string) => genres.has(rawGenreKey(g)));
    return { item: i, actors: names, genres: matching, score: DiscoveryRules.score(names.length, matching.length) };
  }));
  if (firstById.length === items.length) { return ranked; }
  // Android ranks the first occurrence, then binds the last card for each selected ID.
  const selected = new Map<string, Discovery>();
  ranked.forEach((row: Discovery) => { selected.set(MediaIdentity.key(row.item.Id), row); });
  items.forEach((item: MediaItem) => {
    const row = selected.get(MediaIdentity.key(item.Id));
    if (row && isWork(item)) { row.item = item; }
  });
  return ranked;
}

export function rankDiscoveries(values: Discovery[], compareIdentity: (left: string, right: string) => number =
  (left: string, right: string): number => MediaIdentity.key(left).localeCompare(MediaIdentity.key(right))): Discovery[] {
  return [...values].sort((a: Discovery, b: Discovery) => b.score - a.score ||
    (catalogMillis(b.item.DateCreated) ?? 0) - (catalogMillis(a.item.DateCreated) ?? 0) ||
    compareIdentity(a.item.Id, b.item.Id)).slice(0, DiscoveryRules.maximumResults);
}
export function validExperience(value: ExperienceState): boolean {
  // CatalogEditTracking is checked by its use case, so a broken auxiliary journal cannot discard pending intents.
  if (value?.playerUi !== undefined && !validPlayerOptions(value.playerUi)) { return false; }
  if ((value?.syncAttempts !== undefined && (!Number.isSafeInteger(value.syncAttempts) || value.syncAttempts < 0 || value.syncAttempts > SyncRetryPolicy.maxAttempts)) ||
    (value?.syncNextAt !== undefined && (!Number.isSafeInteger(value.syncNextAt) || value.syncNextAt < 0)) ||
    (value?.syncBlocked !== undefined && typeof value.syncBlocked !== 'boolean')) { return false; }
  if ((value?.downloadMobile !== undefined && typeof value.downloadMobile !== 'boolean') ||
    (value?.downloadRoaming !== undefined && typeof value.downloadRoaming !== 'boolean')) { return false; }
  return !!value && value.version === 1 && Array.isArray(value.searches) && value.searches.length <= SearchHistoryRules.maxEntries && value.searches.every((s: string) => typeof s === 'string') &&
    (value.librarySort === undefined || librarySortFields.includes(value.librarySort)) &&
    (value.libraryDescending === undefined || typeof value.libraryDescending === 'boolean') &&
    (value.autoNextMode === undefined || ['server', 'on', 'off'].includes(value.autoNextMode)) &&
    (value.serverAutoNext === undefined || typeof value.serverAutoNext === 'boolean') &&
    persistedTabs.includes(value.tab) && actorOrders.some((choice: ActorOrderChoice) => choice.value === value.actorOrder) &&
    typeof value.offline === 'boolean' && typeof value.showTags === 'boolean' && typeof value.followedOnly === 'boolean' && typeof value.sourcePreference === 'string' && typeof value.rememberDownloadSource === 'boolean' &&
    typeof value.favoriteQuery === 'string' && typeof value.favoriteGenre === 'string' && typeof value.favoriteUnwatched === 'boolean' && favoriteCategories.some((choice: FavoriteChoice) => choice.value === value.favoriteCategory) && favoriteOrders.some((choice: FavoriteChoice) => choice.value === value.favoriteOrder) &&
    Array.isArray(value.follows) && value.follows.every((f: Follow) => !!f && typeof f.id === 'string' && Array.isArray(f.acknowledged) && f.acknowledged.every((id: string) => typeof id === 'string')) &&
    Array.isArray(value.positions) && value.positions.every((p: PendingPosition) => !!p && typeof p.id === 'string' && Number.isSafeInteger(p.ticks) && p.ticks >= 0 && Number.isSafeInteger(p.revision) && !!p.item && p.item.Id === p.id && (p.viewedAt === undefined || CachedPlaybackHistory.validViewedAt(p.viewedAt))) &&
    Array.isArray(value.pending) && value.pending.every((e: PendingEdit) => !!e && typeof e.id === 'string' && ['favorite', 'played'].includes(e.field) && typeof e.value === 'boolean' && (e.localOnly === undefined || typeof e.localOnly === 'boolean') && Number.isSafeInteger(e.revision) && (e.item === undefined || (!!e.item && e.item.Id === e.id && typeof e.item.Name === 'string' && typeof e.item.Type === 'string')));
}
