// Canonical server-delivery and owned-cache extensions. Never persist codec aliases.
const FORMATS: string[] = ['srt', 'ass', 'vtt'];
export function validSubtitleFormat(value: string): boolean { return FORMATS.includes(value); }
export function subtitleFileFormats(): string[] { return FORMATS.slice(); }
