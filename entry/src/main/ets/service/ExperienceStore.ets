import { SearchHistoryRules } from '../utils/SearchHistory';
import { ExperienceState, Follow, PendingEdit, PendingPosition, applyPending } from '../utils/Experience';
import { MediaItem } from '../model/Models';
import { rankActors } from '../utils/Protocol';
import { validMediaItem } from '../utils/Cache';
import { LocalStore } from './LocalStore';
import { AppFailure } from '../utils/Failures';
import { CatalogEditTracking, CatalogEditStamp, validCatalogEditTracking, rememberCatalogEdit } from '../utils/CatalogEdits';
import { validCatalogRequestId } from '../utils/CatalogSync';

// Account-scoped, atomic metadata. Mutations publish only after the disk write succeeds.
export class ExperienceStore {
  private local: LocalStore;
  changed: (() => void) | undefined = undefined;
  acknowledged: ((pending: PendingEdit[], positions: PendingPosition[]) => void) | undefined = undefined;
  constructor(local: LocalStore) { this.local = local; }
  snapshot(): ExperienceState { return this.local.experience(); }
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
      if (!known || (previousPositions !== undefined && (!previous || previous.revision !== position.revision || previous.ticks !== position.ticks))) {
        rememberCatalogEdit(tracking, position.id, 'position', position.ticks, position.revision, position.item);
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
          ({ id: position.id, ticks: position.ticks, revision: position.revision, item: position.item })) : undefined;
        this.captureCatalog(state);
        change(state);
        this.captureCatalog(state, previousEdits, previousPositions);
      });
      try { this.changed?.(); } catch (e) { /* A scheduling failure cannot roll back an already durable edit. */ }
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
  endCatalog(requestId: string): void {
    this.update((next: ExperienceState) => { next.catalogTracking = undefined; },
      (next: ExperienceState): boolean => next.catalogTracking?.requestId === requestId);
  }
  acknowledgeActorWorks(personId: string, workIds: string[], allowed: () => boolean = () => true): boolean {
    if (!allowed() || !personId.trim() || !workIds.length || workIds.some((id: string) => !id.trim())) { return false; }
    const ids = Array.from(new Set(workIds));
    const needsUpdate = (follow: Follow | undefined): boolean => {
      if (!follow) { return false; }
      const previous = new Set(follow.acknowledged);
      return previous.size !== ids.length || ids.some((id: string) => !previous.has(id));
    };
    if (!needsUpdate(this.snapshot().follows.find((follow: Follow) => follow.id === personId))) { return false; }
    let changed = false;
    try {
      this.update((next: ExperienceState) => {
        // Recheck the latest follow under LocalStore's account file lock; never recreate an unfollowed actor.
        const follow = next.follows.find((value: Follow) => value.id === personId);
        if (follow && needsUpdate(follow)) { follow.acknowledged = ids; changed = true; }
      }, (next: ExperienceState): boolean => allowed() && needsUpdate(next.follows.find((follow: Follow) => follow.id === personId)));
    } catch (e) { throw new AppFailure('sync_cache_write_failed', 'storage'); }
    return changed;
  }
  acknowledge(id: string, matches: (state: ExperienceState) => boolean, field?: string): void {
    this.commitMirrors(id, matches, true, field);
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
  private commitMirrors(id: string, matches: (state: ExperienceState) => boolean, acknowledge: boolean, field?: string): void {
    let pending: PendingEdit[] = []; let positions: PendingPosition[] = [];
    try {
      this.update((next: ExperienceState) => {
        if (!matches(next)) { return; }
        pending = next.pending.filter((p: PendingEdit) => p.id === id);
        positions = next.positions.filter((p: PendingPosition) => p.id === id);
        if (!pending.length && !positions.length) { return; }
        this.mergeIntentItems(next, id);
        // The durable intent remains the recovery journal until every mirror and the acknowledgement are saved.
        this.materialize(id, pending, positions);
        if (acknowledge) {
          next.pending = next.pending.filter((p: PendingEdit) => p.id !== id || (field !== undefined && p.field !== field));
          if (field === undefined) { next.positions = next.positions.filter((p: PendingPosition) => p.id !== id); }
        }
      });
    } catch (e) { throw new AppFailure('sync_cache_write_failed', 'storage'); }
    if (pending.length || positions.length) {
      try { this.acknowledged?.(pending, positions); } catch (e) { /* All mirrors are already durable; a UI refresh cannot undo acknowledgement. */ }
    }
  }
  private mergeIntentItems(next: ExperienceState, id: string): void {
    next.positions.forEach((p: PendingPosition) => { if (p.id === id) { p.item = applyPending([p.item], next.pending, next.positions)[0]; } });
    next.pending.forEach((p: PendingEdit) => { if (p.id === id && p.item) { p.item = applyPending([p.item], next.pending, next.positions)[0]; } });
  }
  private materialize(id: string, pending: PendingEdit[], positions: PendingPosition[]): void {
    const snapshot = this.local.snapshot();
    if (!snapshot.items.some((item: MediaItem) => item.Id === id)) {
      let seed: MediaItem | undefined = undefined; let revision = -1;
      positions.forEach((p: PendingPosition) => { if (p.revision > revision && validMediaItem(p.item)) { seed = p.item; revision = p.revision; } });
      pending.forEach((p: PendingEdit) => { if (p.item && p.revision > revision && validMediaItem(p.item)) { seed = p.item; revision = p.revision; } });
      if (seed) { snapshot.items.push(seed); }
    }
    snapshot.items = applyPending(snapshot.items, pending, positions); snapshot.actors = rankActors(snapshot.items);
    this.local.saveSnapshot(snapshot);
    const records = this.local.downloads();
    records.forEach((record) => { record.item = applyPending([record.item], pending, positions)[0]; });
    this.local.saveDownloads(records);
    const sections = this.local.home();
    sections.forEach((section) => { section.items = applyPending(section.items, pending, positions); });
    this.local.saveHome(sections);
  }
  search(term: string, allowed?: () => boolean): void {
    const value = term.trim().slice(0, SearchHistoryRules.maxTermCodeUnits); if (!value) { return; }
    this.update((next: ExperienceState) => { next.searches = [value, ...next.searches.filter((s: string) => s.toLowerCase() !== value.toLowerCase())].slice(0, SearchHistoryRules.maxEntries); }, (): boolean => allowed === undefined || allowed());
  }
  clearSearches(allowed?: () => boolean): void {
    this.update((next: ExperienceState) => { next.searches = []; }, (): boolean => allowed === undefined || allowed());
  }

}
