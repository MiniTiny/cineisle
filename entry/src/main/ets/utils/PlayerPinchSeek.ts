// Fixed Android phone onScroll requires elapsedRealtime - lastScaleEvent > 200.
// Keep this per Player, independent of contact cancellation and wall-clock time.
const pinchSeekSuppressionMs: number = 200;

function validUptime(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export class PlayerPinchSeek {
  private lastScaleUptimeMs: number = -1;

  scaled(now: number): void {
    this.lastScaleUptimeMs = validUptime(now) ? now : Number.NaN;
  }

  canSeek(now: number): boolean {
    if (this.lastScaleUptimeMs === -1) { return true; }
    if (!validUptime(now)) { return false; }
    // A failed clock read or discontinuity cannot bypass a pending guard. Start
    // a fresh bounded window at the first valid reading instead of blocking forever.
    if (!validUptime(this.lastScaleUptimeMs) || now < this.lastScaleUptimeMs) {
      this.lastScaleUptimeMs = now;
      return false;
    }
    if (now - this.lastScaleUptimeMs <= pinchSeekSuppressionMs) { return false; }
    this.lastScaleUptimeMs = -1;
    return true;
  }
}
