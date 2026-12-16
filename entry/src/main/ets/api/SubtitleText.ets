import util from '@ohos.util';
import { SubtitleTransferLimits } from '../utils/SubtitleLimits';

// Fixed Media3 detects UTF BOMs for SRT and SSA/ASS; WebVTT remains UTF-8.
export function subtitleByteResponse(path: string): boolean {
  return path.endsWith('/Stream.srt') || path.endsWith('/Stream.ass');
}

export function decodeSubtitleBytes(buffer: ArrayBuffer): string {
  if (buffer.byteLength > SubtitleTransferLimits.maxBytes) { throw new Error('subtitle_failed'); }
  const bytes = new Uint8Array(buffer);
  let encoding = 'utf-8';
  let offset = 0;
  let prefix = '';
  if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
    encoding = 'utf-16le'; offset = 2;
  } else if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
    encoding = 'utf-16be'; offset = 2;
  } else if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
    // Keep the existing UTF-8 document identity; the format parser consumes its BOM.
    offset = 3; prefix = '\uFEFF';
  }
  return prefix + util.TextDecoder.create(encoding, { ignoreBOM: true }).decodeToString(bytes.subarray(offset));
}
