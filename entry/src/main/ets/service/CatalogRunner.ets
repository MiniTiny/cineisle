import common from '@ohos.app.ability.common';
import { Session, MediaItem, LibrarySnapshot } from '../model/Models';
import { accountKey } from '../utils/Protocol';
import { AppFailure, authorizationFailure, connectionFailure } from '../utils/Failures';
import { validCatalogEditTracking } from '../utils/CatalogEdits';
import { CatalogWorkPolicy, CatalogSyncState, CatalogSyncPhase, CatalogSyncIssue, CatalogScanDeferred, activeCatalogSync } from '../utils/CatalogSync';
import { JellyfinClient } from './JellyfinClient';
import { LocalStore } from './LocalStore';
import { ExperienceStore } from './ExperienceStore';
import { CatalogSyncStore } from './CatalogSyncStore';
import { CatalogScanner, CatalogScanContext } from './CatalogScanner';
import { CatalogPublisher } from './CatalogPublisher';

export interface CatalogRunOptions {
  context: common.Context;
  session: Session;
  requestId: string;
  allowed: () => Promise<boolean>;
  permit: () => boolean;
  remainingMs: () => number;
  now: () => number;
  progress: (library: MediaItem, current: number, total: number) => void;
}

export class CatalogRunOutcome {
  state: CatalogSyncState;
  snapshot: LibrarySnapshot | undefined;
  error: Error | undefined;
  busy: boolean = false;
  constructor(state: CatalogSyncState) { this.state = state; }
}

class CatalogRunTask {
  options: CatalogRunOptions;
  stopped: boolean = false;
  client: JellyfinClient | undefined;
  progressError: Error | undefined;
  waiting: Set<() => void> = new Set<() => void>();
  work: Promise<CatalogRunOutcome> | undefined;
  constructor(options: CatalogRunOptions) { this.options = options; }
}

// Shared execution for foreground and OS entry points. Scheduling and UI remain separate.
export class CatalogRunner {
  // Native advisory locks alone do not serialize two owners in the same process.
  private static running: Map<string, CatalogRunTask> = new Map<string, CatalogRunTask>();
  private static key(context: common.Context, session: Session): string {
    return `${context.filesDir}/${accountKey(session.serverId, session.userId)}`;
  }
  static busy(context: common.Context, session: Session): boolean { return CatalogRunner.running.has(CatalogRunner.key(context, session)); }
  static async quiesce(context: common.Context, session: Session): Promise<void> {
    const task = CatalogRunner.running.get(CatalogRunner.key(context, session));
    if (!task) { return; }
    CatalogRunner.interrupt(context, session);
    try { await task.work; } catch (_) { /* Explicit repair must also handle a corrupted running journal. */ }
  }

  static run(options: CatalogRunOptions): Promise<CatalogRunOutcome> {
    const key = CatalogRunner.key(options.context, options.session);
    const existing = CatalogRunner.running.get(key);
    if (existing) {
      if (existing.options.requestId !== options.requestId) { return Promise.reject(new AppFailure('sync_active', 'response')); }
      return existing.work!;
    }
    const task = new CatalogRunTask(options);
    task.work = Promise.resolve().then(() => CatalogRunner.execute(task)).finally(() => {
      if (CatalogRunner.running.get(key) === task) { CatalogRunner.running.delete(key); }
    });
    CatalogRunner.running.set(key, task);
    return task.work;
  }

  // OS stop leaves the durable intent resumable; explicit user cancellation is persistent.
  static interrupt(context: common.Context, session: Session): void {
    const task = CatalogRunner.running.get(CatalogRunner.key(context, session));
    if (!task) { return; }
    task.stopped = true;
    task.waiting.forEach((cancel: () => void) => cancel());
    task.client?.closeRequests(new CatalogScanDeferred() as Error);
  }
  static cancel(context: common.Context, session: Session, requestId: string, nowMs: number): CatalogSyncState {
    const state = new CatalogSyncStore(context, session).cancel(requestId, nowMs);
    if (state.requestId === requestId && state.phase === CatalogSyncPhase.Cancelled) {
      const task = CatalogRunner.running.get(CatalogRunner.key(context, session));
      if (task?.options.requestId === requestId) { CatalogRunner.interrupt(context, session); }
    }
    return state;
  }

  private static async execute(task: CatalogRunTask): Promise<CatalogRunOutcome> {
    const options = task.options;
    const store = new CatalogSyncStore(options.context, options.session);
    const lease = store.tryRun();
    if (!lease) { const busy = new CatalogRunOutcome(store.snapshot()); busy.busy = true; return busy; }
    try { return await CatalogRunner.scan(task, store); }
    finally { task.client?.closeRequests(new CatalogScanDeferred() as Error); lease.release(); }
  }

  private static admitted(task: CatalogRunTask): Promise<boolean> {
    const options = task.options;
    if (task.stopped || !options.permit()) { return Promise.resolve(false); }
    const remaining = options.remainingMs();
    if (!Number.isFinite(remaining)) { return Promise.reject(new Error('api_parameter_invalid')); }
    if (remaining < 1) { return Promise.reject(new CatalogScanDeferred()); }
    // Asset/account reads may also be delayed. A late read cannot keep the lease or start HTTP.
    return new Promise<boolean>((resolve, reject) => {
      let settled = false;
      const finish = (): boolean => {
        if (settled) { return false; }
        settled = true; clearTimeout(timer); task.waiting.delete(cancel); return true;
      };
      const cancel = (): void => { if (finish()) { reject(new CatalogScanDeferred()); } };
      const timer = setTimeout(cancel, Math.floor(remaining));
      task.waiting.add(cancel);
      Promise.resolve().then(() => options.allowed()).then((allowed: boolean) => {
        if (settled) { return; }
        const expired = options.remainingMs() < 1;
        const permitted = allowed && !task.stopped && options.permit();
        if (finish()) {
          if (expired) { reject(new CatalogScanDeferred()); }
          else { resolve(permitted); }
        }
      }).catch((error: Error) => { if (finish()) { reject(error); } });
    });
  }

  private static async scan(task: CatalogRunTask, store: CatalogSyncStore): Promise<CatalogRunOutcome> {
    const options = task.options;
    const local = new LocalStore(options.context, options.session);
    const experience = new ExperienceStore(local);
    const current = (): boolean => !task.stopped && options.permit();
    const exhausted = (): boolean => options.remainingMs() < 1;
    const check = (): Promise<boolean> => CatalogRunner.admitted(task);
    const context: CatalogScanContext = {
      permit: current, allowed: check, exhausted: exhausted, now: options.now, nonBlockingTransfer: true,
      progress: (library: MediaItem, count: number, total: number): void => {
        try { options.progress(library, count, total); }
        catch (e) { task.progressError = e as Error; throw e as Error; }
      }
    };
    let state = store.snapshot();
    if (state.requestId !== options.requestId || !activeCatalogSync(state) ||
      (state.phase === CatalogSyncPhase.Waiting && state.nextRetryAt > options.now())) { return new CatalogRunOutcome(state); }
    try {
      if (!await check()) { return new CatalogRunOutcome(state); }
      if (exhausted()) { throw new CatalogScanDeferred(); }
      state = store.update(options.requestId, (next: CatalogSyncState): boolean => {
        next.phase = CatalogSyncPhase.Running; next.issue = CatalogSyncIssue.None;
        next.nextRetryAt = 0; next.updatedAt = options.now(); return true;
      });
      const initialized = await local.tryTransfer(async () => {
        await CatalogScanner.current(store, options.requestId, context, state);
        if (exhausted()) { throw new CatalogScanDeferred(); }
        if (state.initialized && !validCatalogEditTracking(experience.snapshot().catalogTracking, options.requestId)) {
          throw new AppFailure('catalog_sync_state_invalid', 'storage');
        }
        // Tracking is durable before version/account/library reads; a cold slice keeps its ACK history.
        try { experience.beginCatalog(options.requestId); }
        catch (e) {
          if (e instanceof AppFailure) { throw e; }
          throw new AppFailure('catalog_sync_storage_failed', 'storage');
        }
      });
      if (!initialized) { throw new CatalogScanDeferred(); }
      await CatalogScanner.current(store, options.requestId, context, state);
      state = store.prepareTyped(options.requestId, options.now(), current);
      await CatalogScanner.current(store, options.requestId, context, state);
      const source = options.session;
      const session = new Session();
      session.server = source.server; session.serverId = source.serverId; session.userId = source.userId;
      session.deviceId = source.deviceId; session.token = source.token; session.userName = source.userName;
      session.addresses = [...(source.addresses ?? [source.server])];
      const client = new JellyfinClient(session, '', { remainingMs: options.remainingMs,
          requestCapMs: CatalogWorkPolicy.metadataTimeoutMs, exhausted: (): Error => new CatalogScanDeferred(),
          admit: async (): Promise<void> => {
            if (!await check()) { throw new CatalogScanDeferred(); }
          } });
      task.client = client;
      await client.validateAccount();
      await CatalogScanner.current(store, options.requestId, context, state);
      const result = await CatalogScanner.scan(client, store, options.requestId, context);
      const snapshot = await CatalogPublisher.publish(local, store, result, context);
      if (!snapshot) {
        store.update(options.requestId, (next: CatalogSyncState): boolean => {
          next.phase = CatalogSyncPhase.Queued; next.issue = CatalogSyncIssue.None; next.updatedAt = options.now(); return true;
        });
      }
      const outcome = new CatalogRunOutcome(store.snapshot()); outcome.snapshot = snapshot; return outcome;
    } catch (e) {
      const error = e as Error;
      state = store.snapshot();
      if (state.requestId === options.requestId && activeCatalogSync(state)) {
        const deferred = error instanceof CatalogScanDeferred || task.stopped || exhausted() || error === task.progressError;
        // A revoked/changed owner cannot publish late metadata, including failure counters.
        if (task.stopped || (deferred && options.permit()) || await check()) {
          state = store.update(options.requestId, (next: CatalogSyncState): boolean => {
            next.updatedAt = options.now(); next.nextRetryAt = 0;
            if (deferred) { next.phase = CatalogSyncPhase.Queued; next.issue = CatalogSyncIssue.None; }
            else if (authorizationFailure(error)) { next.phase = CatalogSyncPhase.Blocked; next.issue = CatalogSyncIssue.Authentication; }
            else if (connectionFailure(error)) {
              next.failures += 1; next.issue = CatalogSyncIssue.Network;
              next.phase = next.failures <= CatalogWorkPolicy.maxRetries ? CatalogSyncPhase.Waiting : CatalogSyncPhase.Failed;
              if (next.phase === CatalogSyncPhase.Waiting) { next.nextRetryAt = CatalogWorkPolicy.retryAt(options.now(), next.failures); }
            } else {
              next.phase = CatalogSyncPhase.Failed;
              next.issue = error instanceof AppFailure && error.category === 'storage' ? CatalogSyncIssue.Storage : CatalogSyncIssue.Data;
            }
            return true;
          });
        }
      }
      const outcome = new CatalogRunOutcome(state);
      if (!(error instanceof CatalogScanDeferred) || task.progressError) { outcome.error = error as Error; }
      return outcome;
    }
  }
}
