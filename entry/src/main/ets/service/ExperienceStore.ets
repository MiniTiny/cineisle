import { MediaIdentity } from '../utils/MediaIdentity';
import { SearchHistoryRules } from '../utils/SearchHistory';
import { ExperienceState, Follow, PendingEdit, PendingPosition, PendingWork, applyPending, deletedSeedKeys } from '../utils/Experience';
import { MediaItem } from '../model/Models';
import { rankActors } from '../utils/Protocol';
import { validMediaItem } from '../utils/Cache';
import { LocalStore } from './LocalStore';
import { AppFailure } from '../utils/Failures';
import { CatalogEditTracking, CatalogEditStamp, validCatalogEditTracking, rememberCatalogEdit } from '../utils/CatalogEdits';
import { validCatalogRequestId } from '../utils/CatalogSync';

// A response may describe the server before an acknowledgement removed the local
// intent. Keep just the latest confirmed fields for the lifetime of this read.
export class PlaybackRead {
  private edits: Map<string, PendingEdit> = new Map();
  private points: Map<string, PendingPosition> = new Map();

  get changed(): boolean { return this.edits.size > 0 || this.points.size > 0; }

  remember(pending: PendingEdit[], positions: PendingPosition[]): void {
    for (const edit of pending) {
      const key = edit.field + ':' + MediaIdentity.key(edit.id);
      if ((this.edits.get(key)?.revision ?? -1) <= edit.revision) { this.edits.set(key, edit); }
    }
    for (const point of positions) {
      const key = MediaIdentity.key(point.id);
      if ((this.points.get(key)?.revision ?? -1) <= point.revision) { this.points.set(key, point); }
    }
  }

  project(state: ExperienceState): void {
    // PendingWork resolves revisions and aliases. Live checkpoints still take priority.
    state.pending = Array.from(this.edits.values()).concat(state.pending);
    state.positions = Array.from(this.points.values()).concat(state.positions);
  }
}

// Account-scoped, atomic metadata. Mutations publish only after the disk write succeeds.
export class ExperienceStore {
  private local: LocalStore;
  changed: ((state: ExperienceState) => void) | undefined = undefined;
  acknowledged: ((pending: PendingEdit[], positions: PendingPosition[]) => void) | undefined = undefined;
  constructor(local: LocalStore) { this.local = local; }
  private stopPreviews: Map<string, (state: ExperienceState) => void> = new Map();

  private playbackReads: Set<PlaybackRead> = new Set();

  trackPlaybackRead(read: PlaybackRead): () => void {
    this.playbackReads.add(read);
    return (): void => { this.playbackReads.delete(read); };
  }

  // LocalStore returns a fresh account snapshot. Only presentation and playback
  // selection see queued stops. Sync, writes and pending counts use stored state.
  snapshot(view: 'stored' | 'playback' = 'stored', read?: PlaybackRead): ExperienceState {
    const state = this.local.experience();
    if (view === 'playback') {
      if (read && this.playbackReads.has(read)) { read.project(state); }
      this.stopPreviews.forEach((project: (state: ExperienceState) => void) => project(state));
    }
    return state;
  }

  previewStop(id: string, project: (state: ExperienceState) => void): () => void {
    const key = MediaIdentity.key(id);
    this.stopPreviews.set(key, project);
    return (): void => {
      if (this.stopPreviews.get(key) === project) { this.stopPreviews.delete(key); }
    };
  }

  private captureCatalog(state: ExperienceState, previousEdits?: PendingEdit[], previousPositions?: PendingPosition[]): void {
    const tracking = state.catalogTracking;
    if (!validCatalogEditTracking(tracking) || !tracking) { return; }
    for (const edit of state.pending) {
      const previous = previousEdits?.find((value: PendingEdit) => value.id === edit.id && value.field === edit.field);
      const known = tracking.edits.some((value: CatalogEditStamp) => value.id === edit.id && value.field === edit.field);
      if (!known || (previousEdits !== undefined && (!previous || previous.revision !== edit.revision || previous.value !== edit.value))) {
        rememberCatalogEdit(tracking, edit.id, edit.field, edit.value, edit.revision, edit.item);
      }
    }
    for (const position of state.positions) {
      const previous = previousPositions?.find((value: PendingPosition) => value.id === position.id);
      const known = tracking.edits.some((value: CatalogEditStamp) => value.id === position.id && value.field === 'position');
      if (!known || (previousPositions !== undefined && (!previous || previous.revision !== position.revision || previous.ticks !== position.ticks || previous.viewedAt !== position.viewedAt))) {
        rememberCatalogEdit(tracking, position.id, 'position', position.ticks, position.revision, position.item, position.viewedAt);
      }
    }
  }
  update(change: (next: ExperienceState) => void, allowed?: (next: ExperienceState) => boolean): ExperienceState {
    let unchanged: ExperienceState | undefined = undefined;
    let skipped: Error | undefined = undefined;
    try {
      const next = this.local.changeExperience((state: ExperienceState) => {
        if (allowed && !allowed(state)) {
          unchanged = state; skipped = new Error('Experience change cancelled'); throw skipped;
        }
        const tracking = validCatalogEditTracking(state.catalogTracking);
        const previousEdits = tracking ? state.pending.map((edit: PendingEdit): PendingEdit =>
          ({ id: edit.id, field: edit.field, value: edit.value, revision: edit.revision })) : undefined;
        const previousPositions = tracking ? state.positions.map((position: PendingPosition): PendingPosition =>
          ({ id: position.id, ticks: position.ticks, revision: position.revision, item: position.item, viewedAt: position.viewedAt })) : undefined;
        this.captureCatalog(state);
        change(state);
        this.captureCatalog(state, previousEdits, previousPositions);
      });
      try { this.changed?.(next); } catch (e) { /* A scheduling failure cannot roll back an already durable edit. */ }
      return next;
    } catch (e) {
      // Abort before LocalStore saves; the latest locked snapshot stays unchanged and no change is published.
      if (skipped && e === skipped && unchanged) { return unchanged; }
      throw e as Error;
    }
  }
  beginCatalog(requestId: string): ExperienceState {
    if (!validCatalogRequestId(requestId)) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
    return this.update((next: ExperienceState) => {
      if (next.catalogTracking?.requestId === requestId) {
        if (!validCatalogEditTracking(next.catalogTracking, requestId)) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
        return;
      }
      next.catalogTracking = new CatalogEditTracking(requestId);
    });
  }
  endCatalog(requestId: string, published?: MediaItem[]): void {
    this.update((next: ExperienceState) => {
      next.catalogTracking = undefined;
      if (!published || !next.deletedSeedIds) { return; }
      // Only a successful replacement containing this movie can establish that it was restored.
      const excluded = deletedSeedKeys(next);
      for (const item of published) { excluded.delete(MediaIdentity.key(item.Id)); }
      next.deletedSeedIds = excluded.size ? Array.from(excluded) : undefined;
    }, (next: ExperienceState): boolean => next.catalogTracking?.requestId === requestId);
  }
  acknowledgeActorWorks(personId: string, workIds: string[], allowed: () => boolean = () => true): boolean {
    if (!allowed() || !personId.trim() || !workIds.length || workIds.some((id: string) => !id.trim())) { return false; }
    const ids = workIds.filter((id: string, index: number) => workIds.findIndex((other: string) => MediaIdentity.same(id, other)) === index);
    const group = (state: ExperienceState): Follow[] => state.follows.filter((follow: Follow) => MediaIdentity.same(follow.id, personId));
    const needsUpdate = (follows: Follow[]): boolean => {
      if (!follows.length) { return false; }
      const previous = new Set<string>(follows.flatMap((follow: Follow) => follow.acknowledged.map((id: string) => MediaIdentity.key(id))));
      return previous.size !== ids.length || ids.some((id: string) => !previous.has(MediaIdentity.key(id)));
    };
    if (!needsUpdate(group(this.snapshot()))) { return false; }
    let changed = false;
    try {
      this.update((next: ExperienceState) => {
        // Recheck the complete alias group under the existing lock; never recreate an unfollowed actor.
        const follows = group(next);
        if (needsUpdate(follows)) { follows.forEach((follow: Follow) => { follow.acknowledged = ids; }); changed = true; }
      }, (next: ExperienceState): boolean => allowed() && needsUpdate(group(next)));
    } catch (e) { throw new AppFailure('sync_cache_write_failed', 'storage'); }
    return changed;
  }
  acknowledge(id: string, matches: (state: ExperienceState) => boolean, field?: string): void {
    this.commitMirrors(id, matches, true, field);
  }
  acknowledgeReplay(work: PendingWork): void {
    const ids = new Set<string>([...work.edits.map((edit: PendingEdit) => edit.id), ...work.positions.map((p: PendingPosition) => p.id)]);
    // All raw IDs and revisions, including superseded entries, must still match under the account lock.
    this.commitMirrors(work.id, (state: ExperienceState): boolean => work.matches(state), true, undefined, ids);
  }
  retainPosition(id: string, revision: number): void {
    let pending: PendingEdit[] = []; let positions: PendingPosition[] = [];
    // Checkpoint saves retain their original storage failure identity; synchronization ACKs classify it separately.
    this.update((next: ExperienceState) => {
      if (!next.positions.some((p: PendingPosition) => p.id === id && p.revision === revision)) { return; }
      this.mergeIntentItems(next, id);
      pending = next.pending.filter((p: PendingEdit) => MediaIdentity.same(p.id, id));
      positions = next.positions.filter((p: PendingPosition) => p.id === id);
      this.materialize(next, id, pending, positions, false);
    });
    if (pending.length || positions.length) {
      try { this.acknowledged?.(pending, positions); } catch (_) { /* The retained journal and catalog/download mirrors are already durable. */ }
    }
  }
  recordDownloadReport(saved: PendingPosition, success: boolean): void {
    if (saved.liveDownload !== true || saved.viewedAt !== undefined || PendingWork.reported(saved) === success) { return; }
    this.update((next: ExperienceState) => {
      for (const point of next.positions) {
        if (PendingWork.samePosition(point, saved)) {
          point.reportedProgress = success ? { id: saved.id, revision: saved.revision, ticks: saved.ticks } : undefined;
        }
      }
    }, (next: ExperienceState): boolean => ExperienceStore.ownsPlayback(next, saved));
  }

  recoverDownloadProgress(): void {
    const live = this.snapshot().positions.filter((p: PendingPosition) => p.liveDownload === true);
    if (!live.length) { return; }
    for (const saved of live) {
      if (!PendingWork.reported(saved)) { continue; }
      // A pending played change can reset the position on the server. Preserve that pair for ordinary replay.
      this.commitMirrors(saved.id, (next: ExperienceState): boolean => ExperienceStore.ownsPlayback(next, saved) &&
        !next.pending.some((edit: PendingEdit) => edit.field === 'played' && MediaIdentity.same(edit.id, saved.id)),
        true, undefined, new Set<string>([saved.id]), true);
    }
    // Keep the original unconfirmed position, including stops interrupted during transmission.
    const interrupted = (p: PendingPosition): boolean => p.liveDownload === true &&
      live.some((saved: PendingPosition) => PendingWork.samePosition(saved, p));
    this.update((next: ExperienceState) => {
      for (const point of next.positions) {
        if (interrupted(point)) {
          point.liveDownload = undefined;
          point.reportedProgress = undefined;
        }
      }
    }, (next: ExperienceState): boolean => next.positions.some(interrupted));
  }

  // A stop owns only its exact position and optional played edit, never a concurrent favorite.
  static ownsPlayback(next: ExperienceState, saved: PendingPosition, played?: boolean): boolean {
    const work = PendingWork.read(next, saved.id);
    if (!work || work.positions.length !== 1 || !PendingWork.samePosition(work.positions[0], saved)) { return false; }
    if (played === undefined) { return true; }
    const edits = work.edits.filter((p: PendingEdit) => p.field === 'played');
    return edits.length === 1 && edits[0].id === saved.id && edits[0].revision === saved.revision &&
      edits[0].value === played && edits[0].localOnly !== true;
  }
  acknowledgePlayback(saved: PendingPosition, played?: boolean): void {
    this.commitMirrors(saved.id, (next: ExperienceState): boolean => ExperienceStore.ownsPlayback(next, saved, played),
      true, played === undefined ? undefined : 'played', new Set<string>([saved.id]), true);
  }
  settleLocalEdits(): void {
    for (const edit of this.snapshot().pending.filter((p: PendingEdit) => p.localOnly === true)) {
      this.acknowledge(edit.id, (next: ExperienceState): boolean => next.pending.some((p: PendingEdit) =>
        p.id === edit.id && p.field === edit.field && p.revision === edit.revision && p.value === edit.value && p.localOnly === true), edit.field);
    }
  }
  retain(id: string, field: string, revision: number): void {
    this.commitMirrors(id, (next: ExperienceState): boolean => next.pending.some((p: PendingEdit) =>
      p.id === id && p.field === field && p.revision === revision), false, field);
  }
  private commitMirrors(id: string, matches: (state: ExperienceState) => boolean, acknowledge: boolean, field?: string,
    ids: Set<string> = new Set<string>([id]), playback: boolean = false): void {
    let pending: PendingEdit[] = []; let positions: PendingPosition[] = [];
    try {
      this.update((next: ExperienceState) => {
        if (!matches(next)) { return; }
        const selected = (edit: PendingEdit): boolean => ids.has(edit.id) && (!playback || edit.field === field);
        pending = next.pending.filter(selected);
        positions = next.positions.filter((p: PendingPosition) => ids.has(p.id));
        if (!pending.length && !positions.length) { return; }
        if (!acknowledge || field !== undefined) { this.mergeIntentItems(next, id); }
        // The durable intent remains the recovery journal until every mirror and the acknowledgement are saved.
        this.materialize(next, id, pending, positions);
        if (acknowledge) {
          next.pending = next.pending.filter((p: PendingEdit) => !selected(p) || (field !== undefined && p.field !== field));
          if (field === undefined || playback) { next.positions = next.positions.filter((p: PendingPosition) => !ids.has(p.id)); }
        }
      });
    } catch (e) { throw new AppFailure('sync_cache_write_failed', 'storage'); }
    if (pending.length || positions.length) {
      if (acknowledge && this.playbackReads.size) {
        // A field-only ACK also updates other mirrors but leaves their intents pending.
        const edits = field === undefined ? pending : pending.filter((p: PendingEdit) => p.field === field);
        const points = field === undefined || playback ? positions : [];
        this.playbackReads.forEach((read: PlaybackRead) => read.remember(edits, points));
      }
      try { this.acknowledged?.(pending, positions); } catch (e) { /* All mirrors are already durable; a UI refresh cannot undo acknowledgement. */ }
    }
  }
  private mergeIntentItems(next: ExperienceState, id: string): void {
    next.positions.forEach((p: PendingPosition) => { if (p.id === id) { p.item = applyPending([p.item], next.pending, next.positions)[0]; } });
    next.pending.forEach((p: PendingEdit) => { if (p.id === id && p.item) { p.item = applyPending([p.item], next.pending, next.positions)[0]; } });
  }
  private materialize(state: ExperienceState, id: string, pending: PendingEdit[], positions: PendingPosition[], includeHome: boolean = true): void {
    const snapshot = this.local.snapshot();
    if (!deletedSeedKeys(state).has(MediaIdentity.key(id)) && !snapshot.items.some((item: MediaItem) => MediaIdentity.same(item.Id, id))) {
      let seed: MediaItem | undefined = undefined; let revision = -1;
      positions.forEach((p: PendingPosition) => { if (p.revision > revision && validMediaItem(p.item)) { seed = p.item; revision = p.revision; } });
      pending.forEach((p: PendingEdit) => { if (p.item && p.revision > revision && validMediaItem(p.item)) { seed = p.item; revision = p.revision; } });
      if (seed) { snapshot.items.push(seed); }
    }
    const previousItems = snapshot.items;
    snapshot.items = applyPending(snapshot.items, pending, positions); snapshot.actors = rankActors(snapshot.items, snapshot.personCache);
    const changedIds = snapshot.items.filter((item: MediaItem, index: number) => item !== previousItems[index]).map((item: MediaItem) => item.Id);
    this.local.saveSnapshot(snapshot, changedIds);
    const records = this.local.downloads();
    records.forEach((record) => { record.item = applyPending([record.item], pending, positions)[0]; });
    this.local.saveDownloads(records);
    // A checkpoint retains its journal; readers overlay it without rewriting the saved server home.
    // Confirmation repairs every mirror before the corresponding journal entries can be removed.
    if (includeHome) {
      const sections = this.local.home();
      sections.forEach((section) => { section.items = applyPending(section.items, pending, positions); });
      this.local.saveHome(sections);
    }
  }
  search(term: string, allowed?: () => boolean): void {
    const value = term.trim().slice(0, SearchHistoryRules.maxTermCodeUnits); if (!value) { return; }
    this.update((next: ExperienceState) => { next.searches = [value, ...next.searches.filter((s: string) => s.toLowerCase() !== value.toLowerCase())].slice(0, SearchHistoryRules.maxEntries); }, (): boolean => allowed === undefined || allowed());
  }
  clearSearches(allowed?: () => boolean): void {
    this.update((next: ExperienceState) => { next.searches = []; }, (): boolean => allowed === undefined || allowed());
  }

}
