// The web app itself. Loaded by main.tsx only when the phone gate lets the visitor in.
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
