// Android's catalog indexes zone-less Jellyfin dates as UTC milliseconds.
// Missing dates remain distinct from the epoch so each reader can apply its own ordering.
export function catalogMillis(value?: string): number | undefined {
  if (!value) { return undefined; }
  const utc = /^\d{4}-\d\d-\d\d[Tt]\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(value) ? value + 'Z' : value;
  const time = Date.parse(utc);
  return Number.isFinite(time) ? time : undefined;
}
