/**
 * The phone gate: the only thing phone browsers get on the website. A full-screen "Get the app" page in the
 * splash's look (the drifting cover wall, the Yama mark, Newsreader / Plus Jakarta Sans), drawn with plain DOM
 * so it needs no React and no app code. Mounted by main.tsx when `shouldGate()` says this is a phone.
 *
 * Hard block, by decision: no "continue to the website" link. A bypass would go in `shouldGate()`
 * (services/platformGate.ts); the iPhone app URL is configured there too (APP_STORE_URL / TESTFLIGHT_URL).
 * The address bar keeps the visited path (a profile or share link): a later "Open in the app" button could
 * deep-link to it via `location.pathname`; none is built yet.
 */
import { iphoneAppUrl } from '../services/platformGate';
import type { PhonePlatform } from '../services/platformGate';
import { YAMA_MARK_SHAPES, YAMA_MARK_VIEWBOX, wallCovers } from './splashWallArt';
import './SplashScreen.css';
import './PhoneGate.css';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** The address to open on a computer: this site and the visited path, so a shared link stays the same link. */
function desktopAddress(): string {
  const path = window.location.pathname.replace(/\/+$/, '');
  return `${window.location.host}${path}`;
}

export function mountPhoneGate(platform: PhonePlatform): void {
  document.title = 'Yama · Get the app';
  document.documentElement.classList.add('gate-root');

  const root = el('div', 'spl spl-gate');

  // The backdrop: the splash's cover wall
  const ambient = el('div', 'spl-ambient');
  ambient.setAttribute('aria-hidden', 'true');
  const wall = el('div', 'spl-wall');
  for (const src of wallCovers()) {
    const img = el('img');
    img.src = src;
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    wall.appendChild(img);
  }
  ambient.appendChild(wall);
  root.appendChild(ambient);

  const page = el('main', 'gate-page');
  const brand = el('div', 'spl-brand');
  brand.innerHTML = `<svg viewBox="${YAMA_MARK_VIEWBOX}" aria-hidden="true">${YAMA_MARK_SHAPES}</svg>`;
  brand.appendChild(document.createTextNode('Yama'));
  page.appendChild(brand);

  const body = el('div', 'gate-body');
  body.appendChild(el('h1', '', 'Yama lives in the app on phones.'));
  body.appendChild(
    el('p', 'gate-lead', 'Your crates, ratings and player, made for a small screen. The website is for computers and tablets.')
  );

  if (platform === 'android') {
    body.appendChild(el('p', 'gate-note', 'The app isn’t on Android yet.'));
  } else {
    const url = iphoneAppUrl();
    if (url) {
      const get = el('a', 'spl-go gate-get', 'Get Yama for iPhone');
      get.href = url;
      get.rel = 'noopener';
      body.appendChild(get);
    } else {
      const soon = el('button', 'spl-go gate-get', 'iPhone app coming soon');
      soon.type = 'button';
      soon.disabled = true;
      body.appendChild(soon);
      body.appendChild(el('p', 'gate-small', 'It’s in beta now. People on the beta list hear first when it’s out.'));
    }
  }

  const desk = el('p', 'gate-desk');
  desk.append('Or open it on your computer: visit ', el('b', '', desktopAddress()), ' on a desktop.');
  body.appendChild(desk);

  page.appendChild(body);
  root.appendChild(page);

  const mount = document.getElementById('root') ?? document.body;
  mount.replaceChildren(root);
}
