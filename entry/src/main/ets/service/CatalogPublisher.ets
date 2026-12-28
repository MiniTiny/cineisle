import { CatalogIdentityMap } from '../utils/CatalogIdentityMap';
import { MediaIdentity } from '../utils/MediaIdentity';
import { FileLockErrors } from './FileLockErrors';
import { LibrarySnapshot, MediaItem, LibraryMembership } from '../model/Models';
import { LocalStore } from './LocalStore';
import { CatalogSyncStore } from './CatalogSyncStore';
import { CatalogScanContext, CatalogScanResult, CatalogScanner } from './CatalogScanner';
import { CatalogSyncState, CatalogSyncPhase, CatalogScanDeferred } from '../utils/CatalogSync';
import { validCatalogEditTracking } from '../utils/CatalogEdits';
import { ExperienceStore } from './ExperienceStore';
import { ExperienceState, PendingEdit, PendingPosition, applyPending } from '../utils/Experience';
import { SyncCatalogPolicy } from '../utils/SyncPolicy';
import { validSnapshot } from '../utils/Cache';
import { rankActors } from '../utils/Protocol';
import { AppFailure } from '../utils/Failures';
import { catalogCompletion } from '../utils/CatalogCompletion';
import { CachedPlaybackHistory } from '../utils/CachedPlaybackHistory';

export class CatalogPublisher {
  private static matches(snapshot: LibrarySnapshot, state: CatalogSyncState): boolean {
    if (!validSnapshot(snapshot) || snapshot.libraries.length !== state.libraries.length ||
      snapshot.memberships.length !== state.libraries.length ||
      new Set<string>(snapshot.items.map((item: MediaItem) => MediaIdentity.key(item.Id))).size !== snapshot.items.length) { return false; }
    const items = new Map<string, MediaItem>();
    for (const item of snapshot.items) { items.set(MediaIdentity.key(item.Id), item); }
    return state.libraries.every((library: MediaItem, index: number): boolean => {
      const actual = snapshot.libraries[index]; const membership: LibraryMembership = snapshot.memberships[index];
      return MediaIdentity.same(actual.Id, library.Id) && actual.CollectionType === library.CollectionType && MediaIdentity.same(membership.libraryId, library.Id) &&
        membership.itemIds.length === state.libraryTotals[index] && new Set<string>(membership.itemIds.map((id: string) => MediaIdentity.key(id))).size === membership.itemIds.length &&
        membership.itemIds.every((id: string): boolean => {
          const item = items.get(MediaIdentity.key(id)); return !!item && SyncCatalogPolicy.acceptsItem(item, library.CollectionType);
        });
    });
  }

  static async publish(local: LocalStore, store: CatalogSyncStore, result: CatalogScanResult, context: CatalogScanContext): Promise<LibrarySnapshot | undefined> {
    const source = result.snapshot;
    if (!source) { return undefined; }
    if (!CatalogPublisher.matches(source, result.state)) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
    if (context.exhausted()) { throw new CatalogScanDeferred(); }
    let published: LibrarySnapshot | undefined;
    const publish = async (): Promise<void> => {
      const current = await CatalogScanner.current(store, result.state.requestId, context, result.state);
      if (context.exhausted()) { throw new CatalogScanDeferred(); }
      if (!local.tryExperienceLock((experience: ExperienceState) => {
        const tracking = experience.catalogTracking;
        if (!tracking || !validCatalogEditTracking(tracking, current.requestId)) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
        const edits: PendingEdit[] = []; const positions: PendingPosition[] = [];
        for (const stamp of tracking.edits) {
          if (stamp.field === 'position') {
            const item: MediaItem = stamp.item ?? { Id: stamp.id, Name: '', Type: '' };
            positions.push({ id: stamp.id, ticks: stamp.value as number, revision: stamp.revision, item: item, viewedAt: stamp.viewedAt });
          } else { edits.push({ id: stamp.id, field: stamp.field, value: stamp.value as boolean, revision: stamp.revision, item: stamp.item }); }
        }
        const previous = local.snapshot(), aliases = new CatalogIdentityMap(previous);
        const represented = CachedPlaybackHistory.retain(aliases.project(source.items), previous.items);
        const snapshot = new LibrarySnapshot(); snapshot.libraries = aliases.projectLibraries(source.libraries);
        snapshot.memberships = source.memberships.map((membership: LibraryMembership): LibraryMembership =>
          ({ libraryId: aliases.libraryId(membership.libraryId), itemIds: membership.itemIds.map((id: string) => aliases.workId(id)) }));
        snapshot.items = applyPending(applyPending(represented, edits, positions), experience.pending, experience.positions);
        snapshot.personCache = source.personCache ?? previous.personCache;
        snapshot.actors = rankActors(snapshot.items, snapshot.personCache); snapshot.syncedAt = context.now();
        if (!CatalogPublisher.matches(snapshot, current)) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
        // Keep validating the full scan against its original page totals. Only the published
        // view and completion counts exclude deletions confirmed during this generation.
        const removed = tracking.removedIds ?? [];
        const visible = removed.length ? LocalStore.withoutSnapshotItems(snapshot, removed) : snapshot;
        const completion = catalogCompletion(visible.items, visible.actors.length, visible.syncedAt);
        const state = store.complete(current.requestId, current.pageCount, { items: visible.items.length, actors: visible.actors.length, completion: completion }, (locked: CatalogSyncState) => {
          if (!context.permit()) { throw new AppFailure('sync_cancelled', 'response'); }
          if (context.exhausted()) { throw new CatalogScanDeferred(); }
          if (!CatalogPublisher.matches(snapshot, locked)) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
          try { local.saveCatalogSnapshot(visible); }
          catch (e) {
            if (FileLockErrors.busy(e as Error)) { throw new CatalogScanDeferred(); }
            throw e as Error;
          }
        }, snapshot.syncedAt);
        if (state.requestId !== current.requestId || state.phase !== CatalogSyncPhase.Complete) { throw new AppFailure('sync_cancelled', 'response'); }
        published = visible;
      })) { throw new CatalogScanDeferred(); }
      // Cleanup is auxiliary; a failed cleanup cannot undo a durably completed catalog.
      try { new ExperienceStore(local).endCatalog(current.requestId, published?.items); } catch (_) { /* The next terminal-job reconciliation can clear it. */ }
    };
    if (context.nonBlockingTransfer) {
      if (!await local.tryTransfer(publish)) { throw new CatalogScanDeferred(); }
    } else { await local.transfer(publish); }
    return published;
  }
}
