/**
 * Token bucket for API rate limits: `take()` resolves once a request may be sent. `perMinute` tokens refill
 * continuously, up to `burst`.
 */
export class TokenBucket {
  #tokens;
  #last;
  #queue = Promise.resolve();

  constructor({ perMinute, burst = Math.max(1, Math.floor(perMinute / 6)), now = () => Date.now(), sleep = defaultSleep }) {
    if (!(perMinute > 0)) throw new Error('perMinute must be positive');
    this.perMinute = perMinute;
    this.burst = burst;
    this.now = now;
    this.sleep = sleep;
    this.#tokens = burst;
    this.#last = now();
  }

  /** Waits for a token. Calls are served in order. */
  take() {
    const next = this.#queue.then(async () => {
      for (;;) {
        const t = this.now();
        this.#tokens = Math.min(this.burst, this.#tokens + ((t - this.#last) * this.perMinute) / 60_000);
        this.#last = t;
        if (this.#tokens >= 1) {
          this.#tokens -= 1;
          return;
        }
        await this.sleep(Math.ceil(((1 - this.#tokens) * 60_000) / this.perMinute));
      }
    });
    this.#queue = next.catch(() => {});
    return next;
  }
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class HttpJsonError extends Error {
  constructor(message, status, path) {
    super(message);
    this.name = 'HttpJsonError';
    this.status = status;
    this.path = path;
  }
}

/** Seconds or an HTTP date → milliseconds; null when absent or unreadable. */
export function retryAfterMs(header) {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(at - Date.now(), 0) : null;
}

/**
 * GET JSON through a token bucket, retrying network errors, 5xx and 429 (honoring Retry-After up to
 * `maxRetryAfterMs`). `label` is what errors and logs show instead of the URL, so keys in query strings never leak.
 */
export async function getJson(url, {
  fetch: fetchImpl = globalThis.fetch,
  headers = {},
  bucket,
  label = new URL(url).pathname,
  timeoutMs = 30_000,
  retryDelaysMs = [2_000, 10_000],
  maxRetryAfterMs = 120_000,
  allow404 = false,
  sleep = defaultSleep,
} = {}) {
  for (let attempt = 0; ; attempt++) {
    await bucket?.take();
    let res;
    try {
      res = await fetchImpl(url, { headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      if (attempt < retryDelaysMs.length) {
        await sleep(retryDelaysMs[attempt]);
        continue;
      }
      const reason = err?.name === 'TimeoutError' ? 'timed out' : 'network error';
      throw new HttpJsonError(`${reason} for ${label}`, null, label);
    }
    if (res.ok) return res.json();
    if (allow404 && res.status === 404) {
      await res.body?.cancel();
      return null;
    }
    const wait = res.status === 429 ? retryAfterMs(res.headers.get('retry-after')) ?? retryDelaysMs[attempt] : retryDelaysMs[attempt];
    await res.body?.cancel();
    const retryable = (res.status === 429 || res.status >= 500) && wait !== undefined && wait <= maxRetryAfterMs;
    if (retryable && attempt < retryDelaysMs.length) {
      await sleep(wait);
      continue;
    }
    throw new HttpJsonError(`HTTP ${res.status} for ${label}`, res.status, label);
  }
}
