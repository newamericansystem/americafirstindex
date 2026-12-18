import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './styles/fonts.css';
import './styles/global.css';
import HomePage from './pages/Home/HomePage';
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
const Unsubscribe = lazy(() => import('./pages/accounts/Unsubscribe'));

initKioskMode();
captureAttribution();

const page = (el) => <Suspense fallback={null}>{el}</Suspense>;

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/district/:key" element={<HomePage />} />
        <Route path="/my-district" element={<Navigate to="/" replace />} />
        <Route path="/join" element={page(<Join />)} />
        <Route path="/sign-in" element={page(<SignIn />)} />
        <Route path="/auth/verify" element={page(<AuthVerify />)} />
        <Route path="/account" element={page(<Account />)} />
        <Route path="/terms" element={page(<Policy name="terms" title="Terms of Service" />)} />
        <Route path="/privacy" element={page(<Policy name="privacy" title="Privacy Policy" />)} />
        <Route path="/unsubscribe" element={page(<Unsubscribe />)} />
        <Route path="/admin/*" element={page(<AdminApp />)} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>
);
