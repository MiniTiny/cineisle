// Viewport dimensions are vp; text scale follows the application configuration.
export interface VideoFrame { width: number; height: number }
export interface ScrubRect extends VideoFrame { x: number; y: number }
export class UiLayout {
  static readonly scrubClockHeightVp: number = 28;
  static readonly scrubClockGapVp: number = 4;

  // Physical, player-relative vp. The time bar runs left to right in both layout directions.
  static scrubPreview(viewWidth: number, viewHeight: number, track: ScrubRect, fraction: number): ScrubRect {
    const edge = 8;
    const width = Number.isFinite(viewWidth) && viewWidth > 0 ? viewWidth : 360;
    const height = Number.isFinite(viewHeight) && viewHeight > 0 ? viewHeight : 640;
    const measured = Number.isFinite(track.x) && Number.isFinite(track.y) &&
      Number.isFinite(track.width) && track.width > 0 && Number.isFinite(track.height) && track.height > 0;
    const progress = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
    const center = measured ? track.x + track.width * progress : width * progress;
    const top = measured ? Math.max(0, Math.min(height, track.y)) : height;
    const bottom = measured ? Math.max(0, Math.min(height, track.y + track.height)) : height;
    const clock = UiLayout.scrubClockHeightVp + UiLayout.scrubClockGapVp;
    const above = top - 2 * edge - clock;
    const below = height - bottom - 2 * edge - clock;
    // In landscape the docked controls can start at the top of the window.
    const useTop = above >= 90 || above >= below;
    const imageHeight = Math.max(1, Math.min(90, (width - 2 * edge) * 9 / 16, useTop ? above : below));
    const imageWidth = imageHeight * 16 / 9;
    const left = Math.max(edge, Math.min(width - edge - imageWidth, center - imageWidth / 2));
    const y = useTop ? top - edge - imageHeight - clock : bottom + edge;
    return { x: left, y: Math.max(edge, y), width: imageWidth, height: imageHeight };
  }

  // Shared dialog presentation in vp. Header/filter breakpoints have separate ownership.
  static readonly compactDialogHeightVp: number = 440;
  static readonly wideDialogWidthVp: number = 600;
  static readonly maximumDialogWidthVp: number = 720;
  static readonly dialogHorizontalInsetsVp: number = 32;
  static readonly dialogHeightRatio: number = 0.9;
  static compactDialog(height: number): boolean { return height < UiLayout.compactDialogHeightVp; }
  static wideDialog(width: number): boolean { return width >= UiLayout.wideDialogWidthVp; }
  static dialogWidth(width: number): number { return Math.min(UiLayout.maximumDialogWidthVp, width - UiLayout.dialogHorizontalInsetsVp); }
  static dialogHeight(height: number): number { return height * UiLayout.dialogHeightRatio; }
  static dialogHeightPercent(): Dimension {
    return ((UiLayout.dialogHeightRatio * 100).toString() + '%') as Dimension;
  }

  static scale(value: number | undefined): number { return value !== undefined && Number.isFinite(value) && value > 0 ? Math.min(3.2, Math.max(1, value)) : 1; }
  static buttonHeight(scale: number): number { return 40 * UiLayout.scale(scale); }
  static headerHeight(scale: number): number { return Math.max(56, UiLayout.buttonHeight(scale) + 8); }
  static primaryHeaderHeight(height: number, scale: number, landscape: boolean): number {
    return landscape && height < 440 ? Math.max(56, 28 * UiLayout.scale(scale) + 8) : UiLayout.headerHeight(scale);
  }
  static navHeight(scale: number): number { return Math.max(80, 50 + 16 * UiLayout.scale(scale)); }
  static columns(width: number, scale: number): string {
    const available = Number.isFinite(width) && width > 0 ? width : 360;
    const count = Math.max(1, Math.min(6, Math.floor((available - 20) / (100 * UiLayout.scale(scale) + 12))));
    return Array.from({ length: count }, () => '1fr').join(' ');
  }
  // Android's library directory uses two columns, or three from sw600dp.
  private static readonly wideLibraryShortSideVp: number = 600;
  static libraryColumns(width: number, height: number, scale: number): string {
    const limit = Math.min(width, height) >= UiLayout.wideLibraryShortSideVp ? 3 : 2;
    return UiLayout.columns(width, scale).split(' ').slice(0, limit).join(' ');
  }
  static separateFilters(height: number, landscape: boolean): boolean { return !landscape || height >= 440; }
  static filters(height: number, scale: number): number { return Math.min(210 * UiLayout.scale(scale), Math.max(44, (height - UiLayout.headerHeight(scale) - UiLayout.navHeight(scale) - 48) * 0.45)); }
  static playerControls(height: number, scale: number, options: boolean): number { return Math.min(Math.max(48, (height - UiLayout.headerHeight(scale) - 36) * 0.6), (options ? 380 : 150) * UiLayout.scale(scale)); }
  static videoFrame(width: number, height: number, aspect: number, cover: boolean = false): VideoFrame {
    const w = Number.isFinite(width) && width > 0 ? width : 1;
    const h = Number.isFinite(height) && height > 0 ? height : 1;
    const ratio = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
    const fittedWidth = cover ? Math.max(w, h * ratio) : Math.min(w, h * ratio);
    return { width: fittedWidth, height: fittedWidth / ratio };
  }
  static shelfWidth(width: number, wide: boolean, scale: number = 1): number { return Math.min(wide ? 240 : 120 * UiLayout.scale(scale), Math.max(100, width - 40)); }
  static shelfHeight(width: number, scale: number, wide: boolean): number {
    return UiLayout.shelfWidth(width, wide, scale) * (wide ? 9 / 16 : 3 / 2) + (wide ? 84 : 64) * UiLayout.scale(scale) + 12;
  }
}
