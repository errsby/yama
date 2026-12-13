import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { AppDialogHost } from './components/AppDialog';
// Loading it takes Spotify's /callback/spotify code out of the address before the app first renders
import { PlaybackSettingsHost } from './components/PlaybackSettings';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';
import './styles/cohesion.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {/* The splash screen makes this part inert; dialogs stay usable above it */}
    <div id="app" style={{ display: 'contents' }}>
      <ErrorBoundary componentName="Yama Application">
        <App />
      </ErrorBoundary>
    </div>
    <AppDialogHost inIndex />
    <PlaybackSettingsHost />
  </React.StrictMode>
);

// Register PWA Service Worker for app installability
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('ServiceWorker registration error:', err);
    });
  });
}

// Staging (staging branch, built with VITE_STAGING=true): a small pill so nobody mistakes it for the live site.
// It shares the live database, so what you do there is real.
if (import.meta.env.VITE_STAGING === 'true') {
  const pill = document.createElement('a');
  pill.href = 'https://ymfm.pw';
  pill.textContent = 'Staging · trial features · same data as ymfm.pw';
  pill.title = 'Go to the live site';
  pill.style.cssText =
    'position:fixed;left:50%;bottom:10px;transform:translateX(-50%);z-index:2147483000;padding:4px 12px;border-radius:999px;' +
    'background:#f59e0b;color:#1c1407;font:600 11px/1.6 system-ui,sans-serif;letter-spacing:.02em;text-decoration:none;' +
    'box-shadow:0 4px 14px rgba(0,0,0,.35);opacity:.92;pointer-events:auto';
  document.body.appendChild(pill);
  document.title = `[Staging] ${document.title}`;
}
