import {
  EventType,
  InteractionRequiredAuthError,
  PublicClientApplication,
} from '@azure/msal-browser';

const TENANT_ID = import.meta.env.VITE_ENTRA_TENANT_ID;
const CLIENT_ID = import.meta.env.VITE_ENTRA_ADMIN_SPA_CLIENT_ID;
const API_SCOPE = import.meta.env.VITE_ENTRA_ADMIN_API_SCOPE;

export const ADMIN_SCOPES = API_SCOPE ? [API_SCOPE] : [];
export const REDIRECT_PATH = '/admin/auth';

/** Null when this build has no Entra settings (e.g. local dev without them); the admin then explains that. */
export const msalInstance =
  TENANT_ID && CLIENT_ID && API_SCOPE
    ? new PublicClientApplication({
        auth: {
          clientId: CLIENT_ID,
          authority: `https://login.microsoftonline.com/${TENANT_ID}`,
          redirectUri: `${window.location.origin}${REDIRECT_PATH}`,
          postLogoutRedirectUri: `${window.location.origin}${REDIRECT_PATH}`,
        },
        cache: { cacheLocation: 'sessionStorage' },
      })
    : null;

msalInstance?.addEventCallback((event) => {
  if (
    (event.eventType === EventType.LOGIN_SUCCESS || event.eventType === EventType.ACQUIRE_TOKEN_SUCCESS) &&
    event.payload?.account
  ) {
    msalInstance.setActiveAccount(event.payload.account);
  }
});

function currentAccount() {
  return msalInstance.getActiveAccount() ?? msalInstance.getAllAccounts()[0] ?? null;
}

export function signIn({ prompt } = {}) {
  return msalInstance.loginRedirect({
    scopes: ADMIN_SCOPES,
    redirectStartPage: window.location.href,
    ...(prompt ? { prompt } : {}),
  });
}

export function signOut() {
  return msalInstance.logoutRedirect({ account: currentAccount() });
}

/**
 * An access token for the admin API. Renews silently; when Entra needs the user again (expired session,
 * new consent), it redirects and the returned promise never settles.
 */
export async function getAdminToken() {
  const account = currentAccount();
  if (!account) {
    await signIn();
    return new Promise(() => {});
  }
  try {
    const result = await msalInstance.acquireTokenSilent({ scopes: ADMIN_SCOPES, account });
    return result.accessToken;
  } catch (err) {
    if (err instanceof InteractionRequiredAuthError) {
      await msalInstance.acquireTokenRedirect({ scopes: ADMIN_SCOPES, account, redirectStartPage: window.location.href });
      return new Promise(() => {});
    }
    throw err;
  }
}
