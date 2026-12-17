import { useEffect, useState } from 'react';
import { api } from './api';

// One /v1/me request per page load, shared by every component that asks (header, pages).
let state = { user: null, loading: true, error: null };
let loadPromise = null;
const listeners = new Set();

function set(next) {
  state = { ...state, ...next };
  for (const l of listeners) l(state);
}

export function loadSession({ force = false } = {}) {
  if (!loadPromise || force) {
    loadPromise = api('/v1/me').then(
      (user) => set({ user, loading: false, error: null }),
      (err) => set({ user: null, loading: false, error: err.status === 401 ? null : err }),
    );
  }
  return loadPromise;
}

/** After sign-in or a profile change: replace the signed-in user without refetching. */
export function setSessionUser(user) {
  loadPromise ??= Promise.resolve();
  set({ user, loading: false, error: null });
}

export async function signOut() {
  try {
    await api('/v1/auth/sign-out', { method: 'POST' });
  } finally {
    setSessionUser(null);
  }
}

/**
 * `{ user, loading, error, signedIn, refresh, signOut, setUser }`. A 401 from /v1/me means signed out.
 * Pass `enabled: false` (e.g. while the `signup` flag is off) to skip the request.
 */
export function useSession({ enabled = true } = {}) {
  const [snapshot, setSnapshot] = useState(state);
  useEffect(() => {
    listeners.add(setSnapshot);
    if (enabled) loadSession();
    setSnapshot(state);
    return () => listeners.delete(setSnapshot);
  }, [enabled]);
  return {
    ...snapshot,
    loading: enabled && snapshot.loading,
    signedIn: !!snapshot.user,
    refresh: () => loadSession({ force: true }),
    signOut,
    setUser: setSessionUser,
  };
}

/** Test helper. */
export function resetSessionForTests() {
  state = { user: null, loading: true, error: null };
  loadPromise = null;
}
