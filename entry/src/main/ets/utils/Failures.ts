export type FailureCategory = 'network' | 'authorization' | 'storage' | 'response';

// Machine identity is independent of the legacy message retained for existing callers.
export class AppFailure extends Error {
  readonly failureCode: string;
  readonly category: FailureCategory;
  readonly params: Array<string | number>;
  readonly status?: number;
  constructor(code: string, category: FailureCategory, message: string = code, params: Array<string | number> = [], status?: number) {
    super(message);
    this.failureCode = code;
    this.category = category;
    this.params = params;
    this.status = status;
  }
}

interface HttpError extends Error { status?: number }

export function connectionFailure(error: Error): boolean {
  const status = (error as HttpError).status;
  if (status !== undefined) { return status === 408 || (status >= 500 && status <= 599); }
  if (error instanceof AppFailure) { return error.category === 'network'; }
  // Compatibility for platform, native bridge and older plain Error producers.
  const message = error.message;
  if (/\b(401|403)\b/.test(message)) { return false; }
  return /network|timeout|connection|offline|ECONN|ENET|EHOST|fetch failed|\b408\b|\b50[0-9]\b|^http_[0-9]{3}$/.test(message) && !/^http_4/.test(message);
}

export function missingResourceFailure(error: Error): boolean {
  return error instanceof AppFailure && error.category === 'response' && error.failureCode === 'http_failed' &&
    (error.status === 404 || error.status === 410);
}

export function authorizationFailure(error: Error): boolean {
  if (error instanceof AppFailure) { return error.category === 'authorization'; }
  return /\b(401|403)\b|http_(401|403)|login_expired|permission_denied/.test(error.message);
}

// Media reads follow the Android repository. An HTTP 408 response is a client
// error here, while a transport timeout without a response can use the cache.
export function mediaReadConnectionFailure(error: Error): boolean {
  if (authorizationFailure(error) || (error instanceof AppFailure && error.category === 'storage')) { return false; }
  let status = (error as HttpError).status;
  if (status === undefined && !(error instanceof AppFailure)) {
    const legacy = /^http[ _](\d{3})$/i.exec(error.message);
    if (legacy) { status = Number(legacy[1]); }
  }
  if (status !== undefined) { return Number.isInteger(status) && status >= 500 && status <= 599; }
  return connectionFailure(error);
}

// Endpoint recovery is deliberately narrower than the sync/offline policy.
export function endpointRecoveryFailure(error: Error): boolean {
  const code = error instanceof AppFailure ? error.failureCode : error.message;
  return code === 'network_failed' || [408, 502, 503, 504].includes((error as HttpError).status!);
}

export function failureCode(error: Error): string { return error instanceof AppFailure ? error.failureCode : error.message; }

// A read preview can outlive its request. Keep only a known reason or a validated response status.
export class ReadFailure {
  readonly code: string;
  readonly status?: number;

  constructor(error: Error) {
    if (error instanceof AppFailure) {
      if (error.category === 'network') { this.code = 'network_failed'; return; }
      const status = error.status;
      if (error.category === 'response' && error.failureCode === 'http_failed' &&
        status !== undefined && Number.isInteger(status) && status >= 400 && status <= 599) {
        this.code = 'http_failed';
        this.status = status;
        return;
      }
    }
    const code = failureCode(error);
    this.code = code === 'network_failed' || code === 'api_response_invalid' || code === 'api_numeric_range' ||
      code === 'api_parameter_invalid' ? code : '';
  }
}
