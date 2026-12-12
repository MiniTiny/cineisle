// Fixed SDK DateTimeSerializer: ZonedDateTime -> LocalDateTime -> atZone(system zone).
// Offset lookup is a platform adapter; calendar arithmetic and gap/fold choices remain pure.
export type CatalogZoneOffset = (zone: string, instantMs: number) => number | undefined;
interface CalendarParts { year: number; month: number; day: number; hour: number; minute: number; second: number; fraction: string }

export class CatalogDtoDate {
  private static readonly secondMs: number = 1000;
  private static readonly hourMs: number = 3600000;
  private static readonly maximumOffsetSeconds: number = 18 * 3600;
  // Neighboring offsets cover an IANA transition, including historical full-day date-line gaps.
  private static readonly offsetProbeHours: number[] = [-72, -36, 0, 36, 72];
  constructor(private readonly systemZone: string, private readonly offsetAt: CatalogZoneOffset) {}
  normalize(value: string): string {
    const parts = this.parse(value) ?? { year: -999999999, month: 1, day: 1, hour: 0, minute: 0, second: 0, fraction: '' };
    return this.encode(parts);
  }
  localUtc(value: string): string {
    const parts = this.parse(value) ?? { year: -999999999, month: 1, day: 1, hour: 0, minute: 0, second: 0, fraction: '' };
    return this.format(parts, 0);
  }
  private static leap(year: number): boolean { return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0); }
  private static projectedYear(year: number): number {
    const cycle = ((year % 400) + 400) % 400;
    // Before tzdb's first transition use its first offset; future recurring rules repeat every400 Gregorian years.
    return year < -270000 ? -270800 + cycle : year > 270000 ? 2400 + cycle : year;
  }
  private static utc(parts: CalendarParts): number {
    const date = new Date(0); date.setUTCFullYear(CatalogDtoDate.projectedYear(parts.year), parts.month - 1, parts.day);
    date.setUTCHours(parts.hour, parts.minute, parts.second, 0); return date.getTime();
  }
  private static fromEpoch(epoch: number, originalYear: number, projectedYear: number, fraction: string): CalendarParts {
    const date = new Date(epoch);
    return { year: originalYear + date.getUTCFullYear() - projectedYear, month: date.getUTCMonth() + 1, day: date.getUTCDate(),
      hour: date.getUTCHours(), minute: date.getUTCMinutes(), second: date.getUTCSeconds(), fraction: fraction };
  }
  private static offset(value: string): number | undefined {
    if (/^[zZ]$/.test(value)) { return 0; }
    const match = /^([+-])(\d{2})(?::(\d{2}))?(?::(\d{2}))?$/.exec(value); if (!match) { return undefined; }
    const hour = Number(match[2]), minute = Number(match[3] ?? 0), second = Number(match[4] ?? 0);
    if (hour > 18 || minute > 59 || second > 59 || (hour === 18 && (minute || second))) { return undefined; }
    return (match[1] === '-' ? -1 : 1) * (hour * 3600 + minute * 60 + second);
  }
  private zoneOffset(zone: string, instant: number): number | undefined {
    const literal = zone.replace(/^(UTC|GMT|UT)/, '');
    const fixed = literal === '' ? 0 : CatalogDtoDate.offset(literal);
    const value = fixed === undefined ? this.offsetAt(zone, instant) : fixed * CatalogDtoDate.secondMs;
    if (value === undefined) { return undefined; }
    if (!Number.isInteger(value) || value % CatalogDtoDate.secondMs !== 0 || Math.abs(value) > CatalogDtoDate.maximumOffsetSeconds * CatalogDtoDate.secondMs) { throw new Error('api_response_invalid'); }
    return value;
  }
  private parse(value: string): CalendarParts | undefined {
    const match = /^([+-]\d{4,10}|\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{0,9}))?)?([zZ]|[+-]\d{2}(?::\d{2})?(?::\d{2})?)(?:\[([^\]]+)\])?$/.exec(value);
    if (!match) { return undefined; }
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    const hour = Number(match[4]), minute = Number(match[5]), second = Number(match[6] ?? 0);
    if (Math.abs(year) > 999999999 || (match[1][0] === '+' && match[1].length <= 5) || (match[1][0] === '-' && year === 0) || month < 1 || month > 12 || day < 1 ||
      day > [31, CatalogDtoDate.leap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] || hour > 23 || minute > 59 || second > 59) { return undefined; }
    const offset = CatalogDtoDate.offset(match[8]); if (offset === undefined) { return undefined; }
    let result: CalendarParts = { year: year, month: month, day: day, hour: hour, minute: minute, second: second, fraction: (match[7] ?? '').replace(/0+$/, '') };
    if (match[9]) {
      const epoch = CatalogDtoDate.utc(result) - offset * CatalogDtoDate.secondMs, region = this.zoneOffset(match[9], epoch);
      if (region === undefined) { return undefined; }
      result = CatalogDtoDate.fromEpoch(epoch + region, result.year, CatalogDtoDate.projectedYear(result.year), result.fraction);
    }
    return result;
  }
  private encode(parts: CalendarParts): string {
    const wall = CatalogDtoDate.utc(parts), offsets = new Set<number>();
    for (const hours of CatalogDtoDate.offsetProbeHours) {
      const value = this.zoneOffset(this.systemZone, wall + hours * CatalogDtoDate.hourMs);
      if (value === undefined) { throw new Error('api_response_invalid'); } offsets.add(value);
    }
    const valid: number[] = [];
    let gap: number | undefined, gapInstant: number | undefined;
    for (const offset of offsets) {
      const instant = wall - offset, actual = this.zoneOffset(this.systemZone, instant);
      if (actual === undefined) { throw new Error('api_response_invalid'); }
      if (actual === offset) { valid.push(instant); }
      else if (actual > offset && (gap === undefined || actual - offset < gap)) { gap = actual - offset; gapInstant = instant; }
    }
    const instant = valid.length ? Math.min(...valid) : gapInstant;
    if (instant === undefined) { throw new Error('api_response_invalid'); }
    const offset = this.zoneOffset(this.systemZone, instant)!;
    const normalized = CatalogDtoDate.fromEpoch(instant + offset, parts.year, CatalogDtoDate.projectedYear(parts.year), parts.fraction);
    return this.format(normalized, offset);
  }
  private format(normalized: CalendarParts, offset: number): string {
    const year = normalized.year < 0 ? '-' + String(-normalized.year).padStart(4, '0') : normalized.year > 9999 ? '+' + normalized.year : String(normalized.year).padStart(4, '0');
    const pad = (n: number): string => String(n).padStart(2, '0');
    let zone = 'Z';
    if (offset) {
      const seconds = Math.abs(offset) / CatalogDtoDate.secondMs;
      zone = (offset < 0 ? '-' : '+') + pad(Math.floor(seconds / 3600)) + ':' + pad(Math.floor(seconds / 60) % 60);
      if (seconds % 60) { zone += ':' + pad(seconds % 60); }
    }
    return year + '-' + pad(normalized.month) + '-' + pad(normalized.day) + 'T' + pad(normalized.hour) + ':' + pad(normalized.minute) + ':' + pad(normalized.second) +
      (normalized.fraction ? '.' + normalized.fraction : '') + zone;
  }
}
