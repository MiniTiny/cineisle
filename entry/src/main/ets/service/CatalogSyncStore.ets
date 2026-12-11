import common from '@ohos.app.ability.common';
import fs from '@ohos.file.fs';
import util from '@ohos.util';
import { Session, MediaItem } from '../model/Models';
import { accountKey } from '../utils/Protocol';
import { AppFailure } from '../utils/Failures';
import { CatalogSyncState, CatalogSyncPage, CatalogSyncIndex, CatalogPublishedCounts, CatalogSyncPhase, CatalogSyncIssue, CatalogScanDeferred, activeCatalogSync,
  validCatalogRequestId, validCatalogSyncState, validCatalogSyncPage, validCatalogSyncIndex, advanceCatalogSync } from '../utils/CatalogSync';
import { LocalStore } from './LocalStore';
import { FileLockErrors } from './FileLockErrors';
import { validCatalogCompletion } from '../utils/CatalogCompletion';
import { CatalogMaterialization, validCatalogMaterialization } from '../utils/CatalogMaterialization';

interface CatalogFileFailure { code?: number }

export class CatalogRunLease {
  private file: fs.File | undefined;
  constructor(file: fs.File) { this.file = file; }
  release(): void {
    const file = this.file; this.file = undefined;
    if (file) { fs.closeSync(file); }
  }
}

// A durable intent is not a disposable media cache: malformed state never becomes an idle success.
export class CatalogSyncStore {
  // @ohos.file.fs numeric error domain; only an absent file means there is no intent.
  private static readonly missingFileCode: number = 13900002;
  private readonly directory: string;
  private readonly owner: string;
  constructor(context: common.Context, session: Session) {
    this.directory = new LocalStore(context, session).directory;
    this.owner = accountKey(session.serverId, session.userId);
  }

  tryRun(): CatalogRunLease | undefined {
    let file: fs.File;
    try {
      file = fs.openSync(`${this.directory}/catalog-sync-run.lock`, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE);
    } catch (_) { throw new AppFailure('catalog_sync_storage_failed', 'storage'); }
    try {
      file.tryLock(true);
      return new CatalogRunLease(file);
    } catch (e) {
      try { fs.closeSync(file); } catch (_) { throw new AppFailure('catalog_sync_storage_failed', 'storage'); }
      if (FileLockErrors.busy(e as Error)) { return undefined; }
      throw new AppFailure('catalog_sync_storage_failed', 'storage');
    }
  }

  snapshot(): CatalogSyncState {
    const path = `${this.directory}/catalog-sync.json`;
    const raw = this.readRaw(path);
    if (raw === undefined) { return new CatalogSyncState(this.owner); }
    let state: CatalogSyncState;
    try { state = JSON.parse(raw) as CatalogSyncState; }
    catch (_) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
    if (!validCatalogSyncState(state, this.owner)) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
    return state;
  }

  private readRaw(path: string): string | undefined {
    try { return fs.readTextSync(path); }
    catch (e) {
      if (e && typeof e === 'object' && (e as CatalogFileFailure).code === CatalogSyncStore.missingFileCode) { return undefined; }
      throw new AppFailure('catalog_sync_storage_failed', 'storage');
    }
  }

  private write<T>(path: string, value: T): void {
    try {
      const raw = JSON.stringify(value);
      const bytes = new util.TextEncoder().encodeInto(raw).length;
      const file = fs.openSync(`${path}.tmp`, fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC);
      try {
        if (fs.writeSync(file.fd, raw) !== bytes) { throw new Error('catalog_short_write'); }
        fs.fsyncSync(file.fd);
      } finally { fs.closeSync(file); }
      fs.renameSync(`${path}.tmp`, path);
    } catch (_) { throw new AppFailure('catalog_sync_storage_failed', 'storage'); }
  }

  private locked<T>(operation: () => T): T {
    try {
      const lock = fs.openSync(`${this.directory}/catalog-sync.lock`, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE);
      try {
        lock.tryLock(true);
        return operation();
      } finally { fs.closeSync(lock); }
    } catch (e) {
      if (e instanceof AppFailure) { throw e; }
      if (e instanceof CatalogScanDeferred) { throw e; }
      throw new AppFailure('catalog_sync_storage_failed', 'storage');
    }
  }
  private change(change: (state: CatalogSyncState) => boolean): CatalogSyncState {
    return this.locked((): CatalogSyncState => {
      const state = this.snapshot();
      if (!change(state)) { return state; }
      if (!validCatalogSyncState(state, this.owner)) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
      this.write<CatalogSyncState>(`${this.directory}/catalog-sync.json`, state); return state;
    });
  }

  // Keep an empty generation directory as a retirement marker: a late caller
  // must never reuse a cleaned request UUID. Only task payloads are disposable.
  cleanup(requestId: string): boolean {
    if (!validCatalogRequestId(requestId)) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
    const lease = this.tryRun(); if (!lease) { return false; }
    try {
      return this.locked((): boolean => {
        const state = this.snapshot();
        if (state.requestId !== requestId || activeCatalogSync(state) || state.phase === CatalogSyncPhase.Idle) { return false; }
        if (state.issue === CatalogSyncIssue.Storage) { this.archivePages(requestId); return true; }
        const directory = this.pageDirectory(requestId);
        const stat = this.stat(directory);
        if (!stat) { fs.mkdirSync(directory); return true; }
        if (!stat.isDirectory() || stat.isSymbolicLink()) { throw new AppFailure('catalog_sync_storage_failed', 'storage'); }
        const names = fs.listFileSync(directory);
        // Validate the whole set before deleting anything; never traverse an unexpected child.
        for (const name of names) {
            if (!/^(?:page-\d+|index-[01]|materialized)\.json(?:\.tmp)?$/.test(name)) { throw new AppFailure('catalog_sync_storage_failed', 'storage'); }
          const entry = fs.lstatSync(`${directory}/${name}`);
          if (!entry.isFile() && !entry.isSymbolicLink()) { throw new AppFailure('catalog_sync_storage_failed', 'storage'); }
        }
        for (const name of names) { fs.unlinkSync(`${directory}/${name}`); }
        return true;
      });
    } finally { lease.release(); }
  }
  private stat(path: string): fs.Stat | undefined {
    try { return fs.lstatSync(path); }
    catch (e) {
      if ((e as CatalogFileFailure)?.code === CatalogSyncStore.missingFileCode) { return undefined; }
      throw new AppFailure('catalog_sync_storage_failed', 'storage');
    }
  }
  private archivePages(requestId: string): void {
    const path = this.pageDirectory(requestId);
    const stat = this.stat(path);
    if (stat) {
      if (this.stat(`${path}.corrupt`)) {
        if (!stat.isDirectory() || stat.isSymbolicLink() || fs.listFileSync(path).length) { throw new AppFailure('catalog_sync_storage_failed', 'storage'); }
        return;
      }
      fs.renameSync(path, `${path}.corrupt`);
    }
    fs.mkdirSync(path);
  }
  private repairable(raw: string): boolean {
    try {
      const state = JSON.parse(raw) as CatalogSyncState;
      return !validCatalogSyncState(state, this.owner) || (!activeCatalogSync(state) && state.phase !== CatalogSyncPhase.Idle);
    } catch (_) { return true; }
  }
  repairToken(expectedRequestId: string): string {
    const raw = this.readRaw(`${this.directory}/catalog-sync.json`);
    if (raw === undefined || !this.repairable(raw)) { throw new AppFailure('sync_cancelled', 'response'); }
    let state: CatalogSyncState | undefined;
    try { state = JSON.parse(raw) as CatalogSyncState; } catch (_) { /* Invalid bytes are selected only with an empty expected ID. */ }
    const valid = !!state && validCatalogSyncState(state, this.owner);
    if (valid ? state!.requestId !== expectedRequestId : expectedRequestId !== '') { throw new AppFailure('sync_cancelled', 'response'); }
    return raw;
  }
  // Explicit repair archives the exact observed bytes; a stale confirmation cannot reset a newer task.
  repair(archiveId: string, expected: string): CatalogSyncState {
    if (!validCatalogRequestId(archiveId)) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
    const lease = this.tryRun(); if (!lease) { throw new AppFailure('sync_active', 'response'); }
    try {
      return this.locked((): CatalogSyncState => {
        const path = `${this.directory}/catalog-sync.json`;
        const raw = this.readRaw(path);
        if (raw === undefined || raw !== expected || !this.repairable(raw)) { throw new AppFailure('sync_cancelled', 'response'); }
        const target = `${path}.corrupt-${archiveId}`;
        if (this.stat(target)) { throw new AppFailure('catalog_sync_storage_failed', 'storage'); }
        let previous: CatalogSyncState | undefined;
        try { previous = JSON.parse(raw) as CatalogSyncState; } catch (_) { /* The original bytes are archived below. */ }
        const repaired = new CatalogSyncState(this.owner);
        if (previous && validCatalogSyncState(previous, this.owner)) { repaired.completion = previous.completion; }
        if (previous?.owner === this.owner && validCatalogRequestId(previous.requestId)) { this.archivePages(previous.requestId); }
        fs.renameSync(path, target);
        if (repaired.completion !== undefined) {
          try { this.write<CatalogSyncState>(path, repaired); }
          catch (e) {
            // Keep the trusted last completion if writing the clean job header fails.
            try { fs.renameSync(target, path); }
            catch (_) { throw new AppFailure('catalog_sync_storage_failed', 'storage'); }
            throw e as Error;
          }
        }
        return repaired;
      });
    } finally { lease.release(); }
  }

  request(requestId: string, nowMs: number): CatalogSyncState {
    if (!validCatalogRequestId(requestId) || !Number.isSafeInteger(nowMs) || nowMs < 0) { throw new Error('catalog_sync_state_invalid'); }
    return this.change((state: CatalogSyncState): boolean => {
      if (activeCatalogSync(state)) { return false; }
      // Never revive an old generation: it may still have a late response or an orphan page.
      if (state.requestId === requestId || fs.accessSync(this.pageDirectory(requestId))) {
        throw new AppFailure('catalog_sync_state_invalid', 'storage');
      }
      const next = new CatalogSyncState(this.owner);
      next.requestId = requestId; next.phase = CatalogSyncPhase.Queued; next.requestedAt = nowMs; next.updatedAt = nowMs;
      // This attempt reset deliberately keeps the previous completion statistics.
      state.version = next.version; state.requestId = next.requestId; state.phase = next.phase; state.issue = next.issue;
      state.requestedAt = next.requestedAt; state.updatedAt = next.updatedAt; state.failures = 0; state.nextRetryAt = 0;
      state.initialized = false; state.libraries = []; state.libraryIndex = 0; state.offset = 0; state.total = -1;
      state.libraryTotals = []; state.pageCount = 0; state.processedItems = 0; state.publishedItems = 0; state.publishedActors = 0;
      return true;
    });
  }

  update(requestId: string, change: (state: CatalogSyncState) => boolean): CatalogSyncState {
    return this.change((state: CatalogSyncState): boolean => state.requestId === requestId && activeCatalogSync(state) && change(state));
  }

  cancel(requestId: string, nowMs: number): CatalogSyncState {
    return this.update(requestId, (state: CatalogSyncState): boolean => {
      state.phase = CatalogSyncPhase.Cancelled; state.issue = CatalogSyncIssue.None;
      state.nextRetryAt = 0; state.updatedAt = nowMs; return true;
    });
  }

  private pageDirectory(requestId: string): string {
    if (!validCatalogRequestId(requestId)) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
    return `${this.directory}/catalog-sync-${requestId}`;
  }
  private pagePath(requestId: string, index: number): string {
    if (!Number.isSafeInteger(index) || index < 0) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
    return `${this.pageDirectory(requestId)}/page-${index}.json`;
  }

  readPage(state: CatalogSyncState, index: number): CatalogSyncPage | undefined {
    if (!validCatalogSyncState(state, this.owner) || !validCatalogRequestId(state.requestId) || index > state.pageCount) {
      throw new AppFailure('catalog_sync_state_invalid', 'storage');
    }
    const path = this.pagePath(state.requestId, index);
    const raw = this.readRaw(path);
    if (raw === undefined) { return undefined; }
    try {
      const page = JSON.parse(raw) as CatalogSyncPage;
      if (!page || !Number.isSafeInteger(page.libraryIndex) || page.libraryIndex < 0 || page.libraryIndex >= state.libraries.length ||
        !Number.isSafeInteger(page.startIndex) || page.startIndex < 0) { throw new Error('catalog_page_shape'); }
      const cursor = new CatalogSyncState(this.owner);
      cursor.requestId = state.requestId; cursor.initialized = true; cursor.libraries = state.libraries;
      cursor.libraryIndex = page.libraryIndex; cursor.offset = page.startIndex;
      if (!validCatalogSyncPage(page, cursor)) { throw new Error('catalog_page_shape'); }
      return page;
    } catch (_) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
  }

  readIndex(state: CatalogSyncState): CatalogSyncIndex {
    if (!validCatalogSyncState(state, this.owner) || !validCatalogRequestId(state.requestId)) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
    if (!state.pageCount) {
      const empty = new CatalogSyncIndex(); empty.requestId = state.requestId; return empty;
    }
    const raw = this.readRaw(`${this.pageDirectory(state.requestId)}/index-${state.pageCount % 2}.json`);
    try {
      if (raw === undefined) { throw new Error('catalog_index_missing'); }
      const index = JSON.parse(raw) as CatalogSyncIndex;
      if (!validCatalogSyncIndex(index, state)) { throw new Error('catalog_index_invalid'); }
      return index;
    } catch (_) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
  }

  readMaterialization(state: CatalogSyncState): CatalogMaterialization | undefined {
    if (!validCatalogSyncState(state, this.owner) || !state.initialized ||
      state.libraryIndex !== state.libraries.length) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
    const raw = this.readRaw(`${this.pageDirectory(state.requestId)}/materialized.json`);
    if (raw === undefined) { return undefined; }
    try {
      const value = JSON.parse(raw) as CatalogMaterialization;
      if (!validCatalogMaterialization(value, state)) { throw new Error('catalog_materialization_invalid'); }
      return value;
    } catch (_) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
  }

  // The runner owns the execution lease. The header lock also excludes cancellation
  // while atomically replacing this generation's checkpoint; no healthy data is written.
  saveMaterialization(expected: CatalogSyncState, value: CatalogMaterialization, permit: () => boolean): boolean {
    return this.locked((): boolean => {
      const state = this.snapshot();
      if (state.requestId !== expected.requestId || state.phase !== CatalogSyncPhase.Running ||
        state.pageCount !== expected.pageCount || !permit()) { return false; }
      if (!state.initialized || state.libraryIndex !== state.libraries.length ||
        !validCatalogMaterialization(value, state)) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
      this.write<CatalogMaterialization>(`${this.pageDirectory(state.requestId)}/materialized.json`, value);
      return true;
    });
  }

  // Page first, then the small atomic header. An unindexed page is recoverable after a failed header write.
  appendPage(page: CatalogSyncPage, expectedPageCount: number, nowMs: number): CatalogSyncState {
    return this.update(page.requestId, (state: CatalogSyncState): boolean => {
      if (state.phase !== CatalogSyncPhase.Running || state.pageCount !== expectedPageCount) { return false; }
      if (!validCatalogSyncPage(page, state)) { throw new AppFailure('sync_incomplete', 'response'); }
      const previous = this.readIndex(state);
      const known = new Set<string>(previous.ids);
      if (page.items.some((item: MediaItem) => known.has(item.Id))) { throw new AppFailure('sync_incomplete', 'response'); }
      const ids = [...previous.ids, ...page.items.map((item: MediaItem) => item.Id)];
      const directory = this.pageDirectory(state.requestId);
      if (!fs.accessSync(directory)) { fs.mkdirSync(directory); }
      this.write<CatalogSyncPage>(this.pagePath(state.requestId, state.pageCount), page);
      advanceCatalogSync(state, page, nowMs);
      const next = new CatalogSyncIndex(); next.requestId = state.requestId;
      next.pageCount = state.pageCount; next.libraryIndex = state.libraryIndex;
      next.ids = state.offset ? ids : [];
      // Two slots retain the header's previous index until the new header is durable.
      this.write<CatalogSyncIndex>(`${directory}/index-${state.pageCount % 2}.json`, next);
      return true;
    });
  }

  complete(requestId: string, expectedPageCount: number, counts: CatalogPublishedCounts, publish: (state: CatalogSyncState) => void, nowMs: number): CatalogSyncState {
    return this.update(requestId, (state: CatalogSyncState): boolean => {
      if (state.phase !== CatalogSyncPhase.Running || !state.initialized || state.libraryIndex !== state.libraries.length ||
        state.pageCount !== expectedPageCount) { return false; }
      if (!Number.isSafeInteger(counts.items) || counts.items < 0 || counts.items > state.processedItems ||
        !Number.isSafeInteger(counts.actors) || counts.actors < 0) { throw new AppFailure('catalog_sync_state_invalid', 'storage'); }
      const completion = counts.completion;
      if (completion !== undefined && (!validCatalogCompletion(completion) || completion.completedAt !== nowMs ||
        completion.actors !== counts.actors || completion.movies + completion.shows + completion.episodes > counts.items)) {
        throw new AppFailure('catalog_sync_state_invalid', 'storage');
      }
      publish(state);
      state.phase = CatalogSyncPhase.Complete; state.issue = CatalogSyncIssue.None; state.nextRetryAt = 0;
      state.publishedItems = counts.items; state.publishedActors = counts.actors; state.updatedAt = nowMs;
      state.completion = completion;
      return true;
    });
  }
}
