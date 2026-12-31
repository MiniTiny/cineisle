import { CatalogDtoDate, CatalogZoneOffset } from '../api/CatalogDtoDate';
import { CatalogDtoWire } from '../api/CatalogDtoWire';
import { CatalogPageTransport, CatalogWirePage } from '../api/CatalogPageTransport';
import { validSubtitleFormat } from '../utils/SubtitleFormat';
import { DiscoveryRules } from '../utils/DiscoveryRules';
import { TrickplayTransport } from '../api/TrickplayTransport';
import { BifTransfer } from '../utils/Bif';
import { IntroTransport } from '../api/IntroTransport';
import { IntroTicket } from '../utils/Intro';
import util from '@ohos.util';
import { EpisodeQueuePage, ItemsResult, MediaItem, PlaybackInfo, QueryParam, Session } from '../model/Models';
import { addresses } from '../utils/Accounts';
import { NetworkPolicy } from '../utils/NetworkOptions';
import { AppFailure } from '../utils/Failures';
import { deviceNameValue } from '../utils/DeviceOptions';
import { normalizeServer, secondsToTicks } from '../utils/Protocol';
import { RewatchRecommendations } from './RewatchRecommendations';
import { supportedRootLibrary } from '../utils/Browse';
import { HomeFeedRequests, NextUpRequests, EpisodeQueueRequests } from '../utils/FeedRequests';
import { verifiedServerVersion } from '../api/ServerIdentity';
import { NativeHttpTransport, validateNumbers } from '../api/NativeHttpTransport';
import { HttpRequestBudget } from '../api/HttpRequestBudget';
import { PosterTransport } from '../api/PosterTransport';
import { PosterTarget, PosterTransfer } from '../utils/PosterOptions';
import { ApiTransport, JellyfinApi, getItemsFromQuery } from '../api/generated/JellyfinApi';
import { BaseItemKind, GetSubtitleRequest, ImageType, ItemFields, MediaType, PlayMethod, RecommendationDto, AuthenticationResult, PublicSystemInfo, UserDto, QuickConnectResult } from '../api/generated/Models';
import { episodeQueuePage, itemPage, listItems, mediaItem, mediaItems, playbackInfo } from '../api/DomainMapping';

export interface ClientRead {
  // Recheck ownership after admission waits and before committing an address change.
  checkRead?: () => void;
  current: () => boolean;
  cancel?: () => void;
}

export type PlaybackSubtitleRead = ClientRead;

export interface CatalogCalendar { zone: string; offsetAt: CatalogZoneOffset }

export interface CatalogItemsPage extends ItemsResult { fingerprintInputs: string[] }

export interface PublicUser { id: string; name: string }

// A skipped stream write cannot acknowledge a local checkpoint or stop.
export class PlaybackReportDeferred extends Error {
  constructor() { super('playback_report_deferred'); }
}

// Core wire operations use pinned OpenAPI; optional plugin adapters keep their own explicit contracts.
export class JellyfinClient {
  private static readonly maximumPublicUsers: number = 1000;
  static readonly maximumPublicNameCodeUnits: number = 256;
  private static readonly maximumDeviceResponseNameCodeUnits: number = 1024;
  private static readonly defaultPrimaryImageWidthPx: number = 360;
  private static readonly defaultBackdropImageWidthPx: number = 960;
  private static readonly defaultImageQuality: number = 85;
  session: Session;
  private transport: NativeHttpTransport;
  private api: JellyfinApi;
  private versionResolved: boolean = false;
  private negotiatedVersion: string = '';
  private capabilityRegistration?: Promise<boolean>;
  private versionRequest?: Promise<void>;
  constructor(session: Session, serverVersion: string = '', budget?: HttpRequestBudget) {
    this.session = session;
    this.transport = new NativeHttpTransport(session, budget);
    this.api = new JellyfinApi(this.transport);
    if (serverVersion) { this.useServerVersion(serverVersion); }
  }

  private useServerVersion(version: string): void {
    this.api.setServerVersion(version); this.negotiatedVersion = version;
    this.versionResolved = true;
  }

  onEndpointChange(listener: (address: string) => void): void { this.transport.endpointChanged = listener; }
  closeRequests(reason: Error): void { this.transport.close(reason); }
  static async inspectServer(server: string, transport?: ApiTransport): Promise<PublicSystemInfo> {
    const session = new Session(); session.server = normalizeServer(server); session.deviceId = util.generateRandomUUID();
    const info = transport ? await new JellyfinApi(transport).getPublicSystemInfo() : await new JellyfinClient(session).api.getPublicSystemInfo();
    if (typeof info?.Version !== 'string') { throw new Error('login_response_invalid'); }
    info.Version = verifiedServerVersion(info);
    return info;
  }
  private async discoverVersion(api: JellyfinApi = this.api): Promise<void> {
    const info = await api.getPublicSystemInfo();
    if (info?.Id !== this.session.serverId) { throw new Error('server_identity_mismatch'); }
    this.useServerVersion(verifiedServerVersion(info));
  }

  // Restored sessions also negotiate once per client. Concurrent home requests share the probe.
  private async ready(): Promise<void> {
    if (this.versionResolved) { return; }
    if (!this.versionRequest) { this.versionRequest = this.discoverVersion(); }
    const request = this.versionRequest;
    try { await request; }
    catch (e) { if (this.versionRequest === request) { this.versionRequest = undefined; } throw e as Error; }
  }

  // Local AVSession controls do not imply support for incoming Jellyfin commands.
  async registerVideoPlayback(): Promise<boolean> {
    if (!this.versionResolved || !this.session.token || !this.session.userId ||
      !this.session.serverId || !this.session.deviceId) { return false; }
    try {
      if (NetworkPolicy.networkAvailable?.() === false) { return false; }
      if (!this.capabilityRegistration) {
        this.capabilityRegistration = this.api.postCapabilities({
          playableMediaTypes: [MediaType.Video], supportsMediaControl: false
        }).then((): boolean => true).catch((): boolean => false);
      }
      return this.capabilityRegistration;
    } catch (e) { return false; }
  }

  private deviceAdmission(id: string, permit: () => boolean): void {
    if (!id || id !== this.session.deviceId || !permit()) { throw new Error('device_name_cancelled'); }
  }
  async deviceName(permit: () => boolean): Promise<string> {
    const id = this.session.deviceId; await this.ready(); this.deviceAdmission(id, permit);
    const value = await this.api.getDeviceOptions({ id: id });
    if (!value || typeof value !== 'object' || Array.isArray(value) || (value.DeviceId != null && value.DeviceId !== id) ||
      (value.CustomName != null && (typeof value.CustomName !== 'string' || value.CustomName.length > JellyfinClient.maximumDeviceResponseNameCodeUnits || /[\u0000-\u001f\u007f]/.test(value.CustomName)))) { throw new Error('api_response_invalid'); }
    return value.CustomName ?? '';
  }
  async updateDeviceName(name: string, permit: () => boolean): Promise<void> {
    const value = deviceNameValue(name); const id = this.session.deviceId;
    await this.ready(); this.deviceAdmission(id, permit);
    await this.api.updateDeviceOptions({ id: id, body: { CustomName: value } });
  }

  // Low-level compatibility entry; application features use generated operations below.
  async request<T>(path: string, params: QueryParam[] = [], method: string = 'GET', body: string = ''): Promise<T> {
    return this.transport.request<T>(path, method, params, body);
  }

  static async login(server: string, name: string, password: string, expectedServerId: string = '', candidates: string[] = [], allowed: () => boolean = () => true): Promise<JellyfinClient> {
    const session = new Session();
    session.server = normalizeServer(server); session.serverId = expectedServerId; session.addresses = addresses(Array.from(new Set([session.server, ...candidates])));
    session.deviceId = util.generateRandomUUID();
    const client = new JellyfinClient(session);
    client.transport.admitRead = async (): Promise<void> => {
      if (!allowed()) { throw new Error('account_cancelled'); }
    };
    try {
      const info = await client.api.getPublicSystemInfo();
      client.useServerVersion(verifiedServerVersion(info, expectedServerId));
      if (!allowed()) { throw new Error('account_cancelled'); }
      let result: AuthenticationResult;
      try {
        result = await client.api.authenticateUserByName({ body: { Username: name.trim(), Pw: password } });
      } catch (e) {
        // Only this POST can report a rejected password submission.
        if (e instanceof AppFailure && e.category === 'authorization' && e.failureCode === 'login_expired') {
          throw new AppFailure('login_rejected', 'authorization');
        }
        throw e as Error;
      }
      client.acceptAuthentication(info, result);
    } finally { client.transport.admitRead = undefined; }
    return client;
  }

  acceptAuthentication(info: PublicSystemInfo, result: AuthenticationResult): void {
    if (typeof info?.Id !== 'string' || !/^[a-zA-Z0-9-]+$/.test(info.Id) || typeof result?.User?.Id !== 'string' || !/^[a-zA-Z0-9-]+$/.test(result.User.Id) ||
      typeof result.AccessToken !== 'string' || !result.AccessToken || /["\r\n]/.test(result.AccessToken) || (result.ServerId != null && result.ServerId !== info.Id) ||
      (result.User.Name != null && typeof result.User.Name !== 'string')) { throw new Error('login_response_invalid'); }
    this.session.serverId = info.Id; this.session.userId = result.User.Id; this.session.userName = result.User.Name ?? '';
    this.session.token = result.AccessToken; this.session.serverName = info.ServerName ?? ''; this.session.addresses = [this.session.server];
  }
  static async quickClient(server: string, expectedServerId: string = '', candidates: string[] = [],
    allowed?: () => boolean): Promise<JellyfinClient> {
    const session = new Session(); session.server = normalizeServer(server); session.serverId = expectedServerId; session.addresses = addresses(Array.from(new Set([session.server, ...candidates]))); session.deviceId = util.generateRandomUUID(); const client = new JellyfinClient(session);
    if (allowed) {
      client.transport.admitRead = async (): Promise<void> => {
        if (!allowed()) { throw new Error('quick_connect_cancelled'); }
      };
    }
    const info = await client.api.getPublicSystemInfo();
    client.useServerVersion(verifiedServerVersion(info, expectedServerId));
    client.session.serverId = info.Id!;
    client.session.serverName = info.ServerName ?? '';
    return client;
  }
  async quickEnabled(): Promise<boolean> { const enabled = await this.api.getQuickConnectEnabled(); if (typeof enabled !== 'boolean') { throw new Error('api_response_invalid'); } return enabled; }
  async publicUsers(): Promise<PublicUser[]> {
    if (this.session.token) { throw new Error('api_session_invalid'); }
    const users = await this.api.getPublicUsers();
    if (!Array.isArray(users) || users.length > JellyfinClient.maximumPublicUsers) { throw new Error('public_users_invalid'); }
    const result: PublicUser[] = [];
    for (const user of users) {
      if (typeof user?.Id !== 'string' || !/^[a-zA-Z0-9-]+$/.test(user.Id) || typeof user.Name !== 'string' ||
        !user.Name.trim() || user.Name.length > JellyfinClient.maximumPublicNameCodeUnits || (user.ServerId != null && user.ServerId !== this.session.serverId)) { throw new Error('public_users_invalid'); }
      if (!result.some((value: PublicUser) => value.id === user.Id)) { result.push({ id: user.Id, name: user.Name }); }
    }
    return result;
  }
  async quickInitiate(): Promise<QuickConnectResult> { return this.api.initiateQuickConnect(); }
  async quickState(secret: string): Promise<QuickConnectResult> { return this.api.getQuickConnectState({ secret: secret }); }
  async quickAuthenticate(secret: string): Promise<void> {
    const result = await this.api.authenticateWithQuickConnect({ body: { Secret: secret } });
    this.acceptAuthentication({ Id: this.session.serverId, ServerName: this.session.serverName }, result);
    // The authenticated client may outlive the pairing controller and its page.
    this.transport.admitRead = undefined;
  }
  async validateAccount(admit?: () => Promise<void>): Promise<void> {
    if (!admit) {
      await this.ready();
      return this.validateUser(this.api);
    }
    // Background account checks may share a client with the UI. Scope admission to their own requests and retries.
    return this.transport.isolatedRead<void>(async (owned: NativeHttpTransport): Promise<void> => {
      owned.admitRead = admit;
      const api = new JellyfinApi(owned);
      if (!this.versionResolved) { await this.discoverVersion(api); }
      api.setServerVersion(this.negotiatedVersion);
      await this.validateUser(api, admit);
    });
  }

  private async validateUser(api: JellyfinApi, admit?: () => Promise<void>): Promise<void> {
    const user = await api.getCurrentUser();
    if (admit) { await admit(); }
    if (user?.Id !== this.session.userId || (user.Name != null && typeof user.Name !== 'string')) {
      throw new Error('login_response_invalid');
    }
    this.session.userName = user.Name ?? this.session.userName;
  }

  trickplay(id: string, allowed: () => boolean): BifTransfer { return new TrickplayTransport(this.session).fetch(id, allowed); }
  intro(id: string, allowed: () => boolean): IntroTicket { return new IntroTransport(this.session).fetch(id, allowed); }

  async autoNextEnabled(read?: ClientRead): Promise<boolean> {
    await this.ready();
    const user = read ? await this.isolatedRead<UserDto>(read, 'playback_cancelled',
      (api: JellyfinApi): Promise<UserDto> => api.getCurrentUser()) : await this.api.getCurrentUser();
    if (user?.Id !== this.session.userId) { throw new Error('login_response_invalid'); }
    if (user.Configuration != null && (typeof user.Configuration !== 'object' || Array.isArray(user.Configuration))) { throw new Error('api_response_invalid'); }
    const enabled = user.Configuration?.EnableNextEpisodeAutoPlay;
    if (enabled !== undefined && typeof enabled !== 'boolean') { throw new Error('api_response_invalid'); }
    return enabled !== false;
  }

  async discoveryCandidates(limit: number = DiscoveryRules.candidateLimit, read?: ClientRead): Promise<MediaItem[]> {
    return (await this.items([{ key: 'IncludeItemTypes', value: 'Movie,Series' }, { key: 'Filters', value: 'IsUnplayed' },
      { key: 'Limit', value: String(limit) }, { key: 'SortBy', value: 'DateCreated' }, { key: 'SortOrder', value: 'Descending' }], read)).Items;
  }

  // The directory and rewatch fallback use the user's root, without recursive browsing defaults.
  async rootLibraries(read?: ClientRead): Promise<MediaItem[]> {
    await this.ready();
    return this.readRootLibraries(read, 'libraries_cancelled');
  }

  private async readRootLibraries(read: ClientRead | undefined, cancellation: string): Promise<MediaItem[]> {
    const request = async (api: JellyfinApi): Promise<MediaItem[]> =>
      listItems(await api.getItems({ userId: this.session.userId }));
    const rows = read ? await this.isolatedRead<MediaItem[]>(read, cancellation, request) : await request(this.api);
    if (read && !read.current()) { throw new Error(cancellation); }
    return rows.filter(supportedRootLibrary);
  }

  // Home shelves and catalog synchronization follow the server's grouped user views.
  async libraries(read?: ClientRead): Promise<MediaItem[]> {
    await this.ready();
    const views = async (api: JellyfinApi): Promise<MediaItem[]> =>
      listItems(await api.getUserViews({ userId: this.session.userId }));
    return read ? this.isolatedRead<MediaItem[]>(read, 'libraries_cancelled', views) : views(this.api);
  }

  // The public endpoint is available before account version negotiation and needs no token.
  async checkServerConnection(read: ClientRead): Promise<void> {
    const serverId = this.session.serverId;
    const info = await this.isolatedRead<PublicSystemInfo>(read, 'connection_check_cancelled',
      (api: JellyfinApi): Promise<PublicSystemInfo> => api.getPublicSystemInfo());
    if (!read.current()) { throw new Error('connection_check_cancelled'); }
    verifiedServerVersion(info, serverId);
  }

  // Keep version negotiation shared. Each cancellable read owns only its data request.
  private async isolatedRead<T>(read: ClientRead, cancellation: string, run: (api: JellyfinApi) => Promise<T>): Promise<T> {
    read.checkRead?.();
    if (!read.current()) { throw new Error(cancellation); }
    return this.transport.isolatedRead<T>(async (owned: NativeHttpTransport): Promise<T> => {
      owned.checkRead = read.checkRead;
      read.cancel = (): void => owned.close(new Error(cancellation));
      try {
        const api = new JellyfinApi(owned);
        if (this.versionResolved) { api.setServerVersion(this.negotiatedVersion); }
        return await run(api);
      } finally { read.cancel = undefined; }
    });
  }

  async items(params: QueryParam[] = [], read?: ClientRead): Promise<ItemsResult> {
    const options = getItemsFromQuery([
      { key: 'Fields', value: 'Overview,People,Genres,MediaSources,SortName,DateCreated' },
      { key: 'Recursive', value: 'true' },
      { key: 'EnableUserData', value: 'true' }, ...params
    ]);
    options.userId = this.session.userId;
    await this.ready();
    if (read) {
      return this.isolatedRead<ItemsResult>(read, 'items_cancelled', async (api: JellyfinApi): Promise<ItemsResult> =>
        itemPage(await api.getItems(options)));
    }
    return itemPage(await this.api.getItems(options));
  }

  async catalogPage(params: QueryParam[], calendar: CatalogCalendar): Promise<CatalogItemsPage> {
    const options = getItemsFromQuery([{ key: 'Fields', value: 'People,Genres,Overview,DateCreated' },
      { key: 'Recursive', value: 'true' }, ...params]);
    options.userId = this.session.userId; await this.ready();
    const api = new JellyfinApi(new CatalogPageTransport(this.transport, new CatalogDtoWire(new CatalogDtoDate(calendar.zone, calendar.offsetAt))));
    api.setServerVersion(this.negotiatedVersion);
    const page = await api.getItems(options) as CatalogWirePage;
    // Fixed Android catalog projections use empty names for nullable item/person names.
    page.Items.forEach((item) => { item.Name = item.Name ?? ''; item.People?.forEach((person) => { person.Name = person.Name ?? ''; }); });
    const mapped = itemPage(page);
    // Signatures retain full SDK64-bit values; UI media models still require exactly representable numbers.
    validateNumbers(mapped.Items);
    if (!Array.isArray(page.fingerprintInputs) || page.fingerprintInputs.length !== mapped.Items.length) { throw new Error('api_response_invalid'); }
    return { Items: mapped.Items, TotalRecordCount: mapped.TotalRecordCount, fingerprintInputs: page.fingerprintInputs };
  }

  async detail(id: string, beforeSend?: () => void, read?: ClientRead): Promise<MediaItem> {
    await this.ready();
    beforeSend?.();
    const request = async (api: JellyfinApi): Promise<MediaItem> =>
      mediaItem(await api.getItem({ itemId: id, userId: this.session.userId }));
    return read ? this.isolatedRead<MediaItem>(read, 'detail_cancelled', request) : request(this.api);
  }

  private async homeRead(read: ClientRead | undefined, run: (api: JellyfinApi) => Promise<MediaItem[]>): Promise<MediaItem[]> {
    await this.ready();
    return read ? this.isolatedRead<MediaItem[]>(read, 'home_cancelled', run) : run(this.api);
  }

  async resume(limit: number = HomeFeedRequests.resumeLimit, read?: ClientRead): Promise<MediaItem[]> {
    return this.homeRead(read, async (api: JellyfinApi): Promise<MediaItem[]> =>
      listItems(await api.getResumeItems({ userId: this.session.userId, limit: limit,
        includeItemTypes: [BaseItemKind.Movie, BaseItemKind.Episode] })));
  }

  async latest(parentId: string = '', limit: number = HomeFeedRequests.latestLimit(parentId),
    read?: ClientRead): Promise<MediaItem[]> {
    return this.homeRead(read, async (api: JellyfinApi): Promise<MediaItem[]> =>
      mediaItems(await api.getLatestMedia({ userId: this.session.userId, parentId: parentId || undefined, limit: limit,
        includeItemTypes: parentId ? undefined : [BaseItemKind.Movie, BaseItemKind.Series], enableUserData: true })));
  }

  async nextUp(seriesId: string = '', limit: number = NextUpRequests.candidateLimit, read?: ClientRead): Promise<MediaItem[]> {
    return this.homeRead(read, async (api: JellyfinApi): Promise<MediaItem[]> =>
      listItems(await api.getNextUp({ userId: this.session.userId, seriesId: seriesId || undefined, limit: limit,
        enableUserData: true })));
  }

  async recommend(read?: ClientRead): Promise<MediaItem[]> {
    await this.ready();
    const assertCurrent = (): void => {
      if (read && !read.current()) { throw new Error('items_cancelled'); }
    };
    assertCurrent();
    return RewatchRecommendations.load({
      recommendations: async (categoryLimit: number, itemLimit: number): Promise<MediaItem[]> => {
        const request = (api: JellyfinApi): Promise<RecommendationDto[]> => api.getMovieRecommendations({
          userId: this.session.userId, categoryLimit: categoryLimit, itemLimit: itemLimit, fields: [ItemFields.People]
        });
        const groups = read ? await this.isolatedRead<RecommendationDto[]>(read, 'items_cancelled', request) : await request(this.api);
        assertCurrent();
        if (!Array.isArray(groups)) { throw new Error('api_response_invalid'); }
        const candidates: MediaItem[] = [];
        groups.forEach((group: RecommendationDto) => candidates.push(...mediaItems(group?.Items ?? [])));
        return candidates;
      },
      watchedMovies: async (limit: number, startIndex: number): Promise<MediaItem[]> => {
        assertCurrent();
        const libraries = await this.readRootLibraries(read, 'items_cancelled');
        assertCurrent();
        const fallback: MediaItem[] = [];
        for (const library of libraries) {
          const page = await this.items([{ key: 'ParentId', value: library.Id }, { key: 'IncludeItemTypes', value: 'Movie' },
            { key: 'SortBy', value: 'DatePlayed' }, { key: 'SortOrder', value: 'Descending' },
            { key: 'StartIndex', value: String(startIndex) }, { key: 'Limit', value: String(limit) }], read);
          assertCurrent();
          fallback.push(...(page.Items ?? []));
        }
        return fallback;
      }
    });
  }

  async children(item: MediaItem, read?: ClientRead): Promise<MediaItem[]> {
    await this.ready();
    const request = async (api: JellyfinApi): Promise<MediaItem[]> => {
      if (item.Type === 'Series') {
        return listItems(await api.getSeasons({ seriesId: item.Id, userId: this.session.userId }));
      }
      return listItems(await api.getEpisodes({ seriesId: item.SeriesId ?? '', userId: this.session.userId,
        seasonId: item.Type === 'Season' ? item.Id : undefined, fields: [ItemFields.Overview] }));
    };
    return read ? this.isolatedRead<MediaItem[]>(read, 'detail_cancelled', request) : request(this.api);
  }

  async favorite(id: string, enabled: boolean, admit?: () => Promise<void>): Promise<void> {
    await this.ready();
    if (admit) { await admit(); }
    if (enabled) { await this.api.markFavoriteItem({ itemId: id, userId: this.session.userId }); }
    else { await this.api.unmarkFavoriteItem({ itemId: id, userId: this.session.userId }); }
  }

  async played(id: string, enabled: boolean, admit?: () => Promise<void>): Promise<void> {
    await this.ready();
    if (admit) { await admit(); }
    if (enabled) { await this.api.markPlayedItem({ itemId: id, userId: this.session.userId }); }
    else { await this.api.markUnplayedItem({ itemId: id, userId: this.session.userId }); }
  }

  async removeItem(id: string, beforeSend?: () => void): Promise<void> {
    await this.ready();
    beforeSend?.();
    return this.api.deleteItem({ itemId: id });
  }

  image(id: string, tag: string = '', backdrop: boolean = false): string {
    if (backdrop) {
      return this.api.getItemImageByIndexUrl({ itemId: id, imageType: ImageType.Backdrop, imageIndex: 0, maxWidth: JellyfinClient.defaultBackdropImageWidthPx, quality: JellyfinClient.defaultImageQuality, tag: tag || undefined });
    }
    return this.api.getItemImageUrl({ itemId: id, imageType: ImageType.Primary, maxWidth: JellyfinClient.defaultPrimaryImageWidthPx, quality: JellyfinClient.defaultImageQuality, tag: tag || undefined });
  }

  userPortrait(userId: string, allowed: () => boolean): PosterTransfer {
    return new PosterTransport(this.session).userImage(userId, this.negotiatedVersion,
      () => this.versionResolved && !this.session.token && allowed());
  }
  poster(target: PosterTarget, allowed: () => boolean): PosterTransfer { return new PosterTransport(this.session).fetch(target, allowed); }

  async playbackInfo(id: string, read?: ClientRead, beforeRequest?: () => void): Promise<PlaybackInfo> {
    await this.ready();
    beforeRequest?.();
    const request = async (api: JellyfinApi): Promise<PlaybackInfo> =>
      playbackInfo(await api.getPlaybackInfo({ itemId: id, userId: this.session.userId }));
    return read ? this.isolatedRead<PlaybackInfo>(read, 'detail_cancelled', request) : request(this.api);
  }

  async episodePage(seriesId: string, start: number, resume?: MediaItem, seasonId?: string,
    read?: ClientRead): Promise<EpisodeQueuePage> {
    await this.ready();
    // Keep a virtual starting item in the response so its identity can be checked before filtering.
    const request = async (api: JellyfinApi): Promise<EpisodeQueuePage> => episodeQueuePage(await api.getEpisodes({
      seriesId: seriesId, userId: this.session.userId, fields: [ItemFields.MediaSources],
      seasonId: resume?.SeasonId || seasonId || undefined, startItemId: resume?.Id, isMissing: resume ? undefined : false,
      startIndex: start, limit: EpisodeQueueRequests.pageItems
    }));
    return read ? this.isolatedRead<EpisodeQueuePage>(read, 'playback_cancelled', request) : request(this.api);
  }

  async subtitle(id: string, sourceId: string, index: number, transfer?: ApiTransport, format: string = 'srt',
    read?: PlaybackSubtitleRead): Promise<string> {
    if (!Number.isSafeInteger(index) || index < 0 || !validSubtitleFormat(format)) { throw new Error('subtitle_failed'); }
    await this.ready();
    const options: GetSubtitleRequest = {
      routeItemId: id, routeMediaSourceId: sourceId, routeIndex: index, routeFormat: format, startPositionTicks: 0
    };
    if (!read || transfer) {
      const api = transfer ? new JellyfinApi(transfer) : this.api;
      return api.getSubtitle(options);
    }
    return this.isolatedRead<string>(read, 'subtitle_cancelled', (api: JellyfinApi): Promise<string> => api.getSubtitle(options));
  }

  subtitleTransport(): ApiTransport { return this.transport; }

  stream(id: string, sourceId: string): string {
    return this.api.getVideoStreamUrl({ itemId: id, static: true, mediaSourceId: sourceId, deviceId: this.session.deviceId });
  }

  async offlinePosition(id: string, ticks: number, admit?: () => Promise<void>): Promise<void> {
    if (!Number.isSafeInteger(ticks) || ticks < 0) { throw new Error('api_numeric_range'); }
    await this.ready();
    if (admit) { await admit(); }
    return this.api.reportPlaybackStopped({ body: { ItemId: id, PositionTicks: ticks } });
  }

  async report(event: string, id: string, sourceId: string, playSessionId: string, seconds: number, paused: boolean,
    admit?: () => Promise<void>, allowed?: () => boolean): Promise<void> {
    const position = secondsToTicks(seconds);
    if (!Number.isSafeInteger(position)) { throw new Error('api_numeric_range'); }
    if (event !== '' && event !== 'Progress' && event !== 'Stopped') { throw new Error('api_parameter_invalid'); }
    // Downloads use their own admission and retry policy.
    const file = !sourceId && !playSessionId;
    const canSend = (): boolean => {
      if (file || !NetworkPolicy.cacheRequired()) { return true; }
      // Start has no durable state to acknowledge.
      if (event === '') { return false; }
      throw new PlaybackReportDeferred();
    };
    if (!canSend()) { return; }
    await this.ready();
    if (admit) { await admit(); }
    if (allowed && !allowed()) { throw new Error('sync_superseded'); }
    if (!canSend()) { return; }
    switch (event) {
      case '':
        return this.api.reportPlaybackStart({ body: { ItemId: id, MediaSourceId: file ? undefined : sourceId,
          PlaySessionId: file ? undefined : playSessionId, PositionTicks: position, IsPaused: paused, CanSeek: true, PlayMethod: PlayMethod.DirectPlay } });
      case 'Progress':
        return this.api.reportPlaybackProgress({ body: { ItemId: id, MediaSourceId: file ? undefined : sourceId,
          PlaySessionId: file ? undefined : playSessionId, PositionTicks: position, IsPaused: paused, CanSeek: true, PlayMethod: PlayMethod.DirectPlay } });
      case 'Stopped':
        return this.api.reportPlaybackStopped({ body: { ItemId: id, MediaSourceId: sourceId, PlaySessionId: playSessionId, PositionTicks: position } });
      default: throw new Error('api_parameter_invalid');
    }
  }
}
