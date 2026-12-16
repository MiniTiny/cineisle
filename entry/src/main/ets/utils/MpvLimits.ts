// Shared MPV bridge boundaries. Native entrypoints still validate independently;
// native-mpv-entry and mpv-engine regressions use independent boundary expectations.
export class MpvBridgeLimits {
  static readonly minPlatformApi: number = 15;
  static readonly minOpenSlesFocusApi: number = 20;
  static readonly maxSurfaceDimensionPx: number = 8192;
  // Mirrors the native event-drain budget in MpvLimits.h.
  static readonly maxEventsPerSnapshot: number = 128;
}
