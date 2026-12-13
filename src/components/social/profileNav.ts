/**
 * Opening someone's profile at a given tab (a rating gap opens their Taste tab). The profile page
 * takes the pending tab when it mounts, or hears it when it's already open on that person.
 */
export type ProfileTabId = 'overview' | 'taste' | 'history' | 'splats' | 'library' | 'friends';

export const PROFILE_TAB_EVENT = 'yama:profile-tab';
let pending: { username: string; tab: ProfileTabId } | null = null;

export function openProfileAt(username: string, tab: ProfileTabId = 'overview'): void {
  const u = username.toLowerCase();
  pending = { username: u, tab };
  window.dispatchEvent(new CustomEvent(PROFILE_TAB_EVENT, { detail: pending }));
  window.dispatchEvent(new CustomEvent('yama:open-profile', { detail: username }));
}

/** The tab a profile asked to open on, once. */
export function takeProfileTab(username: string): ProfileTabId | null {
  if (!pending || pending.username !== username.toLowerCase()) return null;
  const tab = pending.tab;
  pending = null;
  return tab;
}

// ------------------------------------------------------------------ music from social pieces

/** Something a social piece points at: opened as your own copy when you have one, else its Discover page. */
export interface MusicRef {
  type: 'album' | 'artist' | 'track';
  name: string;
  artist: string;
  album?: string;
  cover?: string;
  isrc?: string;
  mbid?: string;
}

export const OPEN_MUSIC_EVENT = 'yama:open-music';
export const PLAY_MUSIC_EVENT = 'yama:play-music';
export const ADD_MUSIC_EVENT = 'yama:add-music';

export const openMusic = (ref: MusicRef) => window.dispatchEvent(new CustomEvent(OPEN_MUSIC_EVENT, { detail: ref }));
export const playMusic = (ref: MusicRef) => window.dispatchEvent(new CustomEvent(PLAY_MUSIC_EVENT, { detail: ref }));
/** Asks which crate to add a track to, and adds it. */
export const addMusic = (ref: MusicRef) => window.dispatchEvent(new CustomEvent(ADD_MUSIC_EVENT, { detail: ref }));
