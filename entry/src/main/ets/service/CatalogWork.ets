import common from '@ohos.app.ability.common';
import workScheduler from '@ohos.resourceschedule.workScheduler';
import connection from '@ohos.net.connection';
import systemDateTime from '@ohos.systemDateTime';
import util from '@ohos.util';
import { BusinessError } from '@ohos.base';
import { Session, MediaItem, LibrarySnapshot } from '../model/Models';
import { sessionKey } from '../utils/Accounts';
import { AppFailure } from '../utils/Failures';
import { NetworkPolicy } from '../utils/NetworkOptions';
import { CatalogSyncState, CatalogSyncPhase, CatalogSyncIssue, CatalogWorkPolicy, CatalogScanDeferred, activeCatalogSync } from '../utils/CatalogSync';
import { ExperienceState } from '../utils/Experience';
import { AppLock } from './AppLock';
import { SessionStore } from './SessionStore';
import { LocalStore } from './LocalStore';
import { ExperienceStore } from './ExperienceStore';
import { NetworkPreferences } from './NetworkPreferences';
import { CatalogSyncStore } from './CatalogSyncStore';
import { CatalogRunner, CatalogRunOutcome } from './CatalogRunner';

interface CatalogCandidate { session: Session; state: CatalogSyncState }
type CatalogProgress = (library: MediaItem, current: number, total: number) => void;
type CatalogChanged = (session: Session, state: CatalogSyncState, snapshot?: LibrarySnapshot) => void;

class CatalogWorkScope {
  context: common.Context;
  background: boolean;
  pinAllowed: boolean = false;
  deadline: number;
  stopped: boolean = false;
  waiting: Set<() => void> = new Set<() => void>();
  sessions: Session[] = [];
  outcomes: CatalogRunOutcome[] = [];
  error: Error | undefined;
  work: Promise<CatalogRunOutcome[]> | undefined;
  constructor(context: common.Context, background: boolean) {
    this.context = context;
    this.background = background;
    this.deadline = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP) + CatalogWorkPolicy.executionBudgetMs;
  }
  remaining(): number { return this.deadline - systemDateTime.getUptime(systemDateTime.TimeType.STARTUP); }
}

// Persisted OS identity contains no account/credential data. Actual intent stays in each account journal.
export class CatalogWork {
  static readonly WORK_ID: number = 1702;
  static readonly ABILITY: string = 'CatalogSyncAbility';
  private static context: common.Context | undefined;
  private static contextRevision: number = 0;
  private static observer: CatalogChanged | undefined;
  private static revised: ((revision: number) => void) | undefined;
  private static revision: number = 0;
  private static interactive: boolean = false;
  private static timer: number = -1;
  private static wakeRevision: number = 0;
  private static net: connection.NetConnection | undefined;
  private static running: CatalogWorkScope | undefined;
  private static reconciling: Promise<void> | undefined;
  private static reconcileAgain: boolean = false;
  private static progress: Map<string, CatalogProgress> = new Map<string, CatalogProgress>();
  private static priority: string[] = [];
  private static maintenanceFailures: Set<string> = new Set<string>();
  static issue: string = '';

  static configure(context: common.Context, changed?: CatalogChanged, revised?: (revision: number) => void): void {
    if (CatalogWork.context !== context) { ++CatalogWork.contextRevision; }
    CatalogWork.context = context;
    if (changed) { CatalogWork.observer = changed; CatalogWork.interactive = true; CatalogWork.connect(); }
    if (revised) { CatalogWork.revised = revised; }
  }
  private static changed(session?: Session, state?: CatalogSyncState, snapshot?: LibrarySnapshot): void {
    if (session && state) {
      try { CatalogWork.observer?.(session, state, snapshot); } catch (_) { /* A UI callback cannot undo a durable job. */ }
    }
    // A cold WorkScheduler runtime has no UI storage. Publication is optional
    // observation and cannot decide whether a durable scan succeeds.
    ++CatalogWork.revision;
    try { CatalogWork.revised?.(CatalogWork.revision); } catch (_) { /* Keep the durable task independent of its observer. */ }
  }
  private static problem(code: string): void {
    if (CatalogWork.issue !== code) { CatalogWork.issue = code; CatalogWork.changed(); }
  }
  private static maintenance(session: Session, failed: boolean): void {
    const key = sessionKey(session);
    if (CatalogWork.maintenanceFailures.has(key) === failed) { return; }
    if (failed) { CatalogWork.maintenanceFailures.add(key); }
    else { CatalogWork.maintenanceFailures.delete(key); }
    CatalogWork.changed();
  }
  static state(session: Session): CatalogSyncState {
    if (!CatalogWork.context) { throw new AppFailure('login_required', 'authorization'); }
    return new CatalogSyncStore(CatalogWork.context, session).snapshot();
  }
  static request(session: Session): CatalogSyncState {
    if (!CatalogWork.context || !AppLock.permit()) { throw new AppFailure('sync_cancelled', 'response'); }
    if (new LocalStore(CatalogWork.context, session).experience().offline) { throw new Error('offline_mode_enabled'); }
    const store = new CatalogSyncStore(CatalogWork.context, session);
    const previous = store.snapshot();
    if (!activeCatalogSync(previous) && previous.phase !== CatalogSyncPhase.Idle) {
      if (previous.issue === CatalogSyncIssue.Storage) { store.repair(util.generateRandomUUID(), store.repairToken(previous.requestId)); }
      else if (!store.cleanup(previous.requestId)) { throw new AppFailure('sync_active', 'response'); }
      new ExperienceStore(new LocalStore(CatalogWork.context, session)).endCatalog(previous.requestId);
      CatalogWork.maintenance(session, false);
    }
    const state = store.request(util.generateRandomUUID(), Date.now());
    const key = sessionKey(session);
    CatalogWork.priority = [key, ...CatalogWork.priority.filter((value: string) => value !== key)];
    CatalogWork.changed(session, state); CatalogWork.wake(); return state;
  }
  static async start(session: Session, progress: CatalogProgress, requestId?: string): Promise<CatalogRunOutcome> {
    const state = requestId ? CatalogWork.state(session) : CatalogWork.request(session);
    if (requestId && state.requestId !== requestId) { throw new AppFailure('sync_cancelled', 'response'); }
    if (!activeCatalogSync(state)) { return new CatalogRunOutcome(state); }
    const key = sessionKey(session);
    CatalogWork.progress.set(key, progress);
    try {
      const running = CatalogWork.run(); const scope = CatalogWork.running;
      const outcomes = await running;
      if (scope?.error) { throw scope.error; }
      return outcomes.find((outcome: CatalogRunOutcome) => outcome.state.owner === state.owner && outcome.state.requestId === state.requestId) ??
        new CatalogRunOutcome(CatalogWork.state(session));
    } finally { if (CatalogWork.progress.get(key) === progress) { CatalogWork.progress.delete(key); } }
  }
  static cancel(session: Session, requestId: string): CatalogSyncState {
    if (!CatalogWork.context || !AppLock.permit()) { throw new AppFailure('sync_cancelled', 'response'); }
    const state = CatalogRunner.cancel(CatalogWork.context, session, requestId, Date.now());
    CatalogWork.changed(session, state); CatalogWork.wake(); return state;
  }
  static cleanupFailed(session: Session): boolean { return CatalogWork.maintenanceFailures.has(sessionKey(session)); }
  static repairToken(session: Session, expectedRequestId: string): string {
    if (!CatalogWork.context || !AppLock.permit()) { throw new AppFailure('sync_cancelled', 'response'); }
    return new CatalogSyncStore(CatalogWork.context, session).repairToken(expectedRequestId);
  }
  static async repair(session: Session, token: string, allowed: () => boolean): Promise<void> {
    const context = CatalogWork.context;
    const permit = (): boolean => !!context && CatalogWork.context === context && AppLock.permit() && allowed();
    if (!context || !permit()) { throw new AppFailure('sync_cancelled', 'response'); }
    // Do not interrupt a replacement scan. The store checks again under the lease before archiving.
    const store = new CatalogSyncStore(context, session);
    store.requireRepairTarget(token);
    await CatalogRunner.quiesce(context, session);
    if (!permit()) { throw new AppFailure('sync_cancelled', 'response'); }
    const saved = await SessionStore.get(sessionKey(session));
    if (!permit() || saved.token !== session.token || saved.deviceId !== session.deviceId || saved.server !== session.server) {
      throw new AppFailure('sync_cancelled', 'response');
    }
    const local = new LocalStore(context, session); let state: CatalogSyncState | undefined;
    const completed = await local.tryTransfer(async (): Promise<void> => {
      if (!permit()) { throw new AppFailure('sync_cancelled', 'response'); }
      state = store.repair(util.generateRandomUUID(), token);
      new ExperienceStore(local).update((next: ExperienceState) => { next.catalogTracking = undefined; });
    });
    if (!completed) { throw new AppFailure('sync_active', 'response'); }
    CatalogWork.maintenance(session, false);
    CatalogWork.problem(''); CatalogWork.changed(session, state); CatalogWork.wake();
  }
  private static clearTimer(): void {
    if (CatalogWork.timer >= 0) { clearTimeout(CatalogWork.timer); CatalogWork.timer = -1; }
  }
  private static connect(): void {
    if (CatalogWork.net || !CatalogWork.interactive || !canIUse('SystemCapability.Communication.NetManager.Core')) { return; }
    try {
      const net = connection.createNetConnection(); CatalogWork.net = net;
      net.on('netAvailable', () => { if (CatalogWork.net === net) { CatalogWork.wake(); } });
      net.register((error: BusinessError) => {
        if (error && CatalogWork.net === net) { CatalogWork.net = undefined; net.unregister(() => {}); }
      });
    } catch (_) { CatalogWork.net = undefined; }
  }
  static foreground(): void { CatalogWork.interactive = true; CatalogWork.connect(); CatalogWork.wake(); }
  static background(): void {
    CatalogWork.interactive = false; ++CatalogWork.wakeRevision; CatalogWork.clearTimer();
    const net = CatalogWork.net; CatalogWork.net = undefined;
    try { net?.unregister(() => {}); } catch (_) { /* Native lifetime ends with the owning process. */ }
    CatalogWork.reconcile();
  }
  static wake(): void {
    ++CatalogWork.wakeRevision; CatalogWork.clearTimer(); CatalogWork.reconcile();
    if (!CatalogWork.context || !CatalogWork.interactive || !AppLock.permit() || NetworkPolicy.cacheRequired()) { return; }
    CatalogWork.timer = setTimeout(() => { CatalogWork.timer = -1; CatalogWork.run(); }, CatalogWorkPolicy.foregroundDebounceMs);
  }
  static stop(): void {
    ++CatalogWork.wakeRevision; CatalogWork.clearTimer();
    const scope = CatalogWork.running;
    if (!scope) { return; }
    scope.stopped = true; scope.waiting.forEach((cancel: () => void) => cancel());
    scope.sessions.forEach((session: Session) => CatalogRunner.interrupt(scope.context, session));
  }

  private static within<T>(scope: CatalogWorkScope, read: () => Promise<T>): Promise<T> {
    if (scope.stopped || scope.remaining() < 1) { return Promise.reject(new CatalogScanDeferred()); }
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const finish = (): boolean => {
        if (settled) { return false; }
        settled = true; clearTimeout(timer); scope.waiting.delete(cancel); return true;
      };
      const cancel = (): void => { if (finish()) { reject(new CatalogScanDeferred()); } };
      const timer = setTimeout(cancel, Math.floor(scope.remaining())); scope.waiting.add(cancel);
      Promise.resolve().then(() => {
        if (scope.stopped || scope.remaining() < 1) { throw new CatalogScanDeferred(); }
        return read();
      }).then((value: T) => {
        if (settled) { return; }
        const expired = scope.stopped || scope.remaining() < 1;
        if (finish()) {
          if (expired) { reject(new CatalogScanDeferred()); }
          else { resolve(value); }
        }
      }).catch((error: Error) => { if (finish()) { reject(error); } });
    });
  }
  private static async candidates(context: common.Context, scope?: CatalogWorkScope, terminal: boolean = false): Promise<CatalogCandidate[]> {
    const result: CatalogCandidate[] = [];
    for (const account of await SessionStore.list()) {
      if (scope && (scope.stopped || scope.remaining() < 1)) { return result; }
      const session = new Session(); session.serverId = account.serverId; session.userId = account.userId;
      try {
        const state = new CatalogSyncStore(context, session).snapshot();
        if (activeCatalogSync(state) || (terminal && [CatalogSyncPhase.Complete, CatalogSyncPhase.Cancelled].includes(state.phase))) {
          result.push({ session: session, state: state });
        }
      } catch (_) { CatalogWork.problem('catalog_sync_state_invalid'); }
    }
    // A large account must not indefinitely precede every other saved job after each process restart.
    return result.sort((a: CatalogCandidate, b: CatalogCandidate): number => a.state.updatedAt - b.state.updatedAt || a.state.requestedAt - b.state.requestedAt);
  }
  static reconcile(): Promise<void> {
    if (!CatalogWork.context) { return Promise.resolve(); }
    if (CatalogWork.reconciling) { CatalogWork.reconcileAgain = true; return CatalogWork.reconciling; }
    const revision = CatalogWork.contextRevision;
    const work = CatalogWork.reconcileWork().catch(() => {
      if (revision === CatalogWork.contextRevision) { CatalogWork.problem('catalog_sync_schedule_unavailable'); }
    }).finally(() => {
      if (CatalogWork.reconciling !== work) { return; }
      CatalogWork.reconciling = undefined;
      if (CatalogWork.reconcileAgain) { CatalogWork.reconcileAgain = false; CatalogWork.reconcile(); }
    });
    CatalogWork.reconciling = work; return work;
  }
  private static async reconcileWork(): Promise<void> {
    const context = CatalogWork.context!;
    const revision = CatalogWork.contextRevision;
    if (!canIUse('SystemCapability.ResourceSchedule.WorkScheduler')) { CatalogWork.problem('catalog_sync_schedule_unavailable'); return; }
    let pending = false; let maintenanceIssue = false;
    for (const candidate of await CatalogWork.candidates(context, undefined, true)) {
      if (revision !== CatalogWork.contextRevision || CatalogWork.context !== context) { return; }
      if (activeCatalogSync(candidate.state)) { pending = true; continue; }
      try {
        if (!new CatalogSyncStore(context, candidate.session).cleanup(candidate.state.requestId)) { pending = true; continue; }
        new ExperienceStore(new LocalStore(context, candidate.session)).endCatalog(candidate.state.requestId);
        CatalogWork.maintenance(candidate.session, false);
      } catch (_) { maintenanceIssue = true; pending = true; CatalogWork.maintenance(candidate.session, true); }
    }
    if (revision !== CatalogWork.contextRevision || CatalogWork.context !== context) { return; }
    // A service/query failure is not evidence that a task is absent.
    const works = await workScheduler.obtainAllWorks();
    if (revision !== CatalogWork.contextRevision || CatalogWork.context !== context) { return; }
    const existing = works.find((work: workScheduler.WorkInfo) => work.workId === CatalogWork.WORK_ID);
    if (existing && (existing.abilityName !== CatalogWork.ABILITY || existing.bundleName !== context.applicationInfo.name)) {
      throw new Error('catalog_job_identity_conflict');
    }
    if (pending && !existing) {
      workScheduler.startWork({ workId: CatalogWork.WORK_ID, bundleName: context.applicationInfo.name, abilityName: CatalogWork.ABILITY,
        isPersisted: true, networkType: workScheduler.NetworkType.NETWORK_TYPE_ANY, isRepeat: true, repeatCycleTime: CatalogWorkPolicy.repeatCycleMs });
    } else if (!pending && existing) { workScheduler.stopWork(existing, true); }
    CatalogWork.problem(maintenanceIssue ? 'catalog_sync_storage_failed' : '');
  }
  static run(background: boolean = false): Promise<CatalogRunOutcome[]> {
    if (CatalogWork.running) { return CatalogWork.running.work!; }
    if (!CatalogWork.context) { return Promise.resolve([]); }
    CatalogWork.clearTimer();
    const scope = new CatalogWorkScope(CatalogWork.context, background);
    scope.work = Promise.resolve().then(() => CatalogWork.drain(scope)).catch((error: Error) => {
      if (!scope.stopped && !(error instanceof CatalogScanDeferred)) { scope.error = error; CatalogWork.problem('catalog_sync_storage_failed'); }
      return scope.outcomes;
    }).finally(() => {
      if (CatalogWork.running === scope) {
        CatalogWork.running = undefined; CatalogWork.reconcile(); CatalogWork.scheduleNext();
      }
    });
    CatalogWork.running = scope; return scope.work;
  }
  private static lockPermitted(scope: CatalogWorkScope): boolean {
    return scope.background ? scope.pinAllowed : AppLock.permit();
  }
  private static async drain(scope: CatalogWorkScope): Promise<CatalogRunOutcome[]> {
    await CatalogWork.within(scope, () => AppLock.ensureInitialized());
    if (scope.background) { scope.pinAllowed = await CatalogWork.within(scope, () => AppLock.permitBackground()); }
    if (!CatalogWork.lockPermitted(scope)) { return scope.outcomes; }
    try { await CatalogWork.within(scope, () => NetworkPreferences.load(scope.context)); }
    catch (e) { if (e instanceof CatalogScanDeferred) { throw e; } /* Keep the last confirmed bounded policy. */ }
    const candidates = await CatalogWork.within(scope, () => CatalogWork.candidates(scope.context, scope));
    const priority = [...CatalogWork.priority]; CatalogWork.priority = [];
    candidates.sort((a: CatalogCandidate, b: CatalogCandidate): number => {
      const first = priority.indexOf(sessionKey(a.session)); const second = priority.indexOf(sessionKey(b.session));
      return (first < 0 ? priority.length : first) - (second < 0 ? priority.length : second);
    });
    for (const candidate of candidates) {
      if (scope.stopped || scope.remaining() < 1 || !CatalogWork.lockPermitted(scope) || NetworkPolicy.cacheRequired()) { break; }
      const key = sessionKey(candidate.session);
      const session = await CatalogWork.within(scope, () => SessionStore.get(key));
      const local = new LocalStore(scope.context, session);
      if (local.experience().offline || (candidate.state.phase === CatalogSyncPhase.Waiting && candidate.state.nextRetryAt > Date.now())) { continue; }
      const permit = (): boolean => !scope.stopped && CatalogWork.lockPermitted(scope) && !local.experience().offline && !NetworkPolicy.cacheRequired();
      const allowed = async (): Promise<boolean> => {
        if (!permit()) { return false; }
        try {
          const saved = await SessionStore.get(key);
            if (!permit() || CatalogWork.running !== scope) { return false; }
          if (scope.background) {
              const pinAllowed = await AppLock.permitBackground();
              // A cancelled or expired read may outlive its runner and the next
              // scope for this account. It must never interrupt that new owner.
              if (scope.stopped || CatalogWork.running !== scope || !scope.sessions.includes(session)) { return false; }
              scope.pinAllowed = pinAllowed;
            if (!scope.pinAllowed) { CatalogRunner.interrupt(scope.context, session); }
          }
          return saved.token === session.token && saved.deviceId === session.deviceId && saved.server === session.server && permit();
        } catch (_) { return false; }
      };
      scope.sessions.push(session);
      try {
        const outcome = await CatalogRunner.run({ context: scope.context, session: session, requestId: candidate.state.requestId,
          allowed: allowed, permit: permit, remainingMs: (): number => scope.remaining(), now: (): number => Date.now(),
          progress: (library: MediaItem, current: number, total: number): void => {
            CatalogWork.changed(); CatalogWork.progress.get(key)?.(library, current, total);
          } });
        scope.outcomes.push(outcome);
        const latest = new CatalogSyncStore(scope.context, session).snapshot();
        if (latest.requestId === outcome.state.requestId) { CatalogWork.changed(session, latest, outcome.snapshot); }
      } catch (e) {
        CatalogWork.problem('catalog_sync_storage_failed');
        const outcome = new CatalogRunOutcome(new CatalogSyncStore(scope.context, session).snapshot());
        outcome.error = e as Error; scope.outcomes.push(outcome);
      }
      finally { scope.sessions = scope.sessions.filter((value: Session) => value !== session); }
    }
    return scope.outcomes;
  }
  private static async scheduleNext(): Promise<void> {
    const context = CatalogWork.context; const revision = CatalogWork.wakeRevision;
    if (!context || !CatalogWork.interactive || !AppLock.permit() || NetworkPolicy.cacheRequired()) { return; }
    try {
      let delay = Number.MAX_SAFE_INTEGER;
      for (const candidate of await CatalogWork.candidates(context)) {
        if (new LocalStore(context, candidate.session).experience().offline) { continue; }
        delay = Math.min(delay, candidate.state.phase === CatalogSyncPhase.Waiting ?
          Math.max(CatalogWorkPolicy.foregroundDebounceMs, candidate.state.nextRetryAt - Date.now()) : CatalogWorkPolicy.foregroundDebounceMs);
      }
      if (revision !== CatalogWork.wakeRevision || !CatalogWork.interactive || !AppLock.permit() || delay === Number.MAX_SAFE_INTEGER) { return; }
      CatalogWork.clearTimer();
      CatalogWork.timer = setTimeout(() => { CatalogWork.timer = -1; CatalogWork.run(); }, Math.min(delay, CatalogWorkPolicy.repeatCycleMs));
    } catch (_) { CatalogWork.problem('catalog_sync_storage_failed'); }
  }
}
