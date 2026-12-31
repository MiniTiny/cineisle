import window from '@ohos.window';
import display from '@ohos.display';
import settings from '@ohos.settings';
import common from '@ohos.app.ability.common';
import { PlayerOptionRules } from '../utils/PlayerOptions';

export interface PlaybackWindowState { visible: boolean; playing: boolean; immersive: boolean; locked: boolean; pip: boolean; controlsLocked?: boolean; rememberedBrightness?: number }

export interface PlaybackCutout { left: number; top: number; right: number; bottom: number }

// A camera island can be inset from its edge. Include that gap, not just the
// size of the island. Ignore stale rects from a different window orientation.
function cutoutDepth(rect: window.Rect, bounds: window.Rect, horizontal: boolean, trailing: boolean): number {
  if (![rect.left, rect.top, rect.width, rect.height].every((v: number) => Number.isFinite(v)) ||
    rect.left < 0 || rect.top < 0 || rect.width <= 0 || rect.height <= 0 ||
    rect.left + rect.width > bounds.width || rect.top + rect.height > bounds.height) { return 0; }
  const size = horizontal ? bounds.width : bounds.height;
  const start = horizontal ? rect.left : rect.top;
  const length = horizontal ? rect.width : rect.height;
  const depth = trailing ? size - start : start + length;
  return depth <= size / 2 ? depth : 0;
}

// Window mutations are serialized. A late native response must be followed by the latest
// desired state (including restoration), never by an obsolete foreground request.
export class PlaybackWindow {
  private static readonly fallbackBrightness: number = 0.5;
  // Public settings.display.SCREEN_BRIGHTNESS_STATUS uses 0..255, unlike window brightness.
  private static readonly systemBrightnessMaximum: number = 255;
  static current: PlaybackWindow | undefined;
  private previous: PlaybackWindow | undefined;
  private main: window.Window | undefined;
  private original: window.WindowProperties | undefined;
  private orientation: window.Orientation = window.Orientation.UNSPECIFIED;
  private appliedOrientation: window.Orientation | undefined;
  private lockDirection: window.Orientation | undefined;
  private lockSuspended: boolean = false;
  private appliedLayout: boolean | undefined;
  private appliedBars: boolean | undefined;
  private appliedKeep: boolean | undefined;
  private appliedBrightness: number | undefined;
  private brightnessRestored?: (value: number) => void;
  private refreshAfterPiP: boolean = false;
  private requestedBrightness: number = PlayerOptionRules.systemBrightness;
  private state: PlaybackWindowState = { visible: false, playing: false, immersive: false, locked: false, pip: false };
  private hidden: boolean = false;
  private locked: boolean = false;
  private closed: boolean = false;
  private restored: boolean = false;
  private dirty: boolean = false;
  private work: Promise<void> | undefined;
  private context: common.UIAbilityContext;
  private error: (code: string) => void;
  private cutoutChanged?: (value: PlaybackCutout) => void;
  private cutout: PlaybackCutout = { left: 0, top: 0, right: 0, bottom: 0 };
  private observingCutout: boolean = false;
  private readonly onAvoidArea = (event: window.AvoidAreaOptions): void => {
    if (event.type === window.AvoidAreaType.TYPE_CUTOUT) { this.refreshCutout(); }
  };

  constructor(context: common.UIAbilityContext, error: (code: string) => void, cutoutChanged?: (value: PlaybackCutout) => void,
    brightnessRestored?: (value: number) => void) {
    this.brightnessRestored = brightnessRestored;
    this.cutoutChanged = cutoutChanged;
    this.context = context; this.error = error;
    this.previous = PlaybackWindow.current; PlaybackWindow.current = this;
  }
  get brightness(): number {
    const value = this.appliedBrightness ?? this.original?.brightness ?? PlaybackWindow.fallbackBrightness;
    // Only the documented sentinel follows the system; malformed window values keep their fallback.
    if (value === PlayerOptionRules.systemBrightness) { return this.readSystemBrightness(); }
    return value >= 0 ? value : PlaybackWindow.fallbackBrightness;
  }
  private readSystemBrightness(): number {
    if (!this.main || this.closed) { return PlaybackWindow.fallbackBrightness; }
    try {
      if (!canIUse('SystemCapability.Applications.Settings.Core')) { return PlaybackWindow.fallbackBrightness; }
      const raw = settings.getValueSync(this.context, settings.display.SCREEN_BRIGHTNESS_STATUS, '');
      if (typeof raw === 'string' && raw.trim().length > 0) {
        const value = Number(raw);
        if (Number.isFinite(value) && value >= 0 && value <= PlaybackWindow.systemBrightnessMaximum) {
          return value / PlaybackWindow.systemBrightnessMaximum;
        }
      }
    } catch (_) { /* An unavailable system reading keeps the existing bounded fallback. */ }
    return PlaybackWindow.fallbackBrightness;
  }
  private get visible(): boolean {
    return !this.closed && !this.hidden && !this.locked && this.state.visible && !this.state.locked && !this.state.pip;
  }

  refreshCutout(): void {
    const main = this.main;
    if (!main || !this.cutoutChanged || !this.visible || !this.state.immersive || PlaybackWindow.current !== this) { return; }
    let next: PlaybackCutout = { left: 0, top: 0, right: 0, bottom: 0 };
    try {
      const bounds = main.getWindowProperties().windowRect;
      // Hidden system bars can report visible=false while the cutout still occupies pixels.
      const area = main.getWindowAvoidArea(window.AvoidAreaType.TYPE_CUTOUT);
      const ui = main.getUIContext();
      const inset = (rect: window.Rect, horizontal: boolean, trailing: boolean): number => {
        const vp = ui.px2vp(cutoutDepth(rect, bounds, horizontal, trailing));
        return Number.isFinite(vp) && vp > 0 ? Math.ceil(vp) : 0;
      };
      next = { left: inset(area.leftRect, true, false), top: inset(area.topRect, false, false),
        right: inset(area.rightRect, true, true), bottom: inset(area.bottomRect, false, true) };
    } catch (_) { /* Use the ordinary control margins until the window is measurable. */ }
    const old = this.cutout;
    if (next.left === old.left && next.right === old.right && next.top === old.top && next.bottom === old.bottom) { return; }
    this.cutout = next;
    this.cutoutChanged(next);
  }

  private readDirection(main: window.Window): window.Orientation {
    // Display and window orientations are different enums even on the same screen.
    try {
      const id = main.getWindowProperties().displayId;
      const screen = id === undefined ? display.getDefaultDisplaySync() : display.getDisplayByIdSync(id);
      switch (screen.orientation) {
        case display.Orientation.PORTRAIT: return window.Orientation.PORTRAIT;
        case display.Orientation.PORTRAIT_INVERTED: return window.Orientation.PORTRAIT_INVERTED;
        // On phones the landscape directions are reversed between the display
        // reading and the window request. LANDSCAPE produces display value 3.
        case display.Orientation.LANDSCAPE: return window.Orientation.LANDSCAPE_INVERTED;
        case display.Orientation.LANDSCAPE_INVERTED: return window.Orientation.LANDSCAPE;
      }
    } catch (_) { /* A detached display cannot provide a reliable direction. */ }
    return window.Orientation.LOCKED;
  }

  private desiredOrientation(main: window.Window): window.Orientation {
    if (!this.visible) { return this.orientation; }
    if (!this.state.controlsLocked) {
      return this.state.immersive ? window.Orientation.AUTO_ROTATION_LANDSCAPE : this.orientation;
    }
    // The initial lock may arrive before the main window has been acquired.
    if (this.lockDirection === undefined) { this.lockDirection = this.readDirection(main); }
    // LOCKED would freeze the launcher's orientation after a trip to Home.
    return this.lockSuspended ? this.lockDirection : window.Orientation.LOCKED;
  }

  update(state: PlaybackWindowState): Promise<void> {
    if (!this.closed) {
      if (state.pip && !this.state.pip) {
        // Only an activated PiP replaces the transient gesture target. Home and PIN keep it.
        const saved = state.rememberedBrightness;
        this.requestedBrightness = saved !== undefined && PlayerOptionRules.validBrightness(saved) ?
          saved : PlayerOptionRules.systemBrightness;
        this.refreshAfterPiP = true;
      }
      this.state = state;
      if (!state.controlsLocked) {
        this.lockDirection = undefined;
        this.lockSuspended = false;
      } else if (this.lockDirection === undefined && this.main && this.visible) {
        // Capture at the tap, before an outstanding brightness or screen-on write can yield to Home.
        this.lockDirection = this.readDirection(this.main);
      }
    }
    return this.schedule();
  }
  background(): Promise<void> { this.hidden = true; return this.schedule(); }
  foreground(): Promise<void> { this.hidden = false; return this.schedule(); }
  setLocked(locked: boolean): Promise<void> { this.locked = locked; return this.schedule(); }
  async setBrightness(value: number): Promise<boolean> {
    if (this.closed || !Number.isFinite(value) || !PlayerOptionRules.validBrightness(value)) { return false; }
    this.requestedBrightness = value; await this.schedule();
    return !this.closed && this.appliedBrightness === value;
  }
  dispose(): Promise<void> {
    this.closed = true;
    this.cutoutChanged = undefined;
    this.brightnessRestored = undefined;
    if (this.main && this.observingCutout) {
      this.observingCutout = false;
      try { this.main.off('avoidAreaChange', this.onAvoidArea); } catch (_) { /* The window may already be gone. */ }
    }
    this.lockDirection = undefined;
    this.lockSuspended = false;
    return this.schedule();
  }
  private schedule(): Promise<void> {
    // A complete Home/return cycle can fit inside one pending window write.
    if (!this.visible && this.lockDirection !== undefined) { this.lockSuspended = true; }
    this.dirty = true;
    this.work = (this.work ?? Promise.resolve()).then(() => this.drain());
    return this.work;
  }
  private async initialize(): Promise<void> {
    if (this.main) { return; }
    const main = await window.getLastWindow(this.context);
    if (this.previous) {
      const sameWindow = this.previous.original?.id === undefined || this.previous.original?.id === main.getWindowProperties().id;
      await this.previous.dispose();
      if (sameWindow && !this.previous.restored) { throw new Error('window_restore_failed'); }
      this.previous = undefined;
    }
    // Even a disposed owner reads its baseline before finishing, but performs no foreground writes.
    this.original = main.getWindowProperties(); this.orientation = main.getPreferredOrientation(); this.main = main;
    this.appliedBrightness = this.original.brightness; this.appliedKeep = this.original.isKeepScreenOn;
    this.appliedLayout = this.original.isLayoutFullScreen; this.appliedBars = this.original.isFullScreen;
    this.appliedOrientation = this.orientation;
    if (!this.closed && this.cutoutChanged && PlaybackWindow.current === this) {
      try {
        main.on('avoidAreaChange', this.onAvoidArea);
        this.observingCutout = true;
      } catch (_) { /* Layout and foreground changes still refresh the current bounds. */ }
    }
  }
  private async attempt(action: () => Promise<void>, code: string): Promise<boolean> {
    try { await action(); return true; }
    catch (e) { this.error(code); return false; }
  }
  private async drain(): Promise<void> {
    try { await this.initialize(); }
    catch (e) {
      this.dirty = false; this.error('window_unavailable');
      if (this.closed && !this.main && !this.previous) { this.restored = true; if (PlaybackWindow.current === this) { PlaybackWindow.current = undefined; } }
      return;
    }
    while (this.dirty) {
      this.dirty = false;
      const main = this.main!; const original = this.original!;
      const visible = this.visible;
      const immersive = visible && this.state.immersive;
      const keep = visible && this.state.playing ? true : this.closed ? original.isKeepScreenOn : false;
      const brightness = visible && this.requestedBrightness >= 0 ? this.requestedBrightness : original.brightness;
      const orientation = this.desiredOrientation(main);
      const layout = immersive || original.isLayoutFullScreen;
      // The normal CineIsle window enables both bars. Never overwrite their colors/privacy settings.
      const bars = immersive || original.isFullScreen;
      if (this.appliedKeep !== keep && await this.attempt(() => main.setWindowKeepScreenOn(keep), 'screen_on_failed')) { this.appliedKeep = keep; }
      if (this.dirty) { continue; }
      if (this.appliedBrightness !== brightness && await this.attempt(() => main.setWindowBrightness(brightness), 'brightness_failed')) { this.appliedBrightness = brightness; }
      if (this.dirty) { continue; }
      // STOPPED, page show and ability foreground may arrive in any order.
      if (visible && this.refreshAfterPiP && PlaybackWindow.current === this) {
        // A rejected write may succeed on a later window update.
        this.refreshAfterPiP = this.appliedBrightness !== brightness;
        this.brightnessRestored?.(this.brightness);
      }
      if (this.appliedOrientation !== orientation && await this.attempt(() => main.setPreferredOrientation(orientation), 'window_unavailable')) { this.appliedOrientation = orientation; }
      if (this.dirty) { continue; }
      if (this.appliedLayout !== layout && await this.attempt(() => main.setWindowLayoutFullScreen(layout), 'window_unavailable')) { this.appliedLayout = layout; }
      if (this.dirty) { continue; }
      if (this.appliedBars !== bars && await this.attempt(() => main.setWindowSystemBarEnable(bars ? [] : ['status', 'navigation']), 'window_unavailable')) { this.appliedBars = bars; }
      this.refreshCutout();
      this.restored = this.appliedKeep === original.isKeepScreenOn && this.appliedBrightness === original.brightness &&
        this.appliedOrientation === this.orientation && this.appliedLayout === original.isLayoutFullScreen && this.appliedBars === original.isFullScreen;
    }
    if (this.closed && this.restored && PlaybackWindow.current === this) { PlaybackWindow.current = undefined; }
  }
}
