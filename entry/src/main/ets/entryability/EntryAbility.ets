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
import { CatalogWork } from '../service/CatalogWork';
import { SystemPlayback } from '../service/SystemPlayback';
import { PlaybackWindow } from '../service/PlaybackWindow';
export default class EntryAbility extends UIAbility {
  // Literal StorageLink subscribers are checked against this publisher contract.
  private static readonly fontScaleStateKey: string = 'cineIsleFontScale';
  private static readonly landscapeStateKey: string = 'cineIsleLandscape';
  private static readonly downloadedIdsStateKey: string = 'cineIsleDownloadedIds';
  private readonly downloadsChanged: (ids: string[]) => void = (ids: string[]): void => { AppStorage.setOrCreate(EntryAbility.downloadedIdsStateKey, ids); };

  private main: window.Window | undefined = undefined;
  onConfigurationUpdated(configuration: Configuration): void {
    if (!configuration || configuration.fontSizeScale !== undefined) { AppStorage.setOrCreate(EntryAbility.fontScaleStateKey, UiLayout.scale(configuration?.fontSizeScale)); }
    LanguagePreferences.systemChanged();
    if (configuration?.direction !== undefined) { AppStorage.setOrCreate(EntryAbility.landscapeStateKey, configuration.direction === ConfigurationConstant.Direction.DIRECTION_HORIZONTAL); }
  }
  onWindowStageCreate(stage: window.WindowStage): void {
    DownloadedMedia.bind(this.downloadsChanged);
    AppService.refreshDownloadedMedia();
    this.onConfigurationUpdated(this.context.config);
    AppService.closePlayback = async () => {
      const playback = SystemPlayback.current;
      const playbackWindow = PlaybackWindow.current;
      await playback?.dispose();
      // A new player may have acquired the window while the old session was closing.
      if (PlaybackWindow.current === playbackWindow && (!SystemPlayback.current || SystemPlayback.current === playback)) {
        await playbackWindow?.dispose();
      }
      // Failed platform cleanup keeps its owner for retry. Do not commit credentials yet.
      if (SystemPlayback.current || PlaybackWindow.current) { throw new Error('system_playback_cleanup_failed'); }
    };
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
        if (AppLock.locked) { SystemPlayback.current?.pause(); SystemPlayback.current?.stopPiP(); CatalogWork.stop(); }
        if (!AppLock.locked) { PendingSync.wake(); CatalogWork.wake(); }
        AppService.scheduleSeasonDownloads();
        this.main?.setWindowPrivacyMode(AppLock.enabled && AppLock.locked).catch(() => {});
      };
      this.context.getApplicationContext().setColorMode(ConfigurationConstant.ColorMode.COLOR_MODE_DARK);
      main.setWindowBackgroundColor('#13232E');
      await main.setWindowSystemBarProperties({ statusBarColor: '#0D1924', navigationBarColor: '#13232E',
        statusBarContentColor: '#F2F3FA', navigationBarContentColor: '#F2F3FA' });
      await AppearancePreferences.attach(this.context, main);
    } catch (e) { console.warn('CineIsle window theme unavailable'); }
  }
  onNewWant(): void {
    SystemPlayback.current?.requestPlayerReturn();
  }
  onBackground(): void { AppearancePreferences.background(); AppLock.background(); PendingSync.background(); CatalogWork.background(); PlaybackWindow.current?.background(); if (AppLock.enabled) { this.main?.setWindowPrivacyMode(true).catch(() => {}); } SystemPlayback.current?.background(true); }
  onForeground(): void { AppService.refreshDownloadedMedia(); AppearancePreferences.foreground(); LanguagePreferences.systemChanged(); AppLock.foreground(); AppService.scheduleSeasonDownloads(); PendingSync.foreground(); CatalogWork.foreground(); PlaybackWindow.current?.foreground(); this.main?.setWindowPrivacyMode(AppLock.enabled && AppLock.locked).catch(() => {}); SystemPlayback.current?.foreground(true); }
  onDestroy(): void { DownloadedMedia.unbind(this.downloadsChanged); AppearancePreferences.detach(this.main); PendingSync.background(); CatalogWork.background(); AppLock.changed = undefined; PlaybackWindow.current?.dispose(); SystemPlayback.current?.dispose(); }
}
