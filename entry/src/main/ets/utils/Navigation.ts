// Route strings and numeric tab identities are persisted/platform contracts.
export class AppRoutes {
  static readonly index: string = 'pages/Index';
  static readonly detail: string = 'pages/Detail';
  static readonly collection: string = 'pages/Collection';
  static readonly player: string = 'pages/Player';
  static readonly favorites: string = 'pages/Favorites';
  static readonly downloads: string = 'pages/Downloads';
  static readonly actor: string = 'pages/Actor';
  static readonly settings: string = 'pages/Settings';
  static readonly accounts: string = 'pages/Accounts';
  static readonly captionSettings: string = 'pages/CaptionSettings';
  static readonly about: string = 'pages/About';
}

// A separate search entry returns to its source page without changing the main tab.
export interface SearchRoute { searchOnly: boolean }

// Reuse the catalog and pending-change controls without persisting the More tab.
export interface SyncRoute { syncOnly: boolean }

// Returning from a server selection opens Home once. It does not change the saved tab.
export interface AccountHomeRoute { openHome: boolean }


// Only the two list pages opened directly from a root tab participate in tab restoration.
// Pass a small scroll anchor, never the records, transfer paths or account credentials.
export interface ListAnchor {
  ids: string[];
  filter: string;
  offset?: number;
}

// One entry per parent list. Downloads can descend through series and season before a detail.
export interface PersonalStep {
  key: string;
  folder: boolean;
  anchor: ListAnchor;
}

function personalSteps(value?: PersonalStep[]): PersonalStep[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > 3) { return undefined; }
  const steps: PersonalStep[] = [];
  for (const step of value) {
    const anchor = listAnchor(step?.anchor);
    if (!anchor || typeof step.key !== 'string' || !step.key || typeof step.folder !== 'boolean' ||
      (!step.folder && steps.length !== value.length - 1) || (step.folder && steps.length >= 2)) { return undefined; }
    steps.push({ key: step.key, folder: step.folder, anchor: anchor });
  }
  return steps;
}

// In-memory state for a profile visit. Resolve the person and credits again on return.
export interface ActorBookmark {
  unwatched: boolean;
  tag: string;
  expanded: boolean;
  firstId: string;
  offset?: number;
  workId?: string;
  workType?: string;
}

function actorBookmark(value?: ActorBookmark): ActorBookmark | undefined {
  if (!value || typeof value.unwatched !== 'boolean' || typeof value.tag !== 'string' ||
    typeof value.expanded !== 'boolean' || typeof value.firstId !== 'string' ||
    (value.offset !== undefined && !Number.isFinite(value.offset))) { return undefined; }
  if (value.workId !== undefined || value.workType !== undefined) {
    if (typeof value.workId !== 'string' || !value.workId ||
      (value.workType !== 'Movie' && value.workType !== 'Series')) { return undefined; }
  }
  return { unwatched: value.unwatched, tag: value.tag, expanded: value.expanded, firstId: value.firstId,
    offset: value.offset, workId: value.workId, workType: value.workType };
}

// Resolve a single collection member against the fresh grouped grid, never carry the member list.
export interface CollectionBookmark {
  id: string;
  type: string;
  detail: boolean;
  sort: string;
  descending: boolean;
  width: number;
  height: number;
  scale: number;
  offset?: number;
}

function collectionBookmark(value?: CollectionBookmark): CollectionBookmark | undefined {
  if (!value || typeof value.id !== 'string' || !value.id || !['Movie', 'Series', 'Episode'].includes(value.type) ||
    typeof value.detail !== 'boolean' || typeof value.sort !== 'string' || typeof value.descending !== 'boolean' ||
    ![value.width, value.height, value.scale].every((n: number) => Number.isFinite(n) && n > 0) ||
    (value.offset !== undefined && !Number.isFinite(value.offset))) { return undefined; }
  return { id: value.id, type: value.type, detail: value.detail, sort: value.sort, descending: value.descending,
    width: value.width, height: value.height, scale: value.scale, offset: value.offset };
}

// A directly opened season can lead to an episode, its parent series, then a season and an episode.
// From there the series already exists in the stack. A second ParentSeries is never valid.
const maxSeriesSteps: number = 4;
// Retain only identities and positions. Re-read the parent's children before following a step.
export interface SeriesStep {
  parent: string;
  id: string;
  kind: string;
  shelf?: string;
  scroll?: number;
  card?: number;
  width: number;
  height: number;
  scale: number;
}

function followsSeriesPath(steps: SeriesStep[], step: SeriesStep): boolean {
  if (!steps.length) { return true; }
  const previous = steps[steps.length - 1];
  if (previous.id !== step.parent || (previous.parent === step.id && step.kind !== 'NextUp')) { return false; }
  if (step.kind === 'ParentSeries') { return steps.length === 1 && previous.kind === 'Episode'; }
  if (step.kind === 'Episode') { return previous.kind === 'Season'; }
  return previous.kind === 'ParentSeries';
}

function seriesSteps(value?: SeriesStep[]): SeriesStep[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > maxSeriesSteps) { return undefined; }
  const steps: SeriesStep[] = [];
  for (const step of value) {
    if (!step || typeof step.parent !== 'string' || !step.parent || typeof step.id !== 'string' || !step.id ||
      step.parent === step.id || !['Season', 'Episode', 'NextUp', 'Shelf', 'ParentSeries'].includes(step.kind) ||
      (step.shelf !== undefined && (step.kind !== 'NextUp' || typeof step.shelf !== 'string' || !step.shelf)) ||
      (step.card !== undefined && !Number.isFinite(step.card)) ||
      (step.scroll !== undefined && (!Number.isFinite(step.scroll) || step.scroll < 0)) ||
      ![step.width, step.height, step.scale].every((n: number) => Number.isFinite(n) && n > 0)) { return undefined; }
    if (!followsSeriesPath(steps, step)) { return undefined; }
    steps.push({ parent: step.parent, id: step.id, kind: step.kind, shelf: step.shelf, scroll: detailOffset(step.scroll),
      card: step.card, width: step.width, height: step.height, scale: step.scale });
  }
  return steps;
}

// Each hop records the detail that actually listed the person, then the chosen credit.
// Bound restoration so alternating actors and works cannot exhaust the router stack.
export const maxCastSteps: number = 4;
export interface CastStep {
  parent: string;
  type: string;
  id: string;
  series?: SeriesStep[];
  offset?: number;
  position?: ActorBookmark;
}

function castSteps(value?: CastStep[]): CastStep[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > maxCastSteps) { return undefined; }
  const path: CastStep[] = [];
  for (const step of value) {
    const position = actorBookmark(step?.position);
    const series = seriesSteps(step?.series);
    if (!step || typeof step.parent !== 'string' || !step.parent || typeof step.id !== 'string' || !step.id ||
      !['Movie', 'Series', 'Season', 'Episode'].includes(step.type) ||
      (step.series !== undefined && (!series || series.some((s: SeriesStep) => s.kind === 'Shelf'))) ||
      (step.position !== undefined && !position) || (!position?.workId && path.length < value.length - 1) ||
      (step.offset !== undefined && !Number.isFinite(step.offset))) { return undefined; }
    path.push({ parent: step.parent, type: step.type, id: step.id, series: series,
      offset: detailOffset(step.offset), position: position });
  }
  return path;
}

export interface CastRoute { personId: string; personName: string; navigation?: DetailNavigation }

export interface DetailNavigation {
  castDepth?: number;
  cast?: CastStep[];
  series?: SeriesStep[];
  collection?: CollectionBookmark;
  actor?: ActorBookmark;
  steps?: PersonalStep[];
  origin: number;
  visit: number;
  offset?: number;
}

export function detailNavigation(value?: DetailNavigation): DetailNavigation | undefined {
  if (!value || !persistedTabs.includes(value.origin) ||
    !Number.isSafeInteger(value.visit) || value.visit < 1) { return undefined; }
  const steps = personalSteps(value.steps);
  if (value.steps !== undefined && (!steps || steps[steps.length - 1].folder ||
    (value.origin !== MainTab.Home && value.origin !== MainTab.More))) { return undefined; }
  const actor = actorBookmark(value.actor);
  if (value.actor !== undefined && (!actor || value.origin !== MainTab.Actors)) { return undefined; }
  const collection = collectionBookmark(value.collection);
  if (value.collection !== undefined && (!collection || actor || steps || value.origin === MainTab.Actors)) { return undefined; }
  const series = seriesSteps(value.series);
  if (value.series !== undefined && !series) { return undefined; }
  const cast = castSteps(value.cast);
  const depth = value.castDepth;
  if ((value.cast !== undefined && !cast) || (depth !== undefined &&
    (!cast || !Number.isSafeInteger(depth) || depth < 0 || depth > cast.length || (depth > 0 && !cast[depth - 1].position?.workId)))) {
    return undefined;
  }
  return { origin: value.origin, visit: value.visit, cast: cast, castDepth: depth, offset: detailOffset(value.offset), steps: steps, series: series,
    actor: actor, collection: collection };
}

function detailOffset(offset?: number): number | undefined {
  return offset !== undefined && Number.isFinite(offset) && offset > 0 ? offset : undefined;
}

export interface PersonalRoute {
  cast?: CastStep[];
  series?: SeriesStep[];
  steps?: PersonalStep[];
  offset?: number;
  origin: number;
  visit: number;
  anchor?: ListAnchor;
}

export interface FavoriteSelection {
  filter: string;
  ids: string[];
}

// A large selection belongs to the live tab, outside the serialized router parameters.
// Only the next matching Favorites page can claim the handoff from its parent.
export class FavoriteTabVisit {
  private static readonly pending: WeakMap<Object, FavoriteTabVisit> = new WeakMap();
  private owner: Object;
  private route: PersonalRoute;
  private current: () => boolean;
  selection?: FavoriteSelection;

  constructor(owner: Object, route: PersonalRoute, current: () => boolean, selection?: FavoriteSelection) {
    this.owner = owner;
    this.route = route;
    this.current = current;
    this.selection = selection;
    FavoriteTabVisit.pending.set(owner, this);
  }

  static claim(owner: Object, route: PersonalRoute): FavoriteTabVisit | undefined {
    const tab = FavoriteTabVisit.pending.get(owner);
    if (!tab || tab.route.visit !== route.visit || tab.route.origin !== route.origin) { return undefined; }
    tab.release();
    return tab.current() ? tab : undefined;
  }

  release(): void {
    if (FavoriteTabVisit.pending.get(this.owner) === this) { FavoriteTabVisit.pending.delete(this.owner); }
  }
}

export interface PersonalReturn {
  cast?: CastStep[];
  series?: SeriesStep[];
  collection?: CollectionBookmark;
  actor?: ActorBookmark;
  steps?: PersonalStep[];
  visit: number;
  target: number;
  anchor?: ListAnchor;
  offset?: number;
}

function listAnchor(value?: ListAnchor): ListAnchor | undefined {
  if (!value || typeof value.filter !== 'string' || !Array.isArray(value.ids) || value.ids.length > 3 ||
    !value.ids.every((id: string) => typeof id === 'string' && id.length > 0) ||
    (value.offset !== undefined && !Number.isFinite(value.offset))) { return undefined; }
  return { ids: value.ids.slice(), filter: value.filter, offset: value.offset };
}

export function personalRoute(params?: Object): PersonalRoute | undefined {
  const route = params as PersonalRoute;
  if (!route || (route.origin !== MainTab.Home && route.origin !== MainTab.More) ||
    !Number.isSafeInteger(route.visit) || route.visit < 1) { return undefined; }
  return { origin: route.origin, visit: route.visit, anchor: listAnchor(route.anchor),
    steps: personalSteps(route.steps), series: seriesSteps(route.series), cast: castSteps(route.cast), offset: detailOffset(route.offset) };
}

export function personalReturn(params: Object, visit: number, offline: boolean): PersonalReturn | undefined {
  const result = params as PersonalReturn;
  if (!result || result.visit !== visit || !persistedTabs.includes(result.target) ||
    (offline && result.target === MainTab.Discover)) { return undefined; }
  return { visit: visit, target: result.target, anchor: listAnchor(result.anchor),
    collection: collectionBookmark(result.collection), series: seriesSteps(result.series), cast: castSteps(result.cast),
    steps: personalSteps(result.steps), offset: detailOffset(result.offset), actor: actorBookmark(result.actor) };
}

export enum MainTab { Discover = 0, Home = 1, Library = 2, Actors = 3, More = 4 }
// Library is transient; reopening it restores More, matching the existing stored format.
export const persistedTabs: number[] = [MainTab.Discover, MainTab.Home, MainTab.Actors, MainTab.More];

export function storedTab(tab: number): number { return tab === MainTab.Library ? MainTab.More : tab; }
export function tabSelected(tab: number, index: number): boolean {
  return tab === index || (index === MainTab.More && tab === MainTab.Library);
}
