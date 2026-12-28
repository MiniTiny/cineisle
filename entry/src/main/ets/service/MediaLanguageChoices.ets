import i18n from '@ohos.i18n';
import { MEDIA_LANGUAGE_CODES } from '../utils/MediaLanguageOptions';
import { normalizeLanguage } from '../utils/PlaybackPreferences';
import { text } from '../utils/Strings';

class LanguageChoiceLabelRules { static readonly maximumCodeUnits: number = 512; }

export interface MediaLanguageChoice {
  code: string;
  caption: string;
}

function languageCaption(code: string): string {
  try {
    const caption = i18n.System.getDisplayLanguage(normalizeLanguage(code), i18n.System.getAppPreferredLanguage(), true);
    if (typeof caption === 'string' && caption.length <= LanguageChoiceLabelRules.maximumCodeUnits && caption.trim()) {
      return caption.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() + ' · ' + code;
    }
  } catch (e) { /* An unavailable SDK display name keeps the selectable language code. */ }
  return code;
}

// Display names follow the UI language; stable ISO values never depend on translated captions.
export function mediaLanguageChoices(): MediaLanguageChoice[] {
  const first: MediaLanguageChoice[] = [{ code: '', caption: text('playback_language_default') }];
  const custom: MediaLanguageChoice[] = [{ code: '', caption: text('playback_language_custom') }];
  return first.concat(
    MEDIA_LANGUAGE_CODES.map((code: string): MediaLanguageChoice => ({ code: code, caption: languageCaption(code) })),
    custom);
}
