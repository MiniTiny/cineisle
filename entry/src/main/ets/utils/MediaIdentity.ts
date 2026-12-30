// Media/person UUID semantics only. Account keys, credentials, paths and journal bytes keep their original identity.
export class MediaIdentity {
  static canonical(value: string): string | undefined {
    if (typeof value !== 'string') { return undefined; }
    let text = value;
    // Fixed SDK1.4.6 accepts compact lowercase UUIDs and Java's dashed forms.
    if (/^[a-z\d]{32}$/.test(text)) { text = text.slice(0, 8) + '-' + text.slice(8, 12) + '-' + text.slice(12, 16) + '-' + text.slice(16, 20) + '-' + text.slice(20); }
    const parts = text.split('-'), widths = [8, 4, 4, 4, 12];
    if (parts.length !== widths.length || parts.some((part: string, index: number) => !/^[\da-fA-F]+$/.test(part) || part.length > widths[index])) { return undefined; }
    return parts.map((part: string, index: number) => part.toLowerCase().padStart(widths[index], '0')).join('-');
  }
  static require(value: string): string {
    const id = MediaIdentity.canonical(value); if (id === undefined) { throw new Error('api_response_invalid'); } return id;
  }
  static key(value: string): string {
    // Compatibility reads keep old opaque IDs and also recognize uppercase compact IDs from older Harmony caches.
    const candidate = /^[a-f\d]{32}$/i.test(value) ? value.toLowerCase() : value;
    return MediaIdentity.canonical(candidate) ?? value;
  }
  static validParent(id: string | undefined, child: string): boolean {
    return typeof id === 'string' && /^[a-zA-Z0-9-]+$/.test(id) && !MediaIdentity.same(id, child);
  }
  static hasEpisodeParents(id: string, seriesId: string | undefined, seasonId: string | undefined): boolean {
    return MediaIdentity.validParent(seriesId, id) && MediaIdentity.validParent(seasonId, id) &&
      !MediaIdentity.same(seriesId, seasonId);
  }
  static same(left: string | undefined, right: string | undefined): boolean {
    return left === right || (left !== undefined && right !== undefined && MediaIdentity.key(left) === MediaIdentity.key(right));
  }
}
