import http from '@ohos.net.http';
import { NativeHttpTransport } from './NativeHttpTransport';
import { ApiQuery, JellyfinApi } from './generated/JellyfinApi';
import { ImageFormat, ImageType } from './generated/Models';
import { Session } from '../model/Models';
import { queryString } from '../utils/Protocol';
import { PosterImagePolicy, PosterTarget, PosterTransfer, posterByteLimit, rasterImage, validPosterTarget } from '../utils/PosterOptions';

// Generated image routes, header authentication and bounded binary transfer. URLs contain no token.
export class PosterTransport extends NativeHttpTransport {
  private static readonly requestTimeoutMs: number = 10000;
  private static readonly connectTimeoutMs: number = 5000;
  private static readonly readTimeoutMs: number = 8000;
  private owner: Session;
  constructor(session: Session) { super(session); this.owner = session; }
  url(path: string, query: ApiQuery[]): string {
    const encoded = queryString(query); return this.owner.server + path + (encoded ? '?' + encoded : '');
  }
  fetch(target: PosterTarget, allowed: () => boolean): PosterTransfer {
    return this.transfer(() => validPosterTarget(target) && allowed(), true, (): string => {
      const api = new JellyfinApi(this);
      return target.backdrop ? api.getItemImageByIndexUrl({ itemId: target.id, imageType: ImageType.Backdrop, imageIndex: 0,
        maxWidth: target.width, quality: PosterImagePolicy.jpegQuality, format: ImageFormat.Jpg, tag: target.tag || undefined }) :
        api.getItemImageUrl({ itemId: target.id, imageType: ImageType.Primary, maxWidth: target.width, quality: PosterImagePolicy.jpegQuality, format: ImageFormat.Jpg, tag: target.tag || undefined });
    });
  }

  // Avatars are requested only from an anonymous client. Never inherit the playback URL's api_key.
  userImage(userId: string, version: string, allowed: () => boolean): PosterTransfer {
    const address = this.owner.server;
    const current = (): boolean => !this.owner.token && !!this.owner.serverId && this.owner.server === address &&
      typeof userId === 'string' && /^[a-zA-Z0-9-]{1,128}$/.test(userId) && allowed();
    return this.transfer(current, false, (): string => {
      const api = new JellyfinApi(this);
      api.setServerVersion(version);
      return api.getUserImageUrl({ userId: userId, maxWidth: PosterImagePolicy.smallWidthPx,
        maxHeight: PosterImagePolicy.smallWidthPx, quality: PosterImagePolicy.jpegQuality, format: ImageFormat.Jpg });
    });
  }

  private transfer(allowed: () => boolean, authenticated: boolean, makeUrl: () => string): PosterTransfer {
    let cancel: () => void = () => {};
    const result = new Promise<ArrayBuffer>((resolve, reject) => {
      if (!allowed()) { reject(new Error('poster_cancelled')); return; }
      const token = this.owner.token; const user = this.owner.userId; const server = this.owner.serverId;
      const current = (): boolean => allowed() && token === this.owner.token && user === this.owner.userId && server === this.owner.serverId;
      let connection: http.HttpRequest | undefined; let timer = -1; let settled = false;
      const finish = (error?: string, bytes?: ArrayBuffer): void => {
        if (settled) { return; } settled = true; if (timer >= 0) { clearTimeout(timer); }
        try { connection?.destroy(); } catch (e) { /* Already released. */ }
        if (error) { reject(new Error(error)); } else { resolve(bytes!); }
      };
      cancel = () => finish('poster_cancelled');
      try {
        const url = makeUrl();
        const headers: Record<string, string> = { 'Accept': 'image/jpeg,image/png,image/webp' };
        if (authenticated) { headers['Authorization'] = this.authorization(); }
        connection = http.createHttp(); timer = setTimeout(() => finish('poster_unavailable'), PosterTransport.requestTimeoutMs);
        connection.request(url, { method: http.RequestMethod.GET, header: headers,
          expectDataType: http.HttpDataType.ARRAY_BUFFER, usingCache: false, maxLimit: posterByteLimit, connectTimeout: PosterTransport.connectTimeoutMs, readTimeout: PosterTransport.readTimeoutMs }).then((response: http.HttpResponse) => {
          if (settled) { return; }
          if (!current()) { finish('poster_cancelled'); return; }
          if (response.responseCode === 401 || response.responseCode === 403) { finish('poster_denied'); return; }
          if (response.responseCode === 404) { finish('poster_missing'); return; }
          if (response.responseCode !== 200) { finish('poster_unavailable'); return; }
          if (!(response.result instanceof ArrayBuffer) || !response.result.byteLength || response.result.byteLength > posterByteLimit || !rasterImage(response.result)) { finish('poster_invalid'); return; }
          finish(undefined, response.result);
        }).catch(() => finish(current() ? 'poster_unavailable' : 'poster_cancelled'));
      } catch (e) { finish('poster_unavailable'); }
    });
    return { result: result, cancel: () => cancel() };
  }
}
