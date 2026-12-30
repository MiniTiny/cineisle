import { FavoriteRefresh, reconcileFavorites } from '../utils/FavoriteRefresh';
import { MediaIdentity } from '../utils/MediaIdentity';
import { CatalogPeople } from '../utils/CatalogPeople';
import { rememberCatalogEdit, validCatalogEditTracking } from '../utils/CatalogEdits';
import { IntroEntry, validIntroEntries } from '../utils/Intro';
import fs from '@ohos.file.fs';
import util from '@ohos.util';
import common from '@ohos.app.ability.common';
import { DownloadRecord, LibraryMembership, LibrarySnapshot, MediaItem, Session, HomeSection } from '../model/Models';
import { accountKey, rankActors } from '../utils/Protocol';
import { validDownloads, validSnapshot, validMediaItem } from '../utils/Cache';
import { ExperienceState, PlaybackPoint, ProgressRecovery, PendingWork, applyPlaybackPositions, onlinePositions, deletedSeedKeys, validExperience } from '../utils/Experience';
import { SeasonDownloadBatch } from '../utils/SeasonDownloadBatch';
import { SeasonRetry } from '../utils/SeasonRetry';
import { AppFailure } from '../utils/Failures';
import { FileLockErrors } from './FileLockErrors';

export class LocalStore {
  private static transfers: Map<string, Promise<void>> = new Map();
  private static readonly snapshotWriteLock: string = 'library-write.lock';
  readonly directory: string;
  recovered: boolean = false;
  constructor(context: common.Context, session: Session) {
    this.directory = `${context.filesDir}/${accountKey(session.serverId, session.userId)}`;
    if (!fs.accessSync(this.directory)) { fs.mkdirSync(this.directory); }
  }

  private read<T>(name: string, fallback: T, validate: (value: T) => boolean): T {
    const path = `${this.directory}/${name}.json`;
    if (!fs.accessSync(path)) { return fallback; }
    const source = fs.readTextSync(path);
    try {
      const value = JSON.parse(source) as T;
      if (validate(value)) { return value; }
    } catch (e) {
      // Preserve malformed metadata before rebuilding it. Video files are never removed here.
    }
    let backup = `${path}.corrupt-${Date.now()}`;
    while (fs.accessSync(backup)) { backup += '-1'; }
    try { fs.renameSync(path, backup); } catch (e) { throw new Error('cache_recovery_failed'); }
    this.recovered = true;
    return fallback;
  }

  // Bound the temporary encoding buffer even when publishing the full library.
  private static utf8Bytes(data: string): number {
    const encoder = new util.TextEncoder();
    const chunkCodeUnits = 64 * 1024;
    let bytes = 0;
    let start = 0;
    while (start < data.length) {
      let end = Math.min(start + chunkCodeUnits, data.length);
      // Keep both halves of a surrogate pair in the same chunk.
      const last = data.charCodeAt(end - 1);
      if (end < data.length && last >= 0xD800 && last <= 0xDBFF) { end--; }
      bytes += encoder.encodeInto(data.slice(start, end)).byteLength;
      start = end;
    }
    return bytes;
  }

  private write<T>(name: string, value: T): void {
    const path = `${this.directory}/${name}.json`;
    const file = fs.openSync(path + '.tmp', fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC);
    try {
      const data = JSON.stringify(value);
      const written = fs.writeSync(file.fd, data);
      if (written !== LocalStore.utf8Bytes(data)) {
        throw new AppFailure('sync_cache_write_failed', 'storage');
      }
      fs.fsyncSync(file.fd);
    } finally { fs.closeSync(file); }
    fs.renameSync(path + '.tmp', path);
  }

  private checkpointPositions(): PlaybackPoint[] {
    const state = this.experience();
    const positions: PlaybackPoint[] = state.positions.filter((p) => p.checkpointOnly === true);
    // A live online session may have advanced past an earlier offline checkpoint.
    return positions.concat(onlinePositions(state));
  }
  snapshot(): LibrarySnapshot {
    const snapshot = this.read<LibrarySnapshot>('library', new LibrarySnapshot(), validSnapshot);
    snapshot.libraries = snapshot.libraries ?? []; snapshot.memberships = snapshot.memberships ?? [];
    applyPlaybackPositions(snapshot.items, this.checkpointPositions());
    return snapshot;
  }
  private updateSnapshot(change: (current: LibrarySnapshot) => LibrarySnapshot, persist?: (current: LibrarySnapshot) => boolean): LibrarySnapshot {
    const lock = fs.openSync(this.directory + '/' + LocalStore.snapshotWriteLock, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE);
    try {
      lock.tryLock(true);
      const current = this.snapshot(); const snapshot = change(current);
      if (snapshot.personCache !== undefined) {
        snapshot.actors = rankActors(snapshot.items, snapshot.personCache);
        if (!validSnapshot(snapshot)) { throw new Error('catalog_sync_state_invalid'); }
      }
      if (!persist || persist(current)) { this.write<LibrarySnapshot>('library', snapshot); }
      return snapshot;
    } finally { fs.closeSync(lock); }
  }
  saveSnapshot(snapshot: LibrarySnapshot, changedIds?: string[]): void {
    this.updateSnapshot((current: LibrarySnapshot): LibrarySnapshot => {
      // Once the typed catalog is authoritative, mirror writers own user data, not its membership or remote metadata.
      if (current.personCache?.catalogComplete === true) {
        const changes = new Map<string, MediaItem>();
        const ids = changedIds === undefined ? undefined : new Set<string>(changedIds.map((id: string) => MediaIdentity.key(id)));
        snapshot.items.forEach((item: MediaItem) => { if (!ids || ids.has(MediaIdentity.key(item.Id))) { changes.set(MediaIdentity.key(item.Id), item); } });
        snapshot.items = current.items.map((item: MediaItem): MediaItem => {
          const change = changes.get(MediaIdentity.key(item.Id)); if (!change) { return item; }
          const updated = JSON.parse(JSON.stringify(item)) as MediaItem;
          updated.UserData = change.UserData; return updated;
        });
        snapshot.syncedAt = current.syncedAt; snapshot.libraries = current.libraries; snapshot.memberships = current.memberships;
      }
      if (current.personCache !== undefined) { snapshot.personCache = current.personCache; }
      return snapshot;
    });
  }
  saveFavorites(online: MediaItem[], current: () => boolean): FavoriteRefresh {
    let result: FavoriteRefresh | undefined = undefined;
    // Match catalog publication's lock order. Pending edits and the latest disk snapshot
    // can both have changed while the server was paging.
    try {
      this.lockExperience((state: ExperienceState) => {
        let favorites: MediaItem[] = [];
        const snapshot = this.updateSnapshot((catalog: LibrarySnapshot): LibrarySnapshot => {
          if (!current()) { throw new Error('login_required'); }
          favorites = reconcileFavorites(catalog, online, state);
          return catalog;
        });
        result = { snapshot: snapshot, favorites: favorites, state: state };
      }, false);
    } catch (e) {
      if (!current()) { throw new Error('login_required'); }
      throw new AppFailure('sync_cache_write_failed', 'storage');
    }
    if (!result) { throw new AppFailure('sync_cache_write_failed', 'storage'); }
    return result;
  }
  saveCatalogSnapshot(snapshot: LibrarySnapshot): void { this.updateSnapshot(() => snapshot); }
  static withoutSnapshotItems(source: LibrarySnapshot, ids: string[]): LibrarySnapshot {
    const removed = new Set<string>(ids.map((id: string) => MediaIdentity.key(id)));
    const snapshot = new LibrarySnapshot();
    snapshot.syncedAt = source.syncedAt;
    snapshot.libraries = source.libraries;
    snapshot.items = source.items.filter((item: MediaItem) => !removed.has(MediaIdentity.key(item.Id)));
    snapshot.memberships = source.memberships.map((membership: LibraryMembership): LibraryMembership =>
      ({ libraryId: membership.libraryId, itemIds: membership.itemIds.filter((id: string) => !removed.has(MediaIdentity.key(id))) }));
    if (source.personCache !== undefined) {
      const people = new CatalogPeople(source.personCache);
      for (const id of ids) { people.forgetItem(id); }
      snapshot.personCache = people.snapshot();
    }
    snapshot.actors = rankActors(snapshot.items, snapshot.personCache);
    return snapshot;
  }

  removeSnapshotItem(id: string, legacySnapshot?: LibrarySnapshot, downloads: DownloadRecord[] = []): LibrarySnapshot {
    // Record the confirmed removal before replacing the library. A resumed scan may have
    // already read this movie even when it has never appeared in the local snapshot.
    this.lockExperience((state: ExperienceState) => {
      const tracking = state.catalogTracking;
      const live = onlinePositions(state);
      const kept = live.filter((p: PlaybackPoint) => !MediaIdentity.same(p.id, id));
      let changed = kept.length !== live.length;
      if (changed) { state.onlineProgress = kept.length ? kept : undefined; }
      if (tracking && validCatalogEditTracking(tracking)) {
        const removed = tracking.removedIds ?? [];
        if (!removed.some((value: string) => MediaIdentity.same(value, id))) {
          removed.push(id);
          tracking.removedIds = removed;
          changed = true;
        }
      }
      // Only local sources that can supply a missing item need protection beyond this scan.
      const sources = new Set<string>();
      state.pending.forEach((edit) => sources.add(MediaIdentity.key(edit.id)));
      state.positions.forEach((position) => sources.add(MediaIdentity.key(position.id)));
      downloads.forEach((record: DownloadRecord) => sources.add(MediaIdentity.key(record.id)));
      const excluded = deletedSeedKeys(state);
      const key = MediaIdentity.key(id);
      if (sources.has(key) && !excluded.has(key)) { excluded.add(key); changed = true; }
      const retained = Array.from(excluded).filter((value: string) => sources.has(value));
      if (changed || retained.length !== excluded.size) {
        state.deletedSeedIds = retained.length ? retained : undefined;
        this.saveExperience(state);
      }
    }, false);
    // Favorites can already have a file before the first sync. Prune it independently
    // so an in-memory seed cannot create a catalog or replace unrelated disk entries.
    const unsynced = !!legacySnapshot && !legacySnapshot.syncedAt && legacySnapshot.personCache === undefined;
    const updated = this.updateSnapshot((current: LibrarySnapshot): LibrarySnapshot => LocalStore.withoutSnapshotItems(
      !unsynced && current.personCache === undefined && legacySnapshot ? legacySnapshot : current, [id]),
      (current: LibrarySnapshot): boolean => !unsynced || current.personCache !== undefined ||
        current.items.some((item: MediaItem) => MediaIdentity.same(item.Id, id)));
    if (unsynced && legacySnapshot && updated.personCache === undefined && !updated.syncedAt) {
      return LocalStore.withoutSnapshotItems(legacySnapshot, [id]);
    }
    return updated;
  }
  downloads(): DownloadRecord[] {
    const records = this.read<DownloadRecord[]>('downloads', [], (rows: DownloadRecord[]) => validDownloads(rows, this.directory));
    // A corrupt optional selection hint must not discard the user's downloads.
    for (const record of records) {
      if (record.batchSeasonId !== undefined && !SeasonDownloadBatch.belongs(record, record.batchSeasonId)) {
        record.batchSeasonId = undefined;
      }
      // A damaged retry deadline cannot turn into an immediate network request.
      if (record.seasonPreparation !== undefined && !SeasonRetry.valid(record, this.directory, Date.now())) {
        record.seasonPreparation = undefined;
        if (record.state === 'queued') { record.state = 'failed'; record.failure = 'download_create_failed'; }
      }
    }
    applyPlaybackPositions(records.map((record: DownloadRecord) => record.item), this.checkpointPositions());
    return records;
  }
  saveDownloads(records: DownloadRecord[]): void { this.write<DownloadRecord[]>('downloads', records); }
  intros(): IntroEntry[] { return this.read<IntroEntry[]>('intros', [], validIntroEntries); }
  saveIntros(entries: IntroEntry[]): void { this.write<IntroEntry[]>('intros', entries); }
  experience(): ExperienceState { return this.read<ExperienceState>('experience', new ExperienceState(), validExperience); }
  // Instance-local invalidation only. Include direct playback writes that bypass ExperienceStore.changed.
  private experienceWrites: number = 0;
  get experienceRevision(): number { return this.experienceWrites; }
  saveExperience(value: ExperienceState): void {
    this.write<ExperienceState>('experience', value);
    ++this.experienceWrites;
  }
  changeExperience(change: (next: ExperienceState) => void): ExperienceState {
    return this.lockExperience((next: ExperienceState) => { change(next); this.saveExperience(next); }, false)!;
  }
  // A budgeted catalog yields on account-lock contention; operation/storage errors still escape.
  tryExperienceLock(operation: (current: ExperienceState) => void): boolean {
    return this.lockExperience(operation, true) !== undefined;
  }
  private lockExperience(operation: (current: ExperienceState) => void, deferBusy: boolean): ExperienceState | undefined {
    let lock: fs.File;
    try { lock = fs.openSync(`${this.directory}/experience.lock`, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE); }
    catch (e) { if (deferBusy) { throw new AppFailure('sync_cache_write_failed', 'storage'); } throw e as Error; }
    try {
      try { lock.tryLock(true); }
      catch (e) {
        if (deferBusy) {
          if (FileLockErrors.busy(e as Error)) { return undefined; }
          throw new AppFailure('sync_cache_write_failed', 'storage');
        }
        throw e as Error;
      }
      const current = this.experience(); operation(current); return current;
    } finally { fs.closeSync(lock); }
  }
  transfer(operation: () => Promise<void>): Promise<void> {
    const key = this.directory;
    const result = (LocalStore.transfers.get(key) ?? Promise.resolve()).then(async () => {
      const lock = fs.openSync(`${key}/sync-transfer.lock`, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE);
      try { await lock.lock(true); await operation(); } finally { fs.closeSync(lock); }
    });
    const settled = result.then(() => {}, () => {}); LocalStore.transfers.set(key, settled);
    settled.then(() => { if (LocalStore.transfers.get(key) === settled) { LocalStore.transfers.delete(key); } });
    return result;
  }
  // A budgeted worker yields instead of waiting behind another transfer. The same
  // process queue still protects POSIX advisory-lock semantics within this process.
  tryTransfer(operation: () => Promise<void>): Promise<boolean> {
    const key = this.directory;
    if (LocalStore.transfers.has(key)) { return Promise.resolve(false); }
    const result = Promise.resolve().then(async (): Promise<boolean> => {
      let lock: fs.File;
      try { lock = fs.openSync(`${key}/sync-transfer.lock`, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE); }
      catch (e) { throw new AppFailure('sync_cache_write_failed', 'storage'); }
      try {
        try { lock.tryLock(true); }
        catch (e) {
          if (FileLockErrors.busy(e as Error)) { return false; }
          throw new AppFailure('sync_cache_write_failed', 'storage');
        }
        await operation(); return true;
      } finally {
        try { fs.closeSync(lock); } catch (e) { throw new AppFailure('sync_cache_write_failed', 'storage'); }
      }
    });
    const settled = result.then(() => {}, () => {}); LocalStore.transfers.set(key, settled);
    settled.then(() => { if (LocalStore.transfers.get(key) === settled) { LocalStore.transfers.delete(key); } });
    return result;
  }
  home(): HomeSection[] {
    const home = this.read<HomeSection[]>('home', [], (sections: HomeSection[]) => Array.isArray(sections) && sections.every((s: HomeSection) =>
      !!s && typeof s.id === 'string' && typeof s.kind === 'string' && typeof s.name === 'string' && typeof s.libraryId === 'string' && Array.isArray(s.items) && s.items.every(validMediaItem)));
    const live = onlinePositions(this.experience());
    home.forEach((section: HomeSection) => applyPlaybackPositions(section.items, live));
    return home;
  }
  recordProgressResult(id: string, revision: number, recovery?: ProgressRecovery): void {
    // Successful periodic reports normally have nothing to clear. Avoid taking a second writer lock for those.
    if (recovery === undefined && !onlinePositions(this.experience()).some((p) =>
      p.recovery !== undefined && p.revision === revision && MediaIdentity.same(p.id, id))) { return; }
    this.lockExperience((state: ExperienceState) => {
      const point = onlinePositions(state).find((p) => p.revision === revision && MediaIdentity.same(p.id, id));
      if (!point || point.recovery === recovery) { return; }
      if (point.recovery === ProgressRecovery.Blocked && recovery === ProgressRecovery.Retry) { return; }
      point.recovery = recovery;
      this.saveExperience(state);
    }, false);
  }

  // A process may have ended before Stopped. Fold only into existing mirrors, once, before
  // allowing another server refresh to supply the position. A partial write leaves the journal intact.
  recoverOnlineProgress(): void {
    if (!onlinePositions(this.experience()).length) { return; }
    this.lockExperience((state: ExperienceState) => {
      const live = onlinePositions(state);
      if (!live.length) { return; }
      const ids = new Set<string>(live.map((p: PlaybackPoint) => MediaIdentity.key(p.id)));
      const matches = (item: MediaItem): boolean => ids.has(MediaIdentity.key(item.Id));
      const snapshot = this.updateSnapshot((current: LibrarySnapshot): LibrarySnapshot => current,
        (current: LibrarySnapshot): boolean => current.items.some(matches));
      const records = this.downloads();
      if (records.some((record: DownloadRecord) => matches(record.item))) { this.saveDownloads(records); }
      const sections = this.home();
      if (sections.some((section: HomeSection) => section.items.some(matches))) { this.saveHome(sections); }
      // Only an explicit report failure can add work. Unknown results and legacy points remain local.
      // Recover from owned media, never from an arbitrary ID in an auxiliary record.
      const deleted = deletedSeedKeys(state);
      for (const progress of live) {
        let pending = PendingWork.read(state, progress.id)?.position;
        const failed = progress.recovery === ProgressRecovery.Retry || progress.recovery === ProgressRecovery.Blocked;
        if (!pending && failed && !deleted.has(MediaIdentity.key(progress.id))) {
          const belongs = (item: MediaItem): boolean => MediaIdentity.same(item.Id, progress.id) &&
            (item.Type === 'Movie' || item.Type === 'Episode');
          let item = snapshot.items.find(belongs) ?? records.find((record: DownloadRecord) => belongs(record.item))?.item;
          for (const section of sections) {
            if (item) { break; }
            item = section.items.find(belongs);
          }
          if (!item) { continue; }
          pending = { id: item.Id, ticks: progress.ticks, revision: progress.revision, item: item };
          state.positions.push(pending);
        }
        if (!pending) { continue; }
        if (progress.recovery === ProgressRecovery.Blocked) { state.syncBlocked = true; }
        // Preserve the earlier stop's viewed date, played edit and retry limits.
        pending.ticks = progress.ticks;
        pending.revision = Math.max(pending.revision, progress.revision);
        applyPlaybackPositions([pending.item], [progress]);
        if (state.catalogTracking && validCatalogEditTracking(state.catalogTracking)) {
          rememberCatalogEdit(state.catalogTracking, pending.id, 'position', pending.ticks, pending.revision, pending.item, pending.viewedAt);
        }
      }
      state.onlineProgress = undefined;
      this.saveExperience(state);
    }, false);
  }
  removeHomeItem(id: string): void {
    // A playback or edit acknowledgement also reads and rewrites this file under the account lock.
    this.lockExperience(() => {
      let changed = false;
      const sections = this.home().filter((section: HomeSection) => {
        const kept = section.items.filter((item: MediaItem) => !MediaIdentity.same(item.Id, id));
        if (kept.length === section.items.length) { return true; }
        changed = true;
        section.items = kept;
        return kept.length > 0;
      });
      if (changed) { this.saveHome(sections); }
    }, false);
  }
  saveHome(sections: HomeSection[]): void { this.write<HomeSection[]>('home', sections); }
}
