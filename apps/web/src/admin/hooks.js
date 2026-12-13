import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { UNSAFE_NavigationContext } from 'react-router-dom';

/** The signed-in admin from `/v1/admin/me`: { id, email, name, roles }. */
export const AdminContext = createContext(null);

export function useAdmin() {
  return useContext(AdminContext);
}

/** Mirrors the API: `Admin` passes every check. */
export function hasRole(admin, ...roles) {
  return !!admin && (admin.roles.includes('Admin') || roles.some((r) => admin.roles.includes(r)));
}

/** Runs `load()` on mount and whenever `deps` change. `reload()` re-runs it; `setData` patches the result. */
export function useAsync(load, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let active = true;
    setState((s) => ({ ...s, error: null, loading: true }));
    load().then(
      (data) => active && setState({ data, error: null, loading: false }),
      (error) => active && setState({ data: null, error, loading: false }),
    );
    return () => {
      active = false;
    };
  }, [...deps, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const setData = useCallback((update) => {
    setState((s) => ({ ...s, data: typeof update === 'function' ? update(s.data) : update }));
  }, []);
  return { ...state, reload, setData };
}

/**
 * Warns before leaving a form with unsaved changes, both on in-app navigation and when closing the tab.
 * Returns `{ state, proceed, reset }` for `UnsavedChangesDialog`.
 *
 * `useBlocker` needs a data router, which would add ~18 kB gzipped to the public bundle, so this guards the
 * `BrowserRouter` navigator's push/replace instead. Browser back/forward is not intercepted.
 */
export function useUnsavedChanges(dirty) {
  const { navigator } = useContext(UNSAFE_NavigationContext);
  const [pending, setPending] = useState(null);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => {
    const { push, replace } = navigator;
    const guard = (method) => (to, ...rest) => {
      const go = () => method.call(navigator, to, ...rest);
      const next = typeof to === 'string' ? new URL(to, window.location.href).pathname : (to.pathname ?? window.location.pathname);
      if (dirtyRef.current && next !== window.location.pathname) setPending(() => go);
      else go();
    };
    navigator.push = guard(push);
    navigator.replace = guard(replace);
    return () => {
      navigator.push = push;
      navigator.replace = replace;
    };
  }, [navigator]);

  useEffect(() => {
    if (!dirty) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  return {
    state: pending ? 'blocked' : 'unblocked',
    proceed: () => {
      setPending(null);
      pending?.();
    },
    reset: () => setPending(null),
  };
}

export function formatDateTime(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}
