// Shared HTTP error type + retry/backoff policy for every weather request (SPEC §7.4).
// Pure helpers; the per-key backoff state lives in useForecasts.

export class HttpError extends Error {
  readonly status: number;
  /** Server-requested wait from a `Retry-After` header (ms), if any. */
  readonly retryAfterMs: number | null;
  constructor(status: number, message: string, retryAfterMs: number | null = null) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/** `Retry-After` → ms. Accepts delta-seconds or an HTTP-date; null when absent/invalid. Capped at 1 h. */
export function parseRetryAfter(header: string | null | undefined, nowMs = Date.now()): number | null {
  if (header == null) return null;
  const v = header.trim();
  if (!v) return null;
  let ms: number;
  if (/^\d+(\.\d+)?$/.test(v)) ms = Number(v) * 1000;
  else {
    const at = Date.parse(v);
    if (!Number.isFinite(at)) return null;
    ms = at - nowMs;
  }
  return Math.min(3_600_000, Math.max(0, Math.round(ms)));
}

export const BACKOFF_BASE_MS = 30_000;
export const BACKOFF_MAX_MS = 15 * 60_000;

/** True for failures worth retrying later automatically (network, 408, 425, 429, 5xx). */
export function isRetryable(err: unknown): boolean {
  if (err instanceof HttpError) return err.status === 408 || err.status === 425 || err.status === 429 || err.status >= 500;
  return true; // network errors / parse errors
}

/**
 * Delay before the next automatic attempt after `failures` consecutive failures (1-based).
 * Exponential 30 s → 1 m → 2 m … capped at 15 min; non-retryable errors (401/403/404 …) wait the
 * max; a `Retry-After` header always wins when longer. Small deterministic jitter is left to callers.
 */
export function backoffDelayMs(err: unknown, failures: number): number {
  const n = Math.max(1, Math.floor(failures));
  let delay = isRetryable(err) ? Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (n - 1)) : BACKOFF_MAX_MS;
  if (err instanceof HttpError && err.status === 429) delay = Math.max(delay, 60_000);
  if (err instanceof HttpError && err.retryAfterMs != null) delay = Math.max(delay, err.retryAfterMs);
  return delay;
}

/** Name check that works for DOMException and plain Error aborts. */
export function isAbortError(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError';
}
