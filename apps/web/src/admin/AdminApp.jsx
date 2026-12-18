import { useEffect, useMemo, useState } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { MsalProvider, useIsAuthenticated, useMsal } from '@azure/msal-react';
import { EventType, InteractionStatus, NavigationClient } from '@azure/msal-browser';
import { msalInstance, signIn, signOut } from './auth';
import { adminApi } from './adminApi';
import { AdminContext, hasRole } from './hooks';
import { ToastProvider } from './components/Toast';
import AdminLayout from './AdminLayout';
import Dashboard from './pages/Dashboard';
import EndorsementsList from './pages/EndorsementsList';
import EndorsementEdit from './pages/EndorsementEdit';
import RatingsList from './pages/RatingsList';
import RatingsImport from './pages/RatingsImport';
import RatingsPeriod from './pages/RatingsPeriod';
import LocalOfficialsList from './pages/LocalOfficialsList';
import LocalOfficialEdit from './pages/LocalOfficialEdit';
import LocalOfficialsImport from './pages/LocalOfficialsImport';
import TrackedBillsList from './pages/TrackedBillsList';
import TrackedBillEdit from './pages/TrackedBillEdit';
import LdaMatches from './pages/LdaMatches';
import ElectionsList from './pages/ElectionsList';
import ElectionEdit from './pages/ElectionEdit';
import ElectionsImport from './pages/ElectionsImport';
import EmailLog from './pages/EmailLog';
import AuditLog from './pages/AuditLog';
import Subscribers from './pages/Subscribers';
import EventQr from './pages/EventQr';
import './admin.css';

/** Lets MSAL return to the page that started sign-in through the router instead of a full reload. */
class RouterNavigationClient extends NavigationClient {
  constructor(navigate) {
    super();
    this.navigate = navigate;
  }

  async navigateInternal(url, options) {
    const { pathname, search, hash } = new URL(url);
    this.navigate(`${pathname}${search}${hash}`, { replace: options.noHistory });
    return false;
  }
}

function Screen({ title, children }) {
  return (
    <div className="adm-screen">
      <div className="adm-screen-card">
        <p className="adm-eyebrow">America First Index</p>
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}

function RequireRole({ admin, roles, children }) {
  return hasRole(admin, ...roles) ? children : <Navigate to="/admin" replace />;
}

function SignedInAdmin() {
  const [state, setState] = useState({ admin: null, error: null });

  useEffect(() => {
    adminApi('/me').then(
      (admin) => setState({ admin, error: null }),
      (error) => setState({ admin: null, error }),
    );
  }, []);

  const { admin, error } = state;
  if (error) {
    return (
      <Screen title="Couldn't load your account">
        <p>{error.message}</p>
        <div className="adm-actions">
          <button type="button" className="adm-btn" onClick={() => window.location.reload()}>Try again</button>
          <button type="button" className="adm-btn" onClick={signOut}>Sign out</button>
        </div>
      </Screen>
    );
  }
  if (!admin) return <Screen title="Loading…" />;
  if (admin.roles.length === 0) {
    return (
      <Screen title="You don't have access">
        <p>
          You&rsquo;re signed in as <strong>{admin.email ?? admin.name ?? admin.id}</strong>, but this account has no admin
          role. Ask an administrator to assign you the Admin, Editor, or Mailer role.
        </p>
        <div className="adm-actions">
          <button type="button" className="adm-btn" onClick={signOut}>Sign out</button>
        </div>
      </Screen>
    );
  }

  const editor = ['Editor'];
  return (
    <AdminContext.Provider value={admin}>
      <ToastProvider>
        <Routes>
          <Route element={<AdminLayout />}>
            <Route index element={<Dashboard />} />
            <Route path="endorsements" element={<RequireRole admin={admin} roles={editor}><EndorsementsList /></RequireRole>} />
            <Route path="endorsements/new" element={<RequireRole admin={admin} roles={editor}><EndorsementEdit /></RequireRole>} />
            <Route path="endorsements/:id" element={<RequireRole admin={admin} roles={editor}><EndorsementEdit /></RequireRole>} />
            <Route path="ratings" element={<RequireRole admin={admin} roles={editor}><RatingsList /></RequireRole>} />
            <Route path="ratings/import" element={<RequireRole admin={admin} roles={editor}><RatingsImport /></RequireRole>} />
            <Route path="ratings/:id" element={<RequireRole admin={admin} roles={editor}><RatingsPeriod /></RequireRole>} />
            <Route path="local-officials" element={<RequireRole admin={admin} roles={editor}><LocalOfficialsList /></RequireRole>} />
            <Route path="local-officials/new" element={<RequireRole admin={admin} roles={editor}><LocalOfficialEdit /></RequireRole>} />
            <Route path="local-officials/import" element={<RequireRole admin={admin} roles={editor}><LocalOfficialsImport /></RequireRole>} />
            <Route path="local-officials/:id" element={<RequireRole admin={admin} roles={editor}><LocalOfficialEdit key="edit" /></RequireRole>} />
            <Route path="tracked-bills" element={<RequireRole admin={admin} roles={editor}><TrackedBillsList /></RequireRole>} />
            <Route path="tracked-bills/:id" element={<RequireRole admin={admin} roles={editor}><TrackedBillEdit /></RequireRole>} />
            <Route path="lobbying" element={<RequireRole admin={admin} roles={editor}><LdaMatches /></RequireRole>} />
            <Route path="elections" element={<RequireRole admin={admin} roles={editor}><ElectionsList /></RequireRole>} />
            <Route path="elections/new" element={<RequireRole admin={admin} roles={editor}><ElectionEdit /></RequireRole>} />
            <Route path="elections/import" element={<RequireRole admin={admin} roles={editor}><ElectionsImport /></RequireRole>} />
            <Route path="elections/:id" element={<RequireRole admin={admin} roles={editor}><ElectionEdit key="edit" /></RequireRole>} />
            <Route path="email" element={<RequireRole admin={admin} roles={['Mailer']}><EmailLog /></RequireRole>} />
            <Route path="audit" element={<RequireRole admin={admin} roles={['Admin']}><AuditLog /></RequireRole>} />
            <Route path="subscribers" element={<RequireRole admin={admin} roles={['Admin']}><Subscribers /></RequireRole>} />
            <Route path="event-qr" element={<EventQr />} />
            <Route path="auth" element={<Navigate to="/admin" replace />} />
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Route>
        </Routes>
      </ToastProvider>
    </AdminContext.Provider>
  );
}

/** Entra refuses tokens to users with no app role because the admin API requires assignment. */
const NOT_ASSIGNED = /AADSTS50105|AADSTS501051/;

function Gate() {
  const { instance, inProgress } = useMsal();
  const isAuthenticated = useIsAuthenticated();
  const [signInError, setSignInError] = useState(null);

  useEffect(() => {
    const id = instance.addEventCallback((event) => {
      if (event.eventType === EventType.LOGIN_FAILURE || event.eventType === EventType.ACQUIRE_TOKEN_FAILURE) {
        setSignInError(event.error);
      }
    });
    return () => id && instance.removeEventCallback(id);
  }, [instance]);

  if (inProgress !== InteractionStatus.None) return <Screen title="Signing in…" />;
  if (!isAuthenticated && signInError && NOT_ASSIGNED.test(`${signInError.errorMessage ?? signInError.message}`)) {
    return (
      <Screen title="You don't have access">
        <p>
          Your Microsoft account signed in, but it has no admin role. Ask an administrator to assign you the Admin,
          Editor, or Mailer role.
        </p>
        <div className="adm-actions">
          <button type="button" className="adm-btn" onClick={() => signIn({ prompt: 'select_account' })}>Use another account</button>
        </div>
      </Screen>
    );
  }
  if (!isAuthenticated) {
    return (
      <Screen title="Admin sign-in">
        <p>Sign in with your organization&rsquo;s Microsoft account to manage the site.</p>
        {signInError && <p className="adm-error">Sign-in failed: {signInError.errorMessage || signInError.message}</p>}
        <div className="adm-actions">
          <button type="button" className="adm-btn adm-btn-primary" onClick={() => signIn()}>Sign in with Microsoft</button>
        </div>
      </Screen>
    );
  }
  return <SignedInAdmin />;
}

export default function AdminApp() {
  const navigate = useNavigate();
  useMemo(() => msalInstance?.setNavigationClient(new RouterNavigationClient(navigate)), [navigate]);

  useEffect(() => {
    const robots = Object.assign(document.createElement('meta'), { name: 'robots', content: 'noindex, nofollow' });
    document.head.appendChild(robots);
    const title = document.title;
    document.title = 'Admin – America First Index';
    return () => {
      robots.remove();
      document.title = title;
    };
  }, []);

  if (!msalInstance) {
    return (
      <Screen title="Admin sign-in isn't configured">
        <p>
          This build has no Entra ID settings. Set <code>VITE_ENTRA_TENANT_ID</code>,{' '}
          <code>VITE_ENTRA_ADMIN_SPA_CLIENT_ID</code>, and <code>VITE_ENTRA_ADMIN_API_SCOPE</code> (see{' '}
          <code>docs/phase-1/LOCAL_DEV.md</code>).
        </p>
      </Screen>
    );
  }

  return (
    <MsalProvider instance={msalInstance}>
      <Gate />
    </MsalProvider>
  );
}
