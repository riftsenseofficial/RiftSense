export type DataErrorCode = 'network' | 'rate_limited' | 'unavailable' | 'unauthorized' | 'not_found' | 'invalid' | 'storage' | 'newer_schema';

/** Every failure of the data layer has a code, so callers never have to read message text. */
export class DataError extends Error {
  readonly code: DataErrorCode;
  readonly retryAfterMs: number | null;
  constructor(code: DataErrorCode, message: string, retryAfterMs: number | null = null) {
    super(message);
    this.name = 'DataError';
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

/** Worth another attempt: the request was fine, the other side was not. */
export const isRetryable = (e: unknown): boolean =>
  e instanceof DataError && (e.code === 'network' || e.code === 'rate_limited' || e.code === 'unavailable');

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 500);
