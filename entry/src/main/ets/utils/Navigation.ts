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

// In-memory state for a visit through the Actors tab. Resolve the person and credits again on return.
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

export interface DetailNavigation {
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
  return { origin: value.origin, visit: value.visit, offset: detailOffset(value.offset), steps: steps,
    actor: actor, collection: collection };
}

function detailOffset(offset?: number): number | undefined {
  return offset !== undefined && Number.isFinite(offset) && offset > 0 ? offset : undefined;
}

export interface PersonalRoute {
  steps?: PersonalStep[];
  offset?: number;
  origin: number;
  visit: number;
  anchor?: ListAnchor;
}

export interface PersonalReturn {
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
    steps: personalSteps(route.steps), offset: detailOffset(route.offset) };
}

export function personalReturn(params: Object, visit: number, offline: boolean): PersonalReturn | undefined {
  const result = params as PersonalReturn;
  if (!result || result.visit !== visit || !persistedTabs.includes(result.target) ||
    (offline && result.target === MainTab.Discover)) { return undefined; }
  return { visit: visit, target: result.target, anchor: listAnchor(result.anchor),
    collection: collectionBookmark(result.collection),
    steps: personalSteps(result.steps), offset: detailOffset(result.offset), actor: actorBookmark(result.actor) };
}

export enum MainTab { Discover = 0, Home = 1, Library = 2, Actors = 3, More = 4 }
// Library is transient; reopening it restores More, matching the existing stored format.
export const persistedTabs: number[] = [MainTab.Discover, MainTab.Home, MainTab.Actors, MainTab.More];

export function storedTab(tab: number): number { return tab === MainTab.Library ? MainTab.More : tab; }
export function tabSelected(tab: number, index: number): boolean {
  return tab === index || (index === MainTab.More && tab === MainTab.Library);
}
