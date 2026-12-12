import { CatalogSystemCalendar } from './CatalogSystemCalendar';
import { CatalogFingerprint } from './CatalogFingerprint';
import { CatalogScanPolicy } from '../utils/CatalogScanPolicy';
import { MediaIdentity } from '../utils/MediaIdentity';
import { CatalogPeople } from '../utils/CatalogPeople';
import { CatalogPersonInput, LibrarySnapshot, MediaItem } from '../model/Models';
import { JellyfinClient } from './JellyfinClient';
import { CatalogSyncStore } from './CatalogSyncStore';
import { CatalogSyncState, CatalogSyncPage, CatalogSyncPhase, CatalogScanDeferred, currentCatalogLibraryItems, validCatalogSyncPage, advanceCatalogSync } from '../utils/CatalogSync';
import { SyncCatalogPolicy } from '../utils/SyncPolicy';
import { validMediaItem } from '../utils/Cache';
import { rankActors, uniqueItems } from '../utils/Protocol';
import { AppFailure } from '../utils/Failures';
import { CatalogMaterialization } from '../utils/CatalogMaterialization';

export interface CatalogScanContext {
  allowed: () => Promise<boolean>;
  permit: () => boolean;
  exhausted: () => boolean;
  now: () => number;
  progress: (library: MediaItem, current: number, total: number) => void;
  nonBlockingTransfer?: boolean;
}

export class CatalogScanResult {
  state: CatalogSyncState;
  snapshot: LibrarySnapshot | undefined;
  constructor(state: CatalogSyncState, snapshot?: LibrarySnapshot) { this.state = state; this.snapshot = snapshot; }
}

export class CatalogScanner {
  // The first confirmed page of every execution guarantees progress even when a
  // fresh budget cannot fit a full batch. Later checkpoints bound write amplification
  // and leave at most31 pages to repeat after an unexpected process stop.
  private static readonly materializationCheckpointPages: number = 32;
  private static sameCursor(expected: CatalogSyncState, actual: CatalogSyncState): boolean {
    return expected.version === actual.version && expected.kindIndex === actual.kindIndex &&
      (expected.kindTotals ?? []).length === (actual.kindTotals ?? []).length &&
      (expected.kindTotals ?? []).every((total: number, index: number) => total === actual.kindTotals![index]) &&
      expected.requestId === actual.requestId && expected.initialized === actual.initialized &&
      expected.pageCount === actual.pageCount && expected.libraryIndex === actual.libraryIndex &&
      expected.offset === actual.offset && expected.total === actual.total && expected.processedItems === actual.processedItems &&
      expected.libraryTotals.length === actual.libraryTotals.length &&
      expected.libraryTotals.every((total: number, index: number) => total === actual.libraryTotals[index]) &&
      expected.libraries.length === actual.libraries.length && expected.libraries.every((library: MediaItem, index: number) =>
        library.Id === actual.libraries[index].Id && library.CollectionType === actual.libraries[index].CollectionType);
  }

  static async current(store: CatalogSyncStore, requestId: string, context: CatalogScanContext, expected?: CatalogSyncState): Promise<CatalogSyncState> {
    if (!context.permit() || !await context.allowed() || !context.permit()) { throw new AppFailure('sync_cancelled', 'response'); }
    const state = store.snapshot();
    if (state.requestId !== requestId || state.phase !== CatalogSyncPhase.Running) { throw new AppFailure('sync_cancelled', 'response'); }
    if (expected && !CatalogScanner.sameCursor(expected, state)) { throw new AppFailure('sync_active', 'response'); }
    return state;
  }

  static async scan(client: JellyfinClient, store: CatalogSyncStore, requestId: string, context: CatalogScanContext): Promise<CatalogScanResult> {
    let state = await CatalogScanner.current(store, requestId, context);
    if (context.exhausted()) { return new CatalogScanResult(state); }
    const typed = state.version === CatalogScanPolicy.version;
    const calendar = typed ? CatalogSystemCalendar.capture() : undefined;
    if (!state.initialized) {
      const views = await client.libraries();
      state = await CatalogScanner.current(store, requestId, context, state);
      if (!Array.isArray(views) || !views.every(validMediaItem)) { throw new AppFailure('sync_incomplete', 'response'); }
      const libraries = uniqueItems(views.filter((library: MediaItem) => (typed ? CatalogScanPolicy.kinds(library.CollectionType).length > 0 : SyncCatalogPolicy.supportsLibrary(library.CollectionType))));
      if (typed && !libraries.every((library: MediaItem) => CatalogScanPolicy.library(library))) { throw new AppFailure('sync_incomplete', 'response'); }
      state = store.update(requestId, (next: CatalogSyncState): boolean => {
        if (next.phase !== CatalogSyncPhase.Running || next.initialized) { return false; }
        next.initialized = true; next.libraries = libraries; next.updatedAt = context.now(); return true;
      });
      state = await CatalogScanner.current(store, requestId, context, state);
    }
    // Validate the compact current-library index, not every previous media payload on each wake.
    store.readIndex(state);
    while (state.libraryIndex < state.libraries.length) {
      if (context.exhausted()) { return new CatalogScanResult(state); }
      state = await CatalogScanner.current(store, requestId, context, state);
      const previous = state;
      const library = state.libraries[state.libraryIndex];
      const orphan = store.readPage(state, state.pageCount);
      let page: CatalogSyncPage;
      if (orphan) { page = orphan; }
      else {
        if (typed) {
          const response = await client.catalogPage([{ key: 'IncludeItemTypes', value: CatalogScanPolicy.kinds(library.CollectionType)[state.kindIndex!] },
            { key: 'SortBy', value: 'SortName' }, { key: 'SortOrder', value: 'Ascending' },
            { key: 'ParentId', value: library.Id }, { key: 'StartIndex', value: state.offset.toString() },
            { key: 'Limit', value: String(CatalogScanPolicy.pageItems) }], calendar!);
          state = await CatalogScanner.current(store, requestId, context, previous);
          page = new CatalogSyncPage(); page.version = state.version; page.kindIndex = state.kindIndex;
          page.requestId = requestId; page.libraryIndex = state.libraryIndex; page.startIndex = state.offset;
          page.total = response.TotalRecordCount; page.items = response.Items; page.signatures = [];
          for (const input of response.fingerprintInputs) {
            page.signatures.push(await CatalogFingerprint.digest(input, async (): Promise<void> => {
              await CatalogScanner.current(store, requestId, context, previous);
              if (context.exhausted()) { throw new CatalogScanDeferred(); }
            }));
          }
        } else {
          const response = await client.items([{ key: 'IncludeItemTypes', value: 'Movie,Series,Season,Episode' },
            { key: 'SortBy', value: 'SortName' }, { key: 'SortOrder', value: 'Ascending' },
            { key: 'ParentId', value: library.Id }, { key: 'StartIndex', value: state.offset.toString() },
            { key: 'Limit', value: String(SyncCatalogPolicy.pageItems) }]);
          state = await CatalogScanner.current(store, requestId, context, previous);
          if (!response) { throw new AppFailure('sync_incomplete', 'response'); }
          page = new CatalogSyncPage(); page.requestId = requestId; page.libraryIndex = state.libraryIndex;
          page.startIndex = state.offset; page.total = response.TotalRecordCount; page.items = response.Items;
        }
      }
      const index = store.readIndex(state);
      const known = new Set<string>(index.ids);
      if (!validCatalogSyncPage(page, state) || page.items.some((item: MediaItem) => known.has(typed ? MediaIdentity.key(item.Id) : item.Id))) {
        throw orphan ? new AppFailure('catalog_sync_state_invalid', 'storage') : new AppFailure('sync_incomplete', 'response');
      }
      // Fixed Android exits empty kinds before invoking onProgress.
      if (!typed || page.items.length > 0) { context.progress(library, state.offset + page.items.length, page.total); }
      state = await CatalogScanner.current(store, requestId, context, previous);
      const expectedCount = state.pageCount;
      state = store.appendPage(page, expectedCount, context.now());
      if (state.requestId !== requestId || state.phase !== CatalogSyncPhase.Running) { throw new AppFailure('sync_cancelled', 'response'); }
      if (state.pageCount !== expectedCount + 1) { throw new AppFailure('sync_active', 'response'); }
    }
    if (context.exhausted()) { return new CatalogScanResult(state); }
    return new CatalogScanResult(state, await CatalogScanner.materialize(store, state, context));
  }

  private static async materialize(store: CatalogSyncStore, state: CatalogSyncState, context: CatalogScanContext): Promise<LibrarySnapshot | undefined> {
    const prepared = store.readMaterialization(state) ?? new CatalogMaterialization(state,
      state.version === CatalogScanPolicy.version ? CatalogPeople.fromSnapshot(store.librarySnapshot()).snapshot() : undefined);
    const cursor = prepared.cursor;
    const typed = state.version === CatalogScanPolicy.version;
    const itemKey = (id: string): string => typed ? MediaIdentity.key(id) : id;
    const people = typed ? new CatalogPeople(prepared.personCache!) : undefined;
    const items = new Map<string, MediaItem>();
    for (const item of prepared.items) { items.set(itemKey(item.Id), item); }
    const memberships = prepared.memberships;
    let known = new Set<string>(currentCatalogLibraryItems(cursor) ? memberships[cursor.libraryIndex].itemIds.map(itemKey) : []);
    const firstPage = cursor.pageCount;
    for (let index = firstPage; index < state.pageCount; ++index) {
      if (context.exhausted()) { return undefined; }
      await CatalogScanner.current(store, state.requestId, context, state);
      const page = store.readPage(state, index);
      if (!page || !validCatalogSyncPage(page, cursor) || page.items.some((item: MediaItem) => known.has(itemKey(item.Id)))) {
        throw new AppFailure('catalog_sync_state_invalid', 'storage');
      }
      if (memberships.length === cursor.libraryIndex) { memberships.push({ libraryId: state.libraries[cursor.libraryIndex].Id, itemIds: [] }); }
      const membership = memberships[cursor.libraryIndex];
      for (const item of page.items) {
        known.add(itemKey(item.Id)); membership.itemIds.push(item.Id);
        if (!items.has(itemKey(item.Id))) { items.set(itemKey(item.Id), item); }
      }
      if (people) { people.applyPage(page.items.map((item: MediaItem, itemIndex: number): CatalogPersonInput => ({ item: item, signature: page.signatures![itemIndex] }))); }
      const library = cursor.libraryIndex;
      advanceCatalogSync(cursor, page, state.updatedAt);
      if (cursor.libraryIndex !== library) { known = new Set<string>(); }
      // A stopped or revoked owner cannot persist late partial metadata either.
      await CatalogScanner.current(store, state.requestId, context, state);
      if (context.exhausted()) { return undefined; }
      if (index === firstPage || cursor.pageCount === state.pageCount ||
        (cursor.pageCount - firstPage) % CatalogScanner.materializationCheckpointPages === 0) {
        prepared.items = Array.from(items.values()); prepared.personCache = people?.snapshot();
        if (!store.saveMaterialization(state, prepared, context.permit)) { throw new AppFailure('sync_cancelled', 'response'); }
      }
    }
    if (!CatalogScanner.sameCursor(cursor, state)) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
    await CatalogScanner.current(store, state.requestId, context, state);
    if (context.exhausted()) { return undefined; }
    const snapshot = new LibrarySnapshot(); snapshot.libraries = [...state.libraries]; snapshot.memberships = memberships;
    snapshot.items = Array.from(items.values()); snapshot.personCache = people?.snapshot(snapshot.items.map((item: MediaItem) => item.Id)); snapshot.actors = rankActors(snapshot.items, snapshot.personCache);
    return snapshot;
  }
}
