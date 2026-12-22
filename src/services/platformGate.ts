/**
 * Mobile-web gate: on phone browsers the web app does not open; the visitor gets a "Get the app" page instead
 * (src/components/PhoneGate.tsx, mounted by src/main.tsx before any app code loads). Tablets, desktops and the
 * native shells are never gated. A hard block by decision: there is no "continue to the website" bypass.
 *
 * A bypass, if ever wanted, belongs in `shouldGate()` below (e.g. a `?web=1` flag or a remembered choice in
 * localStorage), so main.tsx stays a single branch.
 *
 * Pure: `detectPhone` only reads the environment it is given, so it can be tested with sample user agents.
 */

/**
 * Where "Get Yama for iPhone" goes. Empty until the app is out: the button then reads "iPhone app coming soon"
 * and is disabled. Set APP_STORE_URL once it is in the App Store; until then TESTFLIGHT_URL (a public TestFlight
 * link) works the same. A build can also set VITE_IPHONE_APP_URL instead of editing this file. There is no
 * public server setting for it today; fetching one would add a round trip before the page can draw.
 */
export const APP_STORE_URL = '';
export const TESTFLIGHT_URL = '';

export function iphoneAppUrl(): string {
  const fromEnv = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_IPHONE_APP_URL;
  return (APP_STORE_URL || TESTFLIGHT_URL || fromEnv || '').trim();
}

export interface PlatformEnv {
  userAgent: string;
  /** navigator.maxTouchPoints: tells iPadOS desktop-mode Safari (a "Macintosh" with touch) from a real Mac */
  maxTouchPoints: number;
  /** (pointer: coarse) */
  coarsePointer: boolean;
  /** (hover: hover) */
  hover: boolean;
  /** The device screen, not the viewport: screen.width/height (CSS px). Its short side does not change on rotation. */
  screenWidth: number;
  screenHeight: number;
  /** Inside the Capacitor shell (window.Capacitor is present) */
  capacitor: boolean;
}

export type PhonePlatform = 'ios' | 'android' | 'other';
export type PhoneVerdict = { phone: false } | { phone: true; platform: PhonePlatform };

/** The short side of a phone screen, at most. Small tablets start around 600 (iPad mini: 744). */
export const PHONE_SHORT_SIDE = 500;

export function detectPhone(env: PlatformEnv): PhoneVerdict {
  const ua = env.userAgent || '';
  // The native shells are the app: never gate them
  if (env.capacitor || /YamaApp/.test(ua)) return { phone: false };
  // iPads, including iPadOS desktop-mode Safari (reports as a Mac, but has touch)
  if (/iPad/.test(ua)) return { phone: false };
  if (/Macintosh/.test(ua) && env.maxTouchPoints > 1) return { phone: false };
  if (/iPhone|iPod/.test(ua)) return { phone: true, platform: 'ios' };
  // Android phones say "Mobile"; Android tablets leave it out
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? { phone: true, platform: 'android' } : { phone: false };
  // Anything else: a touch-only device with a small screen
  const shortSide = Math.min(env.screenWidth, env.screenHeight);
  if (env.coarsePointer && !env.hover && shortSide > 0 && shortSide <= PHONE_SHORT_SIDE) {
    return { phone: true, platform: 'other' };
  }
  return { phone: false };
}

/** Reads this browser's environment. Only called in the browser. */
export function readPlatformEnv(): PlatformEnv {
  const mq = (q: string) => typeof window.matchMedia === 'function' && window.matchMedia(q).matches;
  return {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints || 0,
    coarsePointer: mq('(pointer: coarse)'),
    hover: mq('(hover: hover)'),
    screenWidth: window.screen?.width ?? 0,
    screenHeight: window.screen?.height ?? 0,
    capacitor: 'Capacitor' in window && !!(window as { Capacitor?: unknown }).Capacitor,
  };
}

/** Decided once, at startup: rotating or resizing later never unlocks the app. */
export function shouldGate(): PhoneVerdict {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return { phone: false };
  return detectPhone(readPlatformEnv());
}
