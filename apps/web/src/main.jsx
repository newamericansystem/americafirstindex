import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import './styles/global.css';
import EndorsedMap from './pages/EndorsedMap/EndorsedMap';
import NotFound from './pages/NotFound/NotFound';
import { initKioskMode } from './lib/location';
import { captureAttribution } from './lib/attribution';

// Code-split so public visitors never download the admin (or MSAL) or the account pages they don't open.
const AdminApp = lazy(() => import('./admin/AdminApp'));
const Join = lazy(() => import('./pages/accounts/Join'));
const SignIn = lazy(() => import('./pages/accounts/SignIn'));
const AuthVerify = lazy(() => import('./pages/accounts/AuthVerify'));
const Account = lazy(() => import('./pages/accounts/Account'));
const Policy = lazy(() => import('./pages/accounts/Policy'));

initKioskMode();
captureAttribution();

const page = (el) => <Suspense fallback={null}>{el}</Suspense>;

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<EndorsedMap />} />
        <Route path="/join" element={page(<Join />)} />
        <Route path="/sign-in" element={page(<SignIn />)} />
        <Route path="/auth/verify" element={page(<AuthVerify />)} />
        <Route path="/account" element={page(<Account />)} />
        <Route path="/terms" element={page(<Policy name="terms" title="Terms of Service" />)} />
        <Route path="/privacy" element={page(<Policy name="privacy" title="Privacy Policy" />)} />
        <Route path="/admin/*" element={page(<AdminApp />)} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>
);
