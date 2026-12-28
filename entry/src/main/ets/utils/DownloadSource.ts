import { MediaSource } from '../model/Models';

export function matchingDownloadSource(sources: MediaSource[] | undefined, preferredName: string): MediaSource | undefined {
  return sources?.find((source: MediaSource) => !!preferredName && (source.Name || source.Container || '') === preferredName);
}

// Non-interactive callers retain their existing first-source fallback.
export function chooseDownloadSource(sources: MediaSource[] | undefined, sourceId: string = '', preferredName: string = ''): MediaSource | undefined {
  if (sourceId) { return sources?.find((source: MediaSource) => source.Id === sourceId); }
  return matchingDownloadSource(sources, preferredName) ?? sources?.[0];
}

// Android retries a legacy task with the first remote source only when its saved ID is blank.
// Kotlin isBlank includes the file/group separators. Never trim an opaque nonblank ID.
export function chooseRetryDownloadSource(sources: MediaSource[] | undefined, sourceId: string): MediaSource | undefined {
  const blank = /^[\u0009-\u000D\u001C-\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]*$/.test(sourceId);
  return blank ? sources?.[0] : chooseDownloadSource(sources, sourceId);
}

export function needsDownloadVersionChoice(sources: MediaSource[] | undefined, explicitId: string,
  usePrevious: boolean, preferredName: string): boolean {
  return (sources?.length ?? 0) > 1 && !explicitId && !(usePrevious && matchingDownloadSource(sources, preferredName));
}
