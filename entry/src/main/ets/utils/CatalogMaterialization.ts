import { validCatalogPeople } from './CatalogPeople';
import { CatalogScanPolicy } from './CatalogScanPolicy';
import { MediaIdentity } from './MediaIdentity';
import { CatalogPersonState, LibraryMembership, MediaItem } from '../model/Models';
import { validMediaItem } from './Cache';
import { CatalogSyncIssue, CatalogSyncPhase, CatalogSyncState, currentCatalogLibraryItems, typedCatalogSyncState, validCatalogSyncState } from './CatalogSync';
import { SyncCatalogPolicy } from './SyncPolicy';

// A disposable, generation-owned checkpoint. The healthy library snapshot is separate.
export class CatalogMaterialization {
  version: number = 1;
  cursor: CatalogSyncState;
  items: MediaItem[] = [];
  memberships: LibraryMembership[] = [];
  personCache?: CatalogPersonState;
  constructor(state: CatalogSyncState, personCache?: CatalogPersonState) {
    this.version = state.version;
    this.cursor = state.version === CatalogScanPolicy.version ? typedCatalogSyncState(state.owner) : new CatalogSyncState(state.owner);
    if (state.version === CatalogScanPolicy.version) { this.personCache = personCache; }
    this.cursor.requestId = state.requestId;
    this.cursor.phase = CatalogSyncPhase.Running;
    this.cursor.initialized = true;
    this.cursor.libraries = state.libraries;
    this.cursor.requestedAt = state.requestedAt;
    this.cursor.updatedAt = state.updatedAt;
  }
}

export function validCatalogMaterialization(value: CatalogMaterialization, state: CatalogSyncState): boolean {
  if (!value || typeof value !== 'object' || value.version !== state.version || value.cursor?.version !== state.version ||
    !validCatalogSyncState(value.cursor, state.owner)) { return false; }
  const cursor = value.cursor;
  if (state.version === CatalogScanPolicy.version && !validCatalogPeople(value.personCache!)) { return false; }
  const itemKey = (id: string): string => state.version === CatalogScanPolicy.version ? MediaIdentity.key(id) : id;
  const currentItems = currentCatalogLibraryItems(cursor);
  const currentLibrary = state.version === CatalogScanPolicy.version ? (cursor.kindIndex ?? 0) > 0 || cursor.offset > 0 : cursor.offset > 0;
  if (cursor.requestId !== state.requestId || cursor.phase !== CatalogSyncPhase.Running ||
    cursor.issue !== CatalogSyncIssue.None || !cursor.initialized ||
    cursor.pageCount > state.pageCount || cursor.processedItems > state.processedItems ||
    cursor.libraries.length !== state.libraries.length ||
    !cursor.libraries.every((library: MediaItem, index: number): boolean =>
      library.Id === state.libraries[index].Id && library.CollectionType === state.libraries[index].CollectionType) ||
    !cursor.libraryTotals.every((count: number, index: number): boolean => count === state.libraryTotals[index]) ||
    !Array.isArray(value.items) || !value.items.every(validMediaItem) || !Array.isArray(value.memberships) ||
    value.memberships.length !== cursor.libraryIndex + (currentLibrary ? 1 : 0)) { return false; }
  const items = new Map<string, MediaItem>();
  for (const item of value.items) {
    if (items.has(itemKey(item.Id))) { return false; }
    items.set(itemKey(item.Id), item);
  }
  const referenced = new Set<string>();
  for (let index = 0; index < value.memberships.length; ++index) {
    const membership = value.memberships[index];
    const library = state.libraries[index];
    const count = index < cursor.libraryIndex ? cursor.libraryTotals[index] : currentItems;
    if (!membership || membership.libraryId !== library.Id || !Array.isArray(membership.itemIds) ||
      membership.itemIds.length !== count || new Set<string>(membership.itemIds.map(itemKey)).size !== count) { return false; }
    for (const id of membership.itemIds) {
      const item = items.get(itemKey(id));
      if (!item || !SyncCatalogPolicy.acceptsItem(item, library.CollectionType)) { return false; }
      referenced.add(itemKey(id));
    }
  }
  if (state.version === CatalogScanPolicy.version) {
    const fingerprints = new Set<string>(value.personCache!.fingerprints.map((row) => MediaIdentity.key(row.itemId)));
    if (value.items.some((item: MediaItem) => !fingerprints.has(itemKey(item.Id)))) { return false; }
  }
  return referenced.size === items.size;
}
