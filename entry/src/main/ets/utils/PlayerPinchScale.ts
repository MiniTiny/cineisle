// Android phone uses each accepted ScaleGestureDetector update, not total scale.
// Match Float arithmetic at its strict one-percent threshold.
const zoomScaleThreshold: number = Math.fround(0.01);

function validScale(scale: number): boolean {
  return Number.isFinite(scale) && scale > 0;
}

export class PlayerPinchScale {
  private previousScale: number = 1;

  reset(scale: number = 1): void {
    this.previousScale = validScale(scale) ? scale : 0;
  }

  update(scale: number): boolean | undefined {
    if (!validScale(scale)) { return undefined; }
    const previous = this.previousScale;
    this.previousScale = scale;
    if (previous <= 0) { return undefined; }
    const factor = Math.fround(scale / previous);
    if (!Number.isFinite(factor) || factor <= 0) { return undefined; }
    const difference = Math.abs(Math.fround(factor - 1));
    return difference > zoomScaleThreshold ? factor > 1 : undefined;
  }
}
