import { DownloadRecord, MediaItem, MediaSource } from '../model/Models';
import { AppService } from './AppService';
import { JellyfinClient } from './JellyfinClient';
import { errorText } from '../utils/Strings';
import { applyPending, connectionFailure, authorizationFailure } from '../utils/Experience';
import { orderedChildren } from '../utils/DetailPresentation';
import { NetworkPolicy } from '../utils/NetworkOptions';
import { NextUpRequests } from '../utils/FeedRequests';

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
  return path ? AppService.downloads.find((record: DownloadRecord) => record.id === id && record.item.Id === id &&
      record.path === path && record.state === 'complete' && (record.item.Type === 'Movie' || record.item.Type === 'Episode')) : undefined;
}
export function downloadDetailRoute(record: DownloadRecord): DetailRoute {
  AppService.requireClient();
  if (!AppService.downloads.includes(record)) { throw new Error('login_required'); }
    if (detailDownload(record.id, record.path) !== record) { throw new Error('offline_detail_missing'); }
  return { item: JSON.parse(JSON.stringify(record.item)) as MediaItem, downloadPath: record.path };
}
function cachedChildren(item: MediaItem): MediaItem[] {
  return orderedChildren(AppService.snapshot.items.filter((value: MediaItem) => item.Type === 'Series' ?
    value.Type === 'Season' && value.SeriesId === item.Id : item.Type === 'Season' ? value.Type === 'Episode' && value.SeasonId === item.Id : false));
}
function cachedDetail(id: string, warning: string, downloadPath: string): DetailContent | undefined {
  const cached = applyPending(AppService.snapshot.items, AppService.experience?.snapshot().pending ?? [], AppService.experience?.snapshot().positions ?? []).find((value: MediaItem) => value.Id === id);
    const download = !cached ? detailDownload(id, downloadPath) : undefined;
  const item = cached ?? (download ? applyPending([JSON.parse(JSON.stringify(download.item)) as MediaItem], AppService.experience?.snapshot().pending ?? [], AppService.experience?.snapshot().positions ?? [])[0] : undefined);
  return item ? { item: item, children: cachedChildren(item), offline: true, warning: warning } : undefined;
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
    if (item.Id !== id) { throw new Error('api_response_invalid'); }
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
      if (children.some((value: MediaItem) => item.Type === 'Series' ? value.Type !== 'Season' || value.SeriesId !== item.Id :
        value.Type !== 'Episode' || value.SeasonId !== item.Id || value.SeriesId !== item.SeriesId)) { throw new Error('episode_queue_failed'); }
      result.children = orderedChildren(children);
    }
    catch (e) { if (authorizationFailure(e as Error)) { throw e as Error; } result.warning = errorText(e as Error); if (client === AppService.client && NetworkPolicy.cacheAllowed()) { result.children = cachedChildren(item); } }
  }
  if (client !== AppService.client) { throw new Error('login_required'); }
  if (item.Type === 'Series') {
    try {
      const next = await client.nextUp(item.Id, NextUpRequests.limit(item.Id));
      if (next.some((value: MediaItem) => value.Type !== 'Episode' || value.SeriesId !== item.Id)) { throw new Error('episode_queue_failed'); }
      result.nextUp = next[0];
    } catch (e) { if (authorizationFailure(e as Error)) { throw e as Error; } result.warning = [result.warning, errorText(e as Error)].filter((value: string) => !!value).join(' · '); }
  }
  if (client !== AppService.client) { throw new Error('login_required'); }
  return result;
}
