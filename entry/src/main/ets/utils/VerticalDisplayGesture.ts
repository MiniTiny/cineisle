// Fixed Android phone PlayerGestureHelper uses 0.66 of the player height for a
// complete brightness/volume range. Track each delta after clamping so reversing
// at a limit takes effect immediately; retain fractions until the native writer.
const fullRangeHeightRatio: number = 0.66;

export class VerticalDisplayGesture {
  private active: boolean = false;
  private height: number = 0;
  private previousOffset: number = 0;
  private value: number = 0;
  private minimum: number = 0;
  private maximum: number = 1;

  begin(value: number, height: number, minimum: number = 0, maximum: number = 1): boolean {
    this.clear();
    if (!Number.isFinite(value) || value < 0 || value > 1 || !Number.isFinite(height) || height <= 0 ||
      !Number.isFinite(minimum) || !Number.isFinite(maximum) || minimum < 0 || maximum > 1 || minimum >= maximum) { return false; }
    this.height = height; this.minimum = minimum; this.maximum = maximum;
    // A real window can report zero below the app's requested brightness floor.
    // Seed that readback unchanged; the floor applies to subsequent requests.
    this.value = value; this.active = true;
    return true;
  }

  update(offset: number): number | undefined {
    if (!this.active || !Number.isFinite(offset) || offset === this.previousOffset) { return undefined; }
    const delta = (this.previousOffset - offset) / this.height / fullRangeHeightRatio;
    this.previousOffset = offset;
    this.value = Math.max(this.minimum, Math.min(this.maximum, this.value + delta));
    return this.value;
  }

  clear(): void { this.active = false; this.previousOffset = 0; }
}
