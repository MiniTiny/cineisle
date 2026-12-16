// The fixed Android Kotlin 1.9.22 Random(Int) stream: XorWow with bounded integer draws.
// Keep signed overflow, the 64-round warmup and rejection sampling; floating draws differ.
export class DailyRewatchRandom {
  private static readonly warmupRounds: number = 64;
  private static readonly addendStep: number = 362437;
  private static readonly maximumBound: number = 2147483647;
  private x: number;
  private y: number;
  private z: number = 0;
  private w: number = 0;
  private v: number;
  private addend: number;

  constructor(epochDay: number) {
    if (!Number.isSafeInteger(epochDay)) { throw new Error('rewatch_clock_invalid'); }
    this.x = epochDay | 0;
    this.y = this.x >> 31;
    this.v = ~this.x;
    this.addend = (this.x << 10) ^ (this.y >>> 4);
    for (let i = 0; i < DailyRewatchRandom.warmupRounds; i++) { this.nextSignedInt(); }
  }

  private nextSignedInt(): number {
    let value = this.x ^ (this.x >>> 2);
    this.x = this.y; this.y = this.z; this.z = this.w; this.w = this.v;
    value = value ^ (value << 1) ^ this.v ^ (this.v << 4);
    this.v = value;
    this.addend = (this.addend + DailyRewatchRandom.addendStep) | 0;
    return (value + this.addend) | 0;
  }

  nextInt(until: number): number {
    if (!Number.isInteger(until) || until <= 0 || until > DailyRewatchRandom.maximumBound) {
      throw new Error('rewatch_random_range_invalid');
    }
    if ((until & -until) === until) {
      const bits = 31 - Math.clz32(until);
      const value = this.nextSignedInt();
      return bits === 0 ? 0 : value >>> (32 - bits);
    }
    let bits: number;
    let value: number;
    do {
      bits = this.nextSignedInt() >>> 1;
      value = bits % until;
    } while (((bits - value + until - 1) | 0) < 0);
    return value;
  }
}

const millisecondsPerCalendarDay: number = 86400000;
export function localRewatchEpochDay(instant: Date): number {
  if (!Number.isFinite(instant.getTime())) { throw new Error('rewatch_clock_invalid'); }
  // Build UTC midnight from the local calendar fields; elapsed local-midnight hours vary at DST.
  // setUTCFullYear also preserves years 0..99, unlike Date.UTC's 1900-year adjustment.
  const midnight = new Date(0);
  midnight.setUTCFullYear(instant.getFullYear(), instant.getMonth(), instant.getDate());
  const day = midnight.getTime() / millisecondsPerCalendarDay;
  if (!Number.isSafeInteger(day)) { throw new Error('rewatch_clock_invalid'); }
  return day;
}
