import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import './styles/global.css';
import EndorsedMap from './pages/EndorsedMap/EndorsedMap';
import NotFound from './pages/NotFound/NotFound';
import { initKioskMode } from './lib/location';

// Code-split so public visitors never download the admin (or MSAL).
const AdminApp = lazy(() => import('./admin/AdminApp'));

initKioskMode();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<EndorsedMap />} />
        <Route path="/admin/*" element={<Suspense fallback={null}><AdminApp /></Suspense>} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>
);
