import { JsonReadLimits } from './JsonReadLimits';
import { BusinessError } from '@ohos.base';
import http from '@ohos.net.http';
import { ApiQuery, ApiTransport } from './generated/JellyfinApi';
import { Session } from '../model/Models';
import { queryString } from '../utils/Protocol';
import { text } from '../utils/Strings';
import { PublicSystemInfo } from './generated/Models';
import { verifiedServerVersion } from './ServerIdentity';
import { addresses } from '../utils/Accounts';
import { ProductIdentity } from '../utils/ProductIdentity';
import { NetworkOptions, NetworkPolicy } from '../utils/NetworkOptions';
import { AppFailure, endpointRecoveryFailure } from '../utils/Failures';
import { decodeSubtitleBytes, subtitleByteResponse } from './SubtitleText';
import { HttpRequestBudget } from './HttpRequestBudget';

class HttpFailure extends AppFailure {
  constructor(status: number) { super('http_failed', 'response', text('http_failed', status), [status], status); }
}
// The generated client owns wire routes/types; this adapter owns native HTTP and credentials.
const minimumNativeNetworkErrorCode: number = 2300000;
const exclusiveNativeNetworkErrorCodeLimit: number = 2400000;

export class NativeHttpTransport implements ApiTransport {
  private session: Session;
  private recovery: Promise<string> | undefined = undefined;
  private budget: HttpRequestBudget | undefined;
  private closed: Error | undefined;
  private pending: Set<() => void> = new Set<() => void>();
  private probes: Set<NativeHttpTransport> = new Set<NativeHttpTransport>();
  endpointChanged: ((address: string) => void) | undefined = undefined;
  checkRead?: () => void;
  admitRead: (() => Promise<void>) | undefined = undefined;
  constructor(session: Session, budget?: HttpRequestBudget) { this.session = session; this.budget = budget; }

  // Only the owner of this transport can close its requests and anonymous recovery probes.
  close(reason: Error): void {
    if (this.closed) { return; }
    this.closed = reason;
    this.pending.forEach((cancel: () => void) => cancel());
    this.probes.forEach((probe: NativeHttpTransport) => probe.close(reason));
  }

  private remaining(): number {
    if (this.closed) { throw this.closed; }
    this.checkRead?.();
    if (!this.budget) { return Number.MAX_SAFE_INTEGER; }
    const remaining = this.budget.remainingMs();
    if (!Number.isFinite(remaining) || !Number.isSafeInteger(this.budget.requestCapMs) || this.budget.requestCapMs <= 0) {
      throw new Error('api_parameter_invalid');
    }
    if (remaining < 1) { throw this.budget.exhausted(); }
    return Math.floor(remaining);
  }

  protected authorization(includeToken: boolean = true): string {
    if ([this.session.deviceId, this.session.token].some((value: string) => /["\r\n]/.test(value))) { throw new Error('api_session_invalid'); }
    const base = `MediaBrowser Client="${ProductIdentity.CLIENT_NAME}", Device="HarmonyOS Phone", DeviceId="${this.session.deviceId}", Version="${ProductIdentity.VERSION}"`;
    return includeToken && this.session.token ? `${base}, Token="${this.session.token}"` : base;
  }

  private method(value: string): http.RequestMethod {
    switch (value) {
      case 'GET': return http.RequestMethod.GET;
      case 'POST': return http.RequestMethod.POST;
      case 'DELETE': return http.RequestMethod.DELETE;
      default: throw new Error('api_parameter_invalid');
    }
  }

  // Image/AVPlayer/system download consume URLs. Credentials never enter generated DTOs.
  url(path: string, query: ApiQuery[]): string {
    const encoded = queryString([...query, { key: 'api_key', value: this.session.token }]);
    return `${this.session.server}${path}?${encoded}`;
  }

  async request<T>(path: string, method: string, query: ApiQuery[], body: string): Promise<T> {
    const response = await this.read(path, method, query, body, 'application/json');
    if (!response) { return undefined as T; }
    const value = parseJson(response);
    return value as T;
  }

  // Typed SDK boundaries decode the original response before JavaScript can round its64-bit numbers.
  async requestDecoded<T>(path: string, method: string, query: ApiQuery[], body: string, decode: (source: string) => T): Promise<T> {
    const response = await this.read(path, method, query, body, 'application/json');
    this.remaining(); const value = decode(response); this.remaining(); return value;
  }

  async text(path: string, method: string, query: ApiQuery[], body: string): Promise<string> {
    return this.read(path, method, query, body, 'text/plain');
  }

  // Each caller may cancel its own read and recovery probes. Closing the account still cancels them all.
  async isolatedRead<T>(run: (owned: NativeHttpTransport) => Promise<T>): Promise<T> {
    this.remaining();
    const owned = new NativeHttpTransport(this.session, this.budget);
    owned.admitRead = this.admitRead;
    owned.endpointChanged = (address: string): void => { this.endpointChanged?.(address); };
    const cancel = (): void => owned.close(this.closed!);
    this.pending.add(cancel);
    try { return await run(owned); }
    finally { this.pending.delete(cancel); }
  }

  private async read(path: string, method: string, params: ApiQuery[], body: string, accept: string): Promise<string> {
    this.remaining();
    if (method === 'GET' && NetworkPolicy.cacheRequired()) { throw new AppFailure('network_failed', 'network'); }
    return this.readAttempt(path, method, params, body, accept, [], NetworkPolicy.snapshot());
  }
  private async readAttempt(path: string, method: string, params: ApiQuery[], body: string, accept: string, tried: string[], policy: NetworkOptions): Promise<string> {
    const address = this.session.server;
    try { return await this.at(address, path, method, params, body, accept, policy); }
    catch (e) {
      this.remaining();
      if (!this.session.serverId || (!this.session.token && path !== '/System/Info/Public') || !endpointRecoveryFailure(e as Error)) { throw e as Error; }
      const attempted = [...tried, address]; const candidates = addresses(this.session.addresses ?? [address]).filter((v: string) => !attempted.includes(v)); if (!candidates.length) { throw e as Error; }
      if (!this.recovery) {
        this.recovery = this.recover(address, candidates, policy);
        this.recovery.finally(() => { this.recovery = undefined; }).catch(() => {});
      }
      let replacement: string;
      try { replacement = await this.recovery; } catch (ignored) { this.remaining(); throw e as Error; }
      this.remaining();
      // An unknown write outcome is never replayed automatically.
      if (method !== 'GET') { throw e as Error; }
      if (attempted.includes(replacement)) { throw e as Error; }
      return this.readAttempt(path, method, params, body, accept, attempted, policy);
    }
  }
  private async recover(failed: string, candidates: string[], policy: NetworkOptions): Promise<string> {
    if (this.session.server !== failed) { return this.session.server; }
    for (const candidate of candidates.filter((v: string) => v !== failed)) {
      this.remaining();
      // An address can be removed while an earlier fallback or this identity probe is pending.
      if (!this.session.addresses?.includes(candidate)) { continue; }
      const anonymous = new Session(); anonymous.server = candidate; anonymous.deviceId = this.session.deviceId;
      const probe = new NativeHttpTransport(anonymous, this.budget);
      probe.admitRead = this.admitRead;
      probe.checkRead = this.checkRead;
      this.probes.add(probe);
      try {
        const response = await probe.at(candidate, '/System/Info/Public', 'GET', [], '', 'application/json', policy);
        this.remaining();
        const info = parseJson(response) as PublicSystemInfo;
        if (info?.Id !== this.session.serverId || !this.session.addresses?.includes(candidate)) { continue; }
        verifiedServerVersion(info);
        this.session.server = candidate;
        this.endpointChanged?.(candidate);
        return candidate;
      } catch (e) { this.remaining(); /* No credentials reach an unverified backup address. */ }
      finally { this.probes.delete(probe); }
    }
    throw new Error('server_unavailable');
  }
  private async at(address: string, path: string, method: string, params: ApiQuery[], body: string, accept: string, policy: NetworkOptions): Promise<string> {
    if (this.budget?.admit) { await this.admission(); }
    if (this.admitRead) { await this.admitRead(); }
    const remaining = this.remaining();
    const duration = Math.min(policy.requestMs, this.budget?.requestCapMs ?? policy.requestMs, remaining);
    const budgetLimited = !!this.budget && remaining <= Math.min(policy.requestMs, this.budget.requestCapMs);
    const nativeMethod = this.method(method);
    const authorization = this.authorization(path !== '/System/Info/Public' && path !== '/Users/Public');
    if (body) { parseJson(body); }
    const query = queryString(params);
    const connection = http.createHttp();
    try {
      const options: http.HttpRequestOptions = {
        method: nativeMethod,
        header: { 'Authorization': authorization, 'Content-Type': 'application/json', 'Accept': accept },
        expectDataType: accept === 'text/plain' && subtitleByteResponse(path) ? http.HttpDataType.ARRAY_BUFFER : http.HttpDataType.STRING,
        connectTimeout: this.budget ? Math.min(policy.connectMs, duration) : policy.connectMs,
        readTimeout: this.budget ? Math.min(policy.readMs, duration) : policy.readMs,
        usingCache: false
      };
      // Native HTTP rejects an explicitly empty body on some POST/DELETE requests.
      if (body) { options.extraData = body; }
      const response = await this.timed(connection, `${address}${path}${query ? '?' + query : ''}`, options, duration,
        (): Error => budgetLimited ? this.budget!.exhausted() : new AppFailure('network_failed', 'network'));
      this.remaining();
      if (response.responseCode === 401) { throw new AppFailure('login_expired', 'authorization'); }
      if (response.responseCode === 403) { throw new AppFailure('permission_denied', 'authorization'); }
      if (response.responseCode < 200 || response.responseCode >= 300) { throw new HttpFailure(response.responseCode); }
      if (response.responseCode === 204) { return ''; }
      let content: string;
      if (accept === 'text/plain' && subtitleByteResponse(path)) {
        if (!(response.result instanceof ArrayBuffer)) { throw new Error('api_response_invalid'); }
        content = decodeSubtitleBytes(response.result);
      } else {
        if (typeof response.result !== 'string') { throw new Error('api_response_invalid'); }
        content = response.result;
      }
      if (content.trim().startsWith('<')) { throw new Error('html_response'); }
      return content;
    } catch (e) {
      const code = (e as BusinessError).code;
      if (code !== undefined && code >= minimumNativeNetworkErrorCode && code < exclusiveNativeNetworkErrorCodeLimit) { throw new AppFailure('network_failed', 'network'); }
      throw e as Error;
    } finally { connection.destroy(); }
  }
  private admission(): Promise<void> {
    const admit = this.budget!.admit!;
    const remaining = this.remaining();
    // A delayed owner/Asset read belongs to this transport too. Closing it or
    // exhausting the slice must settle the request without waiting for that read.
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (): boolean => {
        if (settled) { return false; }
        settled = true; clearTimeout(timer); this.pending.delete(cancel); return true;
      };
      const cancel = (): void => { if (finish()) { reject(this.closed!); } };
      const timer = setTimeout(() => { if (finish()) { reject(this.budget!.exhausted()); } }, remaining);
      this.pending.add(cancel);
      Promise.resolve().then(() => {
        this.remaining(); return admit();
      }).then(() => { if (finish()) { resolve(); } })
        .catch((error: Error) => { if (finish()) { reject(error); } });
    });
  }
  private timed(connection: http.HttpRequest, url: string, options: http.HttpRequestOptions, duration: number, timeout: () => Error): Promise<http.HttpResponse> {
    return new Promise<http.HttpResponse>((resolve, reject) => {
      let settled = false;
      const finish = (): boolean => {
        if (settled) { return false; }
        settled = true; clearTimeout(timer); this.pending.delete(cancel); return true;
      };
      const cancel = (): void => { if (finish()) { reject(this.closed!); } };
      const timer = setTimeout(() => { if (finish()) { reject(timeout()); } }, duration);
      this.pending.add(cancel);
      try {
        this.remaining();
        connection.request(url, options).then((response: http.HttpResponse) => {
          if (finish()) { resolve(response); }
        }).catch((error: Error) => { if (finish()) { reject(error); } });
      } catch (e) { if (finish()) { reject(e as Error); } }
    });
  }
}

function parseJson(source: string): Object | null {
  let value: Object | null;
  try { value = JSON.parse(source) as Object | null; } catch (e) { throw new Error('api_response_invalid'); }
  validateNumbers(value, 0);
  return value;
}

export function validateNumbers(value: Object | null, depth: number = 0): void {
  if (depth > JsonReadLimits.maximumDepth) { throw new Error('api_response_invalid'); }
  if (typeof value === 'number') {
    const number = value as number;
    if (!Number.isFinite(number) || (Number.isInteger(number) && !Number.isSafeInteger(number))) { throw new Error('api_numeric_range'); }
  } else if (Array.isArray(value)) {
    (value as Array<Object | null>).forEach((entry: Object | null) => validateNumbers(entry, depth + 1));
  } else if (value !== null && typeof value === 'object') {
    const record = value as Record<string, Object | null>;
    Object.keys(record).forEach((key: string) => validateNumbers(record[key], depth + 1));
  }
}
