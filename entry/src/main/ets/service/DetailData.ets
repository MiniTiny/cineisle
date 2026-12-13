import { CachedCatalog } from '../utils/CachedCatalog';
import { MediaIdentity } from '../utils/MediaIdentity';
import { CatalogPeople } from '../utils/CatalogPeople';
import { DownloadRecord, MediaItem, MediaSource } from '../model/Models';
import { AppService } from './AppService';
import { JellyfinClient } from './JellyfinClient';
import { errorText } from '../utils/Strings';
import { applyPending, connectionFailure, authorizationFailure } from '../utils/Experience';
import { orderedChildren } from '../utils/DetailPresentation';
import { NetworkPolicy } from '../utils/NetworkOptions';
import { NextUpRequests } from '../utils/FeedRequests';
import { offlineDetailItems } from '../utils/OfflineDetails';

export interface DetailContent { item: MediaItem; children: MediaItem[]; nextUp?: MediaItem; offline: boolean; warning: string }
export interface DetailRoute { item: MediaItem; downloadPath?: string }
// Download admission uses PlaybackInfo; detail metadata can have different names/order.
export async function loadDownloadSources(client: JellyfinClient, id: string): Promise<MediaSource[]> {
  if (client !== AppService.client) { throw new Error('login_required'); }
  const info = await client.playbackInfo(id);
  if (client !== AppService.client) { throw new Error('login_required'); }
  return info.MediaSources ?? [];
}
function detailDownload(id: string, path: string): DownloadRecord | undefined {
  return path ? AppService.downloads.find((record: DownloadRecord) => MediaIdentity.same(record.id, id) && MediaIdentity.same(record.item.Id, id) &&
    record.path === path && record.state === 'complete' && (record.item.Type === 'Movie' || record.item.Type === 'Episode')) : undefined;
}
export function downloadDetailRoute(record: DownloadRecord): DetailRoute {
  AppService.requireClient();
  if (!AppService.downloads.includes(record)) { throw new Error('login_required'); }
  if (detailDownload(record.id, record.path) !== record) { throw new Error('offline_detail_missing'); }
  return { item: JSON.parse(JSON.stringify(record.item)) as MediaItem, downloadPath: record.path };
}
// A child tap chooses a current owned download explicitly; ordinary Episode ID loads keep their existing contract.
export function localDetailRoute(item: MediaItem): DetailRoute {
  AppService.requireClient();
  const current = offlineDetailItems(AppService.snapshot.items, AppService.downloads).find((value: MediaItem) => MediaIdentity.same(value.Id, item.Id));
  if (!current || current.Type !== item.Type) { throw new Error('offline_detail_missing'); }
  if (current.Type === 'Episode') {
    const record = AppService.downloads.find((value: DownloadRecord) => MediaIdentity.same(value.id, current.Id) && value.state === 'complete');
    if (record) { return downloadDetailRoute(record); }
  }
  return { item: JSON.parse(JSON.stringify(current)) as MediaItem };
}
function cachedChildren(item: MediaItem): MediaItem[] {
  const state = AppService.experience?.snapshot();
  const items = applyPending(offlineDetailItems(AppService.snapshot.items, AppService.downloads), state?.pending ?? [], state?.positions ?? []);
  return orderedChildren(items.filter((value: MediaItem) => item.Type === 'Series' ?
    value.Type === 'Season' && MediaIdentity.same(value.SeriesId, item.Id) : item.Type === 'Season' ? value.Type === 'Episode' && MediaIdentity.same(value.SeasonId, item.Id) : false));
}
function cachedDetail(id: string, warning: string, downloadPath: string): DetailContent | undefined {
  const people = AppService.snapshot.personCache === undefined ? undefined : new CatalogPeople(AppService.snapshot.personCache);
  const state = AppService.experience?.snapshot();
  const items = CachedCatalog.items(AppService.snapshot, state, people);
  const cached = items.find((value: MediaItem) => MediaIdentity.same(value.Id, id));
  const parent = !cached ? offlineDetailItems([], AppService.downloads).find((value: MediaItem) => MediaIdentity.same(value.Id, id) && (value.Type === 'Series' || value.Type === 'Season')) : undefined;
  const download = !cached && !parent ? detailDownload(id, downloadPath) : undefined;
  const stored = parent ?? download?.item;
  const item = cached ?? (stored ? applyPending([JSON.parse(JSON.stringify(stored)) as MediaItem], state?.pending ?? [], state?.positions ?? [])[0] : undefined);
  if (!item) { return undefined; }
  const next = item.Type === 'Series' && AppService.snapshot.syncedAt ? CachedCatalog.seriesNextUp(items, item.Id) : undefined;
  return { item: cached && people ? people.cachedView(item) : item, children: cachedChildren(item), nextUp: next,
    offline: true, warning: warning };
}
export async function loadDetail(client: JellyfinClient, id: string, downloadPath: string = ''): Promise<DetailContent> {
  if (client !== AppService.client) { throw new Error('login_required'); }
  if (AppService.experience?.snapshot().offline) {
    const cached = cachedDetail(id, '', downloadPath);
    if (!cached) { throw new Error('offline_detail_missing'); }
    return cached;
  }
  let item: MediaItem;
  try {
    item = await client.detail(id);
    if (!MediaIdentity.same(item.Id, id)) { throw new Error('api_response_invalid'); }
  } catch (e) {
    if (client !== AppService.client) { throw new Error('login_required'); }
    if (!NetworkPolicy.cacheAllowed(AppService.experience?.snapshot().offline ?? false) || !connectionFailure(e as Error)) { throw e as Error; }
    const cached = cachedDetail(id, errorText(e as Error), downloadPath);
    if (!cached) { throw e as Error; }
    return cached;
  }
  if (client !== AppService.client) { throw new Error('login_required'); }
  item = applyPending([item], AppService.experience?.snapshot().pending ?? [], AppService.experience?.snapshot().positions ?? [])[0];
  const result: DetailContent = { item: item, children: [], offline: false, warning: '' };
  if (item.Type === 'Series' || item.Type === 'Season') {
    try {
      const children = await client.children(item);
      if (new Set(children.map((value: MediaItem) => value.Id)).size !== children.length) { throw new Error('episode_queue_failed'); }
      if (children.some((value: MediaItem) => item.Type === 'Series' ? value.Type !== 'Season' || !MediaIdentity.same(value.SeriesId, item.Id) :
        value.Type !== 'Episode' || !MediaIdentity.same(value.SeasonId, item.Id) || !MediaIdentity.same(value.SeriesId, item.SeriesId))) { throw new Error('episode_queue_failed'); }
      result.children = orderedChildren(children);
    }
    catch (e) { if (authorizationFailure(e as Error)) { throw e as Error; } result.warning = errorText(e as Error); if (client === AppService.client && NetworkPolicy.cacheAllowed()) { result.children = cachedChildren(item); } }
  }
  if (client !== AppService.client) { throw new Error('login_required'); }
  if (item.Type === 'Series') {
    try {
      const next = await client.nextUp(item.Id, NextUpRequests.limit(item.Id));
      if (next.some((value: MediaItem) => value.Type !== 'Episode' || !MediaIdentity.same(value.SeriesId, item.Id))) { throw new Error('episode_queue_failed'); }
      result.nextUp = next[0];
    } catch (e) {
      if (client !== AppService.client) { throw new Error('login_required'); }
      const error = e as Error;
      if (authorizationFailure(error)) { throw error; }
      result.warning = [result.warning, errorText(error)].filter((value: string) => !!value).join(' · ');
      if (AppService.canUseCachedNextUp(error)) {
        const items = CachedCatalog.items(AppService.snapshot, AppService.experience?.snapshot());
        result.nextUp = CachedCatalog.seriesNextUp(items, item.Id);
      }
    }
  }
  if (client !== AppService.client) { throw new Error('login_required'); }
  return result;
}
