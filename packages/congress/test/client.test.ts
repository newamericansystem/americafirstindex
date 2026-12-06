import { describe, expect, it, vi } from 'vitest';
import { CongressApiError, CongressClient } from '../src/client.ts';

const KEY = 'secret-key-123';

function stubFetch(responses: Array<Response | Error>) {
  const calls: URL[] = [];
  const fetch = vi.fn(async (input: string | URL | Request) => {
    calls.push(new URL(String(input)));
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    if (next instanceof Error) throw next;
    return next;
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });

describe('CongressClient', () => {
  it('follows pagination and re-attaches the key to `next`', async () => {
    const { fetch, calls } = stubFetch([
      json({
        members: [{ bioguideId: 'A' }, { bioguideId: 'B' }],
        pagination: { next: 'https://api.congress.gov/v3/member?currentMember=true&offset=2&limit=250&format=json' },
      }),
      json({ members: [{ bioguideId: 'C' }], pagination: {} }),
    ]);
    const client = new CongressClient({ apiKey: KEY, fetch });
    const ids: string[] = [];
    for await (const m of client.listCurrentMembers()) ids.push(m.bioguideId);

    expect(ids).toEqual(['A', 'B', 'C']);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.pathname).toBe('/v3/member');
    expect(calls[0]!.searchParams.get('currentMember')).toBe('true');
    expect(calls[0]!.searchParams.get('limit')).toBe('250');
    for (const url of calls) {
      expect(url.searchParams.get('api_key')).toBe(KEY);
      expect(url.searchParams.get('format')).toBe('json');
    }
    expect(calls[1]!.searchParams.get('offset')).toBe('2');
  });

  it('refuses to send the key to another host', async () => {
    const { fetch } = stubFetch([json({ members: [], pagination: { next: 'https://evil.example/v3/member' } })]);
    const client = new CongressClient({ apiKey: KEY, fetch });
    await expect(async () => {
      for await (const _ of client.listCurrentMembers());
    }).rejects.toThrow(/unexpected host/);
  });

  it('retries 429 and 5xx, honoring Retry-After', async () => {
    vi.useFakeTimers();
    try {
      const { fetch, calls } = stubFetch([
        new Response('slow down', { status: 429, headers: { 'retry-after': '2' } }),
        new Response('oops', { status: 503 }),
        json({ sponsoredLegislation: [{ number: '1' }] }),
      ]);
      const client = new CongressClient({ apiKey: KEY, fetch });
      const promise = client.getSponsoredLegislation('X000001', { limit: 5 });

      await vi.advanceTimersByTimeAsync(1_999);
      expect(calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(4_000);
      await expect(promise).resolves.toEqual([{ number: '1' }]);
      expect(calls).toHaveLength(3);
      expect(calls[0]!.searchParams.get('limit')).toBe('5');
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up after two retries without leaking the key', async () => {
    const { fetch } = stubFetch([
      new Response('', { status: 500 }),
      new Response('', { status: 500 }),
      new Response('', { status: 500 }),
    ]);
    const client = new CongressClient({ apiKey: KEY, fetch, retryDelaysMs: [1, 1] });
    const err = await client.getSponsoredLegislation('X000001').catch((e) => e);
    expect(err).toBeInstanceOf(CongressApiError);
    expect(err.status).toBe(500);
    expect(err.message).toContain('/v3/member/X000001/sponsored-legislation');
    expect(err.message).not.toContain(KEY);
    expect(err.path).not.toContain(KEY);
  });

  it('fails fast when Retry-After is too long to wait for', async () => {
    const { fetch, calls } = stubFetch([new Response('', { status: 429, headers: { 'retry-after': '56298' } })]);
    const client = new CongressClient({ apiKey: KEY, fetch });
    await expect(client.getMember('X000001')).rejects.toMatchObject({ status: 429 });
    expect(calls).toHaveLength(1);
  });

  it('does not retry other client errors', async () => {
    const { fetch, calls } = stubFetch([new Response('', { status: 403 })]);
    const client = new CongressClient({ apiKey: KEY, fetch, retryDelaysMs: [1, 1] });
    await expect(client.getMember('X000001')).rejects.toMatchObject({ status: 403 });
    expect(calls).toHaveLength(1);
  });

  it('returns null for an unknown member', async () => {
    const { fetch } = stubFetch([new Response('', { status: 404 })]);
    await expect(new CongressClient({ apiKey: KEY, fetch }).getMember('X000001')).resolves.toBeNull();
  });

  it('times out slow requests and reports it without the key', async () => {
    const fetch = vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
        }),
    ) as unknown as typeof globalThis.fetch;
    const client = new CongressClient({ apiKey: KEY, fetch, timeoutMs: 20, retryDelaysMs: [] });
    const err = await client.getMember('X000001').catch((e) => e);
    expect(err).toBeInstanceOf(CongressApiError);
    expect(err.message).toMatch(/timed out/);
    expect(err.message).not.toContain(KEY);
  });

  it('stops retrying when the caller aborts', async () => {
    const { fetch, calls } = stubFetch([new Response('', { status: 503 }), json({})]);
    const client = new CongressClient({ apiKey: KEY, fetch, retryDelaysMs: [10_000] });
    const controller = new AbortController();
    const promise = client.getMember('X000001', { signal: controller.signal });
    setTimeout(() => controller.abort(new Error('caller gave up')), 10);
    await expect(promise).rejects.toThrow('caller gave up');
    expect(calls).toHaveLength(1);
  });
});
