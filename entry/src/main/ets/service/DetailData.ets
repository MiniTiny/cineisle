import { CachedCatalog } from '../utils/CachedCatalog';
import { MediaIdentity } from '../utils/MediaIdentity';
import { CatalogPeople } from '../utils/CatalogPeople';
import { DownloadRecord, MediaItem, MediaSource } from '../model/Models';
import { PlaybackRead } from './ExperienceStore';
import { AppService } from './AppService';
import { DownloadedMedia } from './DownloadedMedia';
import { ClientRead, JellyfinClient } from './JellyfinClient';
import { errorText } from '../utils/Strings';
import { projectAccountItems } from '../utils/Experience';
import { authorizationFailure, mediaReadConnectionFailure } from '../utils/Failures';
import { firstSeriesNextUp, orderedChildren } from '../utils/DetailPresentation';
import { NetworkPolicy } from '../utils/NetworkOptions';
import { NextUpRequests } from '../utils/FeedRequests';
import { offlineCatalogItem, offlineDetailItems } from '../utils/OfflineDetails';

export interface DetailContent { item: MediaItem; children: MediaItem[]; nextUp?: MediaItem; defaultDownloadPath?: string; offline: boolean; warning: string }
interface DownloadGroupOwner { serverId: string; userId: string }
export interface DetailRoute { item: MediaItem; downloadPath?: string; downloadGroup?: DownloadGroupOwner }
function assertDetailRead(client: JellyfinClient, read?: ClientRead): void {
  if (client !== AppService.client) { throw new Error('login_required'); }
  if (read && !read.current()) { throw new Error('detail_cancelled'); }
}

// Download admission uses PlaybackInfo; detail metadata can have different names/order.
export async function loadDownloadSources(client: JellyfinClient, id: string, read?: ClientRead): Promise<MediaSource[]> {
  assertDetailRead(client, read);
  const info = await client.playbackInfo(id, read);
  assertDetailRead(client, read);
  return info.MediaSources ?? [];
}
function detailDownload(id: string, path: string): DownloadRecord | undefined {
  return path ? AppService.downloads.find((record: DownloadRecord) => MediaIdentity.same(record.id, id) && MediaIdentity.same(record.item.Id, id) &&
    record.path === path && record.state === 'complete' && (record.item.Type === 'Movie' || record.item.Type === 'Episode')) : undefined;
}
// Only implicit selection may skip a stale file. Keep the first record for metadata and removal if none survive.
function defaultDetailDownload(item: MediaItem): DownloadRecord | undefined {
  if (item.Type !== 'Episode' && item.Type !== 'Movie') { return undefined; }
  let first: DownloadRecord | undefined = undefined;
  for (const record of AppService.downloads) {
    if (record.state !== 'complete' || record.item.Type !== item.Type ||
      !MediaIdentity.same(record.id, item.Id) || !MediaIdentity.same(record.item.Id, item.Id)) { continue; }
    if (!first) { first = record; }
    if (first.item.PlayAccess === 'None' || DownloadedMedia.hasFile(record)) { return record; }
  }
  return first;
}

export function downloadDetailRoute(record: DownloadRecord): DetailRoute {
  AppService.requireClient();
  if (!AppService.downloads.includes(record)) { throw new Error('login_required'); }
  if (detailDownload(record.id, record.path) !== record) { throw new Error('offline_detail_missing'); }
  return { item: JSON.parse(JSON.stringify(record.item)) as MediaItem, downloadPath: record.path };
}
// Pending edits can restore an item into memory without restoring its catalog membership.
function localCatalogItems(catalog: MediaItem[] = CachedCatalog.items(AppService.snapshot)): MediaItem[] {
  return offlineDetailItems(catalog, AppService.downloads);
}

// A child tap chooses a current owned download explicitly; ordinary Episode ID loads keep their existing contract.
export function localDetailRoute(item: MediaItem, fromDownloads: boolean = false): DetailRoute {
  const client = AppService.requireClient();
  const items = localCatalogItems();
  const current = items.find((value: MediaItem) => MediaIdentity.same(value.Id, item.Id));
  if (!current || current.Type !== item.Type) { throw new Error('offline_detail_missing'); }
  if (current.Type === 'Episode') {
    const record = defaultDetailDownload(current);
    if (record) { return downloadDetailRoute(record); }
  }
  const route: DetailRoute = { item: JSON.parse(JSON.stringify(current)) as MediaItem };
  if (fromDownloads) {
    if ((current.Type !== 'Series' && current.Type !== 'Season') ||
      (current.Type === 'Season' && !MediaIdentity.same(current.SeriesId, item.SeriesId)) ||
      !downloadedDetailChildren(current, items).length) { throw new Error('offline_detail_missing'); }
    route.downloadGroup = { serverId: client.session.serverId, userId: client.session.userId };
  }
  return route;
}
function belongsToParent(parent: MediaItem, child: MediaItem): boolean {
  if (parent.Type === 'Series') {
    return child.Type === 'Season' && MediaIdentity.same(child.SeriesId, parent.Id);
  }
  return parent.Type === 'Season' && child.Type === 'Episode' &&
    MediaIdentity.same(child.SeasonId, parent.Id) && MediaIdentity.same(child.SeriesId, parent.SeriesId);
}

function cachedChildren(item: MediaItem, localItems: MediaItem[] = localCatalogItems()): MediaItem[] {
  const state = AppService.experience?.snapshot('playback');
  const items = projectAccountItems(localItems, state);
  return orderedChildren(items.filter((value: MediaItem) => belongsToParent(item, value)));
}
// The download entry restricts only the child list. Catalog relationships and pending edits still win.
export function downloadedDetailChildren(parent: MediaItem, localItems?: MediaItem[]): MediaItem[] {
  const files = new Set<string>();
  for (const record of AppService.downloads) {
    if (record.state === 'complete' && record.item.Type === 'Episode' && record.item.Id === record.id) {
      files.add(MediaIdentity.key(record.id));
    }
  }
  if (!files.size) { return []; }
  const items = localItems ?? localCatalogItems();
  const members = new Set<string>();
  for (const item of items) {
    if (item.Type !== 'Episode' || !item.SeasonId || !files.has(MediaIdentity.key(item.Id))) { continue; }
    if (parent.Type === 'Series' && MediaIdentity.same(item.SeriesId, parent.Id)) {
      members.add(MediaIdentity.key(item.SeasonId));
    } else if (parent.Type === 'Season' && belongsToParent(parent, item)) {
      members.add(MediaIdentity.key(item.Id));
    }
  }
  const children = items.filter((item: MediaItem) => belongsToParent(parent, item) && members.has(MediaIdentity.key(item.Id)));
  const state = AppService.experience?.snapshot('playback');
  return orderedChildren(projectAccountItems(children, state));
}

function cachedDetail(id: string, warning: string, downloadPath: string, fromDownloads: boolean): DetailContent | undefined {
  const people = AppService.snapshot.personCache === undefined ? undefined : new CatalogPeople(AppService.snapshot.personCache);
  const state = AppService.experience?.snapshot('playback');
  const items = CachedCatalog.items(AppService.snapshot, state, people);
  const cached = offlineCatalogItem(items, id);
  const parent = !cached ? offlineDetailItems([], AppService.downloads).find((value: MediaItem) => MediaIdentity.same(value.Id, id) && (value.Type === 'Series' || value.Type === 'Season')) : undefined;
  const download = !cached && !parent ? detailDownload(id, downloadPath) : undefined;
  const stored = parent ?? download?.item;
  const item = cached ?? (stored ? projectAccountItems([JSON.parse(JSON.stringify(stored)) as MediaItem], state)[0] : undefined);
  if (!item) { return undefined; }
  const next = item.Type === 'Series' && AppService.snapshot.syncedAt ? CachedCatalog.seriesNextUp(items, item.Id) : undefined;
  const localItems = localCatalogItems(items);
  const children = fromDownloads ? downloadedDetailChildren(item, localItems) : cachedChildren(item, localItems);
  return { item: cached && people ? people.cachedView(item) : item, children: children, nextUp: next,
    defaultDownloadPath: downloadPath ? undefined : defaultDetailDownload(item)?.path, offline: true, warning: warning };
}
export async function loadDetail(client: JellyfinClient, id: string, downloadPath: string = '',
  fromDownloads: boolean = false, read?: ClientRead, allowAutomaticCache: boolean = true): Promise<DetailContent> {
  assertDetailRead(client, read);
  const manual = AppService.experience?.snapshot().offline ?? false;
  if (manual || (allowAutomaticCache && NetworkPolicy.cacheRequired())) {
    const cached = cachedDetail(id, '', downloadPath, fromDownloads);
    if (cached) { return cached; }
    if (manual) { throw new Error('offline_detail_missing'); }
    // A cache miss keeps the ordinary transport error and retry path.
  }
  const confirmations = new PlaybackRead();
  const release = AppService.experience?.trackPlaybackRead(confirmations);
  try {
    const detail = await loadOnlineDetail(client, id, downloadPath, fromDownloads, read, allowAutomaticCache, confirmations);
    assertDetailRead(client, read);
    return detail;
  } finally { release?.(); }
}

async function loadOnlineDetail(client: JellyfinClient, id: string, downloadPath: string, fromDownloads: boolean,
  read: ClientRead | undefined, allowAutomaticCache: boolean, confirmations: PlaybackRead): Promise<DetailContent> {
  let item: MediaItem;
  try {
    item = await client.detail(id, undefined, read);
    if (!MediaIdentity.same(item.Id, id)) { throw new Error('api_response_invalid'); }
  } catch (e) {
    assertDetailRead(client, read);
    if (!allowAutomaticCache || !NetworkPolicy.cacheAllowed(AppService.experience?.snapshot().offline ?? false) || !mediaReadConnectionFailure(e as Error)) { throw e as Error; }
    const cached = cachedDetail(id, errorText(e as Error), downloadPath, fromDownloads);
    if (!cached) { throw e as Error; }
    return cached;
  }
  assertDetailRead(client, read);
  const result: DetailContent = { item: item, children: [], offline: false, warning: '' };
  if (fromDownloads && item.Type !== 'Series' && item.Type !== 'Season') { throw new Error('api_response_invalid'); }
  if (!fromDownloads && (item.Type === 'Series' || item.Type === 'Season')) {
    try {
      const children = await client.children(item, read);
      assertDetailRead(client, read);
      const ids = new Set(children.map((value: MediaItem) => MediaIdentity.key(value.Id)));
      if (ids.size !== children.length) { throw new Error('episode_queue_failed'); }
      const members = children.filter((child: MediaItem) => {
        if (item.Type === 'Season' && child.Type === 'Episode') {
          if ((child.SeriesId && !MediaIdentity.same(child.SeriesId, item.SeriesId)) ||
            (child.SeasonId && !MediaIdentity.same(child.SeasonId, item.Id))) {
            throw new Error('episode_queue_failed');
          }
          return MediaIdentity.hasEpisodeParents(child.Id, child.SeriesId, child.SeasonId);
        }
        if (!belongsToParent(item, child)) { throw new Error('episode_queue_failed'); }
        return true;
      });
      result.children = orderedChildren(members);
    } catch (e) {
      assertDetailRead(client, read);
      const error = e as Error;
      if (authorizationFailure(error)) { throw error; }
      result.warning = errorText(error);
      if (NetworkPolicy.cacheAllowed() && mediaReadConnectionFailure(error)) {
        result.children = cachedChildren(item);
      }
    }
  }
  assertDetailRead(client, read);
  if (item.Type === 'Series') {
    try {
      const next = await client.nextUp(item.Id, NextUpRequests.candidateLimit, read);
      assertDetailRead(client, read);
      result.nextUp = firstSeriesNextUp(next, item.Id, AppService.experience?.snapshot('playback', confirmations));
    } catch (e) {
      assertDetailRead(client, read);
      const error = e as Error;
      if (authorizationFailure(error)) { throw error; }
      result.warning = [result.warning, errorText(error)].filter((value: string) => !!value).join(' · ');
      if (AppService.canUseCachedNextUp(error)) {
        const items = CachedCatalog.items(AppService.snapshot, AppService.experience?.snapshot('playback'));
        result.nextUp = CachedCatalog.seriesNextUp(items, item.Id);
      }
    }
  }
  assertDetailRead(client, read);
  // Re-read membership after Next Up. A local file may have finished or disappeared during the request.
  if (fromDownloads) { result.children = downloadedDetailChildren(item); }
  // Project one current account snapshot after child and Next Up reads have settled.
  const state = AppService.experience?.snapshot('playback', confirmations);
  if (state) {
    const project = (items: MediaItem[]): MediaItem[] => projectAccountItems(items, state);
    result.item = project([item])[0];
    if (!fromDownloads && result.children.length) { result.children = project(result.children); }
    if (result.nextUp) { result.nextUp = project([result.nextUp])[0]; }
  }
  return result;
}
