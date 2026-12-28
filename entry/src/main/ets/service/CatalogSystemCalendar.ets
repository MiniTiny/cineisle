import i18n from '@ohos.i18n';
import { CatalogCalendar } from './JellyfinClient';

export class CatalogSystemCalendar {
  static capture(): CatalogCalendar {
    const system = i18n.getTimeZone(), zone = system.getID();
    if (!zone || typeof zone !== 'string') { throw new Error('api_response_invalid'); }
    const available = new Set<string>(i18n.TimeZone.getAvailableIDs());
    const zones = new Map<string, i18n.TimeZone>(); zones.set(zone, system);
    return { zone: zone, offsetAt: (id: string, instantMs: number): number | undefined => {
      let value = zones.get(id);
      if (!value) {
        // getTimeZone may fall back to GMT for an unknown ID. Do not treat that as a valid region.
        if (!available.has(id)) { return undefined; }
        value = i18n.getTimeZone(id); zones.set(id, value);
      }
      const offsetMs = value.getOffset(instantMs);
      if (!Number.isInteger(offsetMs)) { throw new Error('api_response_invalid'); }
      return offsetMs;
    } };
  }
}
