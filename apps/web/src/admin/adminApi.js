import { getAdminToken } from './auth';

const BASE = import.meta.env.VITE_API_BASE_URL ?? '';

/**
 * Calls `/v1/admin{path}` with the signed-in user's bearer token (no cookies).
 * `body` is sent as JSON, `form` as multipart. `raw: true` returns the Response (for downloads).
 * Errors carry `status`, `code`, and `details` from the API's error body.
 */
export async function adminApi(path, { method = 'GET', body, form, raw = false, signal } = {}) {
  const token = await getAdminToken();
  const res = await fetch(`${BASE}/v1/admin${path}`, {
    method,
    credentials: 'omit',
    headers: {
      authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
    signal,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw Object.assign(new Error(err?.error?.message ?? res.statusText), {
      status: res.status,
      code: err?.error?.code,
      details: err?.error?.details,
    });
  }
  if (raw) return res;
  return res.status === 204 ? null : res.json();
}

/** Saves a response body (e.g. a CSV export) as a file. */
export async function download(path, fallbackName) {
  const res = await adminApi(path, { raw: true });
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  URL.revokeObjectURL(url);
}
