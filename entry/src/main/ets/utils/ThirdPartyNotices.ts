export interface NoticeRecord { path: string; bytes: number; sha256: string }
interface NoticeCatalogue { schema: number; files: NoticeRecord[] }

// Packaging and reader admission have independent declarations and boundary tests.
export class NoticeLimits {
  static readonly catalogueBytes: number = 262144;
  static readonly fileBytes: number = 2097152;
  static readonly decodedCodeUnits: number = 2097152;
  static readonly totalBytes: number = 33554432;
  static readonly files: number = 512;
  static readonly pathCodeUnits: number = 240;
  static readonly pageCodeUnits: number = 8192;
  static readonly listPageItems: number = 20;
  static readonly filterCodeUnits: number = 120;
}

export function validNoticeRecord(value: NoticeRecord): boolean {
  if (!value || Object.keys(value).length !== 3 || typeof value.path !== 'string' ||
    value.path.length > NoticeLimits.pathCodeUnits || !/^(ass|mpv|srt|webvtt)\/[A-Za-z0-9_./+-]+$/.test(value.path) ||
    value.path.split('/').some((part: string): boolean => part === '' || part === '.' || part === '..') ||
    value.path === 'mpv/sources.json' || value.path.startsWith('mpv/patches/') ||
    ((value.path.startsWith('srt/') || value.path.startsWith('webvtt/')) &&
      value.path !== 'srt/notice.txt' && value.path !== 'webvtt/notice.txt') ||
    !Number.isSafeInteger(value.bytes) || value.bytes <= 0 || value.bytes > NoticeLimits.fileBytes ||
    typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sha256)) { return false; }
  return true;
}

export function decodeNoticeCatalogue(raw: string): NoticeRecord[] {
  const value = JSON.parse(raw) as NoticeCatalogue;
  if (!value || Object.keys(value).length !== 2 || value.schema !== 1 || !Array.isArray(value.files) ||
    value.files.length === 0 || value.files.length > NoticeLimits.files) { throw new Error('third_party_unavailable'); }
  const paths: string[] = [];
  let total: number = 0;
  for (const file of value.files) {
    if (!validNoticeRecord(file) || paths.includes(file.path)) { throw new Error('third_party_unavailable'); }
    paths.push(file.path); total += file.bytes;
    if (total > NoticeLimits.totalBytes) { throw new Error('third_party_unavailable'); }
  }
  return value.files.map((file: NoticeRecord): NoticeRecord => ({ path: file.path, bytes: file.bytes, sha256: file.sha256 }));
}

export function noticePages(value: string): string[] {
  if (!value.trim() || value.length > NoticeLimits.decodedCodeUnits) { throw new Error('third_party_unavailable'); }
  const pages: string[] = [];
  let start: number = 0;
  while (start < value.length) {
    let end = Math.min(start + NoticeLimits.pageCodeUnits, value.length);
    if (end < value.length) {
      const before = value.charCodeAt(end - 1), after = value.charCodeAt(end);
      // Keep surrogate pairs and CRLF together, without dropping or normalizing any text.
      if ((before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) ||
        (before === 13 && after === 10)) { --end; }
    }
    pages.push(value.slice(start, end)); start = end;
  }
  return pages;
}
