import { localRewatchEpochDay } from '../utils/DailyRewatchRandom';

// Read the platform clock only after the online fallback candidates finish loading.
export class RewatchClock {
  static epochDay(): number { return localRewatchEpochDay(new Date()); }
}
