// The entry: decide first whether this is a phone browser. Phones get only the "Get the app" page
// (components/PhoneGate.ts, plain DOM, no React); everything else loads the app (bootApp.tsx). Nothing from the
// app runs on phones: no data fetch, no IndexedDB, no service worker. The address is left as it is, so a shared
// link (ymfm.pw/<username>, a share link) keeps its path for a later "Open in the app" deep link.
import { shouldGate } from './services/platformGate';

const gate = shouldGate();
if (gate.phone) {
  void import('./components/PhoneGate').then(m => m.mountPhoneGate(gate.platform));
} else {
  void import('./bootApp');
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
