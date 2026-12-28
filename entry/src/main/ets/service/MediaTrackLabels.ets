import media from '@ohos.multimedia.media';
import i18n from '@ohos.i18n';
import { normalizeLanguage } from '../utils/PlaybackPreferences';
import { text } from '../utils/Strings';

class MediaTrackLabelRules {
  static readonly maximumFieldCodeUnits: number = 512;
}

function metadataField(value: Object | undefined): string {
  if (typeof value !== 'string' || value.length > MediaTrackLabelRules.maximumFieldCodeUnits) { return ''; }
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
}

function displayLanguage(value: string): string {
  const language = normalizeLanguage(value);
  if (language) {
    try {
      const locale = i18n.System.getAppPreferredLanguage();
      const name = metadataField(i18n.System.getDisplayLanguage(language, locale, true));
      if (name) { return name; }
    } catch (e) { /* A display-name failure preserves the reported language identifier. */ }
  }
  return value;
}

// Metadata affects presentation only. Selection still uses the native index and
// language preferences still use the engine's original language identifier.
export function nativeTrackLabel(info: media.MediaDescription, type: number, index: number, codecName: string = ''): string {
  const title = metadataField(info[media.MediaDescriptionKey.MD_KEY_TRACK_NAME]);
  const language = metadataField(info[media.MediaDescriptionKey.MD_KEY_LANGUAGE]);
  const codec = metadataField(codecName) || metadataField(info[media.MediaDescriptionKey.MD_KEY_CODEC_MIME]);
  const details: string[] = [];
  if (title) { details.push(title); }
  if (language) { details.push(displayLanguage(language)); }
  if (codec) { details.push(codec); }
  const prefix = text(type === media.MediaType.MEDIA_TYPE_AUD ? 'audio_track_number' : 'subtitle_track_number', index + 1);
  return prefix + (details.length ? ' · ' + details.join(' · ') : '');
}
