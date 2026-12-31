import { BusinessError } from '@ohos.base';
import { AppFailure, mediaReadConnectionFailure } from '../utils/Failures';
import { CachedCatalog } from '../utils/CachedCatalog';
import { MediaIdentity } from '../utils/MediaIdentity';
import { CatalogPeople } from '../utils/CatalogPeople';
import { JellyfinTime } from '../utils/JellyfinTime';
import { chooseDownloadSource, chooseRetryDownloadSource } from '../utils/DownloadSource';
import { TrickplayRepository } from './TrickplayRepository';
import { NextUpRequests } from '../utils/FeedRequests';
import { BrowseRequestLimits } from '../utils/Browse';
import { TrickplayNetwork } from './TrickplayNetwork';
import { BIF_LIMIT, BifTicket } from '../utils/Bif';
import { IntroRepository } from './IntroRepository';
import util from '@ohos.util';
import { DownloadMetadataLimits, canRetryDownload, downloadKey, downloadRemovalGuard, downloadStem, replacedDownloadStem, sameDownload } from '../utils/DownloadIdentity';
import background from '@ohos.resourceschedule.backgroundTaskManager';
import { BackgroundLease } from './BackgroundLease';
import common from '@ohos.app.ability.common';
import request from '@ohos.request';
import fs from '@ohos.file.fs';
import fileUri from '@ohos.file.fileuri';
import { Session, DownloadRecord, DownloadSubtitle, EpisodeQueuePage, LibraryMembership, LibrarySnapshot, MediaItem, MediaSource, PlaybackRoute, QueryParam } from '../model/Models';
import { rankActors } from '../utils/Protocol';
import { ClientRead, JellyfinClient, PlaybackReportDeferred } from './JellyfinClient';
import { AppLock } from './AppLock';
import { PosterCache } from './PosterCache';
import { NetworkPreferences } from './NetworkPreferences';
import { NetworkPolicy } from '../utils/NetworkOptions';
import { PersistentDownload } from './PersistentDownload';
import { DownloadFailureAdapter } from './DownloadFailureAdapter';
import { DownloadActivityAdapter } from './DownloadActivityAdapter';
import { DownloadActivity } from '../utils/DownloadActivity';
import { DownloadObservations } from './DownloadObservations';
import { OfflineSubtitles } from './OfflineSubtitles';
import { DownloadSpace } from './DownloadSpace';
import { SeasonDownloadBatch } from '../utils/SeasonDownloadBatch';
import { SeasonRetry } from '../utils/SeasonRetry';
import { DownloadedMedia } from './DownloadedMedia';
import { loadDownloadParents } from './DownloadParents';
import { DownloadNetworkGuard } from './DownloadNetworkGuard';
import { DownloadNetwork, downloadNetwork, retryDownloadNetwork } from '../utils/Downloads';
import { ServerChange, SessionStore } from './SessionStore';
import { LocalStore } from './LocalStore';
import { SyncRetryPolicy } from '../utils/SyncPolicy';
import { initializeStrings, text } from '../utils/Strings';
import { validDownloads, validMediaItem } from '../utils/Cache';
import { followingEpisode, precedingEpisode } from '../utils/Playback';
import { firstEpisode, firstSeriesNextUp, seriesCompletionPending } from '../utils/DetailPresentation';
import { offlineEpisodes } from '../utils/OfflineEpisodes';
import { DownloadViewing, offlineCatalogItem } from '../utils/OfflineDetails';

import { PlaybackPreferenceStore } from './PlaybackPreferenceStore';
import { EnginePreferences } from './EnginePreferences';
import { offlineStopState } from '../utils/OfflinePlayback';
import { CachedPlaybackHistory } from '../utils/CachedPlaybackHistory';
import { DiscoveredServer } from '../utils/ServerDiscovery';
import { AccountSummary, ServerProfile, captureSessionIdentity, sessionKey, addresses, addVerifiedAddress, canRemoveAddress, sameServerProfile } from '../utils/Accounts';
import { ExperienceStore, PlaybackRead } from './ExperienceStore';
import { PendingSync, SyncOwner } from './PendingSync';
import { CatalogWork } from './CatalogWork';
import { CatalogRunner } from './CatalogRunner';
import { CatalogSyncStore } from './CatalogSyncStore';
import { CatalogSyncState, CatalogSyncPhase, activeCatalogSync } from '../utils/CatalogSync';
import { ExperienceState, PlaybackPoint, OnlineCheckpoint, ProgressRecovery, applyPlaybackPositions, onlinePositions, authorizationFailure, PendingEdit, PendingPosition, PendingWork, applyPending, projectAccountItems, deletedSeedKeys, connectionFailure, uniqueWorks } from '../utils/Experience';

interface PreparedAccount { local: LocalStore; snapshot: LibrarySnapshot; records: DownloadRecord[]; experience: ExperienceStore }
export interface PlaybackOwner {
  active: () => boolean;
  sameSession: () => boolean;
}
interface PlaybackStopState { position: number; played?: boolean; viewedAt?: number }
interface DownloadStopReport { position: PendingPosition; played?: boolean }
interface InFlightDownloadReport { stop?: DownloadStopReport }
interface DownloadChange { stopping: boolean; retiredAgentId?: string }
interface DownloadRetry { record: DownloadRecord; current: () => boolean; change: DownloadChange }
interface DownloadBindingOwner { client: JellyfinClient; local: LocalStore; agentId: string }
export interface DownloadOutcome { preferenceSaved: boolean; admittedPath?: string }
export interface MoviePlaybackVersion { sourceId: string; download?: DownloadRecord; downloadPath?: string }
class PreparationSuspended extends Error {}
class DownloadPreparationOffline extends Error {}
class DuplicateDownload extends Error {
  readonly sourceId: string;
  constructor(sourceId: string) {
    super('download_exists');
    this.sourceId = sourceId;
  }
}

// A preparation is sequential. Only the current data request is cancellable, never shared version negotiation.
class PlaybackLookup implements ClientRead {
  cancel?: () => void;
  private cancelled: boolean = false;
  private readonly active: () => boolean;
  private readonly visit?: ClientRead;
  private releaseRead?: () => void;
  private confirmations?: PlaybackRead;

  // A single initial selection can span Next Up, several episode pages and
  // PlaybackInfo. Source changes inside an existing player use its own clock.
  static async select<T>(visit: ClientRead | undefined, resolve: (read: PlaybackLookup) => Promise<T>): Promise<T> {
    const read = PlaybackLookup.begin(visit);
    const store = AppService.experience;
    if (AppService.local && store) {
      read.confirmations = new PlaybackRead();
      read.releaseRead = store.trackPlaybackRead(read.confirmations);
    }
    try {
      const result = await resolve(read);
      read.checkRead();
      return result;
    } finally { read.finishSelection(); }
  }

  private finishSelection(): void {
    this.releaseRead?.();
    this.releaseRead = undefined;
    this.confirmations = undefined;
  }

  playbackState(): ExperienceState | undefined {
    return AppService.experience?.snapshot('playback', this.confirmations);
  }

  static begin(visit?: ClientRead): PlaybackLookup {
    const lookup = visit instanceof PlaybackLookup ? visit : new PlaybackLookup(visit);
    lookup.checkRead();
    return lookup;
  }

  private constructor(visit?: ClientRead) {
    this.active = AppService.capturePlaybackOwner(AppService.requireClient()).active;
    this.visit = visit;
    if (visit) {
      visit.cancel = (): void => {
        if (this.cancelled) { return; }
        this.cancelled = true;
        this.finishSelection();
        this.cancel?.();
      };
    }
  }

  current = (): boolean => !this.cancelled && this.active() && (this.visit?.current() ?? true);

  checkRead = (): void => {
    if (!this.active()) { throw new Error('login_required'); }
    if (this.cancelled || (this.visit && !this.visit.current())) { throw new Error('playback_cancelled'); }
  };
}

export class AppService {
  private static readonly catalogRevisionStateKey: string = 'cineIsleCatalogRevision';
  // Applies to queue pumping only; direct single downloads retain their own admission path.
  private static readonly maxQueuedActiveDownloads: number = 4;
  static posters: PosterCache | undefined;
  static trickplays: TrickplayRepository | undefined;
  static intros: IntroRepository | undefined;
  private static accountBusy: boolean = false;
  private static accountListener: (() => void) | undefined = undefined;
  private static pendingListener: ((state: ExperienceState) => void) | undefined = undefined;
  private static stopAccountRemovals: (() => void) | undefined = undefined;
  private static removalListeners: Set<(id: string) => void> = new Set<(id: string) => void>();
  static observeMediaRemovals(listener: (id: string) => void): () => void {
    AppService.removalListeners.add(listener);
    return (): void => { AppService.removalListeners.delete(listener); };
  }
  private static subtitleListeners: Set<() => void> = new Set<() => void>();
  static observeOfflineSubtitles(listener: () => void): () => void {
    AppService.subtitleListeners.add(listener);
    return (): void => { AppService.subtitleListeners.delete(listener); };
  }
  private static notifyOfflineSubtitles(): void {
    AppService.subtitleListeners.forEach((listener: () => void) => {
      try { listener(); } catch (_) { /* A player cannot roll back the saved download index. */ }
    });
  }
  private static notifyAccount(): void {
    AppService.notifyOfflineSubtitles();
    AppService.scanDownloadedMedia(true);
    const listener = AppService.accountListener;
    try { listener?.(); } catch (e) { if (listener) { AppService.unsubscribeAccount(listener); } }
  }
  static subscribeAccount(listener: () => void, mediaRemoved?: (id: string) => void,
    pendingChanged?: (state?: ExperienceState) => void): void {
    AppService.accountListener = listener;
    AppService.pendingListener = pendingChanged;
    PendingSync.activityChanged = (store: ExperienceStore): void => {
      if (store === AppService.experience) { pendingChanged?.(); }
    };
    AppService.stopAccountRemovals?.();
    AppService.stopAccountRemovals = mediaRemoved ? AppService.observeMediaRemovals(mediaRemoved) : undefined;
  }
  static unsubscribeAccount(listener: () => void): void {
    if (AppService.accountListener !== listener) { return; }
    AppService.accountListener = undefined;
    AppService.pendingListener = undefined;
    PendingSync.activityChanged = undefined;
    AppService.stopAccountRemovals?.();
    AppService.stopAccountRemovals = undefined;
  }
  static closePlayback: (() => Promise<void>) | undefined = undefined;
  private static async accountOperation(operation: () => Promise<void>): Promise<void> {
    if (AppService.accountBusy) { throw new Error('account_switching'); }
    if (PendingSync.busy || AppService.syncing || AppService.tasks.size || AppService.mutations.size || AppService.downloads.some((r: DownloadRecord) => ['downloading', 'queued'].includes(r.state))) { throw new Error('tasks_active'); }
    if (!AppLock.permit()) { throw new Error('lock_pin_wrong'); }
    AppService.accountBusy = true; try { await operation(); } finally { AppService.accountBusy = false; }
  }

  static experience: ExperienceStore | undefined = undefined;
  private static syncRevision: number = 0;
  private static editRevision: number = 0;
  private static mutations: Map<string, Promise<void>> = new Map();
  private static latestEdits: Map<string, number> = new Map();
  private static playbackStops: Map<string, Promise<void>> = new Map();
  private static downloadReports: WeakMap<PlaybackRoute, InFlightDownloadReport> = new WeakMap();
  private static polling: boolean = false;
  private static downloadRefreshClient: JellyfinClient | undefined = undefined;
  private static downloadRefreshLocal: LocalStore | undefined = undefined;
  private static downloadRefreshUnavailable: boolean = false;
  private static downloadChanges: WeakMap<DownloadRecord, DownloadChange> = new WeakMap();
  private static subtitleRetries: WeakMap<DownloadRecord, Promise<void>> = new WeakMap();
  private static bindingDownloads: WeakMap<DownloadRecord, string> = new WeakMap();
  private static stoppedDownloads: WeakMap<DownloadRecord, boolean> = new WeakMap();
  private static unboundDownloads: WeakMap<DownloadRecord, DownloadBindingOwner> = new WeakMap();
  static get downloadRefreshFailed(): boolean {
    return AppService.client !== undefined && ((AppService.client === AppService.downloadRefreshClient &&
      AppService.local === AppService.downloadRefreshLocal && AppService.downloadRefreshUnavailable) ||
      AppService.downloads.some((record: DownloadRecord) => AppService.needsDownloadBinding(record)));
  }
  static get downloadRefreshBusy(): boolean {
    return AppService.polling && AppService.client !== undefined && AppService.client === AppService.downloadRefreshClient &&
      AppService.local === AppService.downloadRefreshLocal;
  }
  private static notifyDownloadRefresh(): void {
    const listener = AppService.downloadListener;
    try { listener?.(); }
    catch (_) { if (AppService.downloadListener === listener) { AppService.downloadListener = undefined; } }
  }
  private static pumping: boolean = false;
  private static cancelSeasonWake: (() => void) | undefined;
  static playbackPreferences: PlaybackPreferenceStore = new PlaybackPreferenceStore();
  static client: JellyfinClient | undefined = undefined;
  static context: common.UIAbilityContext;
  static local: LocalStore | undefined = undefined;
  static snapshot: LibrarySnapshot = new LibrarySnapshot();
  static downloads: DownloadRecord[] = [];
  static syncing: boolean = false;
  static cacheRecovered: boolean = false;
  private static downloadListener: (() => void) | undefined = undefined;

  private static scanDownloadedMedia(force: boolean): boolean {
    const client = AppService.client; const local = AppService.local;
    return DownloadedMedia.refresh(client && local ? sessionKey(client.session) : '', local?.directory ?? '', AppService.downloads, force);
  }
  static refreshDownloadedMedia(force: boolean = true): void {
    // A foreground check can change just one version without changing the item's badge.
    if (AppService.scanDownloadedMedia(force) && force) { AppService.notifyDownloadRefresh(); }
  }
  private static notifyDownloads(): void {
    AppService.notifyOfflineSubtitles();
    AppService.refreshDownloadedMedia(false);
    AppService.downloadListener?.();
  }
  static subscribeDownloads(listener: () => void): void {
    AppService.downloadListener = listener;
    AppService.scanDownloadedMedia(true);
  }
  static unsubscribeDownloads(listener: () => void): void {
    if (AppService.downloadListener === listener) { AppService.downloadListener = undefined; }
  }
  private static initialized: boolean = false;
  private static tasks: Map<string, request.DownloadTask> = new Map();

  static async initialize(context: common.UIAbilityContext): Promise<void> {
    AppService.context = context; AppService.trickplays = AppService.trickplays ?? new TrickplayRepository(); AppService.intros = AppService.intros ?? new IntroRepository(); initializeStrings(context.resourceManager);
    if (AppService.initialized) { return; }
    if (!AppService.posters) { AppService.posters = new PosterCache(context); }
    await AppService.posters.initialize();
    try { await NetworkPreferences.load(context); } catch (e) { /* Bounded defaults remain available; settings show the error. */ }
    try { await AppService.playbackPreferences.load(context); } catch (e) { /* Settings errors do not prevent login/browsing. */ }
    try { await EnginePreferences.load(context); } catch (e) { /* Browsing remains available; playback/settings expose the saved-engine error. */ }
    await AppLock.ensureInitialized();
    PendingSync.configure(context, (): SyncOwner | undefined => AppService.client && AppService.local && AppService.experience ?
      { client: AppService.client, local: AppService.local, store: AppService.experience } : undefined);
    AppService.configureCatalogWork();
    const session = await SessionStore.load();
    if (session) { AppService.useClient(new JellyfinClient(session)); await AppService.restoreDownloads(); await AppService.pumpDownloads(); }
    AppService.initialized = true;
    PendingSync.wake();
    CatalogWork.wake();
  }

  private static configureCatalogWork(): void {
    CatalogWork.configure(AppService.context, (session: Session, _state: CatalogSyncState, snapshot?: LibrarySnapshot): void => {
      const client = AppService.client;
      if (snapshot && client && sessionKey(session) === sessionKey(client.session) &&
        session.token === client.session.token && session.deviceId === client.session.deviceId && AppService.local) {
        // A confirmed deletion can reach disk between commit and this notification.
        AppService.snapshot = AppService.local.snapshot();
      }
    }, (revision: number): void => { AppStorage.setOrCreate(AppService.catalogRevisionStateKey, revision); });
  }
  static catalogState(): CatalogSyncState | undefined {
    return AppService.client ? new CatalogSyncStore(AppService.context, AppService.client.session).snapshot() : undefined;
  }
  static catalogRepairToken(expectedRequestId: string): string {
    const client = AppService.requireClient(); AppService.configureCatalogWork();
    return CatalogWork.repairToken(client.session, expectedRequestId);
  }
  static async repairCatalog(token: string, allowed: () => boolean): Promise<void> {
    const client = AppService.requireClient();
    AppService.configureCatalogWork();
    await CatalogWork.repair(client.session, token, (): boolean => allowed() && client === AppService.client);
  }

  private static intentSeeds(state: ExperienceState): MediaItem[] {
    const excluded = deletedSeedKeys(state);
    return [...state.pending.map((p: PendingEdit) => p.item), ...state.positions.map((p: PendingPosition) => p.item)]
      .filter((item: MediaItem | undefined) => !!item && validMediaItem(item) && !excluded.has(MediaIdentity.key(item.Id))) as MediaItem[];
  }

  private static restoreIntents(snapshot: LibrarySnapshot, state: ExperienceState): void {
    const seeds = AppService.intentSeeds(state);
    // Catalog IDs take precedence over intent seeds. Use the same revision selection as publication.
    snapshot.items = projectAccountItems(uniqueWorks([...snapshot.items, ...seeds]), state);
  }

  private static prepareClient(client: JellyfinClient): PreparedAccount {
    const local = new LocalStore(AppService.context, client.session);
    local.recoverOnlineProgress();
    const experience = new ExperienceStore(local); experience.settleLocalEdits();
    experience.recoverDownloadProgress();
    const snapshot = local.snapshot();
    const records = local.downloads();
    // Basic download migration does not claim process-death resume. Retain completed media only as playable.
    records.forEach((record: DownloadRecord) => {
      if (record.state === 'downloading' && !record.agentId) { record.state = 'interrupted'; }
      if (record.state === 'complete') { DownloadedMedia.confirmCompletion(record); }
      OfflineSubtitles.recover(record);
      AppService.cleanupReplacedFiles(local, records, record, false);
    });
    local.saveDownloads(records);
    const state = experience.snapshot();
    AppService.restoreIntents(snapshot, state);
    return { local: local, snapshot: snapshot, records: records, experience: experience };
  }

  private static useClient(client: JellyfinClient, prepared?: PreparedAccount): void {
    const data = prepared ?? AppService.prepareClient(client);
    AppService.cancelSeasonWake?.(); AppService.cancelSeasonWake = undefined;
    if (AppService.experience) { AppService.experience.changed = undefined; AppService.experience.acknowledged = undefined; }
    AppService.local = data.local; AppService.snapshot = data.snapshot; AppService.downloads = data.records; AppService.experience = data.experience;
    AppService.client = client; AppService.cacheRecovered = data.local.recovered;
    AppService.posters?.cancelAll();
    let offline: boolean | undefined;
    data.experience.changed = (state: ExperienceState) => {
      if (AppService.experience !== data.experience) { return; }
      if (offline !== state.offline) { offline = state.offline; AppService.scheduleSeasonDownloads(); }
      // Publish the committed state only. A hidden or replaced page cannot delay scheduling durable work.
      try { AppService.pendingListener?.(state); } catch (e) { /* The next page load reads the store again. */ }
      PendingSync.wake({ store: data.experience, state: state });
      CatalogWork.wake();
    };
    data.experience.acknowledged = (pending: PendingEdit[], positions: PendingPosition[]) => {
      if (AppService.experience !== data.experience) { return; }
      const saved = data.local.snapshot();
      const remaining = data.experience.snapshot();
      AppService.snapshot = saved;
      AppService.snapshot.items = applyPending(saved.items, remaining.pending, remaining.positions);
      const live = onlinePositions(remaining);
      applyPlaybackPositions(AppService.snapshot.items, live);
      AppService.snapshot.actors = rankActors(AppService.snapshot.items, saved.personCache);
      AppService.downloads.forEach((record: DownloadRecord) => { record.item = applyPending([record.item], pending, positions)[0]; });
      applyPlaybackPositions(AppService.downloads.map((record: DownloadRecord) => record.item), live);
      AppService.notifyDownloads();
    };
    client.onEndpointChange((address: string) => { if (AppService.client === client && !AppService.accountBusy) { SessionStore.rememberAddress(client.session.serverId, address).catch(() => {}); } });
    PendingSync.wake();
    AppService.notifyAccount();
    CatalogWork.wake();
  }
  private static clearClient(): void {
    AppService.cancelSeasonWake?.(); AppService.cancelSeasonWake = undefined;
    if (AppService.experience) { AppService.experience.changed = undefined; AppService.experience.acknowledged = undefined; }
    AppService.client = undefined; AppService.local = undefined; AppService.experience = undefined; AppService.snapshot = new LibrarySnapshot();
    AppService.posters?.cancelAll();
    AppService.downloads = []; AppService.cacheRecovered = false;
    PendingSync.wake();
    AppService.notifyAccount();
    CatalogWork.wake();
  }
  private static async authenticate(allowed: () => boolean,
    obtain: (servers: ServerProfile[], current: () => boolean) => Promise<JellyfinClient>): Promise<JellyfinClient> {
    const owner = AppService.client;
    const current = (): boolean => owner === AppService.client && AppLock.permit() && allowed();
    const check = (): void => { if (!current()) { throw new Error('login_cancelled'); } };
    let selected: JellyfinClient | undefined = undefined;
    await AppService.accountOperation(async () => {
      const login = await SessionStore.prepareLogin(check);
      check();
      const client = await obtain(login.servers, current);
      await login.verify();
      check();
      const server = login.servers.find((s: ServerProfile) => s.id === client.session.serverId);
      if (server) {
        client.session.addresses = addresses(Array.from(new Set([...server.addresses, client.session.server])));
        client.session.serverName = server.name;
      }
      const data = AppService.prepareClient(client);
      await AppService.closePlayback?.();
      await login.commit(client.session);
      // The credential root is committed, but old-part cleanup may have outlived this client.
      if (owner !== AppService.client) { throw new Error('login_cancelled'); }
      AppService.useClient(client, data);
      selected = client;
    });
    if (!selected || selected !== AppService.client) { throw new Error('login_cancelled'); }
    if (AppLock.permit()) { await AppService.restoreDownloads(); }
    if (selected === AppService.client && AppLock.permit()) { await AppService.pumpDownloads(); }
    return selected;
  }

  static async login(server: string, name: string, password: string, allowed: () => boolean = () => true,
    expectedServerId: string = ''): Promise<JellyfinClient> {
    return AppService.authenticate(allowed, async (servers: ServerProfile[], current: () => boolean) => {
      const target = servers.find((s: ServerProfile) => s.addresses.includes(server.trim().replace(/\/+$/, '')));
      if (expectedServerId && target && expectedServerId !== target.id) { throw new Error('server_identity_mismatch'); }
      return JellyfinClient.login(server, name, password, expectedServerId || target?.id || '', target?.addresses ?? [], current);
    });
  }

  static async loginQuick(client: JellyfinClient, allowed: () => boolean = () => true): Promise<JellyfinClient> {
    return AppService.authenticate(allowed, async () => client);
  }

  static async switchAccount(key: string, allowed: () => boolean = (): boolean => true,
    displayed?: AccountSummary): Promise<JellyfinClient> {
    const owner = AppService.client;
    let selected: JellyfinClient | undefined = undefined;
    const check = (): void => {
      if (AppService.client !== owner || !allowed()) { throw new Error('account_switching'); }
      if (!AppLock.permit()) { throw new Error('lock_pin_wrong'); }
    };
    await AppService.accountOperation(async () => {
      const choice = await SessionStore.prepareSwitch(key, check, displayed);
      check();
      const client = new JellyfinClient(choice.session);
      const data = AppService.prepareClient(client);
      if (!data.experience.snapshot().offline) {
        try { await client.validateAccount(choice.verify); }
        catch (e) {
          // An obsolete 401 must not send a different account back to the login form.
          await choice.verify();
          if (!NetworkPolicy.cacheAllowed() || !connectionFailure(e as Error)) { throw e as Error; }
        }
      }
      await choice.verify();
      check();
      await AppService.closePlayback?.();
      await choice.commit();
      // The root is committed. A replacement client may already own the page during old-part cleanup.
      if (AppService.client !== owner) { throw new Error('account_switching'); }
      AppService.useClient(client, data);
      selected = client;
    });
    if (!selected || selected !== AppService.client) { throw new Error('account_switching'); }
    await AppService.restoreDownloads();
    if (selected === AppService.client) { await AppService.pumpDownloads(); }
    return selected;
  }
  static async logout(allowed: () => boolean = (): boolean => true): Promise<void> {
    const client = AppService.client;
    if (!client) { return; }
    const session = client.session;
    const key = sessionKey(session);
    const token = session.token;
    const device = session.deviceId;
    const current = (): boolean => allowed() && client.session === session && sessionKey(session) === key &&
      session.token === token && session.deviceId === device;
    await AppService.removeCredentials(true, current, (check: () => void) => SessionStore.clear(session, check));
  }
  private static async removeCredentials(signOut: boolean, allowed: () => boolean,
    change: (check: () => void) => Promise<void>): Promise<void> {
    const client = AppService.client;
    const check = (): void => {
      if (client !== AppService.client) { throw new Error('account_switching'); }
      if (!AppLock.permit()) { throw new Error('lock_pin_wrong'); }
      if (!allowed()) { throw new Error('account_removal_cancelled'); }
    };
    await AppService.accountOperation(async () => {
      check();
      if (signOut) { await AppService.closePlayback?.(); check(); }
      await change(check);
      if (signOut && client === AppService.client) { AppService.clearClient(); }
    });
  }
  static async resetAccounts(allowed: () => boolean = (): boolean => true): Promise<void> {
    await AppService.removeCredentials(true, allowed, (check: () => void) => SessionStore.reset(check));
  }
  static async removeAccount(key: string, allowed: () => boolean = (): boolean => true, saved?: AccountSummary): Promise<void> {
    await AppService.removeCredentials(false, allowed, async (check: () => void) => {
      if (AppService.client && sessionKey(AppService.client.session) === key) { throw new Error('active_account'); }
      await SessionStore.remove(key, check, saved);
    });
  }
  static async removeServer(id: string, allowed: () => boolean = (): boolean => true, saved?: ServerProfile): Promise<void> {
    const active = AppService.client?.session.serverId === id;
    await AppService.removeCredentials(active, allowed, (check: () => void) => SessionStore.removeServer(id, check, saved));
  }
  private static serverChangeCheck(client: JellyfinClient | undefined, allowed: () => boolean): () => void {
    const endpoint = client?.session.server;
    return (): void => {
      if (client !== AppService.client || client?.session.server !== endpoint || !AppLock.permit() || !allowed()) {
        throw new Error('server_address_cancelled');
      }
    };
  }

  static async addServerAddress(input: string, expectedId: string, allowed: () => boolean): Promise<DiscoveredServer> {
    let endpoint: DiscoveredServer | undefined = undefined;
    await AppService.accountOperation(async () => {
      const client = AppService.client;
      const check = AppService.serverChangeCheck(client, allowed);
      const address = addresses([input])[0];
      const change = await SessionStore.prepareServerChange(check);
      check();
      const known = change.servers.find((s: ServerProfile) => s.addresses.includes(address));
      if (known && expectedId && known.id !== expectedId) { throw new Error('server_identity_mismatch'); }
      const info = await JellyfinClient.inspectServer(address);
      check();
      if (expectedId && info.Id !== expectedId) { throw new Error('server_identity_mismatch'); }
      if (known && info.Id !== known.id) { throw new Error('server_address_conflict'); }
      const updated = addVerifiedAddress(change.servers, info.Id!, info.ServerName ?? '', address);
      const saved = await change.commit(updated);
      endpoint = { id: saved.id, address: address, name: saved.name };
      // The root is committed. Refresh fallbacks without selecting the new endpoint or restarting playback.
      if (client && client === AppService.client && client.session.serverId === saved.id) {
        client.session.addresses = [...saved.addresses];
      }
    });
    if (!endpoint) { throw new Error('session_save_failed'); }
    return endpoint;
  }

  private static async commitAddressList(change: ServerChange, profile: ServerProfile,
    client: JellyfinClient | undefined): Promise<ServerProfile> {
    if (!client || client.session.serverId !== profile.id) { return change.commit(profile); }
    // A public identity probe can finish while Asset is acknowledging the new root.
    // Suspend removed routes immediately. New routes enter recovery only after commit.
    const previous = client.session.addresses;
    const retained = previous?.filter((value: string) => profile.addresses.includes(value));
    if (retained && retained.length !== previous?.length) {
      client.session.addresses = retained.length ? retained : [client.session.server];
    }
    try {
      const saved = await change.commit(profile);
      if (saved.addresses.includes(client.session.server)) {
        client.session.addresses = [...saved.addresses];
      }
      return saved;
    } catch (e) {
      client.session.addresses = previous;
      throw e as Error;
    }
  }

  static async removeServerAddress(original: ServerProfile, address: string, allowed: () => boolean): Promise<void> {
    const client = AppService.client;
    await AppService.accountOperation(async () => {
      const check = AppService.serverChangeCheck(client, allowed);
      const change = await SessionStore.prepareServerChange(check);
      check();
      const saved = change.servers.find((value: ServerProfile) => value.id === original.id);
      if (!saved || !sameServerProfile(saved, original)) { throw new Error('account_switching'); }
      if (!canRemoveAddress(saved, address, client?.session)) { throw new Error('server_address_cancelled'); }
      const remaining = saved.addresses.filter((value: string) => value !== address);
      await AppService.commitAddressList(change, {
        id: saved.id, name: saved.name, preferred: saved.preferred, addresses: remaining
      }, client);
    });
  }

  static async saveServer(id: string, name: string, inputs: string[], allowed: () => boolean = () => true,
    original?: ServerProfile): Promise<JellyfinClient | undefined> {
    const client = AppService.client;
    let selected = client;
    await AppService.accountOperation(async () => {
      const check = AppService.serverChangeCheck(client, allowed);
      const list = addresses(inputs);
      const change = await SessionStore.prepareServerChange(check);
      check();
      const previous = change.servers.find((s: ServerProfile) => s.id === id);
      if (!previous || (original && !sameServerProfile(original, previous))) { throw new Error('account_switching'); }
      let replacement: JellyfinClient | undefined = undefined;
      let prepared: PreparedAccount | undefined = undefined;
      if (client?.session.serverId === id && !list.includes(client.session.server)) {
        const info = await JellyfinClient.inspectServer(list[0]);
        check();
        if (info.Id !== id) { throw new Error('server_identity_mismatch'); }
        const session = JSON.parse(JSON.stringify(client.session)) as Session;
        session.server = list[0];
        session.addresses = list;
        session.serverName = name;
        replacement = new JellyfinClient(session, info.Version ?? '');
        prepared = AppService.prepareClient(replacement);
      }
      const current = client?.session.serverId === id ? client.session.server : previous.preferred;
      const saved = await AppService.commitAddressList(change, {
        id: id, name: name, addresses: list, preferred: list.includes(current) ? current : list[0]
      }, client);
      if (client !== AppService.client) { throw new Error('server_address_cancelled'); }
      if (replacement && prepared) {
        client?.closeRequests(new Error('server_address_cancelled'));
        replacement.session.serverName = saved.name;
        selected = replacement;
        AppService.useClient(replacement, prepared);
      } else if (client?.session.serverId === id) {
        client.session.serverName = saved.name;
      }
    });
    return selected;
  }

  static async switchServerAddress(serverId: string, address: string, allowed: () => boolean = () => true): Promise<JellyfinClient> {
    const client = AppService.requireClient();
    let selected = client;
    await AppService.accountOperation(async () => {
      const current = (): boolean => AppService.client === client && AppLock.permit() && allowed();
      const check = (): void => { if (!current()) { throw new Error('server_address_cancelled'); } };
      check();
      if (client.session.serverId !== serverId) { throw new Error('account_not_found'); }
      const target = addresses([address])[0];
      const profile = (await SessionStore.servers()).find((value: ServerProfile) => value.id === serverId); check();
      if (!profile || !profile.addresses.includes(target)) { throw new Error('invalid_server'); }
      if (target === client.session.server && profile.preferred === target) { return; }
      const info = await JellyfinClient.inspectServer(target); check();
      if (info.Id !== serverId) { throw new Error('server_identity_mismatch'); }
      const session = JSON.parse(JSON.stringify(client.session)) as Session;
      session.server = target; session.addresses = [target]; session.serverName = profile.name;
      // Explicit selection verifies only this address, never an automatic fallback.
      const replacement = new JellyfinClient(session, info.Version ?? '');
      await replacement.validateAccount(); check();
      await AppService.closePlayback?.(); check();
      if (!AppService.local || !AppService.experience) { throw new Error('login_required'); }
      await SessionStore.selectAddress(serverId, target, sessionKey(client.session), current);
      if (!current()) {
        await SessionStore.rememberAddress(serverId, profile.preferred);
        throw new Error('server_address_cancelled');
      }
      session.addresses = [...profile.addresses];
      AppService.useClient(replacement, { local: AppService.local, experience: AppService.experience,
        snapshot: AppService.snapshot, records: AppService.downloads });
      selected = replacement;
    });
    return selected;
  }
  static requireClient(): JellyfinClient {
    if (AppService.accountBusy) { throw new Error('account_switching'); }
    if (!AppService.client) { throw new Error('login_required'); }
    return AppService.client;
  }

  static async loadAutoNext(offline: boolean = false, visit?: ClientRead): Promise<boolean> {
    const read = PlaybackLookup.begin(visit);
    const client = AppService.requireClient(); const store = AppService.experience;
    const state = store?.snapshot();
    if (state?.autoNextMode === 'on' || state?.autoNextMode === 'off') { return state.autoNextMode === 'on'; }
    if (offline || state?.offline) { return state?.serverAutoNext ?? true; }
    try {
      const enabled = await client.autoNextEnabled(read);
      read.checkRead();
      store?.update((next: ExperienceState) => { next.serverAutoNext = enabled; });
      const latest = store?.snapshot();
      return latest?.autoNextMode === 'on' ? true : latest?.autoNextMode === 'off' ? false : enabled;
    } catch (e) {
      read.checkRead();
      if (!NetworkPolicy.cacheAllowed() || !connectionFailure(e as Error)) { throw e as Error; }
      return store?.snapshot().serverAutoNext ?? true;
    }
  }

  static saveAutoNext(mode: string): void {
    AppService.requireClient();
    if (!['server', 'on', 'off'].includes(mode) || !AppService.experience) { throw new Error('auto_next_save_failed'); }
    AppService.experience.update((next: ExperienceState) => { next.autoNextMode = mode; });
  }

  static async sync(progress: (message: string) => void): Promise<void> {
    if (AppService.experience?.snapshot().offline) { throw new Error('offline_mode_enabled'); }
    if (AppService.syncing) { throw new Error('sync_active'); }
    const client = AppService.requireClient();
    const local = AppService.local!;
    AppService.syncing = true;
    const revision = ++AppService.syncRevision; let held = false;
    try {
      AppService.configureCatalogWork();
      // Persist the catalog intent even if the foreground lease or outbox flush cannot finish.
      const requested = CatalogWork.request(client.session);
      if (canIUse('SystemCapability.ResourceSchedule.BackgroundTaskManager.ContinuousTask')) { await BackgroundLease.set(AppService.context, background.BackgroundMode.DATA_TRANSFER, true); held = true; }
      await AppService.flushPending();
      if (revision !== AppService.syncRevision || client !== AppService.client) { throw new Error('sync_cancelled'); }
      const result = await CatalogWork.start(client.session, (library: MediaItem, current: number, total: number): void => {
        if (revision !== AppService.syncRevision || client !== AppService.client) { throw new Error('sync_cancelled'); }
        progress(text('sync_library_progress', library.Name, current, total));
      }, requested.requestId);
      if (revision !== AppService.syncRevision || client !== AppService.client) { throw new Error('sync_cancelled'); }
      if (result.error) { throw result.error; }
      if (result.state.phase === CatalogSyncPhase.Cancelled) { throw new Error('sync_cancelled'); }
      if (result.state.phase === CatalogSyncPhase.Complete) {
        // The observer already refreshed a published result. Other accounts may have
        // kept the worker busy while this account's catalog changed again.
        if (!result.snapshot) { AppService.snapshot = local.snapshot(); }
        progress(text('sync_complete', result.state.publishedItems, result.state.publishedActors));
      }
    } finally { AppService.syncing = false; if (held) { await BackgroundLease.set(AppService.context, background.BackgroundMode.DATA_TRANSFER, false); } }
  }
  static cancelSync(expectedRequestId?: string): void {
    const client = AppService.requireClient();
    AppService.configureCatalogWork();
    const state = CatalogWork.state(client.session);
    if (expectedRequestId !== undefined && state.requestId !== expectedRequestId) { return; }
    ++AppService.syncRevision;
    if (activeCatalogSync(state)) { CatalogWork.cancel(client.session, state.requestId); }
  }

  private static matchesDownload(record: DownloadRecord, item: MediaItem): boolean {
    return MediaIdentity.same(record.id, item.Id) && record.item.Type === item.Type &&
      MediaIdentity.same(record.item.Id, item.Id);
  }

  private static playbackFile(item: MediaItem, sourceId: string = '', sourceName: string = ''): DownloadRecord | undefined {
    return AppService.downloads.find((record: DownloadRecord) =>
      record.state === 'complete' && AppService.matchesDownload(record, item) &&
      (!sourceId || record.mediaSourceId === sourceId) && (!sourceName || record.sourceName === sourceName) &&
      DownloadedMedia.hasFile(record));
  }

  static async playback(item: MediaItem, sourceId: string = '', offlineOnly: boolean = false, serverChoices?: MediaSource[],
    visit?: ClientRead): Promise<PlaybackRoute> {
    if (item.PlayAccess === 'None') { throw new Error('play_not_allowed'); }
    const read = PlaybackLookup.begin(visit);
    // Only an explicit server row bypasses the normal preference for an available file.
    if (serverChoices) {
      if (!sourceId || serverChoices.filter((source: MediaSource) => source.Id === sourceId).length !== 1) {
        throw new Error('no_media_source');
      }
      if (offlineOnly || AppService.offlinePlaybackRequired()) { throw new Error('offline_mode_enabled'); }
      const stream = await AppService.streamPlayback(item, sourceId, read);
      read.checkRead();
      if (AppService.offlinePlaybackRequired()) { throw new Error('offline_mode_enabled'); }
      return stream;
    }
    offlineOnly = offlineOnly || AppService.offlinePlaybackRequired();
    const record = AppService.playbackFile(item, sourceId);
    if (record) {
      const route = AppService.filePlayback(record, item);
      // An automatic file match keeps the online choices without fetching PlaybackInfo.
      if (!offlineOnly && (item.Type === 'Movie' || item.Type === 'Episode')) {
        if (item.Type === 'Episode') { route.onlineEpisodeQueue = true; }
        route.sources = item.MediaSources ?? [];
      }
      return route;
    }
    if (offlineOnly) { throw new Error('next_not_downloaded'); }
    return AppService.streamPlayback(item, sourceId, read);
  }

  private static async streamPlayback(item: MediaItem, sourceId: string, read: PlaybackLookup): Promise<PlaybackRoute> {
    const route = new PlaybackRoute(); route.item = item;
    const client = AppService.requireClient();
    // Version negotiation can outlive connectivity. Keep the shared probe alive, but
    // do not start this request or construct a stream URL after switching offline.
    const checkOnline = (): void => {
      read.checkRead();
      if (AppService.offlinePlaybackRequired()) { throw new Error('offline_mode_enabled'); }
    };
    const info = await client.playbackInfo(item.Id, read, checkOnline);
    checkOnline();
    route.sources = (info.MediaSources ?? []).filter((source: MediaSource) => !!source?.Id);
    const matches = sourceId ? route.sources.filter((source: MediaSource) => source.Id === sourceId) : route.sources;
    if (!matches.length || (sourceId && matches.length !== 1)) { throw new Error('no_media_source'); }
    const source = matches[0];
    route.mediaSourceId = source.Id; route.playSessionId = info.PlaySessionId ?? '';
    route.url = client.stream(item.Id, source.Id);
    return route;
  }

  // The user chose either a server stream or one saved copy. Never substitute one for the other.
  static async movieVersionPlayback(item: MediaItem, version: MoviePlaybackVersion, restart: boolean,
    visit?: ClientRead): Promise<PlaybackRoute> {
    if (item.Type !== 'Movie' || item.PlayAccess === 'None') { throw new Error('play_not_allowed'); }
    const record = version.download;
    if (record) {
      PlaybackLookup.begin(visit);
      if (record.path !== version.downloadPath || (record.mediaSourceId ?? '') !== version.sourceId) {
        throw new Error('next_not_downloaded');
      }
      return AppService.playbackStart(AppService.selectedFilePlayback(item, record, item.MediaSources ?? []), restart);
    }
    return PlaybackLookup.select<PlaybackRoute>(visit, async (read: PlaybackLookup) => {
      const route = await AppService.playback(item, version.sourceId, false, item.MediaSources ?? [], read);
      read.checkRead();
      return AppService.playbackStart(route, restart, read);
    });
  }

  static selectedFilePlayback(item: MediaItem, record: DownloadRecord, serverChoices: MediaSource[]): PlaybackRoute {
    if (!AppService.downloads.includes(record) || !AppService.matchesDownload(record, item)) {
      throw new Error('next_not_downloaded');
    }
    const route = AppService.filePlayback(record, item);
    // Only an online picker supplies server alternatives. Direct downloads never use this path.
    route.sources = serverChoices;
    if (item.Type === 'Episode') { route.onlineEpisodeQueue = true; }
    return route;
  }

  static downloadPlayback(record: DownloadRecord): PlaybackRoute {
    return AppService.playbackStart(AppService.filePlayback(record), false);
  }

  private static filePlayback(record: DownloadRecord, target?: MediaItem): PlaybackRoute {
    AppService.requireClient();
    if (!AppService.downloads.includes(record)) { throw new Error('login_required'); }
    // Detail and queue playback already resolved the target. Direct download actions need the current catalog.
    const item = target ?? new DownloadViewing(AppService.snapshot.items, record.id).resolve(record.item);
    if (record.item.PlayAccess === 'None' || item.PlayAccess === 'None') { throw new Error('play_not_allowed'); }
    if (record.state !== 'complete' || !DownloadedMedia.hasFile(record)) { throw new Error('next_not_downloaded'); }
    const route = new PlaybackRoute(); route.item = item;
    route.url = fileUri.getUriFromPath(record.path); route.filePath = record.path; route.offline = true;
    route.mediaSourceId = record.mediaSourceId ?? ''; route.subtitles = record.subtitles ?? []; return route;
  }

  // Adjacent playback also needs the original positions, including rows excluded from playback.
  static async seriesEpisodes(seriesId: string, start?: MediaItem, catalog: MediaItem[] = [],
    visit?: ClientRead): Promise<MediaItem[]> {
    const read = PlaybackLookup.begin(visit);
    if (catalog.length) { throw new Error('episode_queue_failed'); }
    if (start?.Type === 'Season') {
      if (!start.Id || !MediaIdentity.same(start.SeriesId, seriesId)) { throw new Error('episode_order_unknown'); }
      return AppService.readEpisodePages(seriesId, catalog, read, undefined, start.Id);
    }
    return AppService.readEpisodePages(seriesId, catalog, read, start);
  }

  private static async readEpisodePages(seriesId: string, episodes: MediaItem[], read: PlaybackLookup, resume?: MediaItem,
    seasonId?: string): Promise<MediaItem[]> {
    const client = AppService.requireClient();
    let total = -1; const ids = new Set<string>();
    const virtualIds = new Set<string>();
    while (true) {
      if (episodes.length && AppService.offlinePlaybackRequired()) { throw new Error('offline_mode_enabled'); }
      const page: EpisodeQueuePage = await client.episodePage(seriesId, episodes.length, resume, seasonId, read);
      read.checkRead();
      if (!page || !Array.isArray(page.Items) || !Number.isSafeInteger(page.TotalRecordCount) || page.TotalRecordCount < 0 ||
        (total >= 0 && total !== page.TotalRecordCount)) { throw new Error('episode_queue_failed'); }
      total = page.TotalRecordCount;
      if ((page.Items.length === 0 && episodes.length < total) || episodes.length + page.Items.length > total) { throw new Error('episode_queue_failed'); }
      for (const episode of page.Items) {
        if (!validMediaItem(episode) || episode.Type !== 'Episode' ||
          ((resume !== undefined || !!episode.SeriesId) && !MediaIdentity.same(episode.SeriesId, seriesId))) {
          throw new Error('episode_queue_failed');
        }
        if (resume?.SeasonId && !MediaIdentity.same(episode.SeasonId, resume.SeasonId)) {
          throw new Error('episode_queue_failed');
        }
        const key = MediaIdentity.key(episode.Id);
        if (ids.has(key)) { throw new Error('episode_queue_failed'); }
        ids.add(key);
        episodes.push(episode);
      }
      page.virtualIds?.forEach((id: string) => virtualIds.add(id));
      if (episodes.length === total) { break; }
    }
    // Consume and validate all server positions before dropping placeholders. A missing
    // MediaSources field still allows PlaybackInfo, unlike an explicitly empty list.
    const candidates = resume ? AppService.resumeCandidates(episodes, resume) : episodes;
    return candidates.filter((episode: MediaItem) => {
      if (!resume && !MediaIdentity.hasEpisodeParents(episode.Id, episode.SeriesId, episode.SeasonId)) { return false; }
      if (virtualIds.has(episode.Id)) { return false; }
      if (episode.PlayAccess === 'None' || episode.MediaSources?.length !== 0) { return true; }
      return AppService.downloads.some((record: DownloadRecord) => record.state === 'complete' &&
        AppService.matchesDownload(record, episode) && DownloadedMedia.hasFile(record));
    });
  }

  private static resumeCandidates(episodes: MediaItem[], resume: MediaItem): MediaItem[] {
    if (!episodes.length) { return []; }
    const start = episodes.findIndex((row: MediaItem) => MediaIdentity.same(row.Id, resume.Id));
    if (start < 0) { throw new Error('episode_queue_failed'); }
    const anchor = episodes[start];
    if (anchor.PlayAccess === 'None') { throw new Error('play_not_allowed'); }
    // Some servers omit SeasonId in NextUp. Only advance within a confirmed season.
    const candidates: MediaItem[] = [anchor];
    if (anchor.SeasonId) {
      for (let i = start + 1; i < episodes.length && MediaIdentity.same(episodes[i].SeasonId, anchor.SeasonId); i++) {
        candidates.push(episodes[i]);
      }
    }
    return candidates;
  }

  private static async resumeEpisode(seriesId: string, resume: MediaItem, read: PlaybackLookup,
    allowAdvance: boolean = true, catalog: MediaItem[] = []): Promise<MediaItem | undefined> {
    if (resume.PlayAccess === 'None') { throw new Error('play_not_allowed'); }
    const episodes = await AppService.seriesEpisodes(seriesId, resume, catalog, read);
    read.checkRead();
    const first = episodes[0];
    if (!first) { return undefined; }
    if (MediaIdentity.same(first.Id, resume.Id)) {
      if (first.UserData || !resume.UserData) { return first; }
      const current = JSON.parse(JSON.stringify(first)) as MediaItem;
      current.UserData = resume.UserData;
      return current;
    }
    if (!allowAdvance) { return undefined; }
    if (AppService.experience?.snapshot().offline) { throw new Error('offline_mode_enabled'); }
    const advance = await AppService.loadAutoNext(NetworkPolicy.cacheRequired(), read);
    read.checkRead();
    return advance ? first : undefined;
  }

  static canUseCachedNextUp(error: Error): boolean {
    return !!AppService.snapshot.syncedAt && NetworkPolicy.cacheAllowed() && mediaReadConnectionFailure(error);
  }

  private static offlinePlaybackEpisodes(items: MediaItem[], anchorId: string = ''): MediaItem[] {
    // Resolve catalog identities before filtering. A placeholder may still locate the playing file.
    return offlineEpisodes(items, AppService.downloads).filter((episode: MediaItem) =>
      MediaIdentity.hasEpisodeParents(episode.Id, episode.SeriesId, episode.SeasonId) &&
      (episode.MissingEpisode !== true || (!!anchorId && MediaIdentity.same(episode.Id, anchorId))));
  }

  private static offlineStart(item: MediaItem, seriesId: string, seasonId: string): MediaItem | undefined {
    const items = CachedCatalog.items(AppService.snapshot, AppService.experience?.snapshot('playback'));
    const current = offlineCatalogItem(items, item.Id, item.Type);
    if (current?.PlayAccess === 'None') { throw new Error('play_not_allowed'); }
    if (item.Type === 'Series' && AppService.snapshot.syncedAt) {
      const next = CachedCatalog.seriesNextUp(items, seriesId);
      if (next) {
        if (offlineCatalogItem(items, next.Id, 'Episode')?.PlayAccess === 'None') { throw new Error('play_not_allowed'); }
        return next;
      }
    }
    return firstEpisode(AppService.offlinePlaybackEpisodes(items), seriesId, seasonId);
  }

  private static downloadedStart(parent: MediaItem, seriesId: string, seasonId: string, resume: MediaItem | undefined,
    sourceId: string, failure: Error): PlaybackRoute {
    const items = CachedCatalog.items(AppService.snapshot, AppService.experience?.snapshot('playback'));
    const current = offlineCatalogItem(items, parent.Id, parent.Type);
    if (current?.PlayAccess === 'None') { throw new Error('play_not_allowed'); }
    if (seasonId && current?.SeriesId && !MediaIdentity.same(current.SeriesId, seriesId)) { throw failure; }

    // A live NextUp (including an empty result) supersedes any cached recommendation.
    const episodes = AppService.offlinePlaybackEpisodes(items);
    const local = resume ? episodes.find((row: MediaItem) => MediaIdentity.same(row.Id, resume.Id) &&
      MediaIdentity.same(row.SeriesId, seriesId) && MediaIdentity.same(row.SeasonId, resume.SeasonId)) :
      firstEpisode(episodes, seriesId, seasonId);
    if (!local || resume?.MissingEpisode === true) { throw failure; }
    if (local.PlayAccess === 'None') { throw new Error('play_not_allowed'); }
    const record = AppService.playbackFile(local, sourceId);
    if (!record || !MediaIdentity.same(record.item.SeriesId, seriesId) ||
      !MediaIdentity.same(record.item.SeasonId, local.SeasonId)) { throw failure; }
    const route = AppService.filePlayback(record, resume?.UserData ? resume : local);
    route.onlineEpisodeQueue = true;
    return route;
  }

  static async detailPlayback(item: MediaItem, sourceId: string = '', offline: boolean = false, restart: boolean = false, downloadPath: string = '',
    visit?: ClientRead): Promise<PlaybackRoute> {
    return PlaybackLookup.select<PlaybackRoute>(visit, (read: PlaybackLookup) =>
      AppService.prepareDetail(item, sourceId, offline, restart, downloadPath, read));
  }

  private static async prepareDetail(item: MediaItem, sourceId: string, offline: boolean, restart: boolean,
    downloadPath: string, read: PlaybackLookup): Promise<PlaybackRoute> {
    if (item.PlayAccess === 'None') { throw new Error('play_not_allowed'); }
    let target = item;
    let onlineQueue = false;
    let fromNextUp = false;
    const checkNextUp = (episode: MediaItem): void => {
      if (fromNextUp && seriesCompletionPending(episode.Id, read.playbackState())) {
        throw new Error('no_playable_episode');
      }
    };
    if (item.Type === 'Episode' && item.MissingEpisode === true && !downloadPath &&
      !offline && !AppService.offlinePlaybackRequired()) {
      // A stale source can survive on a virtual episode. Recheck its season before opening any stream.
      if (!item.SeriesId || !item.SeasonId) { throw new Error('episode_order_unknown'); }
      const episode = await AppService.resumeEpisode(item.SeriesId, item, read, !sourceId);
      read.checkRead();
      if (!episode) { throw new Error('no_playable_episode'); }
      onlineQueue = true;
      target = episode;
    } else if (item.Type === 'Series' || item.Type === 'Season') {
      const seriesId = item.Type === 'Series' ? item.Id : item.SeriesId ?? '';
      if (!seriesId) { throw new Error('episode_order_unknown'); }
      offline = offline || AppService.offlinePlaybackRequired();
      onlineQueue = !offline;
      let episode: MediaItem | undefined = undefined;
      if (item.Type === 'Series' && !offline) {
        try {
          const next = await AppService.requireClient().nextUp(seriesId, NextUpRequests.candidateLimit, read);
          read.checkRead();
          episode = firstSeriesNextUp(next, seriesId, read.playbackState());
          fromNextUp = episode !== undefined;
          // Only an empty server result permits a fresh start from the full series.
          if (!episode && next.length > 0) { throw new Error('no_playable_episode'); }
        } catch (e) {
          read.checkRead();
          const error = e as Error;
          if (!AppService.canUseCachedNextUp(error)) { throw error; }
          offline = true;
        }
      }
      const seasonId = item.Type === 'Season' ? item.Id : '';
      if (onlineQueue && AppService.experience?.snapshot().offline) { throw new Error('offline_mode_enabled'); }
      if (offline) {
        episode = AppService.offlineStart(item, seriesId, seasonId);
      } else {
        const catalog: MediaItem[] = [];
        try {
          const start = item.Type === 'Season' ? item : undefined;
          episode = episode ? await AppService.resumeEpisode(seriesId, episode, read, true, catalog) :
            firstEpisode(await AppService.seriesEpisodes(seriesId, start, catalog, read), seriesId, seasonId);
        } catch (e) {
          read.checkRead();
          const error = e as Error;
          if (downloadPath || catalog.length || !NetworkPolicy.cacheAllowed() || !mediaReadConnectionFailure(error)) { throw error; }
          if (AppService.experience?.snapshot().offline) { throw new Error('offline_mode_enabled'); }
          if (episode) { checkNextUp(episode); }
          const route = AppService.downloadedStart(item, seriesId, seasonId, episode, sourceId, error);
          return AppService.playbackStart(route, restart, read);
        }
      }
      read.checkRead();
      if (!episode) { throw new Error('no_playable_episode'); }
      target = episode;
    }
    read.checkRead();
    if (onlineQueue && AppService.experience?.snapshot().offline) { throw new Error('offline_mode_enabled'); }
    if (target.PlayAccess === 'None') { throw new Error('play_not_allowed'); }
    // A stop may settle while the season or playback source is loading.
    checkNextUp(target);
    const chosen = downloadPath ? AppService.downloads.find((record: DownloadRecord) => record.path === downloadPath && AppService.matchesDownload(record, target)) : undefined;
    if (downloadPath && !chosen) { throw new Error('next_not_downloaded'); }
    const result = chosen ? AppService.filePlayback(chosen, target) : await AppService.playback(target, sourceId, offline, undefined, read);
    read.checkRead();
    if (!result.offline && AppService.offlinePlaybackRequired()) { throw new Error('offline_mode_enabled'); }
    // A temporary NextUp or catalog fallback changes the file, not the queue chosen at entry.
    if (onlineQueue && !chosen && result.offline) { result.onlineEpisodeQueue = true; }
    checkNextUp(result.item);
    return AppService.playbackStart(result, restart, read);
  }

  private static playbackStart(result: PlaybackRoute, restart: boolean, read?: PlaybackLookup): PlaybackRoute {
    // Resolve the initial position after source selection. An in-player switch supplies its own position.
    const state = read ? read.playbackState() : AppService.experience?.snapshot('playback');
    result.item = projectAccountItems([result.item], state)[0];
    if (restart) {
      const current = JSON.parse(JSON.stringify(result.item)) as MediaItem;
      if (!current.UserData) { current.UserData = {}; }
      current.UserData.PlaybackPositionTicks = 0; result.item = current;
    }
    return result;
  }

  private static offlinePlaybackRequired(): boolean {
    return (AppService.experience?.snapshot().offline ?? false) || NetworkPolicy.cacheRequired();
  }

  private static onlineQueueSelected(route: PlaybackRoute): boolean {
    return (!route.offline || route.onlineEpisodeQueue === true) && !AppService.experience?.snapshot().offline;
  }

  static localPlaybackQueue(route: PlaybackRoute): boolean {
    return !AppService.onlineQueueSelected(route) || NetworkPolicy.cacheRequired();
  }

  static async nextPlayback(route: PlaybackRoute, visit?: ClientRead): Promise<PlaybackRoute | undefined> {
    return AppService.adjacentPlayback(route, false, visit);
  }
  static async previousPlayback(route: PlaybackRoute, visit?: ClientRead): Promise<PlaybackRoute | undefined> {
    return AppService.adjacentPlayback(route, true, visit);
  }
  private static async adjacentPlayback(route: PlaybackRoute, previous: boolean,
    visit?: ClientRead): Promise<PlaybackRoute | undefined> {
    if (route.item.Type !== 'Episode') { return undefined; }
    return PlaybackLookup.select<PlaybackRoute | undefined>(visit, (read: PlaybackLookup) =>
      AppService.prepareAdjacent(route, previous, read));
  }

  private static async prepareAdjacent(route: PlaybackRoute, previous: boolean,
    read: PlaybackLookup): Promise<PlaybackRoute | undefined> {
    const item = route.item;
    let localOnly = AppService.localPlaybackQueue(route);
    const catalog: MediaItem[] = [];
    let episodes: MediaItem[] = [];
    let failure: Error | undefined = undefined;
    if (!localOnly) {
      if (!item.SeriesId) { return undefined; }
      try {
        episodes = await AppService.seriesEpisodes(item.SeriesId, undefined, catalog, read);
      } catch (e) {
        read.checkRead();
        // Do not discard a partially read catalog, which may already contain a denial.
        const error = e as Error;
        if (catalog.length || !NetworkPolicy.cacheAllowed() || !mediaReadConnectionFailure(error)) { throw error; }
        if (!AppService.onlineQueueSelected(route)) { throw new Error('offline_mode_enabled'); }
        failure = error;
        localOnly = true;
      }
      read.checkRead();
      if (!localOnly && !AppService.onlineQueueSelected(route)) { throw new Error('offline_mode_enabled'); }
    }
    if (localOnly) { episodes = AppService.offlinePlaybackEpisodes(CachedCatalog.items(AppService.snapshot), item.Id); }
    // Resolve the current episode before filtering by series. A sync can move a downloaded episode.
    // Virtual and empty-source rows still locate the current episode. An unlinked online row cannot relocate it.
    const position = (localOnly ? episodes : catalog).find((row: MediaItem) => MediaIdentity.same(row.Id, item.Id) &&
      (localOnly || MediaIdentity.hasEpisodeParents(row.Id, row.SeriesId, row.SeasonId))) ?? item;
    const next = previous ? precedingEpisode(position, episodes) : followingEpisode(position, episodes);
    if (!next && failure) { throw failure; }
    if (!next) { return undefined; }
    if (next.PlayAccess === 'None') { throw new Error('play_not_allowed'); }
    let matching: DownloadRecord | undefined = undefined;
    if (route.offline) {
      const current = AppService.downloads.find((record: DownloadRecord) => record.path === route.filePath);
      if (current?.sourceName) { matching = AppService.playbackFile(next, '', current.sourceName); }
    } else if (failure) {
      // Preserve the stream's connection error unless the actual neighbor is available locally.
      matching = AppService.playbackFile(next);
      if (!matching) { throw failure; }
    }
    // If the final page arrived as the network dropped, keep its order and permissions.
    // Only media selection becomes local. Never replace a complete server page with stale neighbors.
    const filesOnly = localOnly || NetworkPolicy.cacheRequired();
    const result = matching ? AppService.filePlayback(matching, next) : await AppService.playback(next, '', filesOnly, undefined, read);
    read.checkRead();
    if (!result.offline && AppService.offlinePlaybackRequired()) { throw new Error('offline_mode_enabled'); }
    // Temporary loss of connectivity does not change how the queue was started.
    if (result.offline && AppService.onlineQueueSelected(route)) {
      result.onlineEpisodeQueue = true;
      if (!filesOnly) { result.sources = next.MediaSources ?? []; }
    }
    return AppService.playbackStart(result, false, read);
  }

  static trickplay(id: string, offline: boolean, allowed: () => boolean): BifTicket | undefined {
    const client = AppService.client; const local = AppService.local;
    if (!client) { return undefined; }
    const owned = (): boolean => client === AppService.client && local === AppService.local && allowed();
    return AppService.trickplays?.load(client, local, id, offline, owned, (work: () => Promise<void>) => AppService.mutation('download-admission', async () => {
      if (!local || !owned()) { return; }
      await DownloadSpace.checkOptional(local.directory, BIF_LIMIT, AppService.downloads);
      if (owned()) { await work(); }
    }));
  }

  static async download(item: MediaItem, sourceId: string = '', network?: DownloadNetwork): Promise<DownloadOutcome> {
    return AppService.downloadItem(item, sourceId, network);
  }
  private static async downloadItem(item: MediaItem, sourceId: string, network?: DownloadNetwork,
    queued?: DownloadRecord, retry?: DownloadRetry): Promise<DownloadOutcome> {
    const client = AppService.requireClient(); const local = AppService.local!; let record: DownloadRecord | undefined;
    const experience = AppService.experience;
    if (!queued) { AppService.requireDownloadOnline(); }
    const outcome: DownloadOutcome = { preferenceSaved: false };
    await AppService.mutation('download-admission', async () => {
      if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
      if (queued) {
        // Metadata may have waited while a direct admission used the free slot.
        // Keep the slot visible until the platform task and its index can replace it together.
        if (!AppService.downloads.includes(queued) || queued.state !== 'queued' ||
          AppService.downloads.filter((value: DownloadRecord) => value.state === 'downloading').length >= AppService.maxQueuedActiveDownloads) { return; }
      }
      if (retry && !retry.current()) { throw new Error('download_exists'); }
      record = await AppService.startDownload(item, sourceId, network, queued, retry);
      if (client !== AppService.client || local !== AppService.local || experience !== AppService.experience || !AppService.downloads.includes(record)) {
        throw new Error('login_required');
      }
      outcome.admittedPath = record.path;
      if (record.replacedFiles) {
        if (!record.replacedFiles.accepted) {
          record.replacedFiles.accepted = true;
          try { local.saveDownloads(AppService.downloads); }
          catch (_) { console.warn('download_cleanup_checkpoint_failed'); }
        }
        AppService.cleanupReplacedFiles(local, AppService.downloads, record, false);
      }
      const source = record.item.MediaSources?.find((value: MediaSource) => value.Id === record!.mediaSourceId);
      if (experience && source) {
        // Remember the last successful admission even when automatic reuse is disabled.
        // Task handlers are already registered; a preference failure cannot orphan the task.
        try {
          experience.update((next: ExperienceState) => { next.sourcePreference = source.Name || source.Container || ''; });
          outcome.preferenceSaved = true;
        } catch (_) { outcome.preferenceSaved = false; }
      }
      AppService.notifyDownloads();
    });
    if (record) {
      const owned = (): boolean => client === AppService.client && local === AppService.local && AppService.downloads.includes(record!);
      if (retry && !owned()) { throw new Error('login_required'); }
      const intro = ['Episode', 'Movie'].includes(item.Type) ? AppService.intros?.load(client, local, item.Id, AppService.experience?.snapshot().offline ?? false, owned) : undefined;
      const previewOwner = (): boolean => owned() && TrickplayNetwork.allowed(record!.network ?? downloadNetwork());
      const preview = ['Episode', 'Movie'].includes(item.Type) ? AppService.trickplay(item.Id, AppService.experience?.snapshot().offline ?? false, previewOwner) : undefined;
      await Promise.all([AppService.cacheSubtitles(record, client, local), intro?.result ?? Promise.resolve(undefined), preview?.result.then(() => {}) ?? Promise.resolve()]);
    }
    return outcome;
  }

  private static preparationFailure(error: Error): string {
    // Keep the required/available sizes in the immediate alert only. The list localizes the code on each render.
    return error instanceof AppFailure && error.failureCode === 'download_space_insufficient' ? error.failureCode : error.message;
  }

  private static async startDownload(item: MediaItem, sourceId: string, network?: DownloadNetwork,
    queued?: DownloadRecord, retry?: DownloadRetry): Promise<DownloadRecord> {
    const client = AppService.requireClient(); const local = AppService.local!;
    const original = queued ?? retry?.record;
    const pending = (): boolean => retry ? retry.current() :
      !queued || (queued.state === 'queued' && AppService.downloads.includes(queued));
    if (item.CanDownload !== true) { throw new Error('download_not_allowed'); }
    AppService.checkPreparation(queued);
    // Android's season worker looks up the account choice before each source request, without an interactive picker.
    const batchName = queued?.item.Type === 'Episode' && !sourceId ? AppService.experience?.snapshot().sourcePreference ?? '' : undefined;
    const info = await SeasonRetry.read(queued, client.playbackInfo(item.Id));
    if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
    AppService.checkPreparation(queued);
    const preference = AppService.experience?.snapshot();
    const preferred = batchName ?? (!sourceId && preference?.rememberDownloadSource ? preference.sourcePreference : '');
    const source = retry ? chooseRetryDownloadSource(info.MediaSources, sourceId) :
      chooseDownloadSource(info.MediaSources, sourceId, preferred);
    if (!source) { throw new Error('no_download_source'); }
    if (!pending()) { throw new Error('download_exists'); }
    if (AppService.downloads.some((value: DownloadRecord) =>
      value !== original && sameDownload(value, item.Id, source.Id))) { throw new DuplicateDownload(source.Id); }
    const record = new DownloadRecord(); record.id = item.Id; record.item = JSON.parse(JSON.stringify(item)) as MediaItem; record.item.MediaSources = info.MediaSources; record.mediaSourceId = source.Id;
    record.fileId = util.generateRandomUUID().replace(/-/g, '').toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(record.fileId)) { throw new Error('download_create_failed'); }
    record.sourceName = (source.Name || source.Container || '').slice(0, DownloadMetadataLimits.maxSourceNameCodeUnits);
    record.network = network ?? downloadNetwork(preference?.downloadMobile, preference?.downloadRoaming);
    record.expectedSize = Number.isSafeInteger(source.Size) && (source.Size ?? 0) > 0 ? source.Size : undefined;
    const extension = /^[a-zA-Z0-9]+$/.test(source.Container ?? '') ? source.Container : 'media';
    record.path = `${local.directory}/${downloadStem(record)}.${extension}`;
    if (AppService.downloads.some((value: DownloadRecord) => downloadStem(value) === downloadStem(record)) || fs.accessSync(record.path)) { throw new Error('download_create_failed'); }
    record.subtitles = OfflineSubtitles.plan(record, source, local.directory); record.subtitleState = record.subtitles.length ? 'pending' : 'ready';
    try { await DownloadSpace.check(local.directory, record, AppService.downloads); }
    catch (e) {
      if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
      AppService.checkPreparation(queued);
      const failure = AppService.preparationFailure(e as Error);
      // Queued downloads and retries already have a durable row and own their failure handling.
      if (!original && (failure === 'download_space_insufficient' || failure === 'download_space_check_failed')) {
        record.state = 'failed'; record.failure = failure;
        record.subtitles = undefined; record.subtitleState = undefined;
        if (!validDownloads([record], local.directory) || fs.accessSync(record.path) ||
          AppService.downloads.some((value: DownloadRecord) => sameDownload(value, record.id, source.Id) ||
            downloadStem(value) === downloadStem(record))) { throw e as Error; }
        const records = [...AppService.downloads, record];
        try { local.saveDownloads(records); }
        catch (_) { throw new Error('cache_write_failed'); }
        AppService.downloads = records;
        AppService.notifyDownloads();
      }
      throw e as Error;
    }
    if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
    AppService.checkPreparation(queued);
    const parents = await SeasonRetry.read(queued, loadDownloadParents(client, record.item,
      () => client === AppService.client && local === AppService.local));
    if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
    AppService.checkPreparation(queued);
    if (!pending()) { throw new Error('download_exists'); }
    if (parents) { record.parents = parents; }
    const persistent = PersistentDownload.available();
    if (retry) {
      record.network = retryDownloadNetwork(record.network, AppService.currentDownloadNetwork());
      // Do not revoke a retained handle for a replacement that already fails Wi-Fi admission.
      if (!persistent && (retry.record.agentId || AppService.tasks.has(downloadKey(retry.record)))) {
        await DownloadNetworkGuard.legacy(record.network);
        if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
        if (!pending()) { throw new Error('download_exists'); }
        AppService.requireDownloadOnline();
      }
      // Settle earlier cleanup before replacing its only durable reference or cancelling this task.
      AppService.cleanupReplacedFiles(local, AppService.downloads, retry.record, true);
      retry.change.stopping = true;
      await AppService.retireDownload(retry.record, true);
      if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
      if (!pending()) { throw new Error('download_exists'); }
      // Explicit removal may still supersede the replacement while the platform creates it.
      retry.change.retiredAgentId = retry.record.agentId;
      retry.change.stopping = false;
      AppService.requireDownloadOnline();
      record.network = retryDownloadNetwork(record.network, AppService.currentDownloadNetwork());
    }
    // Merge with any unrelated progress saved while platform creation was suspended.
    const publish = (): void => {
      // A newer selection may have replaced this one during platform creation.
      record.batchSeasonId = original?.batchSeasonId;
      if (retry) {
        const old = retry.record;
        const prefix = `${local.directory}/${downloadStem(old)}.`;
        if (old.path.startsWith(prefix)) {
          record.replacedFiles = { fileId: old.fileId, extension: old.path.slice(prefix.length),
            tracks: OfflineSubtitles.fileIndices(old), accepted: !persistent };
        }
      }
      const records = AppService.downloads.filter((value: DownloadRecord) => value !== original);
      records.push(record);
      local.saveDownloads(records);
      AppService.downloads = records;
    };
    if (persistent) {
      const url = client.stream(item.Id, source.Id);
      let published = !original;
      if (published) { AppService.downloads.push(record); }
      const owned = (): boolean => client === AppService.client && local === AppService.local &&
        (published ? AppService.downloads.includes(record) : pending());
      const save = (): void => {
        if (!owned()) { return; }
        if (!published) {
          publish(); published = true;
          // The first durable save precedes task.start(). Publish retry UI after acceptance.
          if (retry) { return; }
        } else { local.saveDownloads(AppService.downloads); }
        try { AppService.notifyDownloads(); }
        catch (_) { console.warn('download_queue_notification_failed'); }
        if (record.state !== 'downloading') { AppService.wakeDownloadQueue(client, local); }
      };
      try { await PersistentDownload.create(AppService.context, record, url, owned, save); }
      catch (_) {
        if (!owned()) { throw new Error('login_required'); }
        if (published) {
          AppService.downloads = AppService.downloads.filter((value: DownloadRecord) => value !== record);
          if (original) {
            original.batchSeasonId = record.batchSeasonId;
            AppService.downloads.push(original);
          }
          local.saveDownloads(AppService.downloads);
        }
        // Platform diagnostics may contain the request URL. Only expose a stable application error.
        throw new Error('download_create_failed');
      }
      return record;
    }
    await DownloadNetworkGuard.legacy(record.network);
    if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
    AppService.checkPreparation(queued);
    if (!pending()) { throw new Error('download_exists'); }
    const url = client.stream(item.Id, source.Id);
    let task: request.DownloadTask;
    try {
      task = await request.downloadFile(AppService.context,
        DownloadNetworkGuard.legacyConfig(record.network, url, record.path));
    } catch (_) { throw new Error('download_create_failed'); }
    const duplicate = client === AppService.client && local === AppService.local && AppService.downloads.some((value: DownloadRecord) =>
      value !== original && sameDownload(value, record.id, source.Id));
    if (client !== AppService.client || local !== AppService.local || !pending() || duplicate) {
      if (!await task.delete()) { throw new Error('cancel_download_failed'); }
      if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
      if (duplicate) { throw new DuplicateDownload(source.Id); }
      throw new Error('download_exists');
    }
    try { publish(); } catch (e) { await task.delete(); throw new Error('download_create_failed'); }
    AppService.tasks.set(downloadKey(record), task);
    const owned = (): boolean => client === AppService.client && local === AppService.local && AppService.downloads.includes(record) && AppService.tasks.get(downloadKey(record)) === task;
    task.on('progress', (received: number, total: number) => {
      if (!owned()) { return; }
      DownloadObservations.invalidate(record); record.activity = undefined;
      record.progress = Number.isFinite(received) && Number.isFinite(total) && total > 0 ? Math.max(0, Math.min(1, received / total)) : 0;
      record.received = Number.isSafeInteger(received) ? Math.max(0, received) : 0; record.total = Number.isSafeInteger(total) ? Math.max(0, total) : 0;
      AppService.notifyDownloads();
    });
    const saveTerminal = (rollback: () => void): void => {
      try { local.saveDownloads(AppService.downloads); }
      catch (_) {
        rollback();
        console.warn('download_terminal_save_failed');
        return;
      }
      AppService.tasks.delete(downloadKey(record));
      try { AppService.notifyDownloads(); }
      catch (_) { console.warn('download_queue_notification_failed'); }
      AppService.wakeDownloadQueue(client, local);
    };
    task.on('complete', () => {
      if (!owned()) { return; }
      const rollback = DownloadObservations.rollback(record);
      DownloadObservations.invalidate(record); record.activity = undefined;
      DownloadedMedia.confirmCompletion(record);
      saveTerminal(rollback);
    });
    task.on('pause', () => {
      if (!owned() || record.state !== 'downloading') { return; }
      DownloadObservations.invalidate(record);
      if (record.activity === DownloadActivity.Paused) { return; }
      record.activity = DownloadActivity.Paused;
      local.saveDownloads(AppService.downloads); AppService.notifyDownloads();
    });
    task.on('fail', (reason: number) => {
      if (!owned()) { return; }
      const rollback = DownloadObservations.rollback(record);
      DownloadObservations.invalidate(record); record.activity = undefined;
      record.state = 'failed'; record.failure = text('download_failure_reason', Number.isFinite(reason) ? reason : 0);
      record.failureKind = DownloadFailureAdapter.legacy(reason);
      saveTerminal(rollback);
    });
    return record;
  }

  private static cacheSubtitles(record: DownloadRecord, client: JellyfinClient, local: LocalStore): Promise<void> {
    return AppService.mutation(`subtitles:${downloadKey(record)}`, () => AppService.fetchSubtitles(record, client, local));
  }

  private static async fetchSubtitles(record: DownloadRecord, client: JellyfinClient, local: LocalStore,
    plan?: DownloadSubtitle[], unchanged?: () => boolean): Promise<void> {
    const owned = (): boolean => client === AppService.client && local === AppService.local &&
      AppService.downloads.includes(record) && (!unchanged || unchanged());
    await OfflineSubtitles.fetch(record, client, owned, () => {
      if (owned()) {
        local.saveDownloads(AppService.downloads);
        try { AppService.notifyDownloads(); } catch (e) { /* UI notification cannot roll back an already persisted file index. */ }
      }
    }, AppService.context, plan);
  }

  private static currentDownloadNetwork(): DownloadNetwork {
    const preference = AppService.experience?.snapshot();
    return downloadNetwork(preference?.downloadMobile, preference?.downloadRoaming);
  }

  static async retrySubtitles(record: DownloadRecord): Promise<void> {
    const client = AppService.requireClient(); const local = AppService.local;
    if (!local || !AppService.downloads.includes(record) || record.state !== 'complete') { throw new Error('offline_subtitle_failed'); }
    const unchanged = downloadRemovalGuard(record);
    const check = (): void => {
      if (client !== AppService.client || local !== AppService.local || !AppService.downloads.includes(record)) { throw new Error('login_required'); }
      if (!unchanged()) { throw new Error('offline_subtitle_failed'); }
      AppService.requireDownloadOnline('offline_mode_enabled');
    };
    check();
    const active = AppService.subtitleRetries.get(record);
    if (active) { return active; }
    const network = AppService.currentDownloadNetwork();
    // Queue the metadata read behind the initial fetch. Duplicate taps share the entire operation.
    const task = AppService.mutation(`subtitles:${downloadKey(record)}`,
      () => AppService.prepareSubtitleRetry(record, client, local, network, check, unchanged));
    AppService.subtitleRetries.set(record, task);
    try { await task; }
    finally { AppService.subtitleRetries.delete(record); }
  }

  private static async prepareSubtitleRetry(record: DownloadRecord, client: JellyfinClient, local: LocalStore,
    network: DownloadNetwork, check: () => void, unchanged: () => boolean): Promise<void> {
    check();
    const info = await client.playbackInfo(record.id);
    check();
    const matches = info.MediaSources.filter((s: MediaSource) => s.Id === record.mediaSourceId);
    if (!matches.length) { throw new Error('no_media_source'); }
    // Only a complete list for one known version can retire a previous track.
    if (matches.length !== 1 || !Array.isArray(matches[0].MediaStreams)) { throw new Error('api_response_invalid'); }
    const plan = OfflineSubtitles.plan(record, matches[0], local.directory);
    const prepared = new DownloadRecord(); prepared.path = record.path;
    prepared.subtitles = plan.map((subtitle: DownloadSubtitle): DownloadSubtitle =>
      record.subtitles?.find((old: DownloadSubtitle) => OfflineSubtitles.reusable(old, subtitle)) ?? subtitle);
    let releaseReservation: (() => void) | undefined;
    await AppService.mutation('download-admission', async () => {
      check();
      await DownloadSpace.check(local.directory, prepared, AppService.downloads.filter((value: DownloadRecord) => value !== record), true);
      check();
      releaseReservation = DownloadSpace.reserveSubtitles(record, prepared.subtitles?.length ?? 0);
    });
    try {
      check();
      const previousNetwork = record.network;
      record.network = retryDownloadNetwork(network, AppService.currentDownloadNetwork());
      try { local.saveDownloads(AppService.downloads); } catch (e) { record.network = previousNetwork; throw e as Error; }
      // Space accounting can use a prior file. Fetch always uses current stream metadata.
      await AppService.fetchSubtitles(record, client, local, plan, unchanged);
    } finally { releaseReservation?.(); }
  }

  static async retryDownload(record: DownloadRecord): Promise<DownloadOutcome> {
    // Different pages can act on the same row before either page sees an updated index.
    if (!canRetryDownload(record) || AppService.downloadChanges.has(record)) {
      throw new Error('download_exists');
    }
    const change: DownloadChange = { stopping: false };
    AppService.downloadChanges.set(record, change);
    try { return await AppService.retryCurrentDownload(record, change); }
    finally {
      if (AppService.downloadChanges.get(record) === change) { AppService.downloadChanges.delete(record); }
    }
  }

  private static async retryCurrentDownload(record: DownloadRecord, change: DownloadChange): Promise<DownloadOutcome> {
    const client = AppService.requireClient();
    const local = AppService.local;
    const item = record.item;
    const source = record.mediaSourceId ?? '';
    const owns = (): boolean => client === AppService.client && local === AppService.local && AppService.downloads.includes(record);
    if (!local || !owns()) { throw new Error('login_required'); }
    const unchanged = downloadRemovalGuard(record);
    const current = (): boolean => AppService.downloadChanges.get(record) === change &&
      owns() && unchanged() && record.item === item;
    AppService.requireDownloadOnline();
    const network = AppService.currentDownloadNetwork();
    const latest = await client.detail(record.id);
    if (!owns()) { throw new Error('login_required'); }
    if (!current()) { throw new Error('download_exists'); }
    AppService.requireDownloadOnline();
    if (!validMediaItem(latest) || !MediaIdentity.same(item.Id, record.id) ||
      !MediaIdentity.same(latest.Id, record.id) || latest.Type !== item.Type ||
      (item.Type === 'Episode' && !AppService.matchesEpisodeDownload(record, latest))) {
      throw new Error('api_response_invalid');
    }
    if (latest.CanDownload !== true) { throw new Error('download_not_allowed'); }
    // Preserve the original key when Jellyfin changes only the spelling of a UUID.
    const target = JSON.parse(JSON.stringify(latest)) as MediaItem;
    target.Id = record.id;
    try {
      return await AppService.downloadItem(target, source, network, undefined, { record: record, current: current, change: change });
    } catch (e) {
      if (current() && !(e instanceof DownloadPreparationOffline)) {
        record.state = 'failed'; record.failure = AppService.preparationFailure(e as Error);
        record.failureKind = undefined; record.activity = undefined;
        local.saveDownloads(AppService.downloads); AppService.notifyDownloads();
      }
      throw e as Error;
    }
  }

  private static matchesEpisodeDownload(record: DownloadRecord, latest: MediaItem): boolean {
    return latest.Type === 'Episode' && MediaIdentity.same(latest.Id, record.id) &&
      (!record.item.SeriesId || MediaIdentity.same(latest.SeriesId, record.item.SeriesId)) &&
      (!record.item.SeasonId || MediaIdentity.same(latest.SeasonId, record.item.SeasonId)) &&
      (!record.batchSeasonId || !latest.SeasonId || MediaIdentity.same(latest.SeasonId, record.batchSeasonId)) &&
      (!record.seasonPreparation || !latest.SeasonId || MediaIdentity.same(latest.SeasonId, record.seasonPreparation.seasonId));
  }

  private static wakeDownloadQueue(client: JellyfinClient, local: LocalStore): void {
    if (client !== AppService.client || local !== AppService.local) { return; }
    // The status change is already durable. Do not hold up a refresh or cancellation for a new transfer.
    AppService.pumpDownloads().catch(() => {
      if (client !== AppService.client || local !== AppService.local) { return; }
      console.warn('download_queue_refresh_failed');
      try { AppService.notifyDownloads(); }
      catch (_) { console.warn('download_queue_notification_failed'); }
    });
  }

  private static needsDownloadBinding(record: DownloadRecord): boolean {
    const owner = AppService.unboundDownloads.get(record);
    return owner !== undefined && owner.client === AppService.client && owner.local === AppService.local &&
      record.state === 'downloading' && owner.agentId === record.agentId;
  }

  private static async bindDownload(record: DownloadRecord, client: JellyfinClient, local: LocalStore,
    starting: () => boolean): Promise<boolean> {
    const agentId = record.agentId;
    const owned = (): boolean => client === AppService.client && local === AppService.local && AppService.downloads.includes(record);
    if (!agentId || !owned() || record.state !== 'downloading' || AppService.bindingDownloads.has(record)) { return false; }
    AppService.bindingDownloads.set(record, agentId);
    // Roll back only synchronous writes for this restore query. Later task events
    // have their own lifetime and must never revert to the old query's progress.
    let rollback: (() => void) | undefined = DownloadObservations.rollback(record);
    let released = false;
    try {
      await PersistentDownload.restore(AppService.context, record, owned, () => {
        if (!owned()) { return; }
        try { local.saveDownloads(AppService.downloads); }
        catch (e) { rollback?.(); throw e as Error; }
        if (rollback) { rollback = DownloadObservations.rollback(record); }
        try { AppService.notifyDownloads(); }
        catch (_) { console.warn('download_queue_notification_failed'); }
        if (record.state !== 'downloading') {
          if (rollback) { released = true; }
          else if (!starting()) { AppService.wakeDownloadQueue(client, local); }
        }
      });
      AppService.unboundDownloads.delete(record);
    } catch (_) {
      // Only a confirmed missing task is retired by the adapter. An unavailable
      // service can still own a running transfer, including its network and slot.
      if (owned() && record.state === 'downloading' && record.agentId === agentId) {
        const owner: DownloadBindingOwner = { client: client, local: local, agentId: agentId };
        AppService.unboundDownloads.set(record, owner);
      }
    } finally {
      rollback = undefined;
      AppService.bindingDownloads.delete(record);
    }
    return released;
  }

  private static async restoreDownloads(): Promise<void> {
    const client = AppService.client; const local = AppService.local;
    if (!client || !local) { return; }
    const failed = AppService.downloadRefreshFailed;
    // Startup drains once after all bindings. Subsequent events can wake the queue.
    let restoring = true;
    for (const record of AppService.downloads.filter((r: DownloadRecord) => !!r.agentId && r.state === 'downloading')) {
      if (client !== AppService.client || local !== AppService.local) { return; }
      await AppService.bindDownload(record, client, local, () => restoring);
    }
    restoring = false;
    if (client === AppService.client && local === AppService.local && failed !== AppService.downloadRefreshFailed) {
      AppService.notifyDownloadRefresh();
    }
  }
  static async pollDownloads(): Promise<void> {
    // A pending system read belongs to its client and store. A replacement can refresh immediately.
    if (AppService.downloadRefreshBusy) { return; }
    AppService.polling = true;
    const client = AppService.client; const local = AppService.local;
    const previousFailure = AppService.downloadRefreshFailed;
    AppService.downloadRefreshClient = client; AppService.downloadRefreshLocal = local;
    AppService.downloadRefreshUnavailable = previousFailure;
    const unavailable: Map<DownloadRecord, number> = new Map();
    let released = false;
    const save = (record: DownloadRecord, rollback: () => void): void => {
      try { local?.saveDownloads(AppService.downloads); }
      catch (e) { rollback(); throw e as Error; }
      if (record.state !== 'downloading') {
        AppService.tasks.delete(downloadKey(record));
        released = true;
      }
      try { AppService.notifyDownloads(); }
      catch (_) { console.warn('download_queue_notification_failed'); }
    };
    try {
    if (previousFailure) { AppService.notifyDownloadRefresh(); }
    for (const record of AppService.downloads.filter((r: DownloadRecord) => r.state === 'downloading')) {
      if (client !== AppService.client || local !== AppService.local) { return; }
      if (!AppService.downloads.includes(record)) { continue; }
      if (record.agentId) {
        if (AppService.bindingDownloads.has(record)) { continue; }
        if (client && local && AppService.needsDownloadBinding(record)) {
          if (await AppService.bindDownload(record, client, local, () => false)) { released = true; }
          continue;
        }
        const owned = (): boolean => client === AppService.client && local === AppService.local && AppService.downloads.includes(record);
        const rollback = DownloadObservations.rollback(record);
        try {
          await PersistentDownload.poll(record, owned,
            () => { if (owned()) { save(record, rollback); } },
            (version: number) => { unavailable.set(record, version); });
        } catch (_) { /* Current read failures are reported without overriding transfer events. */ }
        continue;
      }
      const task = AppService.tasks.get(downloadKey(record)); if (!task) { continue; }
      const observation = DownloadObservations.begin(record);
      try {
        const info = await task.getTaskInfo();
        if (client !== AppService.client || local !== AppService.local || !AppService.downloads.includes(record) || AppService.tasks.get(downloadKey(record)) !== task) { return; }
        if (!DownloadObservations.current(record, observation)) { continue; }
        const rollback = DownloadObservations.rollback(record);
        record.activity = DownloadActivityAdapter.legacy(info.status);
        record.taskId = info.downloadId; record.received = info.downloadedBytes; record.total = info.downloadTotalBytes;
        record.progress = info.downloadTotalBytes > 0 ? Math.max(0, Math.min(1, info.downloadedBytes / info.downloadTotalBytes)) : 0;
        if (info.status === request.SESSION_SUCCESSFUL) { DownloadedMedia.confirmCompletion(record); }
        if (info.status === request.SESSION_FAILED) { record.state = 'failed'; record.failure = text('download_failure_reason', info.failedReason); record.failureKind = DownloadFailureAdapter.legacy(info.failedReason); }
        save(record, rollback);
      } catch (_) {
        if (client === AppService.client && local === AppService.local && AppService.downloads.includes(record) &&
          AppService.tasks.get(downloadKey(record)) === task && DownloadObservations.current(record, observation)) { unavailable.set(record, observation); }
      }
      finally { DownloadObservations.end(record, observation); }
    }
    } finally {
      if (client === AppService.downloadRefreshClient && local === AppService.downloadRefreshLocal) {
        AppService.polling = false;
      }
      if (client === AppService.client && local === AppService.local) {
        const failed = AppService.downloads.some((record: DownloadRecord) => unavailable.has(record) &&
          unavailable.get(record) === DownloadObservations.revision(record));
        const changed = AppService.downloadRefreshUnavailable !== failed;
        AppService.downloadRefreshUnavailable = failed;
        if (previousFailure || changed) { AppService.notifyDownloadRefresh(); }
        if (released && client && local) { AppService.wakeDownloadQueue(client, local); }
      }
    }
  }

  // Only replace failed batch preparations. A transfer with a task, version metadata
  // or file belongs to the individual download controls, even after it fails.
  private static canRequeueEpisode(record: DownloadRecord, sourceId: string, directory: string): boolean {
    return record.state === 'failed' && record.item.Type === 'Episode' && record.mediaSourceId === sourceId &&
      !!record.fileId && record.path === `${directory}/${downloadStem(record)}.media` &&
      record.agentId === undefined && record.taskId === undefined && !AppService.tasks.has(downloadKey(record)) &&
      record.sourceName === undefined && record.subtitles === undefined && record.progress === 0 && !fs.accessSync(record.path);
  }

  static async batchDownload(items: MediaItem[], sourceId: string = '', seasonId: string = '',
    confirmedNetwork?: DownloadNetwork): Promise<string[]> {
    const client = AppService.requireClient();
    const local = AppService.local!;
    const preference = confirmedNetwork ? undefined : AppService.experience?.snapshot();
    const network = confirmedNetwork ?? downloadNetwork(preference?.downloadMobile, preference?.downloadRoaming);
    const failed: string[] = [];
    const queued: DownloadRecord[] = [];
    const replaced = new Set<DownloadRecord>();
    const chosen = new Map<string, string>();
    for (const item of uniqueWorks(items)) {
      if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
      chosen.set(MediaIdentity.key(item.Id), item.Id);
      const existing = AppService.downloads.filter((r: DownloadRecord) =>
        MediaIdentity.same(r.id, item.Id) && (!sourceId || r.mediaSourceId === sourceId));
      if (existing.length && (item.Type !== 'Episode' || existing.length !== 1 ||
        !AppService.canRequeueEpisode(existing[0], sourceId, local.directory))) { continue; }
      if (item.CanDownload !== true || !validMediaItem(item)) { failed.push(item.Id); continue; }
      if (existing.length) { replaced.add(existing[0]); }
      const record = new DownloadRecord(); record.id = item.Id; record.item = item; record.state = 'queued'; record.mediaSourceId = sourceId;
      record.network = downloadNetwork(network.mobile, network.roaming);
      record.fileId = util.generateRandomUUID().replace(/-/g, '').toLowerCase();
      if (!/^[a-f0-9]{32}$/.test(record.fileId)) { throw new Error('download_create_failed'); }
      record.path = `${local.directory}/${downloadStem(record)}.media`;
      if ([...AppService.downloads, ...queued].some((value: DownloadRecord) => downloadStem(value) === downloadStem(record)) || fs.accessSync(record.path)) { throw new Error('download_create_failed'); }
      // The latest selection tag is mutable. Retry authority belongs to the original confirmation.
      if (SeasonDownloadBatch.belongs(record, seasonId)) {
        record.seasonPreparation = { seasonId: seasonId, attempt: 0, readyAt: 0 };
      }
      queued.push(record);
    }
    // Commit replacements and additions together before exposing the new queue.
    const records = [...AppService.downloads.filter((record: DownloadRecord) => !replaced.has(record)), ...queued];
    const rollback = SeasonDownloadBatch.select(records, seasonId, chosen);
    try { local.saveDownloads(records); }
    catch (e) { rollback(); throw e as Error; }
    AppService.downloads = records;
    AppService.notifyDownloads();
    if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
    await AppService.pumpDownloads();
    if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
    for (const record of AppService.downloads) {
      if (record.state !== 'failed' || (sourceId && record.mediaSourceId !== sourceId)) { continue; }
      const id = chosen.get(MediaIdentity.key(record.id));
      if (id && !failed.includes(id)) { failed.push(id); }
    }
    return failed;
  }
  private static canPrepareSeason(): boolean {
    if (AppService.accountBusy || !AppLock.permit()) { return false; }
    try { return AppService.experience?.snapshot().offline === false; }
    catch (_) { return false; }
  }

  private static requireDownloadOnline(offlineMessage: string = 'offline_mode'): void {
    if (AppService.experience?.snapshot().offline) { throw new DownloadPreparationOffline(offlineMessage); }
    if (NetworkPolicy.cacheRequired()) { throw new DownloadPreparationOffline('network_failed'); }
  }

  private static checkPreparation(record?: DownloadRecord): void {
    // A previously confirmed queue has its own suspension and recovery rules.
    if (!record) { AppService.requireDownloadOnline(); return; }
    if (!record.seasonPreparation) { return; }
    if (!AppService.downloads.includes(record) || !AppService.canPrepareSeason()) { throw new PreparationSuspended(); }
    if (AppService.tasks.has(downloadKey(record)) || fs.accessSync(record.path)) { throw new Error('download_create_failed'); }
  }

  // One alarm per account. A full queue is woken by its existing transfer callbacks.
  static scheduleSeasonDownloads(): void {
    AppService.cancelSeasonWake?.();
    AppService.cancelSeasonWake = undefined;
    const client = AppService.client; const local = AppService.local;
    if (!client || !local || AppService.pumping || AppService.accountBusy) { return; }
    let earliest: number | undefined;
    let active = 0;
    for (const record of AppService.downloads) {
      if (record.state === 'downloading') { active++; }
      if (record.state !== 'queued' || !record.seasonPreparation) { continue; }
      const due = record.seasonPreparation.readyAt;
      if (earliest === undefined || due < earliest) { earliest = due; }
    }
    if (earliest === undefined || active >= AppService.maxQueuedActiveDownloads || !AppService.canPrepareSeason()) { return; }
    const timer = setTimeout(() => {
      if (AppService.cancelSeasonWake !== cancel) { return; }
      AppService.cancelSeasonWake = undefined;
      AppService.wakeDownloadQueue(client, local);
    }, Math.max(0, earliest - Date.now()));
    const cancel = (): void => { clearTimeout(timer); };
    AppService.cancelSeasonWake = cancel;
  }

  private static async pumpDownloads(): Promise<void> {
    if (AppService.accountBusy || AppService.pumping || !AppService.client) { return; } AppService.pumping = true;
    AppService.cancelSeasonWake?.(); AppService.cancelSeasonWake = undefined;
    const client = AppService.client; const local = AppService.local;
    try {
      while (client === AppService.client && AppService.downloads.filter((r: DownloadRecord) => r.state === 'downloading').length < AppService.maxQueuedActiveDownloads) {
        const now = Date.now();
        const record = AppService.downloads.find((r: DownloadRecord) => r.state === 'queued' &&
          (!r.seasonPreparation || (r.seasonPreparation.readyAt <= now && AppService.canPrepareSeason())));
        if (!record) { return; }
        try {
          AppService.checkPreparation(record);
          const latest = await SeasonRetry.read(record, client.detail(record.id));
          if (client !== AppService.client || local !== AppService.local) { return; }
          if (!AppService.downloads.includes(record)) { continue; }
          if (record.item.Type === 'Episode' && (!validMediaItem(latest) || !AppService.matchesEpisodeDownload(record, latest))) {
            throw new Error('api_response_invalid');
          }
          await AppService.downloadItem(latest, record.mediaSourceId ?? '', record.network, record);
        } catch (e) {
          if (client !== AppService.client || local !== AppService.local) { return; }
          // Cancellation, a replacement or a successful admission owns the outcome now.
          if (!AppService.downloads.includes(record) || record.state !== 'queued') { continue; }
          // Native cancellation may have waited while the other version was removed.
          const duplicate = e instanceof DuplicateDownload ? e : undefined;
          if (duplicate && AppService.downloads.some((value: DownloadRecord) =>
            value !== record && sameDownload(value, record.id, duplicate.sourceId))) {
            const remaining = AppService.downloads.filter((value: DownloadRecord) => value !== record);
            local?.saveDownloads(remaining);
            AppService.downloads = remaining;
            AppService.notifyDownloads();
            continue;
          }
          if (e instanceof PreparationSuspended) { continue; }
          // A transient read can finish after PIN lock or manual offline. Keep even the last due attempt intact.
          if (record.seasonPreparation && SeasonRetry.metadataUnavailable(e as Error) && !AppService.canPrepareSeason()) { continue; }
          record.seasonPreparation = SeasonRetry.next(record, e as Error, Date.now());
          if (!record.seasonPreparation) {
            record.state = 'failed';
            record.failure = duplicate ? 'download_create_failed' : AppService.preparationFailure(e as Error);
            record.failureKind = undefined; record.activity = undefined;
          }
          try { local?.saveDownloads(AppService.downloads); }
          catch (writeError) {
            // Do not launch a retry whose attempt counter could not be saved.
            record.seasonPreparation = undefined; record.state = 'failed'; record.failure = 'cache_write_failed';
            try { local?.saveDownloads(AppService.downloads); }
            catch (_) { /* Preserve the original storage error. */ }
            throw writeError as Error;
          }
          AppService.notifyDownloads();
        }
      }
    } finally {
      AppService.pumping = false;
      AppService.scheduleSeasonDownloads();
    }
  }

  // A full sync owns catalog membership. Retain only newer server favorites for this page.
  private static favoriteExtras(favorites: MediaItem[], catalog: LibrarySnapshot): MediaItem[] {
    if (!favorites.length || !catalog.personCache?.catalogComplete) { return []; }
    const missing = new Set(favorites.map((item: MediaItem) => MediaIdentity.key(item.Id)));
    for (const item of catalog.items) {
      missing.delete(MediaIdentity.key(item.Id));
      if (!missing.size) { return []; }
    }
    return favorites.filter((item: MediaItem) =>
      missing.has(MediaIdentity.key(item.Id)) && AppService.isVisibleFavorite(item));
  }

  // Keep every server identity for paging and reconciliation. Only linked episodes can enter the favorite index.
  private static isVisibleFavorite(item: MediaItem): boolean {
    if (item.UserData?.IsFavorite !== true) { return false; }
    if (item.Type === 'Episode') {
      return MediaIdentity.hasEpisodeParents(item.Id, item.SeriesId, item.SeasonId);
    }
    return item.Type === 'Movie' || item.Type === 'Series';
  }

  static cachedFavorites(state: ExperienceState | undefined, extras: MediaItem[] = []): MediaItem[] {
    let items = CachedCatalog.items(AppService.snapshot);
    if (state && (extras.length || state.pending.length)) {
      // Prefer catalog metadata, then confirmed server rows, then any pending-only additions.
      const seeds: MediaItem[] = [];
      const excluded = deletedSeedKeys(state);
      if (!state.offline) {
        for (const item of extras) {
          if (!excluded.has(MediaIdentity.key(item.Id))) { seeds.push(item); }
        }
      }
      PendingWork.group(state.pending, []).forEach((work: PendingWork, key: string) => {
        if (excluded.has(key)) { return; }
        const edit = work.favorite;
        if (edit?.value && edit.item && validMediaItem(edit.item) && MediaIdentity.key(edit.item.Id) === key) {
          seeds.push(edit.item);
        }
      });
      if (seeds.length) { items = uniqueWorks([...items, ...seeds]); }
    }
    return projectAccountItems(items, state).filter(AppService.isVisibleFavorite);
  }

  static async refreshFavorites(owner: ClientRead | (() => boolean), preview: (items: MediaItem[]) => void,
    firstPreviewOnly: boolean = false, confirm?: (catalog: LibrarySnapshot, extras: MediaItem[]) => void): Promise<MediaItem[]> {
    const client = AppService.requireClient();
    const local = AppService.local;
    if (!local) { throw new Error('login_required'); }
    const read: ClientRead = typeof owner === 'function' ? { current: owner } : owner;
    const active = (): boolean => client === AppService.client && local === AppService.local && read.current();
    // Count and validate raw server pages. Only project away deletes confirmed during this read.
    const removed = new Set<string>();
    const stop = AppService.observeMediaRemovals((id: string) => {
      if (client === AppService.client && local === AppService.local) { removed.add(MediaIdentity.key(id)); }
    });
    const retained = (items: MediaItem[]): MediaItem[] => removed.size === 0 ? items :
      items.filter((item: MediaItem) => !removed.has(MediaIdentity.key(item.Id)));
    try {
      const online = await AppService.allItems([
        { key: 'IncludeItemTypes', value: 'Movie,Series,Episode' }, { key: 'Filters', value: 'IsFavorite' },
        { key: 'SortBy', value: 'SortName' }, { key: 'SortOrder', value: 'Ascending' }
      ], (items: MediaItem[]) => {
        if (!active()) { return; }
        const state = AppService.experience?.snapshot();
        preview(projectAccountItems(retained(items), state).filter(AppService.isVisibleFavorite));
      }, active, firstPreviewOnly, read);
      if (!active()) { throw new Error('login_required'); }
      const received = retained(online);
      const result = local.saveFavorites(received, active);
      if (!active()) { throw new Error('login_required'); }
      // Capture server rows before restoring outbox items. Neither edits nor positions imply catalog membership.
      const extras = confirm ? AppService.favoriteExtras(received, result.snapshot) : [];
      // Preserve the same unacknowledged progress and item seeds that a cold start sees.
      AppService.restoreIntents(result.snapshot, result.state);
      AppService.snapshot = result.snapshot;
      // Reconciliation already applied pending edits. Live positions belong to the displayed rows.
      const visible = result.favorites.filter(AppService.isVisibleFavorite);
      const live = onlinePositions(result.state);
      const rows = live.length ? applyPending(visible, [], [], live) : visible;
      confirm?.(result.snapshot, extras);
      return rows;
    } finally { stop(); }
  }

  static async collectionItems(parentId: string, state: ExperienceState | undefined,
    owner: ClientRead | (() => boolean)): Promise<MediaItem[]> {
    const read: ClientRead = typeof owner === 'function' ? { current: owner } : owner;
    // Read direct members. Hidden types still count toward the server offset and duplicate checks.
    const members = await AppService.readItemPages([
      { key: 'ParentId', value: parentId }, { key: 'Recursive', value: 'false' },
      { key: 'SortBy', value: state?.librarySort ?? 'SortName' },
      { key: 'SortOrder', value: state?.libraryDescending ? 'Descending' : 'Ascending' }
    ], true, undefined, read.current, false, read);
    if (!read.current()) { throw new Error('request_cancelled'); }
    return members.filter((item: MediaItem) => {
      if (MediaIdentity.same(item.Id, parentId)) { throw new Error('api_response_invalid'); }
      if (item.Type === 'Episode') {
        return MediaIdentity.hasEpisodeParents(item.Id, item.SeriesId, item.SeasonId);
      }
      return item.Type === 'Movie' || item.Type === 'Series';
    });
  }

  static async allItems(params: QueryParam[], onPage?: (items: MediaItem[]) => void,
    current?: () => boolean, firstPreviewOnly: boolean = false, read?: ClientRead): Promise<MediaItem[]> {
    const favorites = params.some((param: QueryParam) => param.key === 'Filters' && param.value === 'IsFavorite');
    return AppService.readItemPages(params, favorites, onPage, current, firstPreviewOnly, read);
  }

  // Collections and favorites reconcile confirmed deletions using canonical media identities.
  private static async readItemPages(params: QueryParam[], strictPages: boolean,
    onPage?: (items: MediaItem[]) => void, current?: () => boolean,
    firstPreviewOnly: boolean = false, read?: ClientRead): Promise<MediaItem[]> {
    const client = AppService.requireClient(); const items: MediaItem[] = []; const seen = new Set<string>(); let total = -1;
    while (true) {
      if (current && !current()) { throw new Error('request_cancelled'); }
      const page = await client.items([...params, { key: 'StartIndex', value: String(items.length) },
        { key: 'Limit', value: String(BrowseRequestLimits.allItemsPageItems) }], read);
      if (read && !read.current()) { throw new Error('request_cancelled'); }
      if (client !== AppService.client) { throw new Error('login_required'); }
      if (!page || !Array.isArray(page.Items) || !Number.isSafeInteger(page.TotalRecordCount) || page.TotalRecordCount < 0) { throw new Error('sync_incomplete'); }
      if (total >= 0 && page.TotalRecordCount !== total) { throw new Error('sync_incomplete'); } total = page.TotalRecordCount;
      if (!page.Items.length && items.length < total || items.length + page.Items.length > total) { throw new Error('sync_incomplete'); }
      if (strictPages && page.Items.length > BrowseRequestLimits.allItemsPageItems) { throw new Error('sync_incomplete'); }
      for (const item of page.Items) {
        if (!validMediaItem(item)) { throw new Error('sync_incomplete'); }
        const key = strictPages ? MediaIdentity.key(item.Id) : item.Id;
        if (seen.has(key)) { throw new Error('sync_incomplete'); }
        seen.add(key);
        items.push(item);
      }
      // The page only needs an early preview. Do not repeatedly copy growing prefixes or preview the final result.
      if (!firstPreviewOnly || (items.length === page.Items.length && items.length < total)) {
        onPage?.([...items]);
      }
      if (items.length === total) { return items; }
    }
  }

  private static mutation(key: string, operation: () => Promise<void>): Promise<void> {
    const previous = AppService.mutations.get(key) ?? Promise.resolve();
    const result = previous.then(operation); const settled = result.then(() => {}, () => {}); AppService.mutations.set(key, settled);
    settled.then(() => { if (AppService.mutations.get(key) === settled) { AppService.mutations.delete(key); } }); return result;
  }
  private static nextEditRevision(): number {
    AppService.editRevision = Math.max(Date.now(), AppService.editRevision + 1);
    return AppService.editRevision;
  }
  private static mutationKey(client: JellyfinClient, id: string, field: string): string { return `${client.session.serverId ?? client.session.server}/${client.session.userId}/${MediaIdentity.key(id)}/${field}`; }
  static async edit(item: MediaItem, favorite: boolean, value: boolean, offline: boolean = false): Promise<boolean> {
    const client = AppService.requireClient(); const local = AppService.local; const store = AppService.experience;
    offline = offline || (store?.snapshot().offline ?? false) || NetworkPolicy.cacheRequired();
    if (offline && !store) { throw new Error('cache_write_failed'); }
    const field = favorite ? 'favorite' : 'played'; const key = AppService.mutationKey(client, item.Id, field);
    const revision = AppService.nextEditRevision(); AppService.latestEdits.set(key, revision);
    // Only an online watched change follows earlier stops. Never wait under the transfer lock.
    const preceding = offline || favorite ? undefined : AppService.playbackStops.get(key);
    let queued = offline;
    const operation = async (): Promise<void> => {
      if (preceding) { await preceding; }
      if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
      if (AppService.latestEdits.get(key) !== revision) { queued = true; return; }
      store?.settleLocalEdits();
      const state = store?.snapshot();
      // A queued edit can outlive the connection that was available when it was requested.
      if (!offline && (state?.offline || NetworkPolicy.cacheRequired())) {
        if (!store) { throw new Error('cache_write_failed'); }
        offline = true;
        queued = true;
      }
      const latestItem = AppService.snapshot.items.find((i: MediaItem) => MediaIdentity.same(i.Id, item.Id)) ?? item;
      const copy = applyPending([JSON.parse(JSON.stringify(latestItem)) as MediaItem], state?.pending ?? [], state?.positions ?? [])[0];
      const targetId = copy.Id;
      copy.UserData = copy.UserData ?? {};
      if (favorite) { copy.UserData.IsFavorite = value; } else { copy.UserData.Played = value; }
      const offlinePlayback = offline && !favorite && (item.Type === 'Movie' || item.Type === 'Episode');
      let savedPosition = false;
      store?.update((next: ExperienceState) => {
        if (offlinePlayback) {
          savedPosition = AppService.saveOfflineFlagPosition(next, item, copy, value, revision);
        }
        next.pending = next.pending.filter((p: PendingEdit) => !MediaIdentity.same(p.id, targetId) || p.field !== field);
        // An explicit edit may replace the last refused intent, but cannot release other queued work.
        if (PendingWork.countItems(next) === 0) {
          next.syncAttempts = 0; next.syncNextAt = 0; next.syncBlocked = false;
        }
        next.pending.push({ id: targetId, field: field, value: value, revision: revision, item: copy });
      });
      if (savedPosition) { AppService.latestEdits.set(AppService.mutationKey(client, targetId, 'position'), revision); }
      if (!offline) {
        await local!.transfer(async () => {
          if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
          const current = (): boolean => {
            if (!store || client !== AppService.client || local !== AppService.local ||
              store !== AppService.experience || !AppLock.permit() || AppService.latestEdits.get(key) !== revision) { return false; }
            const latest = store.snapshot();
            return !latest.offline && !NetworkPolicy.cacheRequired() && latest.pending.some((p: PendingEdit) => p.id === targetId &&
              p.field === field && p.revision === revision && p.value === value && !p.localOnly);
          };
          if (!current()) {
            // An earlier replay holding the transfer lock may have confirmed this exact edit.
            queued = store?.snapshot().pending.some((p: PendingEdit) =>
              p.id === targetId && p.field === field && p.revision === revision) ?? false;
            return;
          }
          const deferred = new Error('sync_interrupted');
          const admit = async (): Promise<void> => { if (!current()) { throw deferred; } };
          try {
            if (favorite) { await client.favorite(targetId, value, admit); }
            else { await client.played(targetId, value, admit); }
          } catch (e) {
            if (e === deferred) { queued = true; return; }
            // Android retains the durable local intent for every request failure. Ownership/lease/storage failures still throw.
            queued = true;
            if (client === AppService.client && local === AppService.local && store && store === AppService.experience &&
              AppService.latestEdits.get(key) === revision) {
              store.update((next: ExperienceState) => AppService.deferReplay(next, e as Error),
                (next: ExperienceState): boolean => !next.syncBlocked && next.pending.some((p: PendingEdit) =>
                  p.id === targetId && p.field === field && p.revision === revision));
            }
          }
        });
      }
      if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
      if (!queued) {
        store?.acknowledge(targetId, (next: ExperienceState): boolean => next.pending.some((p: PendingEdit) => p.id === targetId && p.field === field && p.revision === revision), field);
        queued = AppService.latestEdits.get(key) !== revision; return;
      }
      if (AppService.latestEdits.get(key) !== revision) { return; }
      store?.retain(targetId, field, revision);
    };
    if (offline) { await operation(); } else { await AppService.mutation(key, operation); }
    return queued;
  }

  private static progressIndex(id: string): number {
    // Catalog IDs are unique. Check the usual exact spelling before normalizing legacy UUIDs.
    const items = AppService.snapshot.items;
    const index = items.findIndex((cached: MediaItem) => cached.Id === id);
    return index >= 0 ? index : items.findIndex((cached: MediaItem) => MediaIdentity.same(cached.Id, id));
  }
  private static withProgress(item: MediaItem, progress: PlaybackPoint): MediaItem {
    // Routes, details and downloaded versions may share the same object. Publish a new cached value.
    const copy = JSON.parse(JSON.stringify(item)) as MediaItem;
    applyPlaybackPositions([copy], [progress]);
    return copy;
  }
  static capturePlaybackOwner(client: JellyfinClient | undefined): PlaybackOwner {
    const local = AppService.local;
    const store = AppService.experience;
    const matches = captureSessionIdentity(client?.session, true);
    // A replaced client can still end its own unchanged server session, never edit the new account.
    const sameSession = (): boolean => matches(client?.session);
    const active = (): boolean => sameSession() && client === AppService.client &&
      local === AppService.local && store === AppService.experience;
    return { active: active, sameSession: sameSession };
  }

  static recordOnlineProgress(client: JellyfinClient, item: MediaItem, position: number): number | undefined {
    const local = AppService.local;
    if (!local || client !== AppService.client || !item.Id.trim() || !Number.isFinite(position) || position < 0) { return undefined; }
    const ticks = Math.round(position * JellyfinTime.ticksPerMillisecond);
    if (!Number.isSafeInteger(ticks)) { throw new Error('api_numeric_range'); }
    // Write only the compact position under the account lock. Never rewrite a full catalog on a five-second timer.
    const revision = AppService.nextEditRevision();
    const saved: OnlineCheckpoint = { id: item.Id, ticks: ticks, revision: revision };
    // A previous request may still own the report queue when this process exits.
    if (NetworkPolicy.cacheRequired()) { saved.recovery = ProgressRecovery.Retry; }
    local.changeExperience((state: ExperienceState) => {
      const live = onlinePositions(state).filter((p: PlaybackPoint) => !MediaIdentity.same(p.id, item.Id));
      live.push(saved); state.onlineProgress = live;
    });
    // Only a committed write supersedes a queued stop. Keep the revision even after an ACK retires the journal.
    AppService.latestEdits.set(AppService.mutationKey(client, item.Id, 'position'), revision);
    AppService.publishProgress(AppService.progressIndex(item.Id), saved);
    return revision;
  }
  private static publishProgress(index: number, saved: PlaybackPoint): void {
    const items = AppService.snapshot.items;
    if (index >= 0) { items[index] = AppService.withProgress(items[index], saved); }
    AppService.downloads.forEach((record: DownloadRecord) => {
      if (MediaIdentity.same(record.item.Id, saved.id)) { record.item = AppService.withProgress(record.item, saved); }
    });
  }
  private static playbackDownload(route: PlaybackRoute): DownloadRecord | undefined {
    if (!route.offline || !route.filePath) { return undefined; }
    return AppService.downloads.find((record: DownloadRecord) =>
      record.state === 'complete' && record.path === route.filePath && MediaIdentity.same(record.id, route.item.Id) &&
      (record.mediaSourceId ?? '') === route.mediaSourceId);
  }
  static playbackSubtitles(client: JellyfinClient | undefined, route: PlaybackRoute): DownloadSubtitle[] {
    if (!client || client !== AppService.client) { return []; }
    return AppService.playbackDownload(route)?.subtitles ?? [];
  }
  private static canReportDownload(client: JellyfinClient, route: PlaybackRoute): boolean {
    if (client !== AppService.client || !AppLock.permit() || !route.offline || !route.filePath ||
      NetworkPolicy.cacheRequired()) { return false; }
    const state = AppService.experience?.snapshot();
    return !!state && !state.offline && !state.syncBlocked && AppService.playbackDownload(route) !== undefined;
  }
  static async reportDownload(client: JellyfinClient, route: PlaybackRoute, current: () => boolean,
    transmit: (admit: () => Promise<void>) => Promise<void>, progressMs?: number, stop?: DownloadStopReport): Promise<void> {
    const local = AppService.local, store = AppService.experience;
    const owner = AppService.capturePlaybackOwner(client);
    const owned = (): boolean => owner.active() && current();
    const active = (): boolean => owned() && AppService.canReportDownload(client, route);
    if (!local || !store || !active()) { return; }
    const saved = PendingWork.read(store.snapshot(), route.item.Id)?.position;
    const permitted = (): boolean => {
      if (!active()) { return false; }
      const state = store.snapshot();
      if (PendingWork.playingOnline(state, route.item.Id)) { return false; }
      const latest = PendingWork.read(state, route.item.Id)?.position;
      return saved ? !!latest && PendingWork.samePosition(latest, saved) : !latest;
    };
    // Only Progress can confirm a saved sample. Start and Stopped have their own lifetimes.
    const sample = saved && progressMs !== undefined && saved.ticks === Math.round(progressMs * JellyfinTime.ticksPerMillisecond) ?
      saved : undefined;
    // Serialize against replay. Recheck the active page or the exact stop intent after waiting.
    await local.transfer(async () => {
      if (!permitted()) { return; }
      // Version discovery can yield after admission to the account transfer queue.
      const superseded = new Error('sync_superseded');
      const flight: InFlightDownloadReport = {};
      if (!stop) { AppService.downloadReports.set(route, flight); }
      try {
        await transmit(async (): Promise<void> => {
          if (!permitted()) { throw superseded; }
        });
      } catch (e) {
        if (e === superseded) { return; }
        if (stop && owned()) {
          // A worker for another title can already be waiting on this account transfer.
          store.update((next: ExperienceState) => AppService.deferReplay(next, e as Error),
            (next: ExperienceState): boolean => !next.syncBlocked && !PendingWork.playingOnline(next, stop.position.id) &&
              ExperienceStore.ownsPlayback(next, stop.position, stop.played));
        } else if (!stop && authorizationFailure(e as Error) && owner.active() && AppService.playbackDownload(route)) {
          // A request already on the wire can be refused after going offline or closing the player.
          // After exit only the exact stop for this route may inherit the refusal.
          const stopped = flight.stop;
          store.update((next: ExperienceState) => { next.syncBlocked = true; }, (next: ExperienceState): boolean => {
            if (next.syncBlocked || PendingWork.playingOnline(next, route.item.Id)) { return false; }
            return stopped ? ExperienceStore.ownsPlayback(next, stopped.position, stopped.played) : current();
          });
        }
        if (sample && owned()) { store.recordDownloadReport(sample, false); }
        throw e as Error;
      } finally {
        if (AppService.downloadReports.get(route) === flight) { AppService.downloadReports.delete(route); }
      }
      // A failed local acknowledgement is distinct from a refused HTTP request.
      if (stop && owned()) { store.acknowledgePlayback(stop.position, stop.played); }
      if (sample && owned()) { store.recordDownloadReport(sample, true); }
    });
  }
  static recordOfflinePosition(item: MediaItem, position: number, completed: boolean = false, checkpointOnly: boolean = false): void {
    if (!Number.isFinite(position) || position < 0) { return; }
    AppService.persistOfflinePosition(item, completed ? 0 : position, undefined, undefined, checkpointOnly && !completed);
  }
  static recordOfflineStop(item: MediaItem, position: number, duration: number, route?: PlaybackRoute): Promise<void> | undefined {
    const stop = AppService.playbackStopState(position, duration);
    const client = AppService.client, store = AppService.experience;
    const matching = route && MediaIdentity.same(route.item.Id, item.Id) ? route : undefined;
    const report = !!matching && !!client && !!store && AppService.canReportDownload(client, matching);
    // Keep a raw stop out of replay while it waits for the account transfer lock.
    const saved = AppService.persistOfflinePosition(item, stop.position, stop.played, stop.viewedAt, false, report);
    if (!saved || !matching) { return undefined; }
    // The same route can be replayed before a prior response arrives. Bind only the first exit.
    const flight = AppService.downloadReports.get(matching);
    if (flight && !flight.stop) { flight.stop = { position: saved, played: stop.played }; }
    if (!report || !client || !store) { return undefined; }
    return AppService.sendDownloadStop(client, store, matching, saved, position, stop.played);
  }
  private static async sendDownloadStop(client: JellyfinClient, store: ExperienceStore, route: PlaybackRoute,
    saved: PendingPosition, position: number, played?: boolean): Promise<void> {
    const owned = AppService.capturePlaybackOwner(client).active;
    const current = (): boolean => owned() && ExperienceStore.ownsPlayback(store.snapshot(), saved, played);
    try {
      await AppService.reportDownload(client, route, current, async (admit: () => Promise<void>) => {
        // Like Android, report the actual stop even when local resume is zero. No stream session exists.
        await client.offlinePosition(saved.id, Math.round(position * JellyfinTime.ticksPerMillisecond), admit);
      }, undefined, { position: saved, played: played });
    } catch (e) {
      // The normalized intent remains durable on transport, permission or acknowledgement failure.
    }
    if (!owned()) { return; }
    // A blocked request, changed network or newer edit can leave this position queued. Never release another session.
    const pending = (p: PendingPosition): boolean => p.liveDownload === true && PendingWork.samePosition(p, saved);
    if (!store.snapshot().positions.some(pending)) { return; }
    store.update((next: ExperienceState) => {
      next.positions.forEach((p: PendingPosition) => { if (pending(p)) { p.liveDownload = undefined; } });
    }, (next: ExperienceState): boolean => next.positions.some(pending));
  }
  private static playbackStopState(position: number, duration: number): PlaybackStopState {
    // Take the viewing time before waiting for earlier reports or the account transfer lock.
    // Short and completed playbacks still count as viewed when their resume position becomes zero.
    const viewedAt = Number.isFinite(position) && position > 0 ? Date.now() : undefined;
    const stopped = offlineStopState(position, duration);
    return { position: stopped?.position ?? position, played: stopped?.played, viewedAt: viewedAt };
  }
  static async reportPlaybackProgress(client: JellyfinClient, id: string, revision: number, transmit: () => Promise<void>): Promise<void> {
    const local = AppService.local;
    const current = AppService.capturePlaybackOwner(client).active;
    if (!current()) { return; }
    if (!local) { await transmit(); return; }
    try {
      await transmit();
    } catch (e) {
      if (current()) {
        const error = e as Error;
        if (error instanceof PlaybackReportDeferred) {
          local.recordProgressResult(id, revision, ProgressRecovery.Retry);
          return;
        }
        if (authorizationFailure(error)) { local.recordProgressResult(id, revision, ProgressRecovery.Blocked); }
        else if (connectionFailure(error)) { local.recordProgressResult(id, revision, ProgressRecovery.Retry); }
      }
      throw e as Error;
    }
    // Pause or resume can confirm the exact same revision after a failed periodic request.
    if (current()) { local.recordProgressResult(id, revision); }
  }
  static async reportPlaybackStop(client: JellyfinClient, item: MediaItem, position: number | undefined, duration: number,
    transmit: () => Promise<void>, progressRevision?: number, previous?: Promise<void>): Promise<void> {
    const owner = AppService.capturePlaybackOwner(client);
    if (!AppService.local || !AppService.experience || !owner.active()) {
      if (previous) { await previous; }
      if (owner.sameSession()) { await transmit(); }
      return;
    }
    const key = AppService.mutationKey(client, item.Id, 'played');
    // Compare issue order, not HTTP completion order, even for two stops before the first sample.
    const stopRevision = AppService.nextEditRevision();
    const stop = position === undefined ? undefined : AppService.playbackStopState(position, duration);
    const store = AppService.experience;
    // Completion can precede the first progress sample. Compare issue order
    // even when a newer stop has already been acknowledged.
    const ownsPosition = (state?: ExperienceState): boolean => progressRevision === undefined ?
      (AppService.latestEdits.get(AppService.mutationKey(client, item.Id, 'position')) ?? 0) <= stopRevision :
      onlinePositions(state ?? store.snapshot()).some((p: PlaybackPoint) =>
        MediaIdentity.same(p.id, item.Id) && p.revision === progressRevision);
    const retire = stop ? store.previewStop(item.Id, (state: ExperienceState): void => {
      if (!owner.active() || !ownsPosition(state)) { return; }
      const ticks = Math.round(stop.position * JellyfinTime.ticksPerMillisecond);
      if (!Number.isSafeInteger(ticks) || ticks < 0) { return; }
      const saved: PendingPosition = { id: item.Id, item: item, ticks: ticks, viewedAt: stop.viewedAt, revision: stopRevision };
      AppService.replacePlayback(state, saved, stop.played);
    }) : undefined;
    const send = async (): Promise<void> => {
      if (previous) { await previous; }
      if (!owner.sameSession()) { return; }
      if (!stop || !owner.active()) { return transmit(); }
      await AppService.sendPlaybackStop(client, item, stop, transmit, ownsPosition, stopRevision, owner);
    };
    // Sessions finish independently. A later edit waits for all earlier sessions of this item,
    // including a stop still queued behind Start or Progress. A failed stop must release the edit.
    const prior = AppService.playbackStops.get(key);
    const result = send();
    const settled = result.then(() => { retire?.(); }, () => { retire?.(); });
    const complete = prior ? Promise.all([prior, settled]).then(() => {}) : settled;
    AppService.playbackStops.set(key, complete);
    complete.then(() => { if (AppService.playbackStops.get(key) === complete) { AppService.playbackStops.delete(key); } });
    return result;
  }
  private static deferReplay(next: ExperienceState, error: Error): void {
    const transient = connectionFailure(error) && !authorizationFailure(error);
    // A foreground failure must not shorten another pending item's backoff or replenish its retries.
    next.syncAttempts = next.syncAttempts ?? 0;
    next.syncBlocked = !transient;
    next.syncNextAt = transient ? Math.max(next.syncNextAt ?? 0, SyncRetryPolicy.nextRetryAt(Date.now(), 1)) : 0;
  }
  private static async sendPlaybackStop(client: JellyfinClient, item: MediaItem, stop: PlaybackStopState,
    transmit: () => Promise<void>, ownsPosition: () => boolean, stopRevision: number, owner: PlaybackOwner): Promise<void> {
    const local = AppService.local, store = AppService.experience;
    const current = owner.active;
    if (!local || !store || !current()) {
      if (owner.sameSession()) { await transmit(); }
      return;
    }
    // PendingSync cannot replay this intent while the original stop is still awaiting a response.
    await local.transfer(async () => {
      if (!owner.sameSession()) { return; }
      if (!current()) { await transmit(); return; }
      let saved: PendingPosition | undefined;
      let storageError: Error | undefined;
      try {
        if (ownsPosition()) {
          saved = AppService.persistOfflinePosition(item, stop.position, stop.played, stop.viewedAt, false, false, stopRevision);
        }
      } catch (e) { storageError = e as Error; }
      const played = stop.played;
      try { await transmit(); }
      catch (e) {
        // No POST was attempted. Keep the normalized stop pending without spending a retry.
        if (e instanceof PlaybackReportDeferred) {
          if (storageError) { throw storageError; }
          return;
        }
        // Publish the failure before a waiting background transfer can read this stop.
        if (current()) {
          store.update((next: ExperienceState) => AppService.deferReplay(next, e as Error), (next: ExperienceState): boolean => {
            if (next.syncBlocked || PendingWork.playingOnline(next, item.Id)) { return false; }
            // Mirror repair may have failed after the journal was committed.
            const original = saved ?? PendingWork.read(next, item.Id)?.position;
            return original !== undefined && original.revision === stopRevision && ExperienceStore.ownsPlayback(next, original, played);
          });
        }
        throw e as Error;
      }
      if (storageError) { throw storageError; }
      if (current() && saved) { store.acknowledgePlayback(saved, played); }
    });
  }
  private static saveOfflineFlagPosition(next: ExperienceState, item: MediaItem, copy: MediaItem,
    played: boolean, revision: number): boolean {
    // Android clears resume only for offline mark-as-played. Unplayed needs the
    // current position replayed after the server changes the watched flag.
    const ticks = played ? 0 : projectAccountItems([item], next)[0].UserData?.PlaybackPositionTicks ??
      copy.UserData?.PlaybackPositionTicks;
    if (ticks === undefined || !Number.isSafeInteger(ticks) || ticks < 0) { return false; }
    copy.UserData = copy.UserData ?? {};
    copy.UserData.PlaybackPositionTicks = ticks;
    AppService.replacePosition(next, { id: copy.Id, ticks: ticks, revision: revision, item: copy });
    return true;
  }
  private static replacePosition(next: ExperienceState, saved: PendingPosition): void {
    const live = onlinePositions(next).filter((p: PlaybackPoint) => !MediaIdentity.same(p.id, saved.id));
    next.onlineProgress = live.length ? live : undefined;
    // Alias spellings share a viewing history. A checkpoint must not drop an earlier confirmed stop.
    for (const previous of next.positions) {
      if (MediaIdentity.same(previous.id, saved.id) && previous.viewedAt !== undefined) {
        saved.viewedAt = Math.max(saved.viewedAt ?? 0, previous.viewedAt);
      }
    }
    next.positions = next.positions.filter((p: PendingPosition) => !MediaIdentity.same(p.id, saved.id));
    next.positions.push(saved);
  }
  private static replacePlayback(next: ExperienceState, saved: PendingPosition, played?: boolean): void {
    AppService.replacePosition(next, saved);
    if (played === undefined) { return; }
    next.pending = next.pending.filter((p: PendingEdit) => !MediaIdentity.same(p.id, saved.id) || p.field !== 'played');
    next.pending.push({ id: saved.id, field: 'played', value: played, revision: saved.revision, item: saved.item });
  }
  private static persistOfflinePosition(item: MediaItem, position: number, played?: boolean, viewedAt?: number,
    checkpointOnly: boolean = false, reporting: boolean = false, stopRevision?: number): PendingPosition | undefined {
    const store = AppService.experience; const local = AppService.local; if (!store || !local || !Number.isFinite(position) || position < 0) { return; }
    const pending = store.snapshot();
    const index = checkpointOnly && AppService.snapshot.syncedAt ? AppService.progressIndex(item.Id) : -1;
    const source = index >= 0 ? AppService.snapshot.items[index] :
      local.snapshot().items.find((i: MediaItem) => MediaIdentity.same(i.Id, item.Id)) ?? item;
    const copy = applyPending([JSON.parse(JSON.stringify(source)) as MediaItem], pending.pending, pending.positions)[0];
    const targetId = copy.Id;
    copy.UserData = copy.UserData ?? {}; const ticks = Math.round(position * JellyfinTime.ticksPerMillisecond); if (!Number.isSafeInteger(ticks)) { throw new Error('api_numeric_range'); }
    copy.UserData.PlaybackPositionTicks = ticks;
    if (viewedAt !== undefined) {
      copy.UserData.LastPlayedDate = CachedPlaybackHistory.latestDate(copy.UserData.LastPlayedDate, new Date(viewedAt).toISOString());
    }
    if (played !== undefined) { copy.UserData.Played = played; }
    const revision = stopRevision ?? AppService.nextEditRevision();
    const saved: PendingPosition = { id: targetId, ticks: ticks, revision: revision, item: copy, viewedAt: viewedAt };
    if (index >= 0) { saved.checkpointOnly = true; }
    if (checkpointOnly || reporting) { saved.liveDownload = true; }
    store.update((next: ExperienceState) => {
      // A new position can start a fresh retry budget only when no earlier work is waiting.
      if (!checkpointOnly && !next.syncBlocked && PendingWork.countItems(next) === 0) {
        next.syncAttempts = 0;
        next.syncNextAt = 0;
      }
      AppService.replacePlayback(next, saved, played);
    });
    if (AppService.client) {
      AppService.latestEdits.set(AppService.mutationKey(AppService.client, targetId, 'position'), revision);
    }
    // For existing catalog members the durable position journal also serves cold readers.
    // Final stop and sync acknowledgement still materialize all mirrors before retiring it.
    if (index >= 0) { AppService.publishProgress(index, saved); return saved; }
    if (played !== undefined && AppService.client) {
      const key = AppService.mutationKey(AppService.client, targetId, 'played');
      // A user may have requested a new watched state while this stop waited for the network.
      if ((AppService.latestEdits.get(key) ?? 0) <= revision) {
        AppService.latestEdits.set(key, revision);
      }
    }
    // Retain the checkpoint journal and materialize catalog/download recency; confirmation repairs home before ACK.
    store.retainPosition(targetId, revision);
    AppService.snapshot = local.snapshot();
    const latest = store.snapshot();
    AppService.downloads.forEach((record: DownloadRecord) => { record.item = applyPending([record.item], latest.pending, latest.positions)[0]; });
    local.saveDownloads(AppService.downloads);
    return saved;
  }
  static async removeActorCache(personId?: string, allowed: () => boolean = (): boolean => true,
    expectedSync?: number): Promise<void> {
    // Only an omitted ID means all actors. Invalid single selections must never clear the index.
    if (personId !== undefined && (typeof personId !== 'string' || !personId.trim())) { return; }
    const client = AppService.requireClient(); const local = AppService.local;
    if (!local || !allowed()) { return; }
    await AppService.mutation('actors/' + sessionKey(client.session), async () => {
      await local.transfer(async () => {
        if (AppService.client !== client || AppService.local !== local || !allowed()) { return; }
        if (AppService.accountBusy) { throw new Error('account_switching'); }
        if (!AppLock.permit()) { throw new Error('lock_pin_wrong'); }
        if (AppService.syncing || CatalogRunner.busy(AppService.context, client.session) ||
          activeCatalogSync(new CatalogSyncStore(AppService.context, client.session).snapshot())) { throw new Error('sync_active'); }
        const lease = new CatalogSyncStore(AppService.context, client.session).tryRun();
        if (!lease) { throw new Error('sync_active'); }
        try {
          // A background extension may have acknowledged changes since the page last loaded.
          const previous = local.snapshot();
          // A background sync can publish to disk before the page receives its new actor list.
          if (expectedSync !== undefined && previous.syncedAt !== expectedSync) { throw new Error('sync_cancelled'); }
          const state = AppService.experience?.snapshot();
          const pending = state?.pending ?? []; const positions = state?.positions ?? [];
          // Cold recovery also exposes durable intent seeds that have not reached the catalog mirror yet.
          const extra = state ? AppService.intentSeeds(state).filter((item: MediaItem) =>
            !previous.items.some((value: MediaItem) => MediaIdentity.same(value.Id, item.Id))) : [];
          const recovered = new LibrarySnapshot(); recovered.items = [...previous.items, ...uniqueWorks(extra)];
          recovered.actors = previous.actors; recovered.personCache = previous.personCache;
          const people = CatalogPeople.fromSnapshot(recovered);
          if (!people.remove(personId)) { return; }
          const snapshot = new LibrarySnapshot(); snapshot.personCache = people.snapshot();
          snapshot.items = applyPending(people.visibleItems(recovered.items), pending, positions);
          snapshot.actors = rankActors(snapshot.items, snapshot.personCache); snapshot.syncedAt = previous.syncedAt;
          snapshot.libraries = previous.libraries; snapshot.memberships = previous.memberships;
          // Do not mutate the published snapshot until its replacement has been atomically persisted.
          try { local.saveCatalogSnapshot(snapshot); } catch (e) { throw new Error('sync_cache_write_failed'); }
          AppService.snapshot = snapshot;
        } finally { lease.release(); }
      });
    });
  }

  static get replaying(): boolean { return PendingSync.replaying(AppService.experience); }

  static async flushPending(): Promise<void> {
    const client = AppService.requireClient(); const store = AppService.experience; const local = AppService.local;
    if (!store || !local) { return; }
    if (store.snapshot().offline) { throw new Error('offline_mode_enabled'); }
    if (!AppLock.permit()) { throw new Error('lock_pin_wrong'); }
    const current = (): boolean => client === AppService.client && store === AppService.experience &&
      local === AppService.local && AppLock.permit();
    const key = 'sync/' + sessionKey(client.session);
    const disconnected = new Error('network_failed');
    const finishReplay = PendingSync.beginReplay(store);
    await AppService.mutation(key, async () => {
      try {
        await local.transfer(async () => {
          // A queued retry must not wake the worker before it owns this account's transfer lock.
          if (!current()) { return; }
          if (NetworkPolicy.cacheRequired()) { throw disconnected; }
          const state = store.update((next: ExperienceState) => {
            next.syncAttempts = 0;
            next.syncNextAt = 0;
            next.syncBlocked = false;
          }, (next: ExperienceState) => !next.offline);
          if (state.offline) { return; }
          await PendingSync.flush(client, store, async (): Promise<boolean> => current() && !store.snapshot().offline);
        });
      } catch (e) { if (e === disconnected || !connectionFailure(e as Error)) { throw e as Error; } }
    }).finally(finishReplay);
    PendingSync.wake();
  }

  static async deleteMedia(item: MediaItem, allowed: () => boolean = (): boolean => true): Promise<void> {
    const id = item.Id;
    if (item.Type !== 'Movie' || typeof id !== 'string' || !id.trim()) { throw new Error('delete_not_allowed'); }
    const client = AppService.requireClient();
    const local = AppService.local;
    const store = AppService.experience;
    const key = AppService.mutationKey(client, id, 'delete');
    // Account switching observes active mutations. Never queue a second destructive write for the same movie.
    if (AppService.mutations.has(key)) { throw new Error('tasks_active'); }
    const check = (): void => {
      if (client !== AppService.client || local !== AppService.local || store !== AppService.experience) {
        throw new Error('login_required');
      }
      if (AppService.accountBusy) { throw new Error('account_switching'); }
      if (!AppLock.permit()) { throw new Error('lock_pin_wrong'); }
      if (item.Id !== id || item.Type !== 'Movie' || !allowed()) { throw new Error('delete_not_allowed'); }
      if (store?.snapshot().offline) { throw new Error('offline_mode_enabled'); }
    };
    await AppService.mutation(key, async () => {
      check();
      const latest = await client.detail(id, check);
      check();
      // Only wire UUIDs may vary in spelling. Send the original confirmed ID even when the grant uses an alias.
      const uuid = MediaIdentity.canonical(id);
      const sameMovie = latest.Id === id || (uuid !== undefined && MediaIdentity.canonical(latest.Id) === uuid);
      if (!sameMovie || latest.Type !== 'Movie' || latest.CanDelete !== true) { throw new Error('delete_not_allowed'); }
      await client.removeItem(id, check);
      // After a confirmed DELETE, reconcile its original catalog even if the page has gone away.
      if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
      try {
        if (local) {
          // Serialize only local reconciliation with catalog publication, never the HTTP request.
          await local.transfer(async () => {
            if (client !== AppService.client || local !== AppService.local) { throw new Error('login_required'); }
            // Attempt both independent mirrors even when one of them cannot be written.
            try { AppService.snapshot = local.removeSnapshotItem(id, AppService.snapshot, AppService.downloads); }
            finally { local.removeHomeItem(id); }
          });
        } else {
          AppService.snapshot.items = AppService.snapshot.items.filter((value: MediaItem) => value.Id !== id);
          AppService.snapshot.actors = rankActors(AppService.snapshot.items, AppService.snapshot.personCache);
        }
      } catch (e) { throw new Error('media_deleted_cache_failed'); }
      finally {
        // The user may have returned home while DELETE was in flight.
        if (client === AppService.client && local === AppService.local) {
          Array.from(AppService.removalListeners).forEach((listener: (id: string) => void) => {
            try { listener(id); } catch (e) { /* A view failure must not suppress other observers. */ }
          });
        }
      }
    });
  }

  // Commit the still-waiting part of the confirmed selection in one index write.
  // An admitted task has a new record, even if it has the same episode and source.
  static stopSeasonPreparation(season: string, expected: DownloadRecord[]): void {
    AppService.requireClient();
    if (!AppLock.permit()) { throw new Error('lock_pin_wrong'); }
    const local = AppService.local;
    if (!local || !expected.length) { return; }
    const confirmed = new Set<DownloadRecord>(expected);
    const stopping = new Set<DownloadRecord>();
    for (const record of AppService.downloads) {
      if (!confirmed.has(record) || !SeasonDownloadBatch.preparing(record, season)) { continue; }
      if (!SeasonRetry.valid(record, local.directory, Date.now()) || AppService.tasks.has(downloadKey(record)) ||
        fs.accessSync(record.path)) { throw new Error('cancel_download_failed'); }
      stopping.add(record);
    }
    if (!stopping.size) { return; }
    const remaining = AppService.downloads.filter((record: DownloadRecord) => !stopping.has(record));
    local.saveDownloads(remaining);
    AppService.downloads = remaining;
    AppService.scheduleSeasonDownloads();
    try { AppService.notifyDownloads(); }
    catch (_) { console.warn('download_queue_notification_failed'); }
  }

  private static cleanupReplacedFiles(local: LocalStore, records: DownloadRecord[], record: DownloadRecord,
    required: boolean): void {
    const files = record.replacedFiles;
    if (files === undefined) { return; }
    const stem = replacedDownloadStem(record, records);
    if (!stem) { record.replacedFiles = undefined; return; }
    // The persistent API saves its task ID before start(). A cold read alone cannot prove acceptance.
    if (!required && !files.accepted && record.state !== 'complete') { return; }
    try {
      const base = `${local.directory}/${stem}`;
      AppService.removeVideoFile(`${base}.${files.extension}`);
      for (const index of files.tracks) { OfflineSubtitles.removeTrackFiles(`${base}.subtitle-${index}`); }
      record.replacedFiles = undefined;
    } catch (_) {
      // Keep the descriptor on the new row until all files are gone. Never report an accepted task as failed.
      if (required) { throw new AppFailure('sync_cache_write_failed', 'storage'); }
      console.warn('download_cleanup_pending');
    }
  }

  private static removeVideoFile(path: string): void {
    // A directory at the expected path is not an owned video. Never remove its contents on retry.
    if (fs.accessSync(path) && fs.statSync(path).isFile()) { fs.unlinkSync(path); }
  }

  private static removeDownloadFiles(record: DownloadRecord): void {
    AppService.removeVideoFile(record.path);
    OfflineSubtitles.remove(record);
  }

  private static async removeDownloadExtras(client: JellyfinClient, local: LocalStore, id: string): Promise<void> {
    const unused = (): boolean => client === AppService.client && local === AppService.local &&
      !AppService.downloads.some((other: DownloadRecord) => MediaIdentity.same(other.id, id));
    if (!unused()) { return; }
    try { AppService.intros?.remove(local, id); }
    catch (_) { console.warn('intro_cache_cleanup_failed'); }
    try { await AppService.trickplays?.remove(local, id, unused); }
    catch (_) { console.warn('trickplay_cache_cleanup_failed'); }
  }

  private static interruptRemoval(record: DownloadRecord): void {
    record.state = 'interrupted';
    record.seasonPreparation = undefined;
    record.activity = undefined;
    record.agentId = undefined;
    record.taskId = undefined;
    record.failure = undefined;
    record.failureKind = undefined;
  }

  private static saveRemovalCheckpoint(local: LocalStore, record: DownloadRecord): void {
    if (record.state !== 'downloading' && record.state !== 'queued') {
      local.saveDownloads(AppService.downloads);
      return;
    }
    // Do not mutate a retired callback's owner on success or resume a cancelled task on startup.
    const stopped = JSON.parse(JSON.stringify(record)) as DownloadRecord;
    AppService.interruptRemoval(stopped);
    local.saveDownloads(AppService.downloads.map((row: DownloadRecord) => row === record ? stopped : row));
  }

  private static commitDownloadRemoval(local: LocalStore, record: DownloadRecord): void {
    const remaining = AppService.downloads.filter((item: DownloadRecord) => item !== record);
    let saved = false;
    try {
      // Keep every path recoverable even if the process exits or storage fails again during cleanup.
      if (record.replacedFiles || record.subtitles?.length || record.subtitleCleanup?.length || fs.accessSync(record.path)) {
        AppService.saveRemovalCheckpoint(local, record);
        saved = true;
        AppService.cleanupReplacedFiles(local, AppService.downloads, record, true);
        AppService.removeDownloadFiles(record);
      }
      local.saveDownloads(remaining);
    } catch (e) {
      if (record.state === 'downloading') {
        // The system cancellation cannot be rolled back. Keep the slot until removal succeeds.
        AppService.interruptRemoval(record);
        AppService.stoppedDownloads.set(record, true);
      } else if (saved && record.state === 'queued') {
        AppService.interruptRemoval(record);
      } else if (saved && record.state === 'complete' && !fs.accessSync(record.path)) {
        record.state = 'missing';
        // If this update also fails, prepareClient rechecks the retained video on startup.
        local.saveDownloads(AppService.downloads);
      }
      throw e as Error;
    }
    AppService.downloads = remaining;
  }

  static async removeDownload(record: DownloadRecord): Promise<void> {
    const prior = AppService.downloadChanges.get(record);
    if (prior?.stopping) { throw new Error('cancel_download_failed'); }
    // Replacing the owner invalidates a pending retry even if removal later fails.
    const removal: DownloadChange = { stopping: true };
    AppService.downloadChanges.set(record, removal);
    try { await AppService.retireDownload(record, false, prior?.retiredAgentId); }
    finally { AppService.downloadChanges.delete(record); }
  }

  private static async retireDownload(record: DownloadRecord, keepRecord: boolean, retiredAgentId?: string): Promise<void> {
    const client = AppService.requireClient(); const local = AppService.local;
    if (!local || !AppService.downloads.includes(record)) { throw new Error('login_required'); }
    const wasActive = record.state === 'downloading';
    const unchanged = downloadRemovalGuard(record);
    const key = downloadKey(record);
    const task = AppService.tasks.get(key);
    DownloadObservations.invalidate(record);
    if (record.agentId && !['complete', 'missing'].includes(record.state)) {
      if (record.agentId !== retiredAgentId) { await PersistentDownload.remove(record); }
    } else if (task && !await task.delete()) { throw new Error('cancel_download_failed'); }
    if (client !== AppService.client || local !== AppService.local || !AppService.downloads.includes(record)) { throw new Error('login_required'); }
    // A completion or task replacement can win the race with platform cancellation.
    if (!unchanged() || AppService.tasks.get(key) !== task) { throw new Error('cancel_download_failed'); }
    if (task) { AppService.tasks.delete(key); }
    if (keepRecord) { return; }
    DownloadObservations.invalidate(record);
    try {
      AppService.commitDownloadRemoval(local, record);
    } catch (e) {
      try { AppService.notifyDownloads(); }
      catch (_) { console.warn('download_queue_notification_failed'); }
      // File kit messages can contain a private sandbox path. Resolve the resource in the UI.
      if (typeof (e as BusinessError).code === 'number') {
        throw new AppFailure('sync_cache_write_failed', 'storage');
      }
      throw e as Error;
    }
    const released = AppService.stoppedDownloads.delete(record) || wasActive;
    const cleanup = AppService.removeDownloadExtras(client, local, record.id);
    try { AppService.notifyDownloads(); }
    catch (_) { console.warn('download_queue_notification_failed'); }
    if (released) { AppService.wakeDownloadQueue(client, local); }
    else if (record.seasonPreparation && client === AppService.client && local === AppService.local) {
      AppService.scheduleSeasonDownloads();
    }
    await cleanup;
  }
}
