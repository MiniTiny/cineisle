import { ExperienceState, PendingWork } from './Experience';
import { MediaIdentity } from './MediaIdentity';
import { DownloadRecord, MediaItem, MediaLink, MediaSource, MediaStream, Person } from '../model/Models';
import { text } from './Strings';
import { JellyfinTime } from './JellyfinTime';

const eightKWidthThresholdPx: number = 7680;
const eightKHeightThresholdPx: number = 4320;
const fourKWidthThresholdPx: number = 3840;
const fourKHeightThresholdPx: number = 2160;
const bytesPerMiB: number = 1024 * 1024;
const bytesPerGiB: number = bytesPerMiB * 1024;
const runtimeTicksPerMinute: number = JellyfinTime.ticksPerSecond * 60;

export interface DetailRow { key: string; label: string; value: string }
export interface DetailMetadata { original: string; summary: string; chips: string[]; rows: DetailRow[]; actors: Person[] }

function year(value: string | undefined): string {
  return value && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value)) ? value.slice(0, 4) : '';
}
export function dateRange(item: MediaItem): string {
  const start = Number.isSafeInteger(item.ProductionYear) && item.ProductionYear! > 0 ? item.ProductionYear!.toString() : year(item.PremiereDate);
  if (item.Status === 'Continuing') { return start ? start + ' – ' + text('present_year') : text('present_year'); }
  const end = item.Status === 'Ended' ? year(item.EndDate) : '';
  return start && end && end !== start ? start + ' – ' + end : start || end;
}
function codec(stream: MediaStream): string { return stream.Codec?.trim().toUpperCase() ?? ''; }
function channels(stream: MediaStream): string {
  if (stream.ChannelLayout?.trim()) { return stream.ChannelLayout.trim(); }
  return stream.Channels && Number.isSafeInteger(stream.Channels) && stream.Channels > 0 ? text('channel_count', stream.Channels) : '';
}
function profile(stream: MediaStream): string {
  const range = stream.VideoRangeType ?? stream.VideoRange ?? '';
  if (stream.VideoDoViTitle || (stream.DvProfile ?? 0) > 0 || /^DOVI/.test(range)) { return 'Dolby Vision'; }
  return ['HDR', 'HDR10', 'HDR10Plus', 'HLG'].includes(range) ? range === 'HDR10Plus' ? 'HDR10+' : range : '';
}
export function mediaFileSize(bytes: number | undefined): string {
  if (!Number.isSafeInteger(bytes) || bytes! <= 0) { return ''; }
  if (bytes! >= bytesPerGiB) { return (bytes! / bytesPerGiB).toFixed(2) + ' GiB'; }
  if (bytes! >= bytesPerMiB) { return (bytes! / bytesPerMiB).toFixed(1) + ' MiB'; }
  return bytes!.toString() + ' B';
}
function description(stream: MediaStream): string {
  return stream.DisplayTitle?.trim() || [codec(stream), stream.Language?.trim(), stream.Type === 'Audio' ? channels(stream) : ''].filter((value: string | undefined) => !!value).join(' · ');
}
function videoDescription(stream: MediaStream): string {
  const dimensions = stream.Width && stream.Height ? `${stream.Width}×${stream.Height}` : '';
  const depth = stream.BitDepth ? text('bit_depth', stream.BitDepth) : '';
  return [description(stream), dimensions, profile(stream), depth].filter((value: string) => !!value).join(' · ');
}
// Display only. Keep catalog text and cast, but never borrow a sibling's file size or streams.
export function offlineMetadataItem(item: MediaItem, record: DownloadRecord | undefined, bytes?: number): MediaItem {
  const view = JSON.parse(JSON.stringify(item)) as MediaItem;
  view.MediaSources = undefined;
  view.MediaStreams = undefined;
  if (!record || record.state !== 'complete') { return view; }
  const sources = record.item.MediaSources ?? [];
  const id = record.mediaSourceId ?? '';
  const selected = id ? sources.find((source: MediaSource) => source.Id === id) :
    sources.length === 1 ? sources[0] : undefined;
  if (selected) {
    view.MediaSources = sources.map((source: MediaSource) => {
      if (source !== selected) { return source; }
      const copy = JSON.parse(JSON.stringify(source)) as MediaSource;
      copy.Size = bytes;
      return copy;
    });
  } else {
    // Legacy files may only have item-level streams. Multiple unnamed versions are ambiguous.
    const streams = !id && !sources.length ? record.item.MediaStreams : undefined;
    if (bytes !== undefined || streams?.length) {
      view.MediaSources = [{ Id: id, Size: bytes, MediaStreams: streams }];
    }
  }
  return view;
}

export function detailMetadata(item: MediaItem, sourceId: string = '', premiere: string = ''): DetailMetadata {
  const source: MediaSource | undefined = sourceId ? item.MediaSources?.find((value: MediaSource) => value.Id === sourceId) : item.MediaSources?.[0];
  const streams = source?.MediaStreams ?? (sourceId ? [] : item.MediaStreams ?? []);
  const videos = streams.filter((value: MediaStream) => value.Type === 'Video');
  const video = videos[0];
  const audio = streams.filter((value: MediaStream) => value.Type === 'Audio');
  const subtitles = streams.filter((value: MediaStream) => value.Type === 'Subtitle');
  const chips: string[] = [];
  if (video) {
    if ((video.Width ?? 0) > 0 && (video.Height ?? 0) > 0) {
      chips.push(video.Width! >= eightKWidthThresholdPx || video.Height! >= eightKHeightThresholdPx ? '8K' : video.Width! >= fourKWidthThresholdPx || video.Height! >= fourKHeightThresholdPx ? '4K' : `${video.Width}×${video.Height}`);
    }
    if (codec(video)) { chips.push(codec(video)); }
    if (profile(video)) { chips.push(profile(video)); }
  }
  if (audio[0]) {
    if (codec(audio[0])) { chips.push(codec(audio[0])); }
    if (channels(audio[0])) { chips.push(channels(audio[0])); }
    if (audio[0].AudioSpatialFormat === 'DolbyAtmos' || /atmos/i.test(audio[0].DisplayTitle ?? '')) { chips.push('Atmos'); }
    else if (audio[0].AudioSpatialFormat === 'DTSX') { chips.push('DTS:X'); }
  }
  if (subtitles.length) { chips.push(text('subtitle_chip')); }
  const rows: DetailRow[] = [];
  const add = (key: string, value: string): void => { if (value) { rows.push({ key: key, label: text('detail_' + key), value: value }); } };
  add('size', mediaFileSize(source?.Size));
  add('video', videos.map(videoDescription).filter((value: string) => !!value).join('\n'));
  add('audio', audio.map(description).filter((value: string) => !!value).join('\n'));
  add('subtitles', subtitles.map(description).filter((value: string) => !!value).join('\n'));
  add('genres', (item.Genres ?? []).filter((value: string) => !!value.trim()).join('、'));
  const people = item.People ?? [];
  add('directors', people.filter((person: Person) => person.Type === 'Director').map((person: Person) => person.Name).join('、'));
  add('writers', people.filter((person: Person) => person.Type === 'Writer').map((person: Person) => person.Name).join('、'));
  const minutes = Number.isFinite(item.RunTimeTicks) && item.RunTimeTicks! > 0 ? text('runtime_minutes', Math.floor(item.RunTimeTicks! / runtimeTicksPerMinute)) : '';
  const rating = Number.isFinite(item.CommunityRating) ? text('community_score', item.CommunityRating!.toFixed(1)) : '';
  return { original: item.OriginalTitle?.trim() && item.OriginalTitle !== item.Name ? item.OriginalTitle : '',
    summary: [item.Type === 'Episode' && premiere ? premiere : dateRange(item), minutes, item.OfficialRating?.trim(), rating].filter((value: string | undefined) => !!value).join(' · '),
    chips: Array.from(new Set(chips)), rows: rows, actors: people.filter((person: Person) => person.Type === 'Actor') };
}

export function episodeSeriesTarget(item: MediaItem): MediaItem | undefined {
  return item?.Type === 'Episode' ? parentSeries(item) : undefined;
}

export function seasonSeriesTarget(item: MediaItem): MediaItem | undefined {
  return item?.Type === 'Season' ? parentSeries(item) : undefined;
}

function parentSeries(item: MediaItem): MediaItem | undefined {
  const id = item.SeriesId;
  if (typeof id !== 'string' || !id || /[^a-zA-Z0-9-]/.test(id) || MediaIdentity.same(id, item.Id)) { return undefined; }
  // Never inherit artwork tags, playback or permission state from the child.
  return { Id: id, Name: typeof item.SeriesName === 'string' && item.SeriesName.trim() ? item.SeriesName : '', Type: 'Series' };
}

export function trailerUrl(item: MediaItem): string {
  // External navigation accepts web URLs only. Never forward embedded credentials or API tokens.
  return item.RemoteTrailers?.map((value: MediaLink) => value.Url ?? '').find((value: string) => /^https?:\/\/[^\s/?#@]+(?:[/?#]|$)/i.test(value) &&
    !/[\s\u0000-\u001f]/.test(value) && !/[?&](api_key|access_token|token)=/i.test(value)) ?? '';
}
export function orderedChildren(items: MediaItem[]): MediaItem[] {
  return [...items].sort((a: MediaItem, b: MediaItem) => (a.IndexNumber ?? Number.MAX_SAFE_INTEGER) - (b.IndexNumber ?? Number.MAX_SAFE_INTEGER) || a.Name.localeCompare(b.Name));
}

// A later replay can have a live checkpoint while the previous completion still awaits sync.
export function seriesCompletionPending(id: string, state?: ExperienceState): boolean {
  if (!state || !state.pending.length) { return false; }
  const work = PendingWork.read(state, id);
  if (!work?.played?.value || PendingWork.playingOnline(state, id)) { return false; }
  return !work.position || work.position.revision <= work.played.revision || work.position.ticks === 0;
}

// Keep server priority. An incomplete episode cannot anchor a season, and a foreign row invalidates the response.
export function firstSeriesNextUp(items: MediaItem[], seriesId: string, state?: ExperienceState): MediaItem | undefined {
  let first: MediaItem | undefined = undefined;
  for (const item of items) {
    if (item.Type !== 'Episode' || (item.SeriesId && !MediaIdentity.same(item.SeriesId, seriesId))) {
      throw new Error('episode_queue_failed');
    }
    if (first || !MediaIdentity.hasEpisodeParents(item.Id, item.SeriesId, item.SeasonId)) { continue; }
    // A denied anchor must still reach the playback permission check.
    if (item.PlayAccess === 'None' || !seriesCompletionPending(item.Id, state)) { first = item; }
  }
  return first;
}

export function firstEpisode(items: MediaItem[], seriesId: string, seasonId: string = ''): MediaItem | undefined {
  const episodes = items.filter((item: MediaItem) => item.Type === 'Episode' && MediaIdentity.same(item.SeriesId, seriesId) && (!seasonId || MediaIdentity.same(item.SeasonId, seasonId)));
  if (!episodes.length) { return undefined; }
  if (!episodes.every((item: MediaItem) => Number.isSafeInteger(item.IndexNumber) && (item.IndexNumber ?? -1) >= 0 &&
    (seasonId || (Number.isSafeInteger(item.ParentIndexNumber) && (item.ParentIndexNumber ?? -1) >= 0)))) { throw new Error('episode_order_unknown'); }
  return episodes.sort((a: MediaItem, b: MediaItem) => (seasonId ? 0 : a.ParentIndexNumber! - b.ParentIndexNumber!) || a.IndexNumber! - b.IndexNumber! || a.Id.localeCompare(b.Id))[0];
}
