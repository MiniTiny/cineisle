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

export interface DetailNavigation {
  origin: number;
  visit: number;
  offset?: number;
}

export function detailNavigation(value?: DetailNavigation): DetailNavigation | undefined {
  if (!value || !persistedTabs.includes(value.origin) ||
    !Number.isSafeInteger(value.visit) || value.visit < 1) { return undefined; }
  return { origin: value.origin, visit: value.visit, offset: detailOffset(value.offset) };
}

function detailOffset(offset?: number): number | undefined {
  return offset !== undefined && Number.isFinite(offset) && offset > 0 ? offset : undefined;
}

export interface PersonalRoute {
  origin: number;
  visit: number;
  anchor?: ListAnchor;
}

export interface PersonalReturn {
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
  return { origin: route.origin, visit: route.visit, anchor: listAnchor(route.anchor) };
}

export function personalReturn(params: Object, visit: number, offline: boolean): PersonalReturn | undefined {
  const result = params as PersonalReturn;
  if (!result || result.visit !== visit || !persistedTabs.includes(result.target) ||
    (offline && result.target === MainTab.Discover)) { return undefined; }
  return { visit: visit, target: result.target, anchor: listAnchor(result.anchor), offset: detailOffset(result.offset) };
}

export enum MainTab { Discover = 0, Home = 1, Library = 2, Actors = 3, More = 4 }
// Library is transient; reopening it restores More, matching the existing stored format.
export const persistedTabs: number[] = [MainTab.Discover, MainTab.Home, MainTab.Actors, MainTab.More];

export function storedTab(tab: number): number { return tab === MainTab.Library ? MainTab.More : tab; }
export function tabSelected(tab: number, index: number): boolean {
  return tab === index || (index === MainTab.More && tab === MainTab.Library);
}
