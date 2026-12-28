import { AppLock } from '../service/AppLock';
import { ComponentContent } from '@ohos.arkui.node';
import { UIContext } from '@ohos.arkui.UIContext';
import { UiLayout } from '../utils/UiLayout';
import { UiPalette } from '../utils/UiPalette';
import { errorText } from '../utils/Strings';
import { BrandButton } from './BrandButton';

export interface DownloadVersionChoice { id: string; label: string; ordinal: string }
export interface DownloadVersionDialogOptions {
  playbackTitle?: Resource;
  choices: DownloadVersionChoice[];
  notice: Resource;
  onSelect: (id: string) => Promise<void>;
  onCancel: () => void;
}
interface DownloadVersionDialogData {
  playbackTitle?: Resource;
  choices: DownloadVersionChoice[];
  notice: Resource;
  width: number;
  height: number;
  choose: (index: number) => void;
  release: () => void;
}

@Component
export struct DownloadVersionDialog {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @StorageLink('cineIsleLocked') locked: boolean = false;
  @Prop data: DownloadVersionDialogData;
  aboutToDisappear(): void { this.data.release(); }
  build() {
    if (!this.locked) {
      Scroll() {
        Column({ space: 12 }) {
          Text(this.data.playbackTitle ?? $r('app.string.download_choose_version')).fontSize(16).fontWeight(FontWeight.Bold)
            .fontColor(this.palette.foreground).width('100%')
          Text(this.data.notice).fontSize(14).fontColor(this.palette.foreground).width('100%')
          ForEach(this.data.choices, (choice: DownloadVersionChoice, index: number) => {
            Button() {
              Row({ space: 12 }) {
                Image(this.data.playbackTitle ? $r('app.media.detail_play') : $r('app.media.detail_download')).width(20).height(20).flexShrink(0)
                  .colorFilter(this.palette.filter(this.palette.accent)).accessibilityLevel('no')
                Column({ space: 4 }) {
                  Text(choice.label).fontSize(14).fontColor(this.palette.foreground).width('100%')
                  Text(choice.ordinal).fontSize(12).fontColor(this.palette.muted).width('100%')
                }.layoutWeight(1).alignItems(HorizontalAlign.Start)
              }.width('100%').padding(12)
            }.width('100%').constraintSize({ minHeight: UiLayout.buttonHeight(this.fontScale) })
              .backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.surface).borderRadius(14)
              .accessibilityText(choice.ordinal + ' · ' + choice.label).onClick(() => this.data.choose(index))
          }, (choice: DownloadVersionChoice) => choice.id)
          BrandButton({ label: $r('app.string.cancel'), icon: $r('app.media.menu_cancel'), focus: true,
            onSelect: () => this.data.choose(-1) })
        }.width('100%').padding(16).alignItems(HorizontalAlign.Start)
      }.width(UiLayout.dialogWidth(this.data.width)).height(UiLayout.dialogHeight(this.data.height))
        .align(Alignment.TopStart).backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.raised)
        .borderRadius(20).id(this.data.playbackTitle ? 'CineIslePlaybackVersionDialog' : 'CineIsleDownloadVersionDialog')
    }
  }
}

@Builder
function downloadVersionDialogBuilder(data: DownloadVersionDialogData) { DownloadVersionDialog({ data: data }) }

export function showDownloadVersionDialog(context: () => UIContext, options: DownloadVersionDialogOptions,
  width: number, height: number): void {
  const onSelect = options.onSelect; const onCancel = options.onCancel;
  if (!options.choices.length || (AppLock.enabled && !AppLock.canPresentPrivateContent())) { onCancel(); return; }
  const choices: DownloadVersionChoice[] = options.choices.map((choice: DownloadVersionChoice) => {
    const snapshot: DownloadVersionChoice = { id: choice.id, label: choice.label, ordinal: choice.ordinal };
    return snapshot;
  });
  const ui = context(); const prompt = ui.getPromptAction();
  let detach: (() => void) | undefined = undefined;
  let closing = false; let released = false; let finished = false;
  const cancel = (): void => { if (!finished) { finished = true; onCancel(); } };
  const release = (): void => {
    if (released) { return; }
    released = true;
    if (!closing) { detach?.(); cancel(); }
    setTimeout(() => content.dispose(), 0);
  };
  const data: DownloadVersionDialogData = { choices: choices, notice: options.notice, playbackTitle: options.playbackTitle,
    width: width, height: height, release: release,
    choose: (index: number) => {
      if (finished || closing || released || !Number.isInteger(index) || index < -1 || index >= choices.length) { return; }
      closing = true;
      prompt.closeCustomDialog(content).then(async () => {
        detach?.();
        release();
        if (index === -1) { cancel(); }
        else if (!finished) { finished = true; await onSelect(choices[index].id); }
      }).catch((e: Error) => {
        if (released) { detach?.(); } else { closing = false; }
        prompt.showToast({ message: errorText(e) });
      });
    } };
  const content = new ComponentContent(ui, wrapBuilder(downloadVersionDialogBuilder), data);
  // A synchronous platform exception must release the same prompt as an asynchronous rejection.
  const open = async (): Promise<void> => {
    await prompt.openCustomDialog(content, { alignment: DialogAlignment.Center, autoCancel: true });
  };
  const opened = open();
  if (AppLock.enabled) {
    detach = AppLock.onConceal(() => {
      cancel();
      opened.then(async () => {
        if (!closing && !released) { await prompt.closeCustomDialog(content); release(); }
      }).catch(() => { /* The locked render also suppresses private content. */ });
    });
  }
  opened.catch((e: Error) => {
    release();
    if (!AppLock.enabled || AppLock.canPresentPrivateContent()) { prompt.showToast({ message: errorText(e) }); }
  });
}
