import { AppRoutes } from '../utils/Navigation';
import { AppearancePreferences } from '../service/AppearancePreferences';
import { LanguagePreferences } from '../service/LanguagePreferences';
import { Configuration } from '@ohos.app.ability.Configuration';
import { UiLayout } from '../utils/UiLayout';
import UIAbility from '@ohos.app.ability.UIAbility';
import ConfigurationConstant from '@ohos.app.ability.ConfigurationConstant';
import window from '@ohos.window';
import { AppService } from '../service/AppService';
import { DownloadedMedia } from '../service/DownloadedMedia';
import { AppLock } from '../service/AppLock';
import { PendingSync } from '../service/PendingSync';
import { SystemPlayback } from '../service/SystemPlayback';
import { PlaybackWindow } from '../service/PlaybackWindow';
export default class EntryAbility extends UIAbility {
  // Literal StorageLink subscribers are checked against this publisher contract.
  private static readonly fontScaleStateKey: string = 'cineIsleFontScale';
  private static readonly landscapeStateKey: string = 'cineIsleLandscape';
  private static readonly downloadedIdsStateKey: string = 'cineIsleDownloadedIds';
  private readonly downloadsChanged: (ids: string[]) => void = (ids: string[]): void => { AppStorage.setOrCreate(EntryAbility.downloadedIdsStateKey, ids); };

  private main: window.Window | undefined = undefined;
  private updateTheme(configuration?: Configuration): void {
    const mode = configuration?.colorMode;
    if (mode !== undefined && (mode === ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT || mode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK)) {
      AppearancePreferences.systemChanged(mode === ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT);
    }
  }
  onConfigurationUpdated(configuration: Configuration): void {
    this.updateTheme(configuration);
    if (!configuration || configuration.fontSizeScale !== undefined) { AppStorage.setOrCreate(EntryAbility.fontScaleStateKey, UiLayout.scale(configuration?.fontSizeScale)); }
    LanguagePreferences.systemChanged();
    if (configuration?.direction !== undefined) { AppStorage.setOrCreate(EntryAbility.landscapeStateKey, configuration.direction === ConfigurationConstant.Direction.DIRECTION_HORIZONTAL); }
  }
  onWindowStageCreate(stage: window.WindowStage): void {
    DownloadedMedia.bind(this.downloadsChanged);
    AppService.refreshDownloadedMedia();
    this.onConfigurationUpdated(this.context.config);
    AppService.closePlayback = async () => { await SystemPlayback.current?.dispose(); await PlaybackWindow.current?.dispose(); };
    stage.loadContent(AppRoutes.index, (error) => {
      if (error.code) { console.warn('CineIsle window content unavailable'); return; }
      LanguagePreferences.attach(this.context).catch(() => { console.warn('CineIsle application language unavailable'); });
      this.configureWindow(stage);
    });
  }
  private async configureWindow(stage: window.WindowStage): Promise<void> {
    try {
      const main = await stage.getMainWindow(); this.main = main;
      AppLock.changed = () => {
        PlaybackWindow.current?.setLocked(AppLock.locked);
        if (AppLock.locked) { SystemPlayback.current?.pause(); SystemPlayback.current?.stopPiP(); }
        if (!AppLock.locked) { PendingSync.wake(); }
        this.main?.setWindowPrivacyMode(AppLock.enabled && AppLock.locked).catch(() => {});
      };
      // Keep real OS configuration updates; explicit widget modes are scoped with WithTheme.
      this.context.getApplicationContext().setColorMode(ConfigurationConstant.ColorMode.COLOR_MODE_NOT_SET);
      main.setWindowBackgroundColor('#13232E');
      await main.setWindowSystemBarProperties({ statusBarColor: '#0D1924', navigationBarColor: '#13232E',
        statusBarContentColor: '#F2F3FA', navigationBarContentColor: '#F2F3FA' });
      await AppearancePreferences.attach(this.context, main);
    } catch (e) { console.warn('CineIsle window theme unavailable'); }
  }
  onBackground(): void { AppearancePreferences.background(); AppLock.background(); PendingSync.background(); PlaybackWindow.current?.background(); if (AppLock.enabled) { this.main?.setWindowPrivacyMode(true).catch(() => {}); } SystemPlayback.current?.background(); }
  onForeground(): void { this.updateTheme(this.context.config); AppService.refreshDownloadedMedia(); AppearancePreferences.foreground(); LanguagePreferences.systemChanged(); AppLock.foreground(); PendingSync.foreground(); PlaybackWindow.current?.foreground(); this.main?.setWindowPrivacyMode(AppLock.enabled && AppLock.locked).catch(() => {}); SystemPlayback.current?.foreground(); }
  onDestroy(): void { DownloadedMedia.unbind(this.downloadsChanged); AppearancePreferences.detach(this.main); PendingSync.background(); AppLock.changed = undefined; PlaybackWindow.current?.dispose(); SystemPlayback.current?.dispose(); }
}
