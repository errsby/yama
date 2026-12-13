/**
 * Extra playback providers (Spotify, Apple Music) layered on the existing Deezer player.
 *
 * Deezer stays the built-in backbone: its link (ARL), streaming, previews and Recently Played sync are
 * unchanged. Spotify and Apple Music are optional extra sources a listener can link to play full tracks
 * through their own subscription. They are matched by ISRC first and never replace Deezer's own features.
 *
 * The server's credentials for them live in the settings table, set from the curator panel (Control ›
 * Playback), so no .env variables are needed. An environment variable still wins if it is set, and
 * locks that field in the panel:
 *
 *   SPOTIFY_CLIENT_ID                       the Spotify app's client id (public; the PKCE flow needs no secret)
 *   APPLE_MUSIC_TEAM_ID / APPLE_MUSIC_KEY_ID / APPLE_MUSIC_PRIVATE_KEY   the MusicKit key (.p8)
 *
 * Secrets never leave the server: the panel shows only whether a key is set, and the app receives a
 * short-lived signed MusicKit developer token (ES256 JWT), never the key.
 */
import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { getSetting, setSetting } from './db';

export type PlaybackProviderId = 'spotify' | 'apple';

interface SpotifyStored {
  enabled: boolean;
  clientId: string;
}
interface AppleStored {
  enabled: boolean;
  teamId: string;
  keyId: string;
  privateKey: string;
  /** Sites allowed to use the developer token (the JWT's origin claim). Empty: any. */
  origins: string[];
}

const SPOTIFY_KEY = 'playback_spotify';
const APPLE_KEY = 'playback_apple';

/** Where Spotify sends a listener back after linking; register this in the Spotify app's settings. */
export const SPOTIFY_REDIRECT_PATH = '/callback/spotify';
/** How long a MusicKit developer token lasts. Apple allows up to six months; short is safer. */
const APPLE_TOKEN_SECONDS = 12 * 3600;

const envValue = (name: string): string | null => {
  const v = process.env[name];
  return v === undefined || v.trim() === '' ? null : v.trim();
};

function readJson<T>(key: string): Partial<T> {
  try {
    const raw = getSetting(key);
    return raw ? (JSON.parse(raw) as Partial<T>) : {};
  } catch {
    return {};
  }
}

function spotifyStored(): SpotifyStored {
  const s = readJson<SpotifyStored>(SPOTIFY_KEY);
  return { enabled: s.enabled === true, clientId: typeof s.clientId === 'string' ? s.clientId : '' };
}

function appleStored(): AppleStored {
  const s = readJson<AppleStored>(APPLE_KEY);
  return {
    enabled: s.enabled === true,
    teamId: typeof s.teamId === 'string' ? s.teamId : '',
    keyId: typeof s.keyId === 'string' ? s.keyId : '',
    privateKey: typeof s.privateKey === 'string' ? s.privateKey : '',
    origins: Array.isArray(s.origins) ? s.origins.filter((o): o is string => typeof o === 'string') : [],
  };
}

/** The settings in force: environment first, then what the panel saved. */
function spotifyConfig() {
  const s = spotifyStored();
  const envId = envValue('SPOTIFY_CLIENT_ID');
  return { enabled: s.enabled, clientId: envId ?? s.clientId, locked: { clientId: envId !== null } };
}

function appleConfig() {
  const s = appleStored();
  const env = {
    teamId: envValue('APPLE_MUSIC_TEAM_ID'),
    keyId: envValue('APPLE_MUSIC_KEY_ID'),
    // A .p8 pasted into one .env line usually has literal "\n"s
    privateKey: envValue('APPLE_MUSIC_PRIVATE_KEY')?.replace(/\\n/g, '\n') ?? null,
  };
  return {
    enabled: s.enabled,
    teamId: env.teamId ?? s.teamId,
    keyId: env.keyId ?? s.keyId,
    privateKey: env.privateKey ?? s.privateKey,
    origins: s.origins,
    locked: { teamId: env.teamId !== null, keyId: env.keyId !== null, privateKey: env.privateKey !== null },
  };
}

// ------------------------------------------------------------------ checks

export class PlaybackConfigError extends Error {}

const SPOTIFY_ID = /^[0-9a-f]{32}$/i;
const APPLE_ID = /^[A-Z0-9]{10}$/;

/** A MusicKit key must be an EC P-256 private key (the .p8 file Apple gives you). */
export function parseAppleKey(pem: string): KeyObject {
  let key: KeyObject;
  try {
    key = createPrivateKey({ key: pem.trim(), format: 'pem' });
  } catch {
    throw new PlaybackConfigError('That is not a private key. Paste the whole .p8 file, including the BEGIN and END lines.');
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new PlaybackConfigError('A MusicKit key is an EC P-256 key (the .p8 file from Apple). This key is a different kind.');
  }
  return key;
}

function cleanOrigins(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,]+/) : [];
  const out: string[] = [];
  for (const item of list) {
    const v = String(item).trim().replace(/\/+$/, '');
    if (!v) continue;
    if (!/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(v)) throw new PlaybackConfigError(`"${v}" is not a site address like https://ymfm.pw.`);
    if (!out.includes(v)) out.push(v);
  }
  return out.slice(0, 10);
}

/** Whether a provider has what it needs to work (enabled is separate). */
function spotifyReady(c = spotifyConfig()): boolean {
  return SPOTIFY_ID.test(c.clientId);
}
function appleReady(c = appleConfig()): boolean {
  if (!APPLE_ID.test(c.teamId) || !APPLE_ID.test(c.keyId) || !c.privateKey) return false;
  try {
    parseAppleKey(c.privateKey);
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ saving (administrators, from the panel)

export interface PlaybackPatch {
  enabled?: boolean;
  clientId?: string;
  teamId?: string;
  keyId?: string;
  /** A new .p8 to store; an empty string clears the stored one. Leave out to keep it. */
  privateKey?: string;
  origins?: string[] | string;
}

export function savePlaybackProvider(provider: PlaybackProviderId, patch: PlaybackPatch): void {
  if (provider === 'spotify') {
    const s = spotifyStored();
    if (patch.clientId !== undefined) {
      if (spotifyConfig().locked.clientId) throw new PlaybackConfigError('The client id is set by SPOTIFY_CLIENT_ID in the server’s .env file.');
      const id = String(patch.clientId).trim();
      if (id && !SPOTIFY_ID.test(id)) throw new PlaybackConfigError('A Spotify client id is 32 letters and numbers (0–9, a–f), from your app on developer.spotify.com.');
      s.clientId = id;
    }
    if (patch.enabled !== undefined) {
      const current = spotifyConfig();
      const effectiveId = current.locked.clientId ? current.clientId : s.clientId;
      if (patch.enabled && !spotifyReady({ ...current, clientId: effectiveId })) {
        throw new PlaybackConfigError('Add the Spotify client id before turning Spotify on.');
      }
      s.enabled = patch.enabled;
    }
    setSetting(SPOTIFY_KEY, JSON.stringify(s));
    return;
  }
  if (provider === 'apple') {
    const s = appleStored();
    const locked = appleConfig().locked;
    const field = (name: 'teamId' | 'keyId', label: string) => {
      const v = patch[name];
      if (v === undefined) return;
      if (locked[name]) throw new PlaybackConfigError(`The ${label} is set in the server’s .env file.`);
      const id = String(v).trim().toUpperCase();
      if (id && !APPLE_ID.test(id)) throw new PlaybackConfigError(`An Apple ${label} is 10 letters and numbers.`);
      s[name] = id;
    };
    field('teamId', 'Team ID');
    field('keyId', 'Key ID');
    if (patch.privateKey !== undefined) {
      if (locked.privateKey) throw new PlaybackConfigError('The private key is set by APPLE_MUSIC_PRIVATE_KEY in the server’s .env file.');
      const pem = String(patch.privateKey).trim();
      if (pem) parseAppleKey(pem);
      s.privateKey = pem;
    }
    if (patch.origins !== undefined) s.origins = cleanOrigins(patch.origins);
    if (patch.enabled !== undefined) {
      const next = { ...appleConfig(), ...(locked.teamId ? {} : { teamId: s.teamId }), ...(locked.keyId ? {} : { keyId: s.keyId }), ...(locked.privateKey ? {} : { privateKey: s.privateKey }) };
      if (patch.enabled && !appleReady(next)) throw new PlaybackConfigError('Add the Team ID, Key ID and .p8 key before turning Apple Music on.');
      s.enabled = patch.enabled;
    }
    setSetting(APPLE_KEY, JSON.stringify(s));
    developerToken = null;
    return;
  }
  throw new PlaybackConfigError('Unknown provider');
}

// ------------------------------------------------------------------ what the panel sees (no secrets)

export function playbackAdminView() {
  const sp = spotifyConfig();
  const ap = appleConfig();
  return {
    deezer: { builtIn: true, note: 'Built in. Listeners link Deezer in the app; nothing to set here.' },
    spotify: {
      enabled: sp.enabled,
      ready: spotifyReady(sp),
      clientId: sp.clientId,
      redirectPath: SPOTIFY_REDIRECT_PATH,
      locked: sp.locked,
    },
    apple: {
      enabled: ap.enabled,
      ready: appleReady(ap),
      teamId: ap.teamId,
      keyId: ap.keyId,
      privateKeySet: Boolean(ap.privateKey),
      origins: ap.origins,
      locked: ap.locked,
    },
  };
}

// ------------------------------------------------------------------ what the app sees

/** The providers a listener can link, and the public bits each one's SDK needs. */
export function playbackPublicView() {
  const sp = spotifyConfig();
  const ap = appleConfig();
  return {
    providers: [
      { id: 'deezer' as const, enabled: true },
      { id: 'spotify' as const, enabled: sp.enabled && spotifyReady(sp), ...(sp.enabled && spotifyReady(sp) ? { clientId: sp.clientId, redirectPath: SPOTIFY_REDIRECT_PATH } : {}) },
      { id: 'apple' as const, enabled: ap.enabled && appleReady(ap) },
    ],
  };
}

// ------------------------------------------------------------------ MusicKit developer token

let developerToken: { token: string; exp: number } | null = null;

const b64url = (buf: Buffer | string) => Buffer.from(buf).toString('base64url');

/** Signs a MusicKit developer token (ES256 JWT) from the stored key. Exported for tests. */
export function signAppleDeveloperToken(c: { teamId: string; keyId: string; privateKey: string; origins: string[] }, now = Math.floor(Date.now() / 1000)): { token: string; exp: number } {
  const key = parseAppleKey(c.privateKey);
  const exp = now + APPLE_TOKEN_SECONDS;
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: c.keyId, typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ iss: c.teamId, iat: now, exp, ...(c.origins.length ? { origin: c.origins } : {}) }));
  const signature = sign('sha256', Buffer.from(`${header}.${payload}`), { key, dsaEncoding: 'ieee-p1363' });
  return { token: `${header}.${payload}.${b64url(signature)}`, exp };
}

/** The current developer token, made again an hour before it runs out. Null when Apple Music is off. */
export function appleDeveloperToken(): { token: string; expiresAt: number } | null {
  const c = appleConfig();
  if (!c.enabled || !appleReady(c)) return null;
  const now = Math.floor(Date.now() / 1000);
  if (!developerToken || developerToken.exp - now < 3600) developerToken = signAppleDeveloperToken(c, now);
  return { token: developerToken.token, expiresAt: developerToken.exp };
}

/** A real request to Apple with the token, for the panel's "Test" button. */
export async function testApplePlayback(): Promise<{ ok: boolean; message: string }> {
  const c = appleConfig();
  if (!appleReady(c)) return { ok: false, message: 'Add the Team ID, Key ID and .p8 key first.' };
  const { token } = signAppleDeveloperToken(c);
  try {
    const res = await fetch('https://api.music.apple.com/v1/catalog/us/songs?filter[isrc]=USUM71703861', {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) return { ok: true, message: 'Apple accepted the key. MusicKit can sign in listeners.' };
    if (res.status === 401 || res.status === 403) return { ok: false, message: `Apple refused the key (${res.status}). Check the Team ID, Key ID and that the key has MusicKit enabled.` };
    return { ok: false, message: `Apple answered ${res.status}. Try again in a moment.` };
  } catch {
    return { ok: false, message: 'Could not reach Apple from the server.' };
  }
}
