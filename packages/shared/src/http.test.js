import { describe, expect, it, vi } from 'vitest';
import { TokenBucket, getJson } from './http.js';

describe('TokenBucket', () => {
  it('lets a burst through and then spaces requests', async () => {
    let t = 0;
    const waits = [];
    const bucket = new TokenBucket({ perMinute: 60, burst: 2, now: () => t, sleep: async (ms) => { waits.push(ms); t += ms; } });
    await bucket.take();
    await bucket.take();
    await bucket.take();
    expect(waits).toEqual([1000]);
  });
});

describe('getJson', () => {
  const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers });

  it('retries a 429 after Retry-After and sends headers', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json(429, {}, { 'retry-after': '3' })).mockResolvedValueOnce(json(200, { ok: 1 }));
    const sleep = vi.fn(async () => {});
    expect(await getJson('https://x.test/a', { fetch, sleep, headers: { authorization: 'Token k' } })).toEqual({ ok: 1 });
    expect(sleep).toHaveBeenCalledWith(3000);
    expect(fetch.mock.calls[0][1].headers.authorization).toBe('Token k');
  });

  it('gives up on long Retry-After and labels errors without the URL', async () => {
    const fetch = vi.fn().mockResolvedValue(json(429, {}, { 'retry-after': '3600' }));
    await expect(getJson('https://x.test/a?api_key=secret', { fetch, label: '/a' })).rejects.toThrow('HTTP 429 for /a');
  });

  it('returns null for an allowed 404', async () => {
    const fetch = vi.fn().mockResolvedValue(json(404, {}));
    expect(await getJson('https://x.test/a', { fetch, allow404: true })).toBeNull();
  });
});
