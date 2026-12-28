import { parseSubtitles, SubtitleCue } from './Playback';
import { parseWebVtt } from './WebVtt';

// ASS documents stay with libass. VTT is a separate grammar, not SubRip HTML.
export function parseTextSubtitle(source: string, format: string = 'srt'): SubtitleCue[] {
  if (format === 'vtt') { return parseWebVtt(source); }
  if (format !== 'srt') { throw new Error('subtitle_failed'); }
  const cues = parseSubtitles(source);
  if (!cues.length) { throw new Error('subtitle_failed'); }
  return cues;
}
