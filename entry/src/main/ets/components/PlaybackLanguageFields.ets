import { UiPalette } from '../utils/UiPalette';
import { UiLayout } from '../utils/UiLayout';
import { PlaybackLanguageInput } from '../utils/PlaybackPreferences';
import { mediaLanguageChoice, mediaLanguageIndex } from '../utils/MediaLanguageOptions';
import { MediaLanguageChoice, mediaLanguageChoices } from '../service/MediaLanguageChoices';
import { text } from '../utils/Strings';

// Shared draft editor. Owning pages validate lifecycle, save, and apply semantics.
@Component
export struct PlaybackLanguageFields {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @Prop audio: string = '';
  @Prop subtitle: string = '';
  @Prop subtitlesOff: boolean = false;
  @Prop available: boolean = true;
  @Prop offerChoices: boolean = false;
  onAudio: (value: string) => void = () => {};
  onSubtitle: (value: string) => void = () => {};
  onOff: (value: boolean) => void = () => {};

  private choose(index: number, audio: boolean): void {
    if (!this.available || (!audio && this.subtitlesOff)) { return; }
    const value = mediaLanguageChoice(index);
    if (value !== undefined) { if (audio) { this.onAudio(value); } else { this.onSubtitle(value); } }
  }

  build() {
    Column({ space: 12 }) {
      Text($r('app.string.preferred_audio_language')).fontColor(this.palette.muted).fontSize(14).width('100%')
      if (this.offerChoices) {
        Select(mediaLanguageChoices().map((choice: MediaLanguageChoice): SelectOption => ({ value: choice.caption })))
          .selected(mediaLanguageIndex(this.audio)).value(mediaLanguageChoices()[mediaLanguageIndex(this.audio)].caption)
          .fontColor(this.palette.foreground).backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.surface)
          .height(UiLayout.buttonHeight(this.fontScale)).width('100%').accessibilityText($r('app.string.preferred_audio_language'))
          .enabled(this.available).onSelect((index: number) => this.choose(index, true))
        if (this.fontScale >= 1.5) {
          Text(mediaLanguageChoices()[mediaLanguageIndex(this.audio)].caption)
            .fontSize(14).fontColor(this.palette.foreground).width('100%')
        }
      }
      TextInput({ text: this.audio, placeholder: text('playback_language_placeholder') })
        .type(InputType.Normal).height(UiLayout.buttonHeight(this.fontScale)).width('100%').maxLength(PlaybackLanguageInput.maximumRawCodeUnits)
        .fontSize(14).fontColor(this.palette.foreground).placeholderColor(this.palette.muted)
        .backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.surface)
        .accessibilityText($r('app.string.preferred_audio_language')).enabled(this.available)
        .onChange((value: string) => { if (this.available) { this.onAudio(value); } })
      Text($r('app.string.preferred_subtitle_language')).fontColor(this.palette.muted).fontSize(14).width('100%')
      if (this.offerChoices) {
        Select(mediaLanguageChoices().map((choice: MediaLanguageChoice): SelectOption => ({ value: choice.caption })))
          .selected(mediaLanguageIndex(this.subtitle)).value(mediaLanguageChoices()[mediaLanguageIndex(this.subtitle)].caption)
          .fontColor(this.palette.foreground).backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.surface)
          .height(UiLayout.buttonHeight(this.fontScale)).width('100%').accessibilityText($r('app.string.preferred_subtitle_language'))
          .enabled(this.available && !this.subtitlesOff).onSelect((index: number) => this.choose(index, false))
        if (this.fontScale >= 1.5) {
          Text(mediaLanguageChoices()[mediaLanguageIndex(this.subtitle)].caption)
            .fontSize(14).fontColor(this.palette.foreground).width('100%')
        }
      }
      TextInput({ text: this.subtitle, placeholder: text('playback_language_placeholder') })
        .type(InputType.Normal).height(UiLayout.buttonHeight(this.fontScale)).width('100%').maxLength(PlaybackLanguageInput.maximumRawCodeUnits)
        .fontSize(14).fontColor(this.palette.foreground).placeholderColor(this.palette.muted)
        .backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.surface)
        .accessibilityText($r('app.string.preferred_subtitle_language')).enabled(this.available && !this.subtitlesOff)
        .onChange((value: string) => { if (this.available && !this.subtitlesOff) { this.onSubtitle(value); } })
      Row({ space: 12 }) {
        Text($r('app.string.preferred_subtitles_off')).fontColor(this.palette.foreground).fontSize(14).layoutWeight(1)
        Toggle({ type: ToggleType.Switch, isOn: this.subtitlesOff }).enabled(this.available)
          .selectedColor(this.palette.action).switchPointColor(this.palette.accent)
          .accessibilityText($r('app.string.preferred_subtitles_off'))
          .onChange((value: boolean) => { if (this.available) { this.onOff(value); } })
      }.width('100%')
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}
