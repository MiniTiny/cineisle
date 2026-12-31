import util from '@ohos.util';
import subtitles, { NativeSubtitleSample } from 'libcineisle_ass.so';
import { prepareSubtitleCues, subripCue, subtitleContentAt } from '../utils/Playback';
import { SubtitleContent } from '../utils/InlineSubtitle';

interface EmbeddedRead {
  fd: number;
  index: number;
  position: number;
  current: () => boolean;
  finished: () => void;
  publish: (start: number, end: number, content: SubtitleContent) => void;
}

// One local demux operation at a time. Pending requests do not own an open descriptor.
export class EmbeddedSubtitleReader {
  private static readonly maxSampleBytes: number = 64 * 1024;
  private pending?: EmbeddedRead;
  private busy: boolean = false;

  read(request: EmbeddedRead): void {
    this.pending = request;
    if (!this.busy) { this.drain(); }
  }

  private async drain(): Promise<void> {
    this.busy = true;
    try {
      while (this.pending) {
        const request = this.pending;
        this.pending = undefined;
        try {
          if (!request.current()) { continue; }
          let sample: NativeSubtitleSample | undefined;
          try {
            sample = await subtitles.readEmbeddedSubtitle(request.fd, request.index, request.position);
          } catch (e) {
            // The ordinary decoder still owns delivery if the optional local read fails.
            continue;
          }
          if (!sample || !request.current()) { continue; }
          const content = this.decode(sample, request.position);
          if (content) { request.publish(sample.startMs, sample.endMs, content); }
        } finally {
          // Empty intervals and failed reads are settled too. A later pause must not retry them.
          request.finished();
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private decode(sample: NativeSubtitleSample, position: number): SubtitleContent | undefined {
    if (!Number.isFinite(sample.startMs) || !Number.isFinite(sample.endMs) || sample.startMs < 0 ||
      sample.startMs > position || sample.endMs <= position || !(sample.bytes instanceof ArrayBuffer) ||
      !sample.bytes.byteLength || sample.bytes.byteLength > EmbeddedSubtitleReader.maxSampleBytes) { return undefined; }
    try {
      const text = new util.TextDecoder('utf-8', { fatal: true }).decodeToString(new Uint8Array(sample.bytes));
      if (text.includes('\u0000')) { return undefined; }
      const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
      const cue = subripCue(lines, sample.startMs, sample.endMs, 0);
      return cue ? subtitleContentAt(prepareSubtitleCues([cue]), position) : undefined;
    } catch (e) {
      // Malformed text and samples over the rendering budget cannot supply a frame.
      return undefined;
    }
  }
}
