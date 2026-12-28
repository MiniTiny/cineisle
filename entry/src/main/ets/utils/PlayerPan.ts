// Pinned Android phone PlayerGestureHelper evaluates each onScroll delta. An
// action claims the contact only after it is eligible, so disabled gestures do
// not prevent a later action. Coordinates here are physical pixels, not vp.
const verticalDirectionRatio: number = 2;
const seekStartDistancePx: number = 50;
const seekMillisecondsPerPixel: number = 90;

export type PlayerPanAxis = 'horizontal' | 'vertical' | '';
export type PlayerPanDisplay = 'brightness' | 'volume';
export type PlayerDoubleTapAction = 'back' | 'toggle' | 'forward';

// The phone splits the measured width into five integer pixel units before
// assigning the outer two regions. The final partial unit belongs to forward.
export function playerDoubleTapAction(x: number, width: number): PlayerDoubleTapAction | undefined {
  if (!Number.isFinite(x) || !Number.isSafeInteger(width) || width <= 0 || x < 0) { return undefined; }
  const pixel = Math.trunc(Math.fround(x));
  if (pixel >= width) { return undefined; }
  const unit = Math.trunc(width / 5);
  if (pixel < unit * 2) { return 'back'; }
  return pixel < unit * 3 ? 'toggle' : 'forward';
}

export function playerPanAxis(dx: number, dy: number): PlayerPanAxis {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) { return ''; }
  const x = Math.fround(dx); const y = Math.fround(dy);
  if (!Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0)) { return ''; }
  return Math.abs(Math.fround(y / x)) >= verticalDirectionRatio ? 'vertical' : 'horizontal';
}

export function playerPanDisplay(x: number, width: number): PlayerPanDisplay | undefined {
  if (!Number.isFinite(x) || !Number.isSafeInteger(width) || width <= 0 || x < 0 || x >= width) { return undefined; }
  return Math.trunc(x) > Math.trunc(width / 2) ? 'volume' : 'brightness';
}

export function playerPanSeekEligible(offset: number): boolean {
  return Number.isFinite(offset) && Number.isFinite(Math.fround(offset)) && Math.abs(Math.fround(offset)) > seekStartDistancePx;
}

export function playerPanSeekDifference(offset: number): number | undefined {
  if (!Number.isFinite(offset)) { return undefined; }
  // MotionEvent coordinates and the multiply are Float in the fixed phone code;
  // toLong truncates toward zero. Saturate only beyond JS's exact integer range.
  const difference = Math.trunc(Math.fround(Math.fround(offset) * seekMillisecondsPerPixel));
  return Math.max(-Number.MAX_SAFE_INTEGER, Math.min(Number.MAX_SAFE_INTEGER, difference));
}

// The phone scrubber truncates seconds and always displays hours. The regular
// playback clock uses Media3 rounding and does not share this format.
export function playerPanTimestamp(ms: number): string {
  const seconds = Math.trunc(Math.abs(ms) / 1000);
  if (!Number.isSafeInteger(seconds)) { return '00:00:00'; }
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
}

export function playerPanSeekHint(difference: number, target: number): string {
  const sign = difference < 0 ? '-' : '+';
  return `${sign}${playerPanTimestamp(difference)} [${playerPanTimestamp(target)}]`;
}
