import type { Track } from '../types';
import {
  API_BASE,
  getDeezerTrackPreviewUrl,
  isBackendAvailable,
  resolveDeezerTrack,
} from '../api';
import { SOURCE_LABELS, type ExternalSourceId, type SourceId } from './playback/logic';
import { playOrder } from './playback/sources';
import { matchTrack } from './playback/matcher';
import { PlaybackSourceError, type ExternalPlayer } from './playback/types';
import { ProviderBusyError } from './playback/providerFetch';

/**
 * Spotify and Apple Music players, loaded only when one of them is first used (and only once Yama
 * offers it and you linked it): their SDKs are not part of the app until then.
 */
/** The player's quiet note for a source that didn't play: a few words (the full reason goes to the error). */
function shortNote(src: ExternalSourceId, message: string): string {
  const label = SOURCE_LABELS[src];
  if (message.startsWith('Not on ')) return message;
  if (/Premium/i.test(message)) return `${label} needs Premium`;
  if (/expired|Link .* again/i.test(message)) return `${label} link expired`;
  if (/browser can.t/i.test(message)) return `${label} needs a desktop browser`;
  if (/busy/i.test(message)) return `${label} is busy`;
  return `${label} unavailable`;
}

const externalPlayers: Record<ExternalSourceId, () => Promise<ExternalPlayer>> = {
  spotify: () => import('./playback/spotify').then(m => m.spotifyPlayer),
  apple: () => import('./playback/apple').then(m => m.applePlayer),
};

export interface PlayerState {
  currentTrack: Track | null;
  deezerTrackId: number | string | null;
  isPlaying: boolean;
  isLoading: boolean;
  isPreviewOnly: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  playlist: Track[];
  error: string | null;
  /** Where the track is playing from. Deezer unless you linked Spotify or Apple Music and put it first. */
  source: SourceId;
  /** A quiet note when a source you prefer didn't have the track ("Not on Spotify"). */
  sourceNote: string | null;
}

export interface PlayOptions {
  /** "Play on …": try this source first. */
  source?: SourceId;
}

type Listener = (state: PlayerState) => void;

class PlayerService {
  private audio: HTMLAudioElement | null = null;
  private listeners: Set<Listener> = new Set();
  private arl: string = '';
  private prewarmTimer: any = null;
  private playRequestSeq = 0;
  /** The Spotify or Apple Music player playing now; null when Deezer is (this.audio). */
  private external: ExternalPlayer | null = null;

  private state: PlayerState = {
    currentTrack: null,
    deezerTrackId: null,
    isPlaying: false,
    isLoading: false,
    isPreviewOnly: false,
    currentTime: 0,
    duration: 0,
    volume: 1,
    isMuted: false,
    playlist: [],
    error: null,
    source: 'deezer',
    sourceNote: null,
  };

  constructor() {
    if (typeof window !== 'undefined') {
      this.audio = new Audio();
      this.setupAudioListeners();
      const savedVol = localStorage.getItem('fmsort_player_volume');
      if (savedVol !== null) {
        const v = parseFloat(savedVol);
        if (!isNaN(v) && v >= 0 && v <= 1) {
          this.state.volume = v;
          if (this.audio) this.audio.volume = v;
        }
      }
    }
  }

  public setArl(arl: string) {
    this.arl = arl;
  }

  private setupAudioListeners() {
    if (!this.audio) return;

    this.audio.addEventListener('play', () => {
      this.state.isPlaying = true;
      this.state.isLoading = false;
      this.notify();
    });

    this.audio.addEventListener('pause', () => {
      this.state.isPlaying = false;
      this.notify();
    });

    this.audio.addEventListener('timeupdate', () => {
      if (!this.audio) return;
      this.state.currentTime = this.audio.currentTime || 0;
      this.state.duration = this.audio.duration || this.state.duration || 0;
      this.notify();
    });

    this.audio.addEventListener('loadedmetadata', () => {
      if (!this.audio) return;
      this.state.duration = this.audio.duration || 0;
      this.notify();
    });

    this.audio.addEventListener('durationchange', () => {
      if (!this.audio) return;
      if (this.audio.duration && !isNaN(this.audio.duration) && isFinite(this.audio.duration)) {
        this.state.duration = this.audio.duration;
        this.notify();
      }
    });

    this.audio.addEventListener('waiting', () => {
      this.state.isLoading = true;
      this.notify();
    });

    this.audio.addEventListener('canplay', () => {
      this.state.isLoading = false;
      this.notify();
    });

    this.audio.addEventListener('ended', () => {
      this.state.isPlaying = false;
      this.notify();
      this.next();
    });

    this.audio.addEventListener('error', (e) => {
      const mediaErr = this.audio?.error;
      const code = mediaErr?.code;
      const msg = mediaErr?.message || '';
      const detailed = code
        ? `Audio error ${code}${msg ? `: ${msg}` : ''}`
        : 'Failed to load audio stream';
      console.warn('[PlayerService audio error]', detailed, 'src:', this.audio?.currentSrc, e);
      this.state.isPlaying = false;
      this.state.isLoading = false;
      this.state.error = detailed;
      this.notify();
    });
  }

  public getState(): PlayerState {
    return { ...this.state };
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    const s = this.getState();
    this.listeners.forEach(fn => {
      try {
        fn(s);
      } catch (err) {
        console.error('[PlayerService listener error]', err);
      }
    });
  }

  public async playTrack(track: Track, playlist?: Track[], userArl?: string, opts: PlayOptions = {}) {
    if (!this.audio) return;

    const reqSeq = ++this.playRequestSeq;

    if (userArl !== undefined) this.arl = userArl;
    if (playlist && playlist.length > 0) {
      this.state.playlist = playlist;
    } else if (this.state.playlist.length === 0) {
      this.state.playlist = [track];
    }

    const order = playOrder(opts.source);
    // Nothing but Deezer (nothing else linked): exactly as before
    if (order.length === 1) {
      this.stopExternal();
      this.state.source = 'deezer';
      this.state.sourceNote = null;
      await this.playOnDeezer(track, reqSeq, false);
      return;
    }

    // Let a linked player start sound later, while this click still counts as one
    this.external?.primeForGesture?.();
    const notes: string[] = [];
    for (let i = 0; i < order.length; i++) {
      const src = order[i]!;
      const last = i === order.length - 1;
      if (src === 'deezer') {
        this.stopExternal();
        this.state.source = 'deezer';
        this.state.sourceNote = notes[0] ?? null;
        const ok = await this.playOnDeezer(track, reqSeq, !last);
        if (ok || reqSeq !== this.playRequestSeq) return;
        notes.push('Not on Deezer');
        continue;
      }
      const result = await this.playOnExternal(src, track, reqSeq, notes[0] ?? null);
      if (result === true || reqSeq !== this.playRequestSeq) return;
      notes.push(shortNote(src, result));
      if (last) {
        this.state.isLoading = false;
        this.state.isPlaying = false;
        this.state.error = result;
        this.state.sourceNote = null;
        this.notify();
      }
    }
  }

  /** Plays on Spotify or Apple Music. True once it plays; otherwise why not, for the note. */
  private async playOnExternal(src: ExternalSourceId, track: Track, reqSeq: number, note: string | null): Promise<true | string> {
    const label = SOURCE_LABELS[src];
    this.audio?.pause();
    this.state.currentTrack = track;
    this.state.isLoading = true;
    this.state.isPlaying = false;
    this.state.error = null;
    this.state.currentTime = 0;
    this.state.duration = track.len || 0;
    this.notify();
    try {
      const player = await externalPlayers[src]();
      if (reqSeq !== this.playRequestSeq) return true;
      const id = await matchTrack(player, track);
      if (reqSeq !== this.playRequestSeq) return true;
      if (!id) return `Not on ${label}`;
      if (this.external && this.external !== player) this.external.stop();
      this.external = player;
      this.state.source = src;
      this.state.sourceNote = note;
      this.state.deezerTrackId = null;
      const live = () => reqSeq === this.playRequestSeq && this.external === player;
      const { previewOnly } = await player.load(
        id,
        {
          onTime: (t, d) => {
            if (!live()) return;
            this.state.currentTime = t;
            if (d > 0) this.state.duration = d;
            this.notify();
          },
          onPlaying: playing => {
            if (!live()) return;
            this.state.isPlaying = playing;
            if (playing) this.state.isLoading = false;
            this.notify();
          },
          onLoading: loading => {
            if (!live()) return;
            this.state.isLoading = loading;
            this.notify();
          },
          onEnded: () => {
            if (!live()) return;
            this.state.isPlaying = false;
            this.notify();
            this.next();
          },
          onError: message => {
            if (!live()) return;
            this.state.isPlaying = false;
            this.state.isLoading = false;
            this.state.error = message;
            this.notify();
          },
        },
        this.state.isMuted ? 0 : this.state.volume
      );
      if (reqSeq !== this.playRequestSeq) return true;
      this.state.isPreviewOnly = previewOnly;
      if (previewOnly && !this.state.duration) this.state.duration = 30;
      this.state.isLoading = false;
      this.state.isPlaying = true;
      this.notify();
      return true;
    } catch (err) {
      if (reqSeq !== this.playRequestSeq) return true;
      if (this.external) {
        this.external.stop();
        this.external = null;
      }
      const message = err instanceof PlaybackSourceError || err instanceof ProviderBusyError ? err.message : `${label} could not play this`;
      // Not logged with any detail that could hold a token
      console.warn(`[player] ${label}: ${message}`);
      return message;
    }
  }

  private stopExternal() {
    if (!this.external) return;
    this.external.stop();
    this.external = null;
  }

  /** Deezer, as it always played. `quiet`: on failure leave the error to the caller (a fallback follows). */
  private async playOnDeezer(track: Track, reqSeq: number, quiet: boolean): Promise<boolean> {
    if (!this.audio) return false;

    const backendReady = await isBackendAvailable();
    if (reqSeq !== this.playRequestSeq) return true;

    const isPreview = !backendReady || !this.arl;

    this.state.currentTrack = track;
    this.state.isLoading = true;
    this.state.isPreviewOnly = isPreview;
    this.state.error = null;
    this.state.currentTime = 0;
    this.state.duration = !isPreview ? (track.len || 0) : 30;
    this.notify();

    try {
      let dzId: string | number | null = null;

      if (track.mb && track.mb.startsWith('deezer-')) {
        dzId = track.mb.replace('deezer-', '');
      } else {
        const resolvedId = await resolveDeezerTrack(
          track.t || '',
          track.a || '',
          track.isrc || '',
          track.id > 0 ? track.id : undefined
        );
        if (reqSeq !== this.playRequestSeq) return true;
        if (resolvedId) {
          dzId = resolvedId;
          track.mb = `deezer-${dzId}`;
        }
      }

      if (!dzId) {
        throw new Error(`Track "${track.t}" by ${track.a} not available on Deezer`);
      }

      this.state.deezerTrackId = dzId;

      let streamUrl = '';
      if (backendReady) {
        const arlParam = this.arl ? `?arl=${encodeURIComponent(this.arl)}` : '';
        streamUrl = `${API_BASE}/deezer/stream/${dzId}${arlParam}`;
      } else {
        const previewUrl = await getDeezerTrackPreviewUrl(dzId);
        if (reqSeq !== this.playRequestSeq) return true;
        if (!previewUrl) {
          throw new Error(`No 30s preview available on Deezer for "${track.t}"`);
        }
        streamUrl = previewUrl;
      }

      this.audio.pause();
      this.audio.src = streamUrl;
      this.audio.load();

      await this.audio.play();
      if (reqSeq !== this.playRequestSeq) return true;
      this.state.isPlaying = true;
      this.state.isLoading = false;
      this.notify();

      // Trigger automatic background pre-warm of the next track in the playlist
      this.prewarmNextInPlaylist();
      return true;
    } catch (err: any) {
      if (reqSeq !== this.playRequestSeq || err?.name === 'AbortError') {
        return true;
      }
      console.warn('[playTrack error]', err);
      if (quiet) return false;
      this.state.isLoading = false;
      this.state.isPlaying = false;
      this.state.error = err?.message || 'Playback failed';
      this.notify();
      return false;
    }
  }

  /**
   * Pre-warms the next track in the current playlist in the background.
   * Gives current track playback priority before firing network requests.
   */
  public prewarmNextInPlaylist() {
    if (this.prewarmTimer) clearTimeout(this.prewarmTimer);
    this.prewarmTimer = setTimeout(() => {
      const list = this.state.playlist;
      if (!list || list.length === 0 || !this.state.currentTrack) return;
      const idx = list.findIndex(t => t.id === this.state.currentTrack?.id);
      if (idx >= 0 && idx + 1 < list.length) {
        const nextTrack = list[idx + 1];
        if (nextTrack) this.prewarmTrack(nextTrack);
      }
    }, 1500);
  }

  /**
   * Resolves and buffers a track in the background for zero-latency start.
   */
  public async prewarmTrack(track: Track) {
    if (!track) return;
    try {
      let dzId = track.mb && track.mb.startsWith('deezer-') ? track.mb.replace('deezer-', '') : null;
      if (!dzId) {
        const resolvedId = await resolveDeezerTrack(
          track.t || '',
          track.a || '',
          track.isrc || '',
          track.id > 0 ? track.id : undefined
        );
        if (resolvedId) {
          dzId = String(resolvedId);
          track.mb = `deezer-${dzId}`;
        }
      }

      if (dzId && (await isBackendAvailable())) {
        const arlParam = this.arl ? `?arl=${encodeURIComponent(this.arl)}` : '';
        fetch(`${API_BASE}/deezer/prewarm/${dzId}${arlParam}`).catch(() => {});
      }
    } catch {}
  }

  public togglePlayPause() {
    if (!this.audio) return;
    if (!this.state.currentTrack) return;
    if (this.external) {
      if (this.state.isPlaying) this.external.pause();
      else this.external.play();
      return;
    }

    if (this.state.isPlaying) {
      this.audio.pause();
    } else {
      this.audio.play().catch(e => console.warn('[Resume error]', e));
    }
  }

  public pause() {
    if (this.external) {
      if (this.state.isPlaying) this.external.pause();
      return;
    }
    if (this.audio && this.state.isPlaying) {
      this.audio.pause();
    }
  }

  public resume() {
    if (this.external) {
      if (!this.state.isPlaying && this.state.currentTrack) this.external.play();
      return;
    }
    if (this.audio && !this.state.isPlaying && this.state.currentTrack) {
      this.audio.play().catch(e => console.warn('[Resume error]', e));
    }
  }

  public seek(seconds: number) {
    if (!this.audio) return;
    const clamped = Math.max(0, Math.min(seconds, this.state.duration || 9999));
    if (this.external) this.external.seek(clamped);
    else this.audio.currentTime = clamped;
    this.state.currentTime = clamped;
    this.notify();
  }

  public setVolume(volume: number) {
    if (!this.audio) return;
    const clamped = Math.max(0, Math.min(volume, 1));
    this.audio.volume = clamped;
    this.external?.setVolume(clamped);
    this.state.volume = clamped;
    this.state.isMuted = clamped === 0;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('fmsort_player_volume', String(clamped));
    }
    this.notify();
  }

  public toggleMute() {
    if (!this.audio) return;
    if (this.state.isMuted) {
      const restore = this.state.volume || 0.7;
      this.audio.volume = restore;
      this.external?.setVolume(restore);
      this.state.isMuted = false;
    } else {
      this.audio.volume = 0;
      this.external?.setVolume(0);
      this.state.isMuted = true;
    }
    this.notify();
  }

  public next() {
    const list = this.state.playlist;
    if (!list || list.length === 0 || !this.state.currentTrack) return;
    const idx = list.findIndex(t => t.id === this.state.currentTrack?.id);
    if (idx >= 0 && idx + 1 < list.length && list[idx + 1]) {
      this.playTrack(list[idx + 1]!, list, this.arl);
    } else if (list.length > 0 && list[0]) {
      // Loop back to first track
      this.playTrack(list[0], list, this.arl);
    }
  }

  public prev() {
    const list = this.state.playlist;
    if (!list || list.length === 0 || !this.state.currentTrack) return;
    const idx = list.findIndex(t => t.id === this.state.currentTrack?.id);
    if (idx > 0 && list[idx - 1]) {
      this.playTrack(list[idx - 1]!, list, this.arl);
    } else if (list.length > 0 && list[list.length - 1]) {
      this.playTrack(list[list.length - 1]!, list, this.arl);
    }
  }

  public stop() {
    ++this.playRequestSeq;
    this.stopExternal();
    this.state.source = 'deezer';
    this.state.sourceNote = null;
    if (this.audio) {
      this.audio.pause();
      this.audio.src = '';
    }
    this.state.currentTrack = null;
    this.state.deezerTrackId = null;
    this.state.isPlaying = false;
    this.state.isLoading = false;
    this.state.isPreviewOnly = false;
    this.state.currentTime = 0;
    this.state.duration = 0;
    this.notify();
  }
}

export const playerService = new PlayerService();
