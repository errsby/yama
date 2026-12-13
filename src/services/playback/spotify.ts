/**
 * Spotify: linking (Authorization Code with PKCE, in the browser: no client secret anywhere), tokens,
 * search and the Web Playback SDK, which is loaded from Spotify's CDN only once you play with Spotify.
 *
 * The refresh token is what's kept (sources.ts: your account on the server, or this browser signed
 * out). Access tokens live in memory only. Nothing here logs a token.
 */
import { getPlaybackSources, isLinked, loadPlaybackSources, removeLink, saveLink } from './sources';
import { providerFetch } from './providerFetch';
import { isValidExternalId } from './logic';
import { PlaybackSourceError, type ExternalPlayer, type ExternalPlayerEvents, type ProviderTrack } from './types';

export const SPOTIFY_SCOPES = ['streaming', 'user-read-email', 'user-read-private', 'user-read-playback-state', 'user-modify-playback-state'];
const AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1';
const SDK_URL = 'https://sdk.scdn.co/spotify-player.js';
const PKCE_KEY = 'yama_spotify_pkce';
export const SPOTIFY_ACCOUNT_APPS_URL = 'https://www.spotify.com/account/apps/';

const PREMIUM_REQUIRED = 'Spotify Premium is required to play full tracks here.';
const RELINK = 'Your Spotify link expired. Link Spotify again in Settings › Playback.';

const clientId = () => getPlaybackSources().providers.spotify?.clientId || '';
export const spotifyRedirectUri = () => `${window.location.origin}${getPlaybackSources().providers.spotify?.redirectPath || '/callback/spotify'}`;

// ------------------------------------------------------------------ linking (PKCE)

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function randomString(len: number): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, b => chars[b % chars.length]).join('');
}

/** Sends you to Spotify to allow Yama; Spotify sends you back to /callback/spotify. */
export async function startSpotifyLink(): Promise<void> {
  await loadPlaybackSources();
  const id = clientId();
  if (!id) throw new Error('Spotify is not set up on Yama yet.');
  const verifier = randomString(64);
  const state = randomString(24);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  sessionStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, state, at: Date.now() }));
  const params = new URLSearchParams({
    client_id: id,
    response_type: 'code',
    redirect_uri: spotifyRedirectUri(),
    code_challenge_method: 'S256',
    code_challenge: b64url(digest),
    scope: SPOTIFY_SCOPES.join(' '),
    state,
  });
  window.location.assign(`${AUTHORIZE_URL}?${params}`);
}

/**
 * Spotify sent you back. Takes the code from the address (and clears it, so it's never left in the
 * history) before the app renders; returns null when this isn't Spotify's callback.
 */
export function takeSpotifyCallback(): URLSearchParams | null {
  if (typeof window === 'undefined') return null;
  const path = window.location.pathname.replace(/\/+$/, '');
  if (path !== '/callback/spotify') return null;
  const params = new URLSearchParams(window.location.search);
  window.history.replaceState(null, '', '/');
  return params;
}

/** Trades Spotify's code for tokens and saves the link. The message is for the listener. */
export async function finishSpotifyLink(params: URLSearchParams): Promise<{ ok: boolean; message: string }> {
  let saved: { verifier?: string; state?: string; at?: number } = {};
  try {
    saved = JSON.parse(sessionStorage.getItem(PKCE_KEY) || '{}');
  } catch {}
  sessionStorage.removeItem(PKCE_KEY);
  if (params.get('error')) {
    return { ok: false, message: params.get('error') === 'access_denied' ? 'Spotify was not linked: access was not allowed.' : 'Spotify was not linked. Try again.' };
  }
  const code = params.get('code');
  if (!code || !saved.verifier || !saved.state || saved.state !== params.get('state') || Date.now() - (saved.at || 0) > 15 * 60_000) {
    return { ok: false, message: 'Spotify was not linked: that sign-in had expired or came from somewhere else. Try again.' };
  }
  await loadPlaybackSources();
  if (!clientId()) return { ok: false, message: 'Spotify is not set up on Yama yet.' };
  try {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: spotifyRedirectUri(),
        client_id: clientId(),
        code_verifier: saved.verifier,
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number };
    if (!res.ok || !body.access_token || !body.refresh_token) return { ok: false, message: 'Spotify did not accept that sign-in. Try again.' };
    access = { token: body.access_token, exp: Date.now() + (Number(body.expires_in) || 3600) * 1000 - 60_000 };
    const me = await profile();
    await saveLink('spotify', { token: body.refresh_token, name: me.name, plan: me.plan });
    return {
      ok: true,
      message: me.plan === 'premium' ? `Spotify linked${me.name ? ` as ${me.name}` : ''}.` : `Spotify linked. ${PREMIUM_REQUIRED}`,
    };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Spotify was not linked. Try again.' };
  }
}

async function profile(): Promise<{ name?: string; plan?: string }> {
  try {
    const res = await api('/me');
    const me = (await res.json()) as { display_name?: string; id?: string; product?: string };
    return { name: me.display_name || me.id, plan: me.product };
  } catch {
    return {};
  }
}

/** Unlinks: stops the player, forgets every token. (Spotify has no way to revoke a token from here.) */
export async function unlinkSpotify(): Promise<void> {
  try {
    sdkPlayer?.disconnect();
  } catch {}
  sdkPlayer = null;
  devicePromise = null;
  deviceId = null;
  access = null;
  await removeLink('spotify');
}

// ------------------------------------------------------------------ tokens

let access: { token: string; exp: number } | null = null;
let refreshing: Promise<string> | null = null;

async function refresh(retried = false): Promise<string> {
  const link = getPlaybackSources().links.spotify;
  if (!link?.token) throw new PlaybackSourceError(RELINK);
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: link.token, client_id: clientId() }),
  }).catch(() => null);
  if (!res) throw new PlaybackSourceError('Could not reach Spotify.');
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
  if (!res.ok || !body.access_token) {
    // Another device signed in to your account may have renewed it: read the link again, once
    if (!retried && body.error === 'invalid_grant' && getPlaybackSources().signedIn) {
      await loadPlaybackSources(true);
      if (getPlaybackSources().links.spotify?.token !== link.token) return refresh(true);
    }
    throw new PlaybackSourceError(res.status === 400 ? RELINK : 'Spotify did not answer. Try again in a moment.');
  }
  access = { token: body.access_token, exp: Date.now() + (Number(body.expires_in) || 3600) * 1000 - 60_000 };
  if (body.refresh_token && body.refresh_token !== link.token) {
    await saveLink('spotify', { token: body.refresh_token, name: link.name, plan: link.plan }).catch(() => {});
  }
  return access.token;
}

async function accessToken(force = false): Promise<string> {
  if (!force && access && access.exp > Date.now()) return access.token;
  if (!refreshing) refreshing = refresh().finally(() => (refreshing = null));
  return refreshing;
}

/** A Web API call with your token, renewed once on a 401. */
async function api(path: string, init: RequestInit = {}): Promise<Response> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await accessToken(attempt > 0);
    const res = await providerFetch('spotify', `${API}${path}`, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
    if (res.status !== 401) return res;
  }
  throw new PlaybackSourceError(RELINK);
}

// ------------------------------------------------------------------ search

interface SpotifyTrackItem {
  id: string;
  name: string;
  duration_ms: number;
  artists?: { name: string }[];
  external_ids?: { isrc?: string };
  is_playable?: boolean;
}

async function searchTracks(q: string, limit: number): Promise<ProviderTrack[]> {
  const res = await api(`/search?type=track&market=from_token&limit=${limit}&q=${encodeURIComponent(q)}`);
  if (!res.ok) return [];
  const body = (await res.json().catch(() => ({}))) as { tracks?: { items?: SpotifyTrackItem[] } };
  return (body.tracks?.items || [])
    .filter(i => i && isValidExternalId('spotify', i.id) && i.is_playable !== false)
    .map(i => ({ id: i.id, title: i.name, artist: (i.artists || []).map(a => a.name).join(', '), durationMs: i.duration_ms, isrc: i.external_ids?.isrc }));
}

const clean = (s: string) => s.replace(/["]/g, ' ').replace(/\s+/g, ' ').trim();

// ------------------------------------------------------------------ the Web Playback SDK

interface SdkState {
  paused: boolean;
  position: number;
  duration: number;
  track_window?: { current_track?: { id?: string } };
}
interface SdkPlayer {
  connect(): Promise<boolean>;
  disconnect(): void;
  addListener(event: string, cb: (arg: any) => void): boolean;
  pause(): Promise<void>;
  resume(): Promise<void>;
  seek(ms: number): Promise<void>;
  setVolume(v: number): Promise<void>;
  activateElement?(): Promise<void>;
}
declare global {
  interface Window {
    onSpotifyWebPlaybackSDKReady?: () => void;
    Spotify?: { Player: new (opts: { name: string; getOAuthToken: (cb: (t: string) => void) => void; volume?: number }) => SdkPlayer };
  }
}

let sdkLoading: Promise<void> | null = null;
function loadSdk(): Promise<void> {
  if (window.Spotify) return Promise.resolve();
  if (sdkLoading) return sdkLoading;
  sdkLoading = new Promise<void>((resolve, reject) => {
    window.onSpotifyWebPlaybackSDKReady = () => resolve();
    const s = document.createElement('script');
    s.src = SDK_URL;
    s.async = true;
    s.onerror = () => {
      sdkLoading = null;
      s.remove();
      reject(new PlaybackSourceError('Spotify’s player could not load. Check your connection or content blocker.'));
    };
    document.head.appendChild(s);
  });
  return sdkLoading;
}

let sdkPlayer: SdkPlayer | null = null;
let deviceId: string | null = null;
let devicePromise: Promise<string> | null = null;
let events: ExternalPlayerEvents | null = null;
let loadedId: string | null = null;
let lastState: { paused: boolean; position: number; duration: number; at: number } | null = null;
let ticker: ReturnType<typeof setInterval> | null = null;
let startVolume = 1;

function onState(state: SdkState | null) {
  if (!events) return;
  if (!state) {
    // Playback moved to another Spotify device
    lastState = null;
    events.onPlaying(false);
    return;
  }
  const prev = lastState;
  lastState = { paused: state.paused, position: state.position, duration: state.duration, at: Date.now() };
  events.onPlaying(!state.paused);
  events.onLoading(false);
  events.onTime(state.position / 1000, state.duration / 1000);
  // Finished: Spotify stops at 0 once the one track we sent is over
  if (state.paused && state.position === 0 && prev && !prev.paused && prev.duration > 0 && prev.position + (Date.now() - prev.at) >= prev.duration - 2500) {
    lastState = null;
    events.onEnded();
  }
}

function startTicker() {
  if (ticker) return;
  ticker = setInterval(() => {
    if (!events || !lastState || lastState.paused) return;
    const pos = Math.min(lastState.duration, lastState.position + (Date.now() - lastState.at));
    events.onTime(pos / 1000, lastState.duration / 1000);
  }, 500);
}

function connectDevice(): Promise<string> {
  if (deviceId && sdkPlayer) return Promise.resolve(deviceId);
  if (devicePromise) return devicePromise;
  devicePromise = (async () => {
    await loadSdk();
    const Ctor = window.Spotify?.Player;
    if (!Ctor) throw new PlaybackSourceError('Spotify’s player could not load.');
    const player = new Ctor({
      name: 'Yama',
      volume: startVolume,
      getOAuthToken: cb => {
        accessToken()
          .then(cb)
          .catch(err => events?.onError(err instanceof Error ? err.message : RELINK));
      },
    });
    sdkPlayer = player;
    return new Promise<string>((resolve, reject) => {
      const fail = (msg: string) => {
        devicePromise = null;
        reject(new PlaybackSourceError(msg));
      };
      const timer = setTimeout(() => fail('Spotify’s player did not start. Try again.'), 15_000);
      player.addListener('ready', ({ device_id }: { device_id: string }) => {
        clearTimeout(timer);
        deviceId = device_id;
        resolve(device_id);
      });
      player.addListener('not_ready', () => {
        deviceId = null;
        devicePromise = null;
      });
      player.addListener('initialization_error', () => {
        clearTimeout(timer);
        fail('This browser can’t play Spotify. It needs a desktop browser with protected content (DRM) allowed.');
      });
      player.addListener('authentication_error', () => {
        clearTimeout(timer);
        access = null;
        fail(RELINK);
      });
      player.addListener('account_error', () => {
        clearTimeout(timer);
        fail(PREMIUM_REQUIRED);
      });
      player.addListener('playback_error', () => events?.onError('Spotify could not play this track.'));
      player.addListener('player_state_changed', onState);
      player.connect().then(ok => {
        if (!ok) {
          clearTimeout(timer);
          fail('Spotify’s player could not connect. Try again.');
        }
      });
    });
  })();
  return devicePromise;
}

async function playOnDevice(id: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const device = await connectDevice();
    const res = await api(`/me/player/play?device_id=${encodeURIComponent(device)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uris: [`spotify:track:${id}`] }),
    });
    if (res.ok) return;
    const err = (await res.json().catch(() => null)) as { error?: { reason?: string } } | null;
    if (res.status === 403) throw new PlaybackSourceError(err?.error?.reason === 'PREMIUM_REQUIRED' || !err?.error?.reason ? PREMIUM_REQUIRED : 'Spotify would not play that here.');
    if (res.status === 404) {
      // The new device isn't known to Spotify yet: wait, then try again (reconnecting the second time)
      if (attempt === 1) {
        deviceId = null;
        devicePromise = null;
        try {
          sdkPlayer?.disconnect();
        } catch {}
        sdkPlayer = null;
      }
      await new Promise(r => setTimeout(r, 1000));
      continue;
    }
    throw new PlaybackSourceError('Spotify could not start that track. Try again.');
  }
  throw new PlaybackSourceError('Spotify could not find this player. Close other Spotify apps and try again.');
}

export const spotifyPlayer: ExternalPlayer = {
  id: 'spotify',
  async search({ t, a, isrc }) {
    if (!isLinked('spotify')) return [];
    if (isrc) {
      const byIsrc = await searchTracks(`isrc:${isrc.replace(/[^a-z0-9]/gi, '')}`, 5);
      if (byIsrc.length) return byIsrc;
    }
    if (!t || !a) return [];
    return searchTracks(`track:${clean(t)} artist:${clean(a)}`, 10);
  },
  async load(id, ev, volume) {
    const plan = getPlaybackSources().links.spotify?.plan;
    if (plan && plan !== 'premium') throw new PlaybackSourceError(PREMIUM_REQUIRED);
    events = ev;
    loadedId = id;
    lastState = null;
    startVolume = volume;
    ev.onLoading(true);
    await playOnDevice(id);
    if (loadedId !== id) return { previewOnly: false };
    void sdkPlayer?.setVolume(volume);
    startTicker();
    return { previewOnly: false };
  },
  play() {
    void sdkPlayer?.resume();
  },
  pause() {
    void sdkPlayer?.pause();
  },
  seek(seconds) {
    void sdkPlayer?.seek(Math.max(0, Math.round(seconds * 1000)));
    if (lastState) lastState = { ...lastState, position: seconds * 1000, at: Date.now() };
  },
  setVolume(v) {
    startVolume = v;
    void sdkPlayer?.setVolume(Math.max(0, Math.min(1, v)));
  },
  stop() {
    events = null;
    loadedId = null;
    lastState = null;
    if (ticker) clearInterval(ticker);
    ticker = null;
    void sdkPlayer?.pause().catch(() => {});
  },
  primeForGesture() {
    void sdkPlayer?.activateElement?.().catch(() => {});
  },
};
