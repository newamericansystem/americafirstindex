export type CongressClientOptions = {
  apiKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Delay before each retry; its length is the retry count. */
  retryDelaysMs?: readonly number[];
};

export type RequestOptions = { signal?: AbortSignal };

export class CongressApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly path: string,
  ) {
    super(message);
    this.name = 'CongressApiError';
  }
}

const MAX_RETRY_AFTER_MS = 60_000;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function retryAfterMs(res: Response): number | null {
  const header = res.headers.get('retry-after');
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(at - Date.now(), 0) : null;
}

export class CongressClient {
  readonly #apiKey: string;
  readonly #base: URL;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;
  readonly #retryDelaysMs: readonly number[];

  constructor({
    apiKey,
    baseUrl = 'https://api.congress.gov/v3',
    fetch: fetchImpl = globalThis.fetch,
    timeoutMs = 10_000,
    retryDelaysMs = [1_000, 4_000],
  }: CongressClientOptions) {
    if (!apiKey) throw new Error('CongressClient requires an apiKey');
    this.#apiKey = apiKey;
    this.#base = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
    this.#fetch = fetchImpl;
    this.#timeoutMs = timeoutMs;
    this.#retryDelaysMs = retryDelaysMs;
  }

  /** Iterates every current member, following `pagination.next` until exhausted. */
  async *listCurrentMembers(opts: RequestOptions = {}): AsyncGenerator<any> {
    let url: URL | null = this.#url('member', { currentMember: 'true', limit: '250' });
    while (url) {
      const page = await this.#getJson(url, opts);
      for (const member of page?.members ?? []) yield member;
      url = page?.pagination?.next ? this.#withKey(new URL(page.pagination.next)) : null;
    }
  }

  /** Raw `/member/{id}` payload, or null if Congress.gov does not know the ID. */
  async getMember(bioguideId: string, opts: RequestOptions = {}): Promise<any | null> {
    return this.#getJson(this.#url(`member/${encodeURIComponent(bioguideId)}`), opts, { allow404: true });
  }

  /** Raw `sponsoredLegislation` entries, newest first. */
  async getSponsoredLegislation(
    bioguideId: string,
    { limit = 20, signal }: RequestOptions & { limit?: number } = {},
  ): Promise<any[]> {
    const url = this.#url(`member/${encodeURIComponent(bioguideId)}/sponsored-legislation`, {
      limit: String(limit),
    });
    const json = await this.#getJson(url, { signal });
    return json?.sponsoredLegislation ?? [];
  }

  /** Raw `cosponsoredLegislation` entries, newest first. */
  async getCosponsoredLegislation(
    bioguideId: string,
    { limit = 20, signal }: RequestOptions & { limit?: number } = {},
  ): Promise<any[]> {
    const url = this.#url(`member/${encodeURIComponent(bioguideId)}/cosponsored-legislation`, {
      limit: String(limit),
    });
    const json = await this.#getJson(url, { signal });
    return json?.cosponsoredLegislation ?? [];
  }

  /** Raw `/bill/{congress}/{type}/{number}` `bill` object, or null if Congress.gov does not know it. */
  async getBill(congress: number, billType: string, billNumber: string, opts: RequestOptions = {}): Promise<any | null> {
    const path = `bill/${congress}/${encodeURIComponent(billType.toLowerCase())}/${encodeURIComponent(billNumber)}`;
    const json = await this.#getJson(this.#url(path), opts, { allow404: true });
    return json?.bill ?? null;
  }

  #url(path: string, params: Record<string, string> = {}): URL {
    const url = new URL(path, this.#base);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    return this.#withKey(url);
  }

  /** Adds format and key; refuses to send the key anywhere but the configured API host. */
  #withKey(url: URL): URL {
    if (url.origin !== this.#base.origin) throw new Error(`Refusing to call unexpected host ${url.origin}`);
    url.searchParams.set('format', 'json');
    url.searchParams.set('api_key', this.#apiKey);
    return url;
  }

  #redact(url: URL): string {
    const copy = new URL(url);
    copy.searchParams.delete('api_key');
    return `${copy.pathname}${copy.search}`;
  }

  async #getJson(url: URL, { signal }: RequestOptions, { allow404 = false } = {}): Promise<any> {
    const path = this.#redact(url);
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        const timeout = AbortSignal.timeout(this.#timeoutMs);
        res = await this.#fetch(url, {
          headers: { accept: 'application/json' },
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch (err) {
        if (signal?.aborted) throw err;
        const reason = (err as Error)?.name === 'TimeoutError' ? 'timed out' : 'network error';
        if (attempt < this.#retryDelaysMs.length) {
          await sleep(this.#retryDelaysMs[attempt]!, signal);
          continue;
        }
        throw new CongressApiError(`Congress.gov ${reason} for ${path}`, null, path);
      }

      if (res.ok) return res.json();
      if (allow404 && res.status === 404) return null;

      // A Retry-After beyond the cap (api.data.gov sends hours once the hourly quota is spent) is not worth waiting for.
      const delay = retryAfterMs(res) ?? this.#retryDelaysMs[attempt];
      const retryable = (res.status === 429 || res.status >= 500) && delay !== undefined && delay <= MAX_RETRY_AFTER_MS;
      if (retryable && attempt < this.#retryDelaysMs.length) {
        await res.body?.cancel();
        await sleep(delay, signal);
        continue;
      }
      await res.body?.cancel();
      throw new CongressApiError(`Congress.gov returned ${res.status} for ${path}`, res.status, path);
    }
  }
}
