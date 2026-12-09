import { LibraryMembership, MediaItem } from '../model/Models';
import { validMediaItem } from './Cache';
import { CatalogSyncIssue, CatalogSyncPhase, CatalogSyncState, validCatalogSyncState } from './CatalogSync';
import { SyncCatalogPolicy } from './SyncPolicy';

// A disposable, generation-owned checkpoint. The healthy library snapshot is separate.
export class CatalogMaterialization {
  version: number = 1;
  cursor: CatalogSyncState;
  items: MediaItem[] = [];
  memberships: LibraryMembership[] = [];
  constructor(state: CatalogSyncState) {
    this.cursor = new CatalogSyncState(state.owner);
    this.cursor.requestId = state.requestId;
    this.cursor.phase = CatalogSyncPhase.Running;
    this.cursor.initialized = true;
    this.cursor.libraries = state.libraries;
    this.cursor.requestedAt = state.requestedAt;
    this.cursor.updatedAt = state.updatedAt;
  }
}

export function validCatalogMaterialization(value: CatalogMaterialization, state: CatalogSyncState): boolean {
  if (!value || typeof value !== 'object' || value.version !== 1 ||
    !validCatalogSyncState(value.cursor, state.owner)) { return false; }
  const cursor = value.cursor;
  if (cursor.requestId !== state.requestId || cursor.phase !== CatalogSyncPhase.Running ||
    cursor.issue !== CatalogSyncIssue.None || !cursor.initialized ||
    cursor.pageCount > state.pageCount || cursor.processedItems > state.processedItems ||
    cursor.libraries.length !== state.libraries.length ||
    !cursor.libraries.every((library: MediaItem, index: number): boolean =>
      library.Id === state.libraries[index].Id && library.CollectionType === state.libraries[index].CollectionType) ||
    !cursor.libraryTotals.every((count: number, index: number): boolean => count === state.libraryTotals[index]) ||
    !Array.isArray(value.items) || !value.items.every(validMediaItem) || !Array.isArray(value.memberships) ||
    value.memberships.length !== cursor.libraryIndex + (cursor.offset > 0 ? 1 : 0)) { return false; }
  const items = new Map<string, MediaItem>();
  for (const item of value.items) {
    if (items.has(item.Id)) { return false; }
    items.set(item.Id, item);
  }
  const referenced = new Set<string>();
  for (let index = 0; index < value.memberships.length; ++index) {
    const membership = value.memberships[index];
    const library = state.libraries[index];
    const count = index < cursor.libraryIndex ? cursor.libraryTotals[index] : cursor.offset;
    if (!membership || membership.libraryId !== library.Id || !Array.isArray(membership.itemIds) ||
      membership.itemIds.length !== count || new Set<string>(membership.itemIds).size !== count) { return false; }
    for (const id of membership.itemIds) {
      const item = items.get(id);
      if (!item || !SyncCatalogPolicy.acceptsItem(item, library.CollectionType)) { return false; }
      referenced.add(id);
    }
  }
  return referenced.size === items.size;
}
