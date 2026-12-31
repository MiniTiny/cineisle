import common from '@ohos.app.ability.common';
import workScheduler from '@ohos.resourceschedule.workScheduler';
import connection from '@ohos.net.connection';
import { BusinessError } from '@ohos.base';
import { AppLock } from './AppLock';
import { NetworkPreferences } from './NetworkPreferences';
import { NetworkPolicy } from '../utils/NetworkOptions';
import { SessionStore } from './SessionStore';
import { LocalStore } from './LocalStore';
import { ExperienceStore } from './ExperienceStore';
import { JellyfinClient } from './JellyfinClient';
import { ExperienceState, PendingEdit, PendingPosition, PendingWork, connectionFailure } from '../utils/Experience';
import { Session } from '../model/Models';
import { sessionKey } from '../utils/Accounts';
import { authorizationFailure, failureCode } from '../utils/Failures';
import { SyncRetryPolicy, SyncSchedule } from '../utils/SyncPolicy';

export interface SyncOwner { client: JellyfinClient; local: LocalStore; store: ExperienceStore }
interface ReplayFailure { intent: PendingWork; retryable: boolean }
interface SyncChange { store: ExperienceStore; state: ExperienceState }
// The OS stores only a fixed job identity. Credentials remain in Asset, intents in account-private files.
export class PendingSync {
  // Literal StorageLink subscribers are checked against this publisher contract.
  private static readonly issueStateKey: string = 'cineIsleSyncIssue';

  static get busy(): boolean { return !!PendingSync.running; }
  static readonly WORK_ID: number = 1701;
  static readonly ABILITY: string = 'PendingSyncAbility';
  static issue: string = '';
  private static context: common.Context | undefined = undefined;
  private static owner: (() => SyncOwner | undefined) | undefined = undefined;
  private static running: Promise<void> | undefined = undefined;
  private static generation: number = 0;
  private static interactive: boolean = false;
  private static timer: number = -1;
  private static net: connection.NetConnection | undefined = undefined;
  private static jobs: Promise<void> = Promise.resolve();
  private static scheduleUnavailable: boolean = false;
  private static readonly replayCounts: Map<ExperienceStore, number> = new Map<ExperienceStore, number>();
  static activityChanged: ((store: ExperienceStore) => void) | undefined = undefined;

  static replaying(store?: ExperienceStore): boolean {
    return !!store && PendingSync.replayCounts.has(store);
  }
  private static publishActivity(store: ExperienceStore): void {
    try { PendingSync.activityChanged?.(store); } catch (e) { /* A detached view cannot cancel replay. */ }
  }
  // Manual, catalog and automatic attempts may queue behind each other for one account.
  static beginReplay(store: ExperienceStore): () => void {
    const count = PendingSync.replayCounts.get(store) ?? 0;
    PendingSync.replayCounts.set(store, count + 1);
    if (!count) { PendingSync.publishActivity(store); }
    let finished = false;
    return (): void => {
      if (finished) { return; }
      finished = true;
      const remaining = (PendingSync.replayCounts.get(store) ?? 1) - 1;
      if (remaining > 0) { PendingSync.replayCounts.set(store, remaining); return; }
      PendingSync.replayCounts.delete(store);
      PendingSync.publishActivity(store);
    };
  }

  private static accountIssue(state: ExperienceState, interrupted: boolean): string {
    if (!PendingWork.countItems(state)) { return ''; }
    if (state.syncBlocked) { return 'sync_auth_required'; }
    if ((state.syncAttempts ?? 0) >= SyncRetryPolicy.maxAttempts) { return 'sync_retry_exhausted'; }
    if ((state.syncNextAt ?? 0) > 0 || interrupted) { return 'sync_retry_waiting'; }
    return '';
  }

  // The worker drains all saved accounts. Only the current UI owner supplies its notice.
  private static refreshIssue(committed?: SyncChange, interrupted?: ExperienceStore): void {
    const active = PendingSync.owner?.();
    let issue = '';
    if (active && AppLock.permit()) {
      if (PendingSync.scheduleUnavailable) {
        issue = 'sync_schedule_unavailable';
      } else {
        try {
          const state = committed && committed.store === active.store ? committed.state : active.store.snapshot();
          issue = PendingSync.accountIssue(state, active.store === interrupted);
        } catch (e) {
          issue = 'sync_retry_waiting';
        }
      }
    }
    if (PendingSync.issue === issue) { return; }
    try {
      AppStorage.setOrCreate(PendingSync.issueStateKey, issue);
      PendingSync.issue = issue;
    } catch (e) {
      // A worker without UI storage must still schedule and drain. Retry publication on the next wake.
    }
  }

  private static scheduleStatus(unavailable: boolean): void {
    if (PendingSync.scheduleUnavailable === unavailable) { return; }
    PendingSync.scheduleUnavailable = unavailable;
    PendingSync.refreshIssue();
  }

  static configure(context: common.Context, owner?: () => SyncOwner | undefined): void {
    PendingSync.context = context;
    if (owner) {
      PendingSync.owner = owner;
      PendingSync.interactive = true;
      PendingSync.refreshIssue();
    }
    if (owner && !PendingSync.net && canIUse('SystemCapability.Communication.NetManager.Core')) {
      try {
        const net = connection.createNetConnection(); PendingSync.net = net;
        net.on('netAvailable', () => PendingSync.wake());
        net.register((error: BusinessError) => { if (error) { net.unregister(() => {}); PendingSync.net = undefined; } });
      } catch (e) { PendingSync.net = undefined; }
    }
  }
  static foreground(): void { PendingSync.interactive = true; PendingSync.wake(); }
  static background(): void { PendingSync.interactive = false; PendingSync.clearTimer(); PendingSync.wake(); }
  static stop(): void { ++PendingSync.generation; PendingSync.clearTimer(); }
  private static clearTimer(): void { if (PendingSync.timer >= 0) { clearTimeout(PendingSync.timer); PendingSync.timer = -1; } }
  static wake(committed?: SyncChange): void {
    if (!PendingSync.context) { return; }
    PendingSync.refreshIssue(committed);
    PendingSync.reconcile();
    if (!PendingSync.interactive || !AppLock.permit()) { return; }
    PendingSync.clearTimer();
    PendingSync.timer = setTimeout(() => { PendingSync.timer = -1; PendingSync.run().catch(() => {}); }, SyncSchedule.wakeDebounceMs);
  }
  private static work(): workScheduler.WorkInfo {
    return { workId: PendingSync.WORK_ID, bundleName: PendingSync.context!.applicationInfo.name, abilityName: PendingSync.ABILITY,
      isPersisted: true, networkType: workScheduler.NetworkType.NETWORK_TYPE_ANY, isRepeat: true, repeatCycleTime: SyncSchedule.repeatCycleMs };
  }
  // An account may be removed after list(). Other vault errors must still stop scheduling.
  private static async savedSession(key: string): Promise<Session | undefined> {
    try { return await SessionStore.get(key); }
    catch (e) {
      if (failureCode(e as Error) === 'account_not_found') { return undefined; }
      throw e as Error;
    }
  }

  private static reconcile(): void {
    PendingSync.jobs = PendingSync.jobs.then(async () => {
      if (!PendingSync.context || !canIUse('SystemCapability.ResourceSchedule.WorkScheduler')) { PendingSync.scheduleStatus(true); return; }
      try {
        let pending = false;
        for (const account of await SessionStore.list()) {
          const session = await PendingSync.savedSession(account.key);
          if (!session) { continue; }
          const state = new LocalStore(PendingSync.context, session).experience();
          if (!state.offline && !state.syncBlocked && (state.syncAttempts ?? 0) < SyncRetryPolicy.maxAttempts && PendingWork.replayReady(state)) { pending = true; break; }
        }
        let existing: workScheduler.WorkInfo | undefined;
        try { existing = await workScheduler.getWorkStatus(PendingSync.WORK_ID); } catch (e) { /* Not registered. */ }
        if (pending && !existing) { workScheduler.startWork(PendingSync.work()); }
        else if (!pending && existing) { workScheduler.stopWork(existing, true); }
        PendingSync.scheduleStatus(false);
      } catch (e) { PendingSync.scheduleStatus(true); }
    });
  }
  static run(): Promise<void> {
    if (PendingSync.running) { return PendingSync.running; }
    const work = PendingSync.drainAccounts().catch(() => {
      // No account can be inferred from a failed session enumeration.
      PendingSync.refreshIssue();
    });
    PendingSync.running = work;
    return work.finally(() => { if (PendingSync.running === work) { PendingSync.running = undefined; } PendingSync.reconcile(); });
  }
  private static async drainAccounts(): Promise<void> {
    const context = PendingSync.context; if (!context || !AppLock.permit()) { return; }
    const generation = PendingSync.generation;
    const deadline = Date.now() + SyncSchedule.executionBudgetMs;
    const running = (): boolean => generation === PendingSync.generation && AppLock.permit() && Date.now() < deadline;
    try { await NetworkPreferences.load(context); } catch (e) { /* Retain bounded defaults/last committed policy. */ }
    if (!running() || NetworkPolicy.cacheRequired()) { return; }
    let retryAt = Number.MAX_SAFE_INTEGER;
    for (const account of await SessionStore.list()) {
      if (!running()) { break; }
      const session = await PendingSync.savedSession(account.key);
      if (!running()) { break; }
      if (!session) { continue; }
      const active = PendingSync.owner?.();
      const local = active && sessionKey(active.client.session) === account.key ? active.local : new LocalStore(context, session);
      const store = active && local === active.local ? active.store : new ExperienceStore(local);
      const state = store.snapshot();
      let stamp = PendingSync.stamp(state);
      if (state.offline || !PendingWork.replayReady(state)) { continue; }
      if (state.syncBlocked || (state.syncAttempts ?? 0) >= SyncRetryPolicy.maxAttempts) { continue; }
      if ((state.syncNextAt ?? 0) > Date.now()) { retryAt = Math.min(retryAt, state.syncNextAt!); continue; }
      const client = active && local === active.local ? active.client : new JellyfinClient(session);
      const token = session.token;
      const deviceId = session.deviceId;
      const matches = (value: Session): boolean => sessionKey(value) === account.key &&
        value.token === token && value.deviceId === deviceId;
      const eligible = (): boolean => {
        if (!running() || !matches(client.session)) { return false; }
        const latest = store.snapshot();
        return !latest.offline && !latest.syncBlocked && (latest.syncAttempts ?? 0) < SyncRetryPolicy.maxAttempts &&
          (latest.syncNextAt ?? 0) <= Date.now();
      };
      const allowed = async (): Promise<boolean> => {
        if (!eligible()) { return false; }
        let saved: Session;
        try { saved = await SessionStore.get(account.key); }
        catch (e) { return false; }
        // Asset reads can outlive a stop, lock, retry deadline or change of credentials.
        return matches(saved) && eligible() &&
          (client.session.server === saved.server || saved.addresses?.includes(client.session.server) === true);
      };
      const interrupted = new Error('sync_interrupted');
      const finishReplay = PendingSync.beginReplay(store);
      let savingRetry = false;
      try {
        await local.transfer(async () => {
          if (!await allowed() || NetworkPolicy.cacheRequired()) { return; }
          store.settleLocalEdits();
          const pending = store.snapshot();
          stamp = PendingSync.stamp(pending);
          if (!PendingWork.replayReady(pending)) { return; }
          await client.validateAccount(async (): Promise<void> => {
            if (!await allowed() || NetworkPolicy.cacheRequired()) { throw interrupted; }
          });
          const failures: ReplayFailure[] = [];
          await PendingSync.replayItems(client, store, allowed, failures);
          if (!failures.length || !await allowed()) { return; }
          // Successful siblings have changed the batch. Charge one attempt only for failures
          // whose complete item still matches, before releasing the account transfer lock.
          savingRetry = true;
          const result = store.update((next: ExperienceState) => {
            const blocked = failures.some((failure: ReplayFailure) => !failure.retryable && failure.intent.matches(next));
            PendingSync.backoff(next, !blocked);
          }, (next: ExperienceState): boolean => !next.offline && !next.syncBlocked &&
            (next.syncAttempts ?? 0) < SyncRetryPolicy.maxAttempts && (next.syncNextAt ?? 0) <= Date.now() &&
            failures.some((failure: ReplayFailure) => failure.intent.matches(next)));
          savingRetry = false;
          if (!result.syncBlocked && (result.syncAttempts ?? 0) < SyncRetryPolicy.maxAttempts &&
            (result.syncNextAt ?? 0) > Date.now()) { retryAt = Math.min(retryAt, result.syncNextAt!); }
        });
        if (!await allowed() || NetworkPolicy.cacheRequired()) { continue; }
        store.update((next: ExperienceState) => { next.syncAttempts = 0; next.syncNextAt = 0; next.syncBlocked = false; });
        if (PendingWork.replayReady(store.snapshot())) { retryAt = Math.min(retryAt, Date.now() + SyncSchedule.continuationDelayMs); }
      } catch (e) {
        if (savingRetry) { PendingSync.refreshIssue(undefined, store); return; }
        if (e === interrupted || !await allowed()) { continue; }
        if (PendingSync.stamp(store.snapshot()) !== stamp) { retryAt = Math.min(retryAt, Date.now() + SyncSchedule.continuationDelayMs); continue; }
        const transient = connectionFailure(e as Error) || failureCode(e as Error) === 'sync_cache_write_failed';
        let result: ExperienceState;
        try {
          result = store.update((next: ExperienceState) => PendingSync.backoff(next, transient));
        } catch (writeError) {
          // Retry metadata could not be saved. Only this store's owner may see the failure.
          PendingSync.refreshIssue(undefined, store);
          return;
        }
        if (transient && result.syncAttempts! < SyncRetryPolicy.maxAttempts) { retryAt = Math.min(retryAt, result.syncNextAt!); }
      } finally { finishReplay(); }
    }
    PendingSync.refreshIssue();
    PendingSync.clearTimer();
    if (PendingSync.interactive && retryAt < Number.MAX_SAFE_INTEGER && AppLock.permit()) {
      PendingSync.timer = setTimeout(() => { PendingSync.timer = -1; PendingSync.run().catch(() => {}); }, Math.max(SyncSchedule.continuationDelayMs, retryAt - Date.now()));
    }
  }
  private static backoff(next: ExperienceState, retryable: boolean): void {
    next.syncAttempts = SyncRetryPolicy.nextAttempt(next.syncAttempts);
    next.syncBlocked = !retryable;
    next.syncNextAt = SyncRetryPolicy.nextRetryAt(Date.now(), next.syncAttempts);
  }
  private static stamp(state: ExperienceState): string {
    return state.pending.map((p: PendingEdit) => `${p.id}/${p.field}/${p.revision}/${p.value}/${p.localOnly ?? false}`).join('|') + ':' +
      state.positions.map((p: PendingPosition) => `${p.id}/${p.revision}`).join('|');
  }
  private static async send(store: ExperienceStore, intent: PendingWork, allowed: () => Promise<boolean>,
    request: (admit: () => Promise<void>) => Promise<void>): Promise<boolean> {
    const superseded = new Error('sync_superseded');
    try {
      await request(async (): Promise<void> => {
        // Version discovery can finish after the user changed this item or resumed playback.
        if (!await allowed() || NetworkPolicy.cacheRequired() || !intent.matches(store.snapshot())) { throw superseded; }
      });
      return true;
    } catch (e) {
      if (e === superseded) { return false; }
      // Persist the refusal before releasing the transfer lock. Earlier acknowledgements may have
      // changed the batch, so verify the rejected item itself under the store's write lock.
      if (authorizationFailure(e as Error) && await allowed()) {
        store.update((next: ExperienceState) => PendingSync.backoff(next, false),
          (next: ExperienceState) => !next.offline && !next.syncBlocked && intent.matches(next));
      }
      throw e as Error;
    }
  }

  static async flush(client: JellyfinClient, store: ExperienceStore, allowed: () => Promise<boolean>): Promise<void> {
    await PendingSync.replayItems(client, store, allowed);
  }

  private static async replayItems(client: JellyfinClient, store: ExperienceStore, allowed: () => Promise<boolean>,
    failures?: ReplayFailure[]): Promise<void> {
    if (!await allowed()) { return; }
    store.settleLocalEdits();
    const initial = store.snapshot();
    const ids = Array.from(PendingWork.group(initial.pending, initial.positions).keys());
    for (const id of ids) {
      const state = store.snapshot();
      const intent = PendingWork.read(state, id);
      if (!intent || intent.heldForPlayback(state) || intent.edits.some((edit: PendingEdit) => edit.localOnly === true)) { continue; }
      try {
        let stale = false;
        // Frozen Android sync applies played, favorite, then position. Marking unplayed resets the server position.
        for (const edit of [intent.played, intent.favorite]) {
          if (!edit) { continue; }
          // Check connectivity before dispatch only. A completed response still belongs to this intent.
          if (!await allowed() || NetworkPolicy.cacheRequired()) { return; }
          if (!intent.matches(store.snapshot())) { stale = true; break; }
          const sent = await PendingSync.send(store, intent, allowed, (admit: () => Promise<void>): Promise<void> =>
            edit.field === 'played' ? client.played(edit.id, edit.value, admit) : client.favorite(edit.id, edit.value, admit));
          if (!sent) { stale = true; break; }
          if (!await allowed()) { return; }
          if (!intent.matches(store.snapshot())) { stale = true; break; }
        }
        if (stale) { continue; }
        const position = intent.position;
        if (position) {
          if (!await allowed() || NetworkPolicy.cacheRequired()) { return; }
          if (!intent.matches(store.snapshot())) { continue; }
          const sent = await PendingSync.send(store, intent, allowed, (admit: () => Promise<void>): Promise<void> =>
            client.offlinePosition(position.id, position.ticks, admit));
          if (!sent) { continue; }
          if (!await allowed()) { return; }
        }
        // Keep the whole item pending on partial failure or a concurrent edit, as Android's snapshot acknowledgement does.
        store.acknowledgeReplay(intent);
      } catch (e) {
        const error = e as Error;
        // Manual sync propagates the original error. Only the background worker can
        // advance to another title, and only after a connection failure.
        if (!failures) { throw error; }
        const connectionError = connectionFailure(error) && !authorizationFailure(error);
        failures.push({ intent: intent, retryable: connectionError || failureCode(error) === 'sync_cache_write_failed' });
        if (!connectionError || !await allowed()) { return; }
      }
    }
  }
}
