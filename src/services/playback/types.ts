import type { ExternalSourceId, MatchCandidate } from './logic';

/** What a provider's player tells the Yama player. */
export interface ExternalPlayerEvents {
  onTime: (seconds: number, duration: number) => void;
  onPlaying: (playing: boolean) => void;
  onLoading: (loading: boolean) => void;
  onEnded: () => void;
  onError: (message: string) => void;
}

/** One track the provider found, with what it needs to play it. */
export interface ProviderTrack extends MatchCandidate {
  /** A 30-second clip anyone can play (Apple Music), when there is one. */
  previewUrl?: string;
}

/** Spotify and Apple Music behind one interface. Deezer stays in PlayerService as it was. */
export interface ExternalPlayer {
  readonly id: ExternalSourceId;
  /** The provider's tracks for this one: by ISRC when there is one, else by artist and title. */
  search(q: { t: string; a: string; isrc?: string }): Promise<ProviderTrack[]>;
  /** Plays the track (stopping whatever it played before). Resolves once it starts, or throws a message. */
  load(externalId: string, events: ExternalPlayerEvents, volume: number): Promise<{ previewOnly: boolean }>;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  setVolume(volume: number): void;
  stop(): void;
  /** Called first thing on a click to play, so the browser lets it start sound later. */
  primeForGesture?(): void;
}

/** An error meant for the listener: shown as is, and the next source is tried. */
export class PlaybackSourceError extends Error {
  constructor(
    message: string,
    /** False when no other source should be tried for this (the listener stopped it, say). */
    readonly fallBack = true
  ) {
    super(message);
  }
}
