/**
 * Apple Music: MusicKit JS v3 from Apple's CDN, loaded only when Apple Music is set up on Yama and you
 * link it or play with it. The developer token comes from /api/playback/apple/token (the private key
 * stays on the server); you allow Yama with your Apple ID in Apple's own window, and the music user
 * token it gives is kept like Spotify's (sources.ts).
 *
 * With an Apple Music subscription, full tracks play through MusicKit. Without one, 30-second previews
 * play here, labelled as previews.
 */
import { API_BASE, apiFetch } from '../../api';
import { getPlaybackSources, isLinked, removeLink, saveLink } from './sources';
import { providerFetch } from './providerFetch';
import { isValidExternalId } from './logic';
import { PlaybackSourceError, type ExternalPlayer, type ExternalPlayerEvents, type ProviderTrack } from './types';

const MUSICKIT_URL = 'https://js-cdn.music.apple.com/musickit/v3/musickit.js';
const API = 'https://api.music.apple.com/v1';

interface MusicKitInstance {
  isAuthorized: boolean;
  musicUserToken?: string;
  storefrontId?: string;
  volume: number;
  currentPlaybackTime: number;
  currentPlaybackDuration: number;
  authorize(): Promise<string | undefined>;
  unauthorize(): Promise<void>;
  setQueue(opts: { song: string; startPlaying?: boolean }): Promise<unknown>;
  play(): Promise<void>;
  pause(): void;
  stop(): void;
  seekToTime(s: number): Promise<void>;
  addEventListener(name: string, cb: (e: any) => void): void;
}
declare global {
  interface Window {
    MusicKit?: {
      configure(opts: { developerToken: string; app: { name: string; build: string } }): Promise<MusicKitInstance> | MusicKitInstance;
      getInstance(): MusicKitInstance;
      PlaybackStates?: Record<string, number>;
    };
  }
}

// ------------------------------------------------------------------ developer token and MusicKit

let devToken: { token: string; expiresAt: number } | null = null;
async function developerToken(): Promise<string> {
  if (devToken && devToken.expiresAt * 1000 > Date.now() + 5 * 60_000) return devToken.token;
  const res = await apiFetch(`${API_BASE}/playback/apple/token`).catch(() => null);
  if (!res?.ok) throw new PlaybackSourceError('Apple Music is not available right now.');
  const body = (await res.json()) as { token?: string; expiresAt?: number };
  if (!body.token) throw new PlaybackSourceError('Apple Music is not available right now.');
  devToken = { token: body.token, expiresAt: Number(body.expiresAt) || Date.now() / 1000 + 3600 };
  return devToken.token;
}

let kitLoading: Promise<MusicKitInstance> | null = null;
function musicKit(): Promise<MusicKitInstance> {
  if (!getPlaybackSources().providers.apple?.enabled) return Promise.reject(new PlaybackSourceError('Apple Music is not set up on Yama.'));
  if (kitLoading) return kitLoading;
  kitLoading = (async () => {
    const token = await developerToken();
    if (!window.MusicKit) {
      await new Promise<void>((resolve, reject) => {
        document.addEventListener('musickitloaded', () => resolve(), { once: true });
        const s = document.createElement('script');
        s.src = MUSICKIT_URL;
        s.async = true;
        s.setAttribute('data-web-components', '');
        s.onerror = () => {
          s.remove();
          reject(new PlaybackSourceError('Apple Music could not load. Check your connection or content blocker.'));
        };
        document.head.appendChild(s);
      });
    }
    const kit = window.MusicKit;
    if (!kit) throw new PlaybackSourceError('Apple Music could not load.');
    const music = await kit.configure({ developerToken: token, app: { name: 'Yama', build: '1.0' } });
    // Linked on another device (or before a reload): hand MusicKit the token you allowed
    const saved = getPlaybackSources().links.apple?.token;
    if (saved && !music.isAuthorized) {
      try {
        music.musicUserToken = saved;
      } catch {}
    }
    wireEvents(music);
    return music;
  })().catch(err => {
    kitLoading = null;
    throw err;
  });
  return kitLoading;
}

/** Opens Apple's sign-in to allow Yama, and saves the token it gives. */
export async function linkApple(): Promise<{ ok: boolean; message: string }> {
  try {
    const music = await musicKit();
    const token = await music.authorize();
    if (!token) return { ok: false, message: 'Apple Music was not linked.' };
    await saveLink('apple', { token });
    return { ok: true, message: 'Apple Music linked. Without a subscription you’ll hear 30-second previews.' };
  } catch (err) {
    return { ok: false, message: err instanceof Error && err.message ? err.message : 'Apple Music was not linked. Try again.' };
  }
}

/** Signs MusicKit out (revoking its token) and forgets the link everywhere. */
export async function unlinkApple(): Promise<void> {
  stopAll();
  if (kitLoading) {
    try {
      const music = await kitLoading;
      await music.unauthorize();
    } catch {}
  }
  await removeLink('apple');
}

/** Whether MusicKit on this device holds your sign-in (it may need allowing again on a new device). */
export async function appleAuthorizedHere(): Promise<boolean> {
  try {
    return (await musicKit()).isAuthorized;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ search (Apple Music API, your token)

interface AppleSong {
  id: string;
  attributes?: { name?: string; artistName?: string; durationInMillis?: number; isrc?: string; previews?: { url?: string }[] };
}

async function catalog(path: string): Promise<Response> {
  const token = await developerToken();
  const user = getPlaybackSources().links.apple?.token;
  return providerFetch('apple', `${API}${path}`, {
    headers: { Authorization: `Bearer ${token}`, ...(user ? { 'Music-User-Token': user } : {}) },
  });
}

let storefront = '';
async function storefrontId(): Promise<string> {
  if (storefront) return storefront;
  try {
    const res = await catalog('/me/storefront');
    const body = res.ok ? ((await res.json()) as { data?: { id?: string }[] }) : null;
    storefront = body?.data?.[0]?.id || '';
  } catch {}
  if (!storefront) storefront = (navigator.language.split('-')[1] || 'us').toLowerCase();
  return storefront;
}

const songs = new Map<string, AppleSong>();
const toTrack = (s: AppleSong): ProviderTrack => ({
  id: s.id,
  title: s.attributes?.name || '',
  artist: s.attributes?.artistName || '',
  durationMs: s.attributes?.durationInMillis,
  isrc: s.attributes?.isrc,
  previewUrl: s.attributes?.previews?.[0]?.url,
});

async function song(id: string): Promise<AppleSong | null> {
  const known = songs.get(id);
  if (known) return known;
  const res = await catalog(`/catalog/${await storefrontId()}/songs/${encodeURIComponent(id)}`);
  const body = res.ok ? ((await res.json()) as { data?: AppleSong[] }) : null;
  const s = body?.data?.[0] || null;
  if (s) songs.set(id, s);
  return s;
}

// ------------------------------------------------------------------ playing

let events: ExternalPlayerEvents | null = null;
let mode: 'kit' | 'preview' | null = null;
let preview: HTMLAudioElement | null = null;
let wired = false;
let volume = 1;

function wireEvents(music: MusicKitInstance) {
  if (wired) return;
  wired = true;
  const S = window.MusicKit?.PlaybackStates || {};
  music.addEventListener('playbackStateDidChange', (e: { state?: number }) => {
    if (mode !== 'kit' || !events) return;
    const st = e?.state;
    if (st === S.playing) {
      events.onLoading(false);
      events.onPlaying(true);
    } else if (st === S.paused || st === S.stopped) events.onPlaying(false);
    else if (st === S.loading || st === S.waiting || st === S.stalled) events.onLoading(true);
    else if (st === S.ended || st === S.completed) {
      events.onPlaying(false);
      events.onEnded();
    }
  });
  music.addEventListener('playbackTimeDidChange', () => {
    if (mode === 'kit' && events) events.onTime(music.currentPlaybackTime || 0, music.currentPlaybackDuration || 0);
  });
  music.addEventListener('mediaPlaybackError', () => {
    if (mode === 'kit' && events) events.onError('Apple Music could not play this track.');
  });
}

function previewAudio(): HTMLAudioElement {
  if (preview) return preview;
  const a = new Audio();
  a.addEventListener('timeupdate', () => mode === 'preview' && events?.onTime(a.currentTime || 0, a.duration || 30));
  a.addEventListener('play', () => mode === 'preview' && events?.onPlaying(true));
  a.addEventListener('pause', () => mode === 'preview' && events?.onPlaying(false));
  a.addEventListener('waiting', () => mode === 'preview' && events?.onLoading(true));
  a.addEventListener('canplay', () => mode === 'preview' && events?.onLoading(false));
  a.addEventListener('ended', () => mode === 'preview' && events?.onEnded());
  a.addEventListener('error', () => mode === 'preview' && a.src && events?.onError('The Apple Music preview could not play.'));
  preview = a;
  return a;
}

function stopAll() {
  const was = mode;
  mode = null;
  events = null;
  if (preview) {
    preview.pause();
    preview.removeAttribute('src');
  }
  if (was === 'kit' && kitLoading) void kitLoading.then(m => m.stop()).catch(() => {});
}

async function playPreview(id: string): Promise<void> {
  const s = await song(id);
  const url = s ? toTrack(s).previewUrl : undefined;
  if (!url) throw new PlaybackSourceError('No Apple Music preview for this track.');
  const a = previewAudio();
  mode = 'preview';
  a.src = url;
  a.volume = volume;
  await a.play();
}

export const applePlayer: ExternalPlayer = {
  id: 'apple',
  async search({ t, a, isrc }) {
    if (!isLinked('apple')) return [];
    const sf = await storefrontId();
    const found: AppleSong[] = [];
    if (isrc) {
      const res = await catalog(`/catalog/${sf}/songs?filter[isrc]=${encodeURIComponent(isrc.replace(/[^a-z0-9]/gi, '').toUpperCase())}`);
      const body = res.ok ? ((await res.json()) as { data?: AppleSong[] }) : null;
      found.push(...(body?.data || []));
    }
    if (!found.length && t && a) {
      const res = await catalog(`/catalog/${sf}/search?types=songs&limit=10&term=${encodeURIComponent(`${a} ${t}`.slice(0, 200))}`);
      const body = res.ok ? ((await res.json()) as { results?: { songs?: { data?: AppleSong[] } } }) : null;
      found.push(...(body?.results?.songs?.data || []));
    }
    const out: ProviderTrack[] = [];
    for (const s of found) {
      if (!isValidExternalId('apple', s.id)) continue;
      songs.set(s.id, s);
      out.push(toTrack(s));
    }
    return out;
  },
  async load(id, ev, vol) {
    stopAll();
    events = ev;
    volume = vol;
    ev.onLoading(true);
    let music: MusicKitInstance | null = null;
    try {
      music = await musicKit();
    } catch {
      music = null;
    }
    if (events !== ev) return { previewOnly: false };
    if (music?.isAuthorized) {
      try {
        mode = 'kit';
        music.volume = vol;
        await music.setQueue({ song: id, startPlaying: true });
        if (events !== ev) return { previewOnly: false };
        // Without a subscription MusicKit plays a short clip: say so
        const s = songs.get(id);
        const full = (s?.attributes?.durationInMillis || 0) / 1000;
        const dur = music.currentPlaybackDuration || 0;
        return { previewOnly: dur > 0 && full > 40 && dur <= 31 };
      } catch {
        // No subscription, or not allowed here: the preview instead
        if (events !== ev) return { previewOnly: false };
      }
    }
    await playPreview(id);
    return { previewOnly: true };
  },
  play() {
    if (mode === 'preview') void preview?.play().catch(() => {});
    else if (mode === 'kit') void kitLoading?.then(m => m.play()).catch(() => {});
  },
  pause() {
    if (mode === 'preview') preview?.pause();
    else if (mode === 'kit') void kitLoading?.then(m => m.pause()).catch(() => {});
  },
  seek(s) {
    if (mode === 'preview' && preview) preview.currentTime = Math.max(0, s);
    else if (mode === 'kit') void kitLoading?.then(m => m.seekToTime(Math.max(0, s))).catch(() => {});
  },
  setVolume(v) {
    volume = v;
    if (preview) preview.volume = v;
    if (mode === 'kit') void kitLoading?.then(m => (m.volume = v)).catch(() => {});
  },
  stop() {
    stopAll();
  },
};
