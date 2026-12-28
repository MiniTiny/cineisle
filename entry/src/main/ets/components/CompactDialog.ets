import { AppLock } from '../service/AppLock';
import { UiLayout } from '../utils/UiLayout';
import { UiPalette } from '../utils/UiPalette';
import { ComponentContent } from '@ohos.arkui.node';
import { UIContext } from '@ohos.arkui.UIContext';
import { BrandButton } from './BrandButton';
import { errorText } from '../utils/Strings';

export interface BrandDialogOptions extends AlertDialogParam {
  buttons?: AlertDialogButtonOptions[];
  confirm?: AlertDialogButtonBaseOptions;
  buttonDirection?: DialogButtonDirection;
}
// Each page keeps its own handle so a late dismissal cannot affect a newer prompt.
export interface BrandDialogOwner {
  dismiss?: () => void;
}
export interface CompactDialogData {
  title: ResourceStr;
  message: ResourceStr;
  width: number;
  height: number;
  actions: AlertDialogButtonBaseOptions[];
  choose: (index: number) => void;
  release: () => void;
}
@Component
export struct CompactDialog {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleLocked') locked: boolean = false;
  @Prop data: CompactDialogData;
  aboutToDisappear(): void { this.data.release(); }
  @Builder
  private actions() {
    Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
      ForEach(this.data.actions, (action: AlertDialogButtonBaseOptions, index: number) => {
        Column() {
          BrandButton({ label: action.value, icon: index === 0 && this.data.actions.length > 1 ? $r('app.media.menu_cancel') : $r('app.media.nav_check_active'),
            focus: index === 0, destructive: (typeof action.fontColor === 'string' && action.fontColor === this.palette.danger) || (action.fontColor as Resource)?.id === $r('app.color.brand_danger').id,
            onSelect: () => this.data.choose(index) })
        }.width(UiLayout.wideDialog(this.data.width) && this.data.actions.length > 1 ? '48%' : '100%')
      })
    }.width('100%')
  }
  @Builder
  private body() {
    Column({ space: 12 }) {
      Text(this.data.title).fontSize(16).fontWeight(FontWeight.Bold).fontColor(this.palette.foreground).width('100%')
      Text(this.data.message).fontSize(14).lineHeight(22).fontColor(this.palette.muted).width('100%')
      this.actions()
    }.width('100%')
  }
  build() {
    if (!this.locked) {
      if (this.data.height >= UiLayout.compactDialogHeightVp) {
        Scroll() { this.body() }
          .width(UiLayout.dialogWidth(this.data.width)).constraintSize({ maxHeight: UiLayout.dialogHeight(this.data.height) })
          .padding(16).backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.raised)
          .borderRadius(20).id('CineIsleProtectedDialog')
      } else {
        Column({ space: 12 }) {
          if (UiLayout.wideDialog(this.data.width)) {
            Text(this.data.title).fontSize(16).fontWeight(FontWeight.Bold).fontColor(this.palette.foreground).width('100%')
            Scroll() { Text(this.data.message).fontSize(14).lineHeight(22).fontColor(this.palette.muted).width('100%') }
              .width('100%').layoutWeight(1).align(Alignment.TopStart)
            this.actions()
          } else {
            Scroll() { this.body() }.width('100%').layoutWeight(1).align(Alignment.TopStart)
          }
        }.width(UiLayout.dialogWidth(this.data.width)).height(UiLayout.dialogHeight(this.data.height)).padding(16)
          .backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).borderRadius(20).id('CineIsleCompactDialog')
      }
    }
  }
}
@Builder
function compactDialogBuilder(data: CompactDialogData) { CompactDialog({ data: data }) }

export function showBrandDialog(context: () => UIContext, options: BrandDialogOptions, width: number, height: number,
  owner?: BrandDialogOwner): void {
  // AlertDialog has no close handle. Private and page-bound prompts need one in every layout.
  owner?.dismiss?.();
  if (AppLock.enabled && !AppLock.canPresentPrivateContent()) { options.cancel?.(); return; }
  if (!owner && !AppLock.enabled && height >= UiLayout.compactDialogHeightVp) {
    // Each caller supplies transient options for this presentation. Keep its safe focus and callbacks.
    if (options.backgroundColor !== undefined) {
      if (options.buttons) {
        for (const button of options.buttons) {
          if (button.backgroundColor === undefined) { button.backgroundColor = options.backgroundColor; }
        }
      } else if (options.confirm && options.confirm.backgroundColor === undefined) {
        options.confirm.backgroundColor = options.backgroundColor;
      }
    }
    if (options.buttons) { AlertDialog.show(options as AlertDialogParamWithOptions); }
    else { AlertDialog.show(options as AlertDialogParamWithConfirm); }
    return;
  }
  const ui = context(); const prompt = ui.getPromptAction();
  const actions: AlertDialogButtonBaseOptions[] = options.buttons ?? (options.confirm ? [options.confirm] : []);
  let closing = false; let released = false; let hidden = false;
  let detach: (() => void) | undefined = undefined;
  const release = (): void => {
    if (released) { return; }
    released = true;
    if (!closing) {
      detach?.();
      if (owner && !hidden) { options.cancel?.(); }
    }
    setTimeout(() => content.dispose(), 0);
  };
  const closeHidden = async (): Promise<void> => {
    if (closing || released) { return; }
    closing = true;
    try {
      await prompt.closeCustomDialog(content);
      release();
    } catch (_) {
      // The platform can already be dismissing the view. Its disappearance owns disposal.
      closing = false;
    }
  };
  const data: CompactDialogData = { title: options.title ?? '', message: options.message, width: width, height: height, actions: actions, release: release,
    choose: (index: number) => {
      if (hidden || closing || released || !Number.isInteger(index) || index < 0 || index >= actions.length) { return; }
      closing = true;
      prompt.closeCustomDialog(content).then(() => {
        detach?.();
        release();
        if (!hidden) { actions[index].action(); }
      }).catch((e: Error) => {
        if (released) { detach?.(); }
        if (owner || AppLock.enabled) { closing = false; }
        if (hidden) { closeHidden(); }
        if (!hidden) { prompt.showToast({ message: errorText(e) }); }
      });
    } };
  const content = new ComponentContent(ui, wrapBuilder(compactDialogBuilder), data);
  const opened = prompt.openCustomDialog(content, { alignment: DialogAlignment.Center, autoCancel: true });
  if (owner || AppLock.enabled) {
    const dismiss = (): void => {
      if (hidden) { return; }
      hidden = true;
      detach?.();
      options.cancel?.();
      // Opening and user-initiated closing can both outlive the page.
      opened.then(closeHidden).catch(() => { /* The open failure handler owns disposal. */ });
    };
    const unsubscribe = AppLock.onConceal(dismiss);
    if (owner) { owner.dismiss = dismiss; }
    detach = (): void => {
      unsubscribe();
      if (owner && owner.dismiss === dismiss) { owner.dismiss = undefined; }
    };
  }
  opened.catch((e: Error) => {
    detach?.();
    if (!released) {
      released = true;
      if (owner && !hidden) { options.cancel?.(); }
      content.dispose();
    }
    if (!hidden) { prompt.showToast({ message: errorText(e) }); }
  });
}
