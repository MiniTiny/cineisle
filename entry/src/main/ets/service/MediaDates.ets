import i18n from '@ohos.i18n';
import { MediaItem } from '../model/Models';

function premiereInstant(value: string | undefined): Date | undefined {
  if (typeof value !== 'string') { return undefined; }
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2})?$/.exec(value);
  if (!parts) { return undefined; }
  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 ||
    Number(parts[4]) > 23 || Number(parts[5]) > 59 || Number(parts[6]) > 59) { return undefined; }
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day > days[month - 1]) { return undefined; }
  // Jellyfin's zone-less DateTime is UTC on the fixed phone. Date.parse alone
  // would interpret that value in the device zone and change its instant.
  const date = new Date(parts[7] ? value : value + 'Z');
  return Number.isFinite(date.getTime()) ? date : undefined;
}

export function episodePremiereDate(item: MediaItem): string {
  if (item.Type !== 'Episode') { return ''; }
  const date = premiereInstant(item.PremiereDate);
  if (!date) { return ''; }
  try {
    // No fixed timeZone: like Android DateFormat.SHORT, use the device zone.
    // Resolve per display so a changed app language cannot reuse an old format.
    return new Intl.DateTimeFormat(i18n.System.getAppPreferredLanguage(), { dateStyle: 'short' }).format(date);
  } catch (e) { return ''; }
}
