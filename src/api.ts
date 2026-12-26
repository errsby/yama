import type {
  AuthMeResponse,
  AuthUserInfo,
  DeezerSession,
  LibraryNode,
  LocalProfileData,
  Track,
  RateScale,
  DidYouKnowStats,
  MediaArchiveSummary,
  MediaNewsResponse,
  MbReleaseSummary,
  DiscogsReleaseSummary,
  DiscogsStatus,
  HybridSearchResponse,
  UnifiedReleaseSummary,
  UnifiedArtistSummary,
  UnifiedTrackSummary,
  PeopleListKind,
  PersonSummary,
  PublicProfile,
  SocialNotification,
  SocialRelation,
} from './types';
import type { PrivacySettings, ReportReason } from './services/privacy';

import {
  clientFetchTree,
  clientCreateNode,
  clientUpdateNode,
  clientDeleteNode,
  clientCreateTrack,
  clientUpdateTrack,
  clientBatchReviewTracks,
  clientDeleteTrack,
  clientDeleteTracksBatch,
  clientMoveTracksBatch,
  clientPasteItems,
  clientFetchSettings,
  clientSaveSettings,
  clientGetSettingValue,
  clientSetSettingValue,
  clientToggleAlbumsCompleted,
  clientExportLibrary,
  clientImportLibrary,
  clientEnsureSystemItems,
  clientDeduplicateAlbum,
  clientGetNodeById,
  clientGetTracksByNodeId,
  clientFindChildNode,
  normalizeTrackTitle,
} from './storage/clientStorage';
import { normalizePagePicks, type PagePicks } from './services/pagePicks';

import {
  browserHybridSearch,
  browserStreamHybridSearch,
  browserSearchDiscogsReleases,
  browserGetDiscogsBiggerArtwork,
  browserGetDiscogsReleaseDetails,
  browserGetDiscogsArtistReleases,
  browserSearchDiscogsArtists,
  isBrowserDiscogsConfigured,
  getBrowserDiscogsTokenPreview,
  browserSearchMusicBrainzReleases,
  browserGetMusicBrainzReleaseDetails,
  browserGetArtistSuggestedProjects,
  browserGetArtistProfile,
  browserSearchDeezerArtists,
  browserSearchDeezerReleases,
  browserSearchDeezerTracks,
  browserGetDeezerArtistDetails,
  browserGetDeezerReleaseDetails,
  browserGetDeezerTrackPreview,
  browserLookupIsrc,
  browserLookupFullTrackMetadata,
  browserResolveDeezerTrackId,
  browserResolveShareLinks,
  type BrowserReleaseDetail,
} from './services/browserCatalog';
import { newCrateArtUrl } from './services/crateArt';
import { crateIdOf, isRootDestination, TRACK_NEEDS_CRATE } from './services/destinations';
import type { AttendanceStatus, LiveAlerts, LiveAudience, LiveCoverage, LiveEvent, LivePlace, LivePrefs, MyAttendance } from './services/live';

import { normalizeAlbumName, normalizeArtistName } from './utils';

export { clientEnsureSystemItems };

export const API_BASE = '/api';

// ==========================================
// 0. Backend Availability Detection
// ==========================================

let backendProbePromise: Promise<boolean> | null = null;
let cachedBackendAvailable: boolean | null = null;
let lastFailedProbeAt = 0;
const BACKEND_RETRY_MS = 3000;

export function getCachedBackendAvailable(): boolean | null {
  return cachedBackendAvailable;
}

export async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    credentials: 'include',
  });
  return res;
}

// Only an account's library is kept on the server. Signed out, the library lives in this browser.
let signedIn: boolean | null = null;

export async function isLibraryOnServer(): Promise<boolean> {
  // Once signed in, a server hiccup must not switch saving over to the browser
  if (signedIn === null) await isBackendAvailable();
  return signedIn === true;
}

/** A library call for the signed-in account. Failures are thrown, never saved to the browser instead. */
async function libraryRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const saving = Boolean(init?.method);
  let message = saving ? 'Could not reach the server, so that was not saved' : 'Could not reach the server';
  const res = await apiFetch(url, init).catch(() => null);
  if (res?.ok) return (await res.json()) as T;
  if (res?.status === 401) {
    signedIn = false;
    message = saving ? 'Your session ended, so that was not saved. Sign in again.' : 'Your session ended. Sign in again.';
    window.dispatchEvent(new CustomEvent('fmsort:session-ended', { detail: message }));
  } else {
    if (res) message = (await res.json().catch(() => null))?.error || `The server could not do that (${res.status})`;
    if (saving) window.dispatchEvent(new CustomEvent('fmsort:save-failed', { detail: message }));
  }
  throw new Error(message);
}

/** The server's answer for an account, or null when signed out and the browser library should be used. */
async function fetchLibraryJson<T>(url: string, init?: RequestInit): Promise<T | null> {
  return (await isLibraryOnServer()) ? libraryRequest<T>(url, init) : null;
}

export async function isBackendAvailable(): Promise<boolean> {
  if (cachedBackendAvailable === true) {
    return true;
  }
  if (typeof window === 'undefined') {
    cachedBackendAvailable = false;
    return false;
  }
  // GitHub Pages and static file origins never run the Bun backend
  if (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:') {
    cachedBackendAvailable = false;
    return false;
  }
  if (cachedBackendAvailable === false && Date.now() - lastFailedProbeAt < BACKEND_RETRY_MS) {
    return false;
  }
  if (!backendProbePromise) {
    backendProbePromise = (async () => {
      try {
        const res = await fetch(`${API_BASE}/auth/me`, {
          credentials: 'include',
          signal: AbortSignal.timeout(3000),
        });
        const ct = res.headers.get('content-type') || '';
        const ok = (res.ok || res.status === 401) && ct.includes('application/json');
        cachedBackendAvailable = ok;
        if (ok) signedIn = Boolean((await res.json().catch(() => null))?.authenticated);
        if (!ok) lastFailedProbeAt = Date.now();
        return ok;
      } catch {
        cachedBackendAvailable = false;
        lastFailedProbeAt = Date.now();
        return false;
      } finally {
        backendProbePromise = null;
      }
    })();
  }
  return backendProbePromise;
}

async function fetchBackendJson<T>(url: string, init?: RequestInit): Promise<T | null> {
  if (!(await isBackendAvailable())) return null;
  try {
    const res = await apiFetch(url, init);
    if (res.status === 401) {
      return null;
    }
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('application/json')) {
      return (await res.json()) as T;
    }
  } catch {
    cachedBackendAvailable = false;
    lastFailedProbeAt = Date.now();
  }
  return null;
}

// ==========================================
// 0b. Accounts, Auth, Profile & Local Media
// ==========================================

export async function fetchAuthMe(): Promise<AuthMeResponse | null> {
  if (!(await isBackendAvailable())) return null;
  try {
    const res = await fetch(`${API_BASE}/auth/me`, { credentials: 'include' });
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('application/json')) {
      const me = (await res.json()) as AuthMeResponse;
      signedIn = me.authenticated;
      return me;
    }
  } catch {}
  return null;
}

export async function registerAccount(params: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<{ user: AuthUserInfo; profile: LocalProfileData }> {
  const res = await fetch(`${API_BASE}/auth/register`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Registration failed');
  }
  signedIn = true;
  return data;
}

export async function loginAccount(params: {
  email: string;
  password: string;
}): Promise<{ user: AuthUserInfo; profile: LocalProfileData }> {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Login failed');
  }
  signedIn = true;
  return data;
}

export async function logoutAccount(): Promise<void> {
  await fetch(`${API_BASE}/auth/logout`, {
    method: 'POST',
    credentials: 'include',
  }).catch(() => {});
  signedIn = false;
}

export async function saveAccountProfile(profile: LocalProfileData): Promise<LocalProfileData | null> {
  const res = await fetchLibraryJson<{ success: boolean; profile: LocalProfileData }>(
    `${API_BASE}/auth/profile`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(profile),
    }
  );
  return res?.profile || null;
}

export async function uploadUserMedia(
  file: File,
  kind: 'avatar' | 'cover' = 'avatar'
): Promise<{ id: string; url: string; usageBytes: number; quotaBytes: number }> {
  const form = new FormData();
  form.append('file', file);
  form.append('kind', kind);
  const res = await apiFetch(`${API_BASE}/media/user`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Upload failed');
  }
  return data;
}

// ==========================================
// 1. Unified CRUD (Server SQLite with Client-Side Fallback)
// ==========================================

export async function fetchTree(): Promise<LibraryNode[]> {
  const serverData = await fetchLibraryJson<LibraryNode[]>(`${API_BASE}/tree`);
  if (serverData) return serverData;
  return clientFetchTree();
}

export async function createNode(data: {
  parent_id: string | null;
  type: string;
  name: string;
  sort_order?: number;
  cover_url?: string;
  category?: string;
  rating?: number | null;
  review_notes?: string;
  review_tags?: string[];
  review_criteria?: Record<string, number>;
  rated_at?: string | null;
}): Promise<LibraryNode> {
  // Folders get their thumbnail once, as a URL saved with them
  const node =
    data.type === 'Folder' && !data.cover_url
      ? { ...data, cover_url: newCrateArtUrl(data.name) }
      : data;
  const serverData = await fetchLibraryJson<LibraryNode>(`${API_BASE}/nodes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(node),
  });
  if (serverData) return serverData;
  return clientCreateNode(node);
}

export async function updateNode(
  id: string,
  updates: {
    name?: string;
    type?: string;
    parent_id?: string | null;
    sort_order?: number;
    cover_url?: string;
    category?: string | null;
    rating?: number | null;
    review_notes?: string;
    review_tags?: string[];
    review_criteria?: Record<string, number>;
    rated_at?: string | null;
  }
): Promise<void> {
  if (await isLibraryOnServer()) {
    await libraryRequest(`${API_BASE}/nodes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    return;
  }
  return clientUpdateNode(id, updates);
}

export async function deleteNode(id: string): Promise<void> {
  if (await isLibraryOnServer()) {
    await libraryRequest(`${API_BASE}/nodes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    return;
  }
  return clientDeleteNode(id);
}

export async function createTrack(nodeId: string, track: Partial<Track>): Promise<Track> {
  const serverData = await fetchLibraryJson<Track>(`${API_BASE}/nodes/${encodeURIComponent(nodeId)}/tracks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(track),
  });
  if (serverData) return serverData;
  return clientCreateTrack(nodeId, track);
}

export async function updateTrack(id: number, track: Partial<Track>): Promise<void> {
  if (await isLibraryOnServer()) {
    await libraryRequest(`${API_BASE}/tracks/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: track.t,
        artist: track.a,
        album: track.al,
        year: track.y,
        format: track.f,
        catalog_no: track.c,
        barcode: track.bc,
        mbid: track.mb,
        isrc: track.isrc,
        length: track.len,
        bpm: track.bpm,
        key: track.key,
        node_id: track.node_id,
        sort_order: track.sort_order,
        cover_url: track.cover_url,
        rating: track.rating,
        review_notes: track.review_notes,
        review_tags: track.review_tags,
        is_pick: track.is_pick,
        rated_at: track.rated_at,
      }),
    });
    return;
  }
  return clientUpdateTrack(id, track);
}

export async function batchReviewTracks(
  ids: number[],
  updates: {
    rating?: number | null;
    review_notes?: string;
    review_tags?: string[];
    is_pick?: boolean;
    rated_at?: string | null;
  }
): Promise<{ success: boolean; updatedCount: number }> {
  if (await isLibraryOnServer()) {
    return libraryRequest(`${API_BASE}/tracks/batch-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, ...updates }),
    });
  }
  return clientBatchReviewTracks(ids, updates);
}

export async function deleteTrack(id: number): Promise<void> {
  if (await isLibraryOnServer()) {
    await libraryRequest(`${API_BASE}/tracks/${id}`, {
      method: 'DELETE',
    });
    return;
  }
  return clientDeleteTrack(id);
}

export async function deleteTracksBatch(ids: number[]): Promise<void> {
  if (await isLibraryOnServer()) {
    await libraryRequest(`${API_BASE}/tracks/batch-delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    return;
  }
  return clientDeleteTracksBatch(ids);
}

export async function moveTracksBatch(ids: number[], targetNodeId: string): Promise<void> {
  if (await isLibraryOnServer()) {
    await libraryRequest(`${API_BASE}/tracks/batch-move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, targetNodeId }),
    });
    return;
  }
  return clientMoveTracksBatch(ids, targetNodeId);
}

export async function pasteItems(data: {
  targetNodeId: string;
  trackIds?: number[];
  nodeIds?: string[];
  operation: 'copy' | 'cut';
}): Promise<{
  success: boolean;
  createdTracksCount: number;
  createdNodesCount: number;
  movedCount: number;
  newTrackIds?: number[];
  newNodeIds?: string[];
}> {
  const serverData = await fetchLibraryJson<{
    success: boolean;
    createdTracksCount: number;
    createdNodesCount: number;
    movedCount: number;
    newTrackIds?: number[];
    newNodeIds?: string[];
  }>(`${API_BASE}/items/paste`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (serverData) return serverData;
  return clientPasteItems(data);
}

// ==========================================
// 2. Settings & Completion Mode
// ==========================================

export interface AppSettings {
  statusEnabled?: boolean;
  completionFolderIds?: string[];
  completedAlbumKeys: string[];
  rateModeEnabled?: boolean;
  rateScale?: RateScale;
  rateShowCriteria?: boolean;
  rateAutoShowColumns?: boolean;
  dykStats?: DidYouKnowStats;
}

export async function fetchSettings(): Promise<AppSettings> {
  const serverData = await fetchLibraryJson<AppSettings>(`${API_BASE}/settings`);
  if (serverData) return serverData;
  return clientFetchSettings();
}

export async function saveSettings(settings: Partial<AppSettings>): Promise<AppSettings> {
  const serverData = await fetchLibraryJson<AppSettings>(`${API_BASE}/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
  if (serverData) return serverData;
  return clientSaveSettings(settings);
}

/** Your own picks for the top lists on library pages. Accounts keep them on the server; signed out, in this browser. */
export async function fetchPagePicks(): Promise<PagePicks> {
  const serverData = await fetchLibraryJson<{ picks: unknown }>(`${API_BASE}/page-picks`);
  if (serverData) return normalizePagePicks(serverData.picks);
  try {
    return normalizePagePicks(JSON.parse((await clientGetSettingValue('page_picks')) || '{}'));
  } catch {
    return {};
  }
}

export async function savePagePicks(picks: PagePicks): Promise<PagePicks> {
  const clean = normalizePagePicks(picks);
  const serverData = await fetchLibraryJson<{ picks: unknown }>(`${API_BASE}/page-picks`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ picks: clean }),
  });
  if (serverData) return normalizePagePicks(serverData.picks);
  await clientSetSettingValue('page_picks', JSON.stringify(clean));
  return clean;
}

export async function toggleAlbumsCompleted(
  keys: string[],
  completed: boolean
): Promise<{ success: boolean; completedAlbumKeys: string[] }> {
  const serverData = await fetchLibraryJson<{ success: boolean; completedAlbumKeys: string[] }>(
    `${API_BASE}/albums/toggle-completed`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keys, completed }),
    }
  );
  if (serverData) return serverData;
  return clientToggleAlbumsCompleted(keys, completed);
}

export async function exportLibrary(): Promise<any> {
  const serverData = await fetchLibraryJson<any>(`${API_BASE}/export`);
  if (serverData) return serverData;
  return clientExportLibrary();
}

export async function importLibrary(data: any): Promise<{ tree: LibraryNode[] }> {
  const serverData = await fetchLibraryJson<{ tree: LibraryNode[] }>(`${API_BASE}/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (serverData) return serverData;
  return clientImportLibrary(data);
}

// ==========================================
// 3. Metadata APIs
// ==========================================
// Pages render from Yama's catalogue, through the server. Without the server there are no results: the
// browser never searches Deezer (or Discogs, MusicBrainz) to fill a page. What the catalogue lacks is
// filled by smart healing (server/heal/), for everyone. Explicit user actions (importing a release,
// looking up an ISRC, refreshing artwork) and playback are the only online calls left here.

const NO_SEARCH_RESULTS: HybridSearchResponse = { artists: [], albums: [], tracks: [], releases: [], discogsConfigured: false, discogsLoading: false, phase: 'done' };

export async function searchHybrid(query: string): Promise<HybridSearchResponse> {
  if (await isBackendAvailable()) {
    try {
      const res = await apiFetch(`${API_BASE}/search/hybrid?q=${encodeURIComponent(query)}`);
      if (res.ok) return res.json();
    } catch {}
  }
  return NO_SEARCH_RESULTS;
}

export async function streamHybridSearch(
  query: string,
  onUpdate: (data: HybridSearchResponse) => void,
  signal?: AbortSignal
): Promise<void> {
  if (!(await isBackendAvailable())) {
    onUpdate(NO_SEARCH_RESULTS);
    return;
  }

  let res: Response;
  try {
    res = await apiFetch(`${API_BASE}/search/stream?q=${encodeURIComponent(query)}`, {
      signal,
      headers: { Accept: 'text/event-stream' },
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') return;
    onUpdate(NO_SEARCH_RESULTS);
    return;
  }

  if (!res.ok) {
    onUpdate(NO_SEARCH_RESULTS);
    return;
  }

  if (!res.body) {
    const data = await res.json();
    onUpdate({ ...data, discogsLoading: false });
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() || '';

      for (const chunk of chunks) {
        if (!chunk.trim()) continue;
        const lines = chunk.split('\n');
        let event = '';
        let dataStr = '';

        for (const line of lines) {
          if (line.startsWith('event:')) {
            event = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataStr = line.slice(5).trim();
          }
        }

        if (dataStr) {
          try {
            const parsed = JSON.parse(dataStr);
            if (event === 'fast' || event === 'discogs') {
              onUpdate(parsed);
            }
          } catch {}
        }
      }
    }
  } catch (err: any) {
    if (err.name === 'AbortError') return;
    throw err;
  }
}

export async function fetchDiscogsArtwork(
  query: string,
  type: 'artist' | 'release'
): Promise<{ cover_image: string; thumb: string }> {
  const serverData = await fetchBackendJson<{ cover_image: string; thumb: string }>(
    `${API_BASE}/discogs/artwork?q=${encodeURIComponent(query)}&type=${type}`
  );
  if (serverData) return serverData;
  return browserGetDiscogsBiggerArtwork(query, type);
}

export async function fetchDiscogsStatus(): Promise<DiscogsStatus> {
  const serverData = await fetchBackendJson<DiscogsStatus>(`${API_BASE}/discogs/status`);
  if (serverData && serverData.hasToken) return serverData;
  const hasToken = isBrowserDiscogsConfigured();
  return {
    hasToken,
    tokenPreview: hasToken ? getBrowserDiscogsTokenPreview() : undefined,
  };
}

export async function saveDiscogsToken(token: string): Promise<void> {
  const clean = token.trim();
  try {
    if (typeof localStorage !== 'undefined') {
      if (clean) {
        localStorage.setItem('fmsort_discogs_token', clean);
      } else {
        localStorage.removeItem('fmsort_discogs_token');
      }
    }
    if (clean && (await isLibraryOnServer())) {
      await apiFetch(`${API_BASE}/discogs/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: clean }),
      });
    }
  } catch {}
}

export async function searchDiscogs(query: string): Promise<DiscogsReleaseSummary[]> {
  if (await isBackendAvailable()) {
    try {
      const res = await apiFetch(`${API_BASE}/discogs/search?q=${encodeURIComponent(query)}`);
      if (res.ok) return res.json();
      if (res.status === 401 && !isBrowserDiscogsConfigured()) throw new Error('NO_TOKEN');
    } catch (err: any) {
      if (err?.message === 'NO_TOKEN' && !isBrowserDiscogsConfigured()) throw err;
    }
  }
  return browserSearchDiscogsReleases(query);
}

export async function searchMusicBrainz(query: string): Promise<MbReleaseSummary[]> {
  const serverData = await fetchBackendJson<MbReleaseSummary[]>(
    `${API_BASE}/musicbrainz/search?q=${encodeURIComponent(query)}`
  );
  if (serverData) return serverData;
  return browserSearchMusicBrainzReleases(query);
}

export type { UnifiedTrackSummary } from './types';

export interface SuggestedProject {
  id: number | string;
  source: 'deezer' | 'discogs' | 'musicbrainz';
  title: string;
  artist: string;
  year: number;
  release_date?: string;
  record_type: string;
  cover_url: string;
  thumb: string;
  track_count?: number;
}

export async function fetchArtistSuggestedProjects(artistName: string): Promise<SuggestedProject[]> {
  const serverData = await fetchBackendJson<{ projects: SuggestedProject[] }>(
    `${API_BASE}/artists/suggestions?name=${encodeURIComponent(artistName)}`
  );
  return serverData?.projects || [];
}

export type {
  ArtistSocialPlatform,
  ArtistSocialLink,
  ArtistMemberRelation,
  ArtistProfileData,
} from './services/artistProfileShared';
import type { ArtistProfileData } from './services/artistProfileShared';

export async function fetchArtistProfile(artistName: string): Promise<ArtistProfileData | null> {
  const serverData = await fetchBackendJson<ArtistProfileData>(
    `${API_BASE}/artists/profile?name=${encodeURIComponent(artistName)}`
  );
  return serverData || null;
}

/** One card from the in-house Artist Pulse API (server/artistPulse.ts). */
export interface ArtistPulseCard {
  id: string;
  key: string;
  kind: 'news' | 'fact' | 'release' | 'profile' | 'connection';
  artistName: string;
  eyebrow: string;
  title: string;
  body: string;
  details?: string;
  highlights: string[];
  imageUrl?: string;
  publishedAt?: string;
  sourceName?: string;
  learnMore: Array<{ label: string; url: string; kind: string }>;
}

/** News, personal facts, latest release and links for one artist. Null without the server. */
export async function fetchArtistPulse(artistName: string): Promise<{ artist: string; imageUrl?: string; cards: ArtistPulseCard[] } | null> {
  return fetchBackendJson(`${API_BASE}/pulse/artist?name=${encodeURIComponent(artistName)}`);
}

async function fetchFullReleaseDetail(
  source: 'deezer' | 'discogs' | 'musicbrainz',
  id: string | number
): Promise<BrowserReleaseDetail | null> {
  if (await isBackendAvailable()) {
    try {
      const endpoint =
        source === 'deezer'
          ? `${API_BASE}/deezer/album/${id}`
          : source === 'discogs'
            ? `${API_BASE}/discogs/release/${id}`
            : `${API_BASE}/musicbrainz/release/${id}`;
      const res = await apiFetch(endpoint);
      if (res.ok) return await res.json();
    } catch {}
  }

  if (source === 'deezer') return browserGetDeezerReleaseDetails(id);
  if (source === 'discogs') return browserGetDiscogsReleaseDetails(id);
  if (source === 'musicbrainz') return browserGetMusicBrainzReleaseDetails(String(id));
  return null;
}

export async function fetchReleaseTracklist(
  source: 'deezer' | 'discogs' | 'musicbrainz',
  id: string | number,
  /** Throw when the lookup fails, so a caller can tell "couldn't load" from "no tracks". */
  opts: { throwOnError?: boolean } = {}
): Promise<UnifiedTrackSummary[]> {
  try {
    const data = await fetchFullReleaseDetail(source, id);
    if (!data) {
      if (opts.throwOnError) throw new Error('Release details unavailable');
      return [];
    }
    return (data.tracks || []).map((t, idx) => ({
      id:
        source === 'deezer'
          ? (t.mbid ? t.mbid.replace('deezer-', '') : `${id}-${idx}`)
          : source === 'discogs'
            ? `discogs-${id}-${idx}`
            : `mb-${id}-${idx}`,
      title: t.title,
      artist: t.artist || data.artist,
      album: t.album || data.title,
      duration: t.length || 0,
      cover: t.cover_url || data.cover_url || '',
      preview: t.preview || '',
      isrc: t.isrc && t.isrc !== '—' ? t.isrc : '',
      source,
    }));
  } catch (err) {
    if (opts.throwOnError) throw err;
    return [];
  }
}

// ==========================================
// 4. Release & Discography Importers (Server + Client Parity)
// ==========================================

export async function importUniversalRelease(
  source: 'discogs' | 'deezer' | 'musicbrainz',
  releaseId: string | number,
  targetNodeId: string,
  createAlbumContainer = true,
  coverUrl?: string
): Promise<{ destNodeId: string; tree: LibraryNode[] }> {
  // An album may sit at the library root; its loose tracks may not
  if (!createAlbumContainer && isRootDestination(targetNodeId)) throw new Error(TRACK_NEEDS_CRATE);
  const serverData = await fetchLibraryJson<{ success: boolean; destNodeId: string; tree: LibraryNode[] }>(
    `${API_BASE}/releases/import`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, releaseId, targetNodeId, createAlbumContainer, coverUrl }),
    }
  );
  if (serverData?.success) {
    return { destNodeId: serverData.destNodeId, tree: serverData.tree };
  }

  const release = await fetchFullReleaseDetail(source, releaseId);
  if (!release || !release.tracks?.length) {
    throw new Error('No tracks found for release');
  }

  const tracksToInsert = release.tracks.map(t => ({ ...t }));
  // Enrich missing ISRCs in batches of 5
  for (let i = 0; i < tracksToInsert.length; i += 5) {
    const chunk = tracksToInsert.slice(i, i + 5);
    await Promise.all(
      chunk.map(async tr => {
        if (!tr.isrc || tr.isrc === '—') {
          try {
            const found = await browserLookupIsrc(tr.artist, tr.title);
            if (found && found !== '—') tr.isrc = found;
          } catch {}
        }
      })
    );
  }

  const parentId = crateIdOf(targetNodeId);
  let destNodeId = parentId || '';
  const albumCover = coverUrl || release.cover_url || tracksToInsert[0]?.cover_url || '';

  if (createAlbumContainer) {
    const albumNode = await createNode({
      parent_id: parentId,
      type: 'Album',
      name: release.title || 'Untitled Album',
      cover_url: albumCover,
    });
    destNodeId = albumNode.id;
  }

  for (let i = 0; i < tracksToInsert.length; i++) {
    const tr = tracksToInsert[i];
    if (!tr) continue;
    await createTrack(destNodeId, {
      t: tr.title,
      a: tr.artist || release.artist || 'Unknown Artist',
      al: tr.album || release.title || 'Untitled Album',
      y: tr.year || release.year || 0,
      f: tr.format || release.format || 'Digital',
      c: tr.catalog_no || release.catalog_no || '—',
      bc: tr.barcode || release.barcode || '—',
      mb: tr.mbid || '',
      isrc: tr.isrc && tr.isrc !== '—' ? tr.isrc : '',
      len: tr.length || 0,
      bpm: tr.bpm || 0,
      key: tr.key || '',
      cover_url: tr.cover_url || albumCover,
      sort_order: i + 1,
    });
  }

  const tree = await fetchTree();
  return { destNodeId, tree };
}

export async function importSingleTrack(data: {
  trackId?: number | string;
  title: string;
  artist: string;
  album: string;
  duration?: number;
  coverUrl?: string;
  isrc?: string;
  targetNodeId: string;
  createAlbumContainer?: boolean;
}): Promise<{ success: boolean; track: any; destNodeId: string; tree: LibraryNode[] }> {
  // Tracks always go into a crate, never the library root (the server refuses it too)
  const parentId = crateIdOf(data.targetNodeId);
  if (!parentId) throw new Error(TRACK_NEEDS_CRATE);
  const serverData = await fetchLibraryJson<{ success: boolean; track: any; destNodeId: string; tree: LibraryNode[] }>(
    `${API_BASE}/tracks/import-single`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }
  );
  if (serverData?.success) return serverData;

  let destNodeId = parentId;

  if (data.createAlbumContainer) {
    const albumName = data.album || 'Singles & Releases';
    const existingAlbum = await clientFindChildNode(parentId, 'Album', albumName);
    if (existingAlbum) {
      destNodeId = existingAlbum.id;
    } else {
      const albumNode = await createNode({
        parent_id: parentId,
        type: 'Album',
        name: albumName,
        cover_url: data.coverUrl || '',
      });
      destNodeId = albumNode.id;
    }
  }

  const created = await createTrack(destNodeId, {
    t: data.title,
    a: data.artist || 'Unknown Artist',
    al: data.album || 'Singles & Releases',
    y: 0,
    f: 'Digital Track',
    c: '—',
    bc: '—',
    mb: data.trackId ? `deezer-${data.trackId}` : '',
    isrc: data.isrc || '',
    len: data.duration || 0,
    bpm: 0,
    key: '',
    cover_url: data.coverUrl || '',
  });

  const tree = await fetchTree();
  return { success: true, track: created, destNodeId, tree };
}

export async function importArtistContainer(
  name: string,
  targetNodeId: string,
  thumb?: string
): Promise<{ destNodeId: string; tree: LibraryNode[] }> {
  const parentId = crateIdOf(targetNodeId);
  const node = await createNode({
    parent_id: parentId,
    type: 'Artist',
    name: name.trim(),
    cover_url: thumb || '',
  });
  const tree = await fetchTree();
  return { destNodeId: node.id, tree };
}

export async function importArtistDiscography(data: {
  artistNodeId?: string;
  artistNodeIds?: string[];
  artistName?: string;
}): Promise<{
  success: boolean;
  importedAlbums: number;
  importedTracks: number;
  artistsProcessed: number;
  tree: LibraryNode[];
}> {
  const serverData = await fetchLibraryJson<{
    success: boolean;
    importedAlbums: number;
    importedTracks: number;
    artistsProcessed: number;
    tree: LibraryNode[];
  }>(`${API_BASE}/artists/import-discography`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (serverData?.success) return serverData;

  const targetIds: string[] =
    Array.isArray(data.artistNodeIds) && data.artistNodeIds.length > 0
      ? data.artistNodeIds
      : data.artistNodeId
        ? [data.artistNodeId]
        : [];

  if (targetIds.length === 0) {
    const tree = await fetchTree();
    return { success: false, importedAlbums: 0, importedTracks: 0, artistsProcessed: 0, tree };
  }

  let importedAlbums = 0;
  let importedTracks = 0;
  let artistsProcessed = 0;

  for (const nodeId of targetIds) {
    const artistNode = await clientGetNodeById(nodeId);
    if (!artistNode) continue;

    const targetName = (data.artistName && targetIds.length === 1 ? data.artistName : artistNode.name).trim();
    if (!targetName) continue;
    artistsProcessed++;

    let albumsToImport: {
      title: string;
      cover: string;
      year: number;
      tracks: { title: string; duration: number; isrc: string; mbid: string }[];
    }[] = [];

    try {
      const dzArtists = await browserSearchDeezerArtists(targetName);
      const dzArtist =
        dzArtists.find(a => a.name.toLowerCase() === targetName.toLowerCase()) || dzArtists[0];
      if (dzArtist?.id) {
        const details = await browserGetDeezerArtistDetails(dzArtist.id);
        if (details) {
          if (!artistNode.cover_url && details.picture) {
            await clientUpdateNode(artistNode.id, { cover_url: details.picture });
          }

          const albList = details.albums || [];
          for (let i = 0; i < albList.length; i += 5) {
            const chunk = albList.slice(i, i + 5);
            const chunkRes = await Promise.all(
              chunk.map(async alb => {
                try {
                  const rel = await browserGetDeezerReleaseDetails(alb.id);
                  return {
                    title: rel.title || alb.title,
                    cover: rel.cover_url || alb.thumb || '',
                    year: rel.year || alb.year || 0,
                    tracks: rel.tracks.map(t => ({
                      title: t.title,
                      duration: t.length || 0,
                      isrc: t.isrc && t.isrc !== '—' ? t.isrc : '',
                      mbid: t.mbid || '',
                    })),
                  };
                } catch {
                  return null;
                }
              })
            );
            for (const item of chunkRes) {
              if (item) albumsToImport.push(item);
            }
          }
        }
      }
    } catch {}

    if (albumsToImport.length === 0 && isBrowserDiscogsConfigured()) {
      try {
        const dArtists = await browserSearchDiscogsArtists(targetName);
        const dArtist = dArtists[0];
        if (dArtist) {
          if (!artistNode.cover_url && dArtist.thumb) {
            await clientUpdateNode(artistNode.id, { cover_url: dArtist.thumb });
          }
          const dReleases = await browserGetDiscogsArtistReleases(dArtist.id);
          for (const rel of dReleases) {
            albumsToImport.push({
              title: rel.title,
              cover: rel.thumb || '',
              year: rel.year || 0,
              tracks: [],
            });
          }
        }
      } catch {}
    }

    for (const alb of albumsToImport) {
      if (!alb.title) continue;
      let albumNode = await clientFindChildNode(artistNode.id, 'Album', alb.title);
      if (!albumNode) {
        albumNode = await clientCreateNode({
          parent_id: artistNode.id,
          type: 'Album',
          name: alb.title,
          cover_url: alb.cover || '',
        });
        importedAlbums++;
      }

      const existingTracks = await clientGetTracksByNodeId(albumNode.id);
      const existingTitles = new Set(existingTracks.map(t => t.t.trim().toLowerCase()));

      for (let tIdx = 0; tIdx < alb.tracks.length; tIdx++) {
        const tr = alb.tracks[tIdx];
        if (!tr || existingTitles.has(tr.title.trim().toLowerCase())) continue;
        existingTitles.add(tr.title.trim().toLowerCase());
        await clientCreateTrack(albumNode.id, {
          t: tr.title,
          a: targetName,
          al: alb.title,
          y: alb.year || 0,
          f: 'Digital Track',
          c: '—',
          bc: '—',
          mb: tr.mbid || '',
          isrc: tr.isrc || '',
          len: tr.duration || 0,
          bpm: 0,
          key: '',
          sort_order: tIdx + 1,
          cover_url: alb.cover || '',
        });
        importedTracks++;
      }
    }
  }

  const tree = await fetchTree();
  return {
    success: true,
    importedAlbums,
    importedTracks,
    artistsProcessed,
    tree,
  };
}

export async function importDiscogsRelease(
  releaseId: number,
  targetNodeId: string,
  createAlbumContainer = true
): Promise<{ destNodeId: string; tree: LibraryNode[] }> {
  return importUniversalRelease('discogs', releaseId, targetNodeId, createAlbumContainer);
}

export async function importMusicBrainzRelease(
  mbid: string,
  targetNodeId: string,
  createAlbumContainer = true
): Promise<{ destNodeId: string; tree: LibraryNode[] }> {
  return importUniversalRelease('musicbrainz', mbid, targetNodeId, createAlbumContainer);
}

// ==========================================
// 5. ISRC & Track Metadata Enrichment
// ==========================================

export async function enrichTrackIsrc(
  trackId: number
): Promise<{ success: boolean; id: number; isrc: string; updated: boolean }> {
  if (await isLibraryOnServer()) {
    try {
      const res = await apiFetch(`${API_BASE}/tracks/${trackId}/enrich-isrc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (res.ok) {
        return await res.json();
      }
    } catch {}
  }

  const tree = await fetchTree();
  let foundTrack: Track | null = null;
  const findTrack = (nodes: LibraryNode[]) => {
    for (const n of nodes) {
      const match = (n.tracks || []).find((t) => t.id === trackId);
      if (match) {
        foundTrack = match;
        return;
      }
      if (n.children) findTrack(n.children);
    }
  };
  findTrack(tree);

  const tr = foundTrack as Track | null;
  if (!tr || !tr.a || !tr.t) {
    return { success: false, id: trackId, isrc: '', updated: false };
  }

  const isrc = await browserLookupIsrc(tr.a, tr.t);
  if (isrc && isrc !== '—' && isrc !== tr.isrc) {
    await updateTrack(trackId, { isrc });
    return { success: true, id: trackId, isrc, updated: true };
  }

  return { success: true, id: trackId, isrc: tr.isrc || '', updated: false };
}

export interface FixMetadataResult {
  success: boolean;
  id: number;
  updatedFields: string[];
  track?: Track;
  error?: string;
}

export async function fixTrackMetadata(trackId: number): Promise<FixMetadataResult> {
  if (await isLibraryOnServer()) {
    try {
      const res = await apiFetch(`${API_BASE}/tracks/${trackId}/fix-metadata`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          return {
            success: true,
            id: trackId,
            updatedFields: data.updatedFields || [],
            track: data.track,
          };
        }
      }
    } catch {}
  }

  const tree = await fetchTree();
  let foundTrack: Track | null = null;
  const findTrack = (nodes: LibraryNode[]) => {
    for (const n of nodes) {
      const match = (n.tracks || []).find((t) => t.id === trackId);
      if (match) {
        foundTrack = match;
        return;
      }
      if (n.children) findTrack(n.children);
    }
  };
  findTrack(tree);

  const tr = foundTrack as Track | null;
  if (!tr || !tr.a || !tr.t) {
    return { success: false, id: trackId, updatedFields: [], error: 'Track artist and title required' };
  }

  try {
    const meta = await browserLookupFullTrackMetadata(tr.a, tr.t, tr.al);
    if (!meta) {
      return { success: false, id: trackId, updatedFields: [], error: 'No catalog metadata found' };
    }

    const updates: Partial<Track> = {};
    const updatedFields: string[] = [];

    if (meta.isrc && (!tr.isrc || tr.isrc === '—')) {
      updates.isrc = meta.isrc;
      updatedFields.push('isrc');
    }
    if (meta.year && (!tr.y || tr.y === 0)) {
      updates.y = meta.year;
      updatedFields.push('year');
    }
    if (meta.album && (!tr.al || tr.al === '—' || tr.al === 'Unassigned')) {
      updates.al = meta.album;
      updatedFields.push('album');
    }
    if (meta.barcode && (!tr.bc || tr.bc === '—')) {
      updates.bc = meta.barcode;
      updatedFields.push('barcode');
    }
    if (meta.cover_url && (!tr.cover_url || tr.cover_url.trim() === '')) {
      updates.cover_url = meta.cover_url;
      updatedFields.push('cover');
    }
    if (meta.bpm && (!tr.bpm || tr.bpm === 0)) {
      updates.bpm = meta.bpm;
      updatedFields.push('bpm');
    }
    if (meta.duration && (!tr.len || tr.len === 0)) {
      updates.len = meta.duration;
      updatedFields.push('duration');
    }
    if (meta.deezerId && (!tr.mb || tr.mb === '—')) {
      updates.mb = `deezer-${meta.deezerId}`;
      updatedFields.push('deezerId');
    }

    if (updatedFields.length > 0) {
      await updateTrack(trackId, updates);
      return {
        success: true,
        id: trackId,
        updatedFields,
        track: { ...tr, ...updates },
      };
    }

    return { success: true, id: trackId, updatedFields: [], track: tr };
  } catch (err: any) {
    return { success: false, id: trackId, updatedFields: [], error: err?.message || 'Metadata lookup failed' };
  }
}

export async function enrichAllIsrcs(
  trackIds?: number[]
): Promise<{ success: boolean; totalProcessed: number; updatedCount: number; tree: LibraryNode[] }> {
  const serverData = await fetchLibraryJson<{
    success: boolean;
    totalProcessed: number;
    updatedCount: number;
    tree: LibraryNode[];
  }>(`${API_BASE}/tracks/enrich-isrc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trackIds }),
  });
  if (serverData?.success) return serverData;

  const tree = await fetchTree();
  const allTracks: Track[] = [];
  const collect = (nodes: LibraryNode[]) => {
    for (const n of nodes) {
      if (n.tracks) allTracks.push(...n.tracks);
      if (n.children) collect(n.children);
    }
  };
  collect(tree);

  const targets = trackIds
    ? allTracks.filter((t) => trackIds.includes(t.id) && (!t.isrc || t.isrc === '—'))
    : allTracks.filter((t) => !t.isrc || t.isrc === '—');

  let updatedCount = 0;
  for (let i = 0; i < targets.length; i += 4) {
    const chunk = targets.slice(i, i + 4);
    await Promise.all(
      chunk.map(async (t) => {
        try {
          const isrc = await browserLookupIsrc(t.a, t.t);
          if (isrc && isrc !== '—' && isrc !== t.isrc) {
            await updateTrack(t.id, { isrc });
            updatedCount++;
          }
        } catch {}
      })
    );
  }

  const updatedTree = await fetchTree();
  return { success: true, totalProcessed: targets.length, updatedCount, tree: updatedTree };
}

// ==========================================
// 6. Deezer Account, Recently Played & Track Resolution
// ==========================================

/**
 * The Deezer session saved to the signed-in account, or undefined when signed out (the browser
 * keeps its own). Throws when the server can't be reached, so a signed-in device never guesses.
 */
export async function fetchAccountDeezerSession(): Promise<DeezerSession | null | undefined> {
  const data = await fetchLibraryJson<DeezerSession>(`${API_BASE}/deezer/session`);
  if (data === null) return undefined;
  return data.isLinked && data.arl ? data : null;
}

/**
 * Signed out: asks Deezer (through the server) whether this browser's ARL still works. True only
 * when Deezer rejected it; an unreachable server or Deezer never counts as expired.
 */
export async function isBrowserDeezerArlExpired(arl: string): Promise<boolean> {
  const cleanArl = (arl || '').trim();
  if (!cleanArl || !(await isBackendAvailable()) || (await isLibraryOnServer())) return false;
  try {
    const res = await apiFetch(`${API_BASE}/deezer/link-arl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ arl: cleanArl }),
    });
    const data = await res.json().catch(() => null);
    return Boolean(data && data.ok === false && data.expired === true);
  } catch {
    return false;
  }
}

/** Removes the Deezer ARL from the signed-in account. Does nothing signed out. */
export async function unlinkAccountDeezer(): Promise<void> {
  await fetchLibraryJson<{ success: boolean }>(`${API_BASE}/deezer/session`, { method: 'DELETE' });
}

export async function linkDeezerArl(arl: string): Promise<{ ok: boolean; user?: any; error?: string; saved?: boolean; linkedAt?: string }> {
  const cleanArl = (arl || '').trim();
  if (!cleanArl) {
    return { ok: false, error: 'Empty ARL code provided' };
  }

  if (await isBackendAvailable()) {
    try {
      const res = await apiFetch(`${API_BASE}/deezer/link-arl`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ arl: cleanArl }),
      });

      const contentType = res.headers.get('content-type') || '';
      const text = await res.text();

      if (contentType.includes('application/json') && !text.trim().startsWith('<')) {
        const data = JSON.parse(text);
        if (!res.ok) {
          return { ok: false, error: data.error || `Server returned ${res.status}` };
        }
        // Signed in, the ARL must be saved to the account; never keep it only in the browser
        if (data.ok && (await isLibraryOnServer()) && !data.saved) {
          return { ok: false, error: 'Could not save the Deezer ARL to your account' };
        }
        return data;
      }
    } catch {}
    if (await isLibraryOnServer()) {
      return { ok: false, error: 'Could not reach the server, so the Deezer ARL was not saved' };
    }
  }

  if (cleanArl.length >= 16) {
    return {
      ok: true,
      user: {
        id: 1,
        name: 'Deezer Subscriber',
        isSubscriber: true,
        subscriptionType: 'HiFi',
      },
    };
  }
  return { ok: false, error: 'ARL token must be at least 16 characters' };
}

export async function syncDeezerRecentlyPlayed(arl?: string, force = false): Promise<{
  success: boolean;
  count: number;
  nodeId?: string;
  tree?: LibraryNode[];
  error?: string;
  message?: string;
  /** 'ARL_EXPIRED' when Deezer rejected the ARL and it needs relinking */
  code?: string;
}> {
  if (!(await isBackendAvailable())) {
    return {
      success: false,
      count: 0,
      error: 'Deezer listening history sync requires the local Yama server (browser CORS/cookie restrictions block direct gw-light.php requests).',
    };
  }

  if (!(await isLibraryOnServer())) {
    return { success: false, count: 0, error: 'Sign in to keep your Recently Played' };
  }

  const cleanArl = (arl || '').trim();
  try {
    const res = await apiFetch(`${API_BASE}/deezer/sync-recently-played`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ arl: cleanArl, force }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success) {
      return data;
    }
    return {
      success: false,
      count: 0,
      code: typeof data?.code === 'string' ? data.code : undefined,
      error: data?.error || `Server returned ${res.status}`,
    };
  } catch (netErr: any) {
    console.warn('[syncDeezerRecentlyPlayed network error]', netErr?.message);
    return {
      success: false,
      count: 0,
      error: netErr?.message || 'Network connection failed',
    };
  }
}

export async function resolveDeezerTrack(
  title: string,
  artist: string,
  isrc?: string,
  trackDbId?: string | number
): Promise<number | null> {
  if (await isBackendAvailable()) {
    try {
      const params = new URLSearchParams({
        title: title || '',
        artist: artist || '',
        isrc: isrc || '',
        ...(trackDbId !== undefined && trackDbId !== '' ? { trackId: String(trackDbId) } : {}),
      });
      const res = await apiFetch(`${API_BASE}/deezer/resolve?${params.toString()}`);
      if (res.ok) {
        const json = await res.json().catch(() => null);
        return json?.trackId || null;
      }
    } catch {}
  }

  const trackId = await browserResolveDeezerTrackId(title, artist, isrc);
  if (trackId && trackDbId && Number(trackDbId) > 0) {
    try {
      await clientUpdateTrack(Number(trackDbId), { mb: `deezer-${trackId}` });
    } catch {}
  }
  return trackId;
}

export async function getDeezerTrackPreviewUrl(trackId: string | number): Promise<string | null> {
  return browserGetDeezerTrackPreview(trackId);
}

// ==========================================
// 8. Discover API (Unindexed Music Exploration)
// ==========================================

export interface DiscoverArtistSummary {
  id: number;
  name: string;
  thumb: string;
  nb_album: number;
}

export interface DiscoverReleaseSummary {
  id: number;
  title: string;
  artist: string;
  year: number;
  format: string;
  catalog_no: string;
  barcode: string;
  country: string;
  label: string;
  thumb: string;
  track_count: number;
  /** Discover artist pages (?tracks=1): the release's tracklist from the catalogue; [] = it holds none */
  tracks?: DeezerTrackDetail[];
}

export interface DiscoverTrackSummary {
  id: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover: string;
  preview: string;
  isrc?: string;
  year?: number;
  albumId?: number;
  artistId?: number;
}

export interface DiscoverSearchResults {
  artists: DiscoverArtistSummary[];
  albums: DiscoverReleaseSummary[];
  tracks: DiscoverTrackSummary[];
}

export interface DeezerTrackDetail {
  title: string;
  artist: string;
  album: string;
  year: number;
  format: string;
  catalog_no: string;
  barcode: string;
  mbid: string;
  isrc: string;
  length: number;
  bpm: number;
  key: string;
  cover_url?: string;
  preview?: string;
}

export interface DeezerReleaseDetail {
  id: number;
  title: string;
  artist: string;
  year: number;
  format: string;
  catalog_no: string;
  barcode: string;
  label: string;
  cover_url: string;
  tracks: DeezerTrackDetail[];
}

export interface DiscoverArtistDetails {
  id: number;
  name: string;
  picture: string;
  nb_album: number;
  nb_fan: number;
  topTracks: DiscoverTrackSummary[];
  albums: DiscoverReleaseSummary[];
}

export async function searchDiscover(query: string): Promise<DiscoverSearchResults> {
  const cleanQ = query.trim();
  if (!cleanQ) return { artists: [], albums: [], tracks: [] };

  // Yama's catalogue only (no browser Deezer search)
  return searchCatalog(cleanQ);
}

/** Search Yama's own catalogue through the server only (no browser Deezer fallback). */
export async function searchCatalog(query: string): Promise<DiscoverSearchResults> {
  const cleanQ = query.trim();
  const data = cleanQ ? await fetchBackendJson<DiscoverSearchResults>(`${API_BASE}/discover/search?q=${encodeURIComponent(cleanQ)}`) : null;
  return {
    artists: Array.isArray(data?.artists) ? data.artists : [],
    albums: Array.isArray(data?.albums) ? data.albums : [],
    tracks: Array.isArray(data?.tracks) ? data.tracks : [],
  };
}

/** An artist's releases from Yama's own catalogue through the server only (no browser Deezer fallback). */
export async function fetchCatalogArtistDetails(artistId: number | string): Promise<DiscoverArtistDetails | null> {
  return fetchBackendJson<DiscoverArtistDetails>(`${API_BASE}/discover/artist/${encodeURIComponent(String(artistId))}`);
}

// Discover pages open as fast as they can: an answer (or the request still on its way) is kept for a minute,
// so a page prefetched from the palette, or opened again, needs no new round trip.
const DISCOVER_CACHE_MS = 60_000;
const discoverCache = new Map<string, { at: number; promise: Promise<unknown> }>();
function cachedDiscover<T>(key: string, load: () => Promise<T | null>): Promise<T | null> {
  const hit = discoverCache.get(key);
  if (hit && Date.now() - hit.at < DISCOVER_CACHE_MS) return hit.promise as Promise<T | null>;
  const promise = load().then(
    value => {
      if (!value) discoverCache.delete(key);
      return value;
    },
    err => {
      discoverCache.delete(key);
      throw err;
    }
  );
  discoverCache.set(key, { at: Date.now(), promise });
  for (const [k, v] of discoverCache) if (Date.now() - v.at >= DISCOVER_CACHE_MS) discoverCache.delete(k);
  return promise;
}
/** Forgets kept Discover answers (a heal changed the catalogue). */
export function forgetDiscoverCache(): void {
  discoverCache.clear();
}

/**
 * A Discover artist page: Yama's catalogue only, with every release's tracklist in the same response
 * (?tracks=1), so the page opens complete in one round trip.
 */
export async function fetchDiscoverArtistDetails(artistId: number | string): Promise<DiscoverArtistDetails | null> {
  return cachedDiscover(`artist:${artistId}`, () =>
    fetchBackendJson<DiscoverArtistDetails>(`${API_BASE}/discover/artist/${encodeURIComponent(String(artistId))}?tracks=1`)
  );
}

/**
 * An album's details from Yama's own catalogue (the server's route, served locally in its local-first
 * mode). Never asks Deezer from the browser: a release the catalogue lacks comes back without tracks,
 * for the healing jobs to fill in.
 */
export async function fetchCatalogAlbumDetails(albumId: number | string): Promise<DeezerReleaseDetail | null> {
  return fetchBackendJson<DeezerReleaseDetail>(`${API_BASE}/deezer/album/${encodeURIComponent(String(albumId))}`);
}

/** A Discover album: Yama's catalogue only (fetchCatalogAlbumDetails, kept for a minute like artists). */
export async function fetchDiscoverAlbumDetails(albumId: number | string): Promise<DeezerReleaseDetail | null> {
  return cachedDiscover(`album:${albumId}`, () => fetchCatalogAlbumDetails(albumId));
}

/** Starts loading the Discover page a palette result opens, before it is picked. */
export function prefetchDiscoverPage(kind: 'artist' | 'album', id: number | string | undefined): void {
  if (id === undefined || id === null || id === '') return;
  const load = kind === 'artist' ? fetchDiscoverArtistDetails(id) : fetchDiscoverAlbumDetails(id);
  void load.catch(() => {});
}

export function discoverAlbumToNode(album: DeezerReleaseDetail): LibraryNode {
  const nodeId = `discover:album:${album.id}`;
  const tracks: Track[] = (album.tracks || []).map((t, idx) => {
    const rawDzId = t.mbid ? t.mbid.replace(/^deezer-/, '') : '';
    const numericId = rawDzId && !isNaN(Number(rawDzId)) ? -Math.abs(Number(rawDzId)) : -(idx + 1);
    return {
      id: numericId,
      node_id: nodeId,
      t: t.title,
      a: t.artist || album.artist,
      al: t.album || album.title,
      y: t.year || album.year || 0,
      f: t.format || album.format || 'Digital',
      c: t.catalog_no || album.catalog_no || '—',
      bc: t.barcode || album.barcode || '—',
      mb: t.mbid || (rawDzId ? `deezer-${rawDzId}` : ''),
      isrc: t.isrc && t.isrc !== '—' ? t.isrc : '',
      len: t.length || 0,
      bpm: t.bpm || 0,
      key: t.key || '',
      sort_order: idx + 1,
      cover_url: t.cover_url || album.cover_url || '',
    };
  });

  return {
    id: nodeId,
    parent_id: null,
    type: 'Album',
    name: album.title,
    sort_order: 0,
    cover_url: album.cover_url,
    children: [],
    tracks,
  };
}

/** Discover releases the catalogue said it holds no tracks for (an artist response's `tracks: []`). */
export const discoverReleasesWithoutTracks = new Set<string>();

export function discoverArtistToNode(artist: DiscoverArtistDetails): LibraryNode {
  const nodeId = `discover:artist:${artist.id}`;
  // Tracklists that came with the artist (?tracks=1). Deezer ids where it gave them; a made-up id that an
  // earlier release already has is replaced (as the page's discoverFill does for releases it loads)
  const used = new Set<number>();
  let nextFree = -1;
  const uniqueIds = (tracks: Track[]) =>
    tracks.map(t => {
      if (!used.has(t.id)) {
        used.add(t.id);
        return t;
      }
      while (used.has(nextFree)) nextFree -= 1;
      used.add(nextFree);
      return { ...t, id: nextFree };
    });

  // A discography can list one release twice (same id): keep the first, so the page and its rows stay distinct
  const seenAlbums = new Set<string>();
  const albums = (artist.albums || []).filter(alb => {
    const key = String(alb.id);
    if (seenAlbums.has(key)) return false;
    seenAlbums.add(key);
    return true;
  });
  const children: LibraryNode[] = albums.map((alb, idx) => {
    const id = `discover:album:${alb.id}`;
    if (Array.isArray(alb.tracks) && alb.tracks.length === 0) discoverReleasesWithoutTracks.add(id);
    else discoverReleasesWithoutTracks.delete(id);
    const tracks = alb.tracks?.length
      ? uniqueIds(discoverAlbumToNode({ ...alb, cover_url: alb.thumb, tracks: alb.tracks } as DeezerReleaseDetail).tracks)
      : [];
    return {
      id,
      parent_id: nodeId,
      type: 'Album',
      name: alb.title,
      sort_order: idx,
      cover_url: alb.thumb,
      children: [],
      tracks,
      ...((alb.year ? { year: alb.year } : {}) as any),
      ...((alb.format ? { format: alb.format } : {}) as any),
      ...((alb.track_count ? { trackCount: alb.track_count } : {}) as any),
    };
  });

  return {
    id: nodeId,
    parent_id: null,
    type: 'Artist',
    name: artist.name,
    sort_order: 0,
    cover_url: artist.picture,
    children,
    tracks: [],
  };
}

export async function deduplicateAlbum(albumId: string): Promise<{
  success: boolean;
  removedCount: number;
  remainingCount: number;
}> {
  if (await isLibraryOnServer()) {
    const res = await apiFetch(`${API_BASE}/albums/${encodeURIComponent(albumId)}/deduplicate`, {
      method: 'POST',
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error || `Failed to deduplicate album (${res.status})`);
    }
    return await res.json();
  }

  const res = await clientDeduplicateAlbum(albumId);
  return { success: true, ...res };
}

export async function syncAlbumTracklist(albumId: string): Promise<{
  success: boolean;
  addedCount: number;
  updatedCount: number;
  removedCount: number;
  totalTracks: number;
  albumTitle: string;
  artistName: string;
}> {
  if (await isLibraryOnServer()) {
    const res = await apiFetch(`${API_BASE}/albums/${encodeURIComponent(albumId)}/sync-tracklist`, {
      method: 'POST',
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error || `Failed to sync album tracklist (${res.status})`);
    }
    return await res.json();
  }

  const albumNode = await clientGetNodeById(albumId);
  if (!albumNode) throw new Error('Album node not found');

  const dedupRes = await clientDeduplicateAlbum(albumId);
  const localTracks = await clientGetTracksByNodeId(albumId);
  let artistName = localTracks[0]?.a || '';
  if (!artistName && albumNode.parent_id) {
    const parent = await clientGetNodeById(albumNode.parent_id);
    if (parent && parent.type === 'Artist') artistName = parent.name;
  }

  let releases = await browserSearchDeezerReleases(
    artistName ? `${artistName} ${albumNode.name}` : albumNode.name
  );
  if (!releases || releases.length === 0) {
    releases = await browserSearchDeezerReleases(albumNode.name);
  }
  if (!releases || releases.length === 0 || !releases[0]) {
    throw new Error(`No matching release found for "${albumNode.name}"`);
  }

  const normAlbum = normalizeAlbumName(albumNode.name);
  const normArt = normalizeArtistName(artistName);
  let bestRelease = releases[0];
  for (const rel of releases) {
    const relNormTitle = normalizeAlbumName(rel.title);
    const relNormArtist = normalizeArtistName(rel.artist);
    if (
      relNormTitle === normAlbum &&
      (!normArt || relNormArtist.includes(normArt) || normArt.includes(relNormArtist))
    ) {
      bestRelease = rel;
      break;
    }
  }

  const releaseDetails = await browserGetDeezerReleaseDetails(bestRelease.id);
  if (!releaseDetails || !releaseDetails.tracks || releaseDetails.tracks.length === 0) {
    throw new Error('Official tracklist could not be retrieved from Deezer');
  }

  const officialTracks = releaseDetails.tracks;
  let addedCount = 0;
  let updatedCount = 0;

  const currentLocal = await clientGetTracksByNodeId(albumId);
  const matchedLocalTrackIds = new Set<number>();
  const matchedOfficialIndices = new Set<number>();

  // Pass 1: Match by ISRC
  for (let i = 0; i < officialTracks.length; i++) {
    const offTr = officialTracks[i];
    if (!offTr) continue;
    if (offTr.isrc && offTr.isrc.length === 12 && offTr.isrc !== '—') {
      const localMatch = currentLocal.find(
        lt => !matchedLocalTrackIds.has(lt.id) && lt.isrc && lt.isrc.trim().toUpperCase() === offTr.isrc.trim().toUpperCase()
      );
      if (localMatch) {
        matchedLocalTrackIds.add(localMatch.id);
        matchedOfficialIndices.add(i);
        await clientUpdateTrack(localMatch.id, {
          sort_order: i + 1,
          len: offTr.length > 0 ? offTr.length : localMatch.len,
          y: releaseDetails.year || localMatch.y,
          cover_url: offTr.cover_url || releaseDetails.cover_url || localMatch.cover_url,
          mb: offTr.mbid || localMatch.mb,
          bpm: offTr.bpm || localMatch.bpm,
          isrc: offTr.isrc,
        });
        updatedCount++;
      }
    }
  }

  // Pass 2: Match by Deezer ID (mbid)
  for (let i = 0; i < officialTracks.length; i++) {
    if (matchedOfficialIndices.has(i)) continue;
    const offTr = officialTracks[i];
    if (!offTr?.mbid) continue;
    const localMatch = currentLocal.find(
      lt => !matchedLocalTrackIds.has(lt.id) && lt.mb === offTr.mbid
    );
    if (localMatch) {
      matchedLocalTrackIds.add(localMatch.id);
      matchedOfficialIndices.add(i);
      await clientUpdateTrack(localMatch.id, {
        sort_order: i + 1,
        len: offTr.length > 0 ? offTr.length : localMatch.len,
        y: releaseDetails.year || localMatch.y,
        cover_url: offTr.cover_url || releaseDetails.cover_url || localMatch.cover_url,
        bpm: offTr.bpm || localMatch.bpm,
        isrc: offTr.isrc && offTr.isrc !== '—' ? offTr.isrc : localMatch.isrc,
      });
      updatedCount++;
    }
  }

  // Pass 3: Match by normalized title
  for (let i = 0; i < officialTracks.length; i++) {
    if (matchedOfficialIndices.has(i)) continue;
    const offTr = officialTracks[i];
    if (!offTr) continue;
    const offNorm = normalizeTrackTitle(offTr.title);
    const localMatch = currentLocal.find(
      lt => !matchedLocalTrackIds.has(lt.id) && normalizeTrackTitle(lt.t) === offNorm
    );
    if (localMatch) {
      matchedLocalTrackIds.add(localMatch.id);
      matchedOfficialIndices.add(i);
      await clientUpdateTrack(localMatch.id, {
        sort_order: i + 1,
        len: offTr.length > 0 ? offTr.length : localMatch.len,
        y: releaseDetails.year || localMatch.y,
        cover_url: offTr.cover_url || releaseDetails.cover_url || localMatch.cover_url,
        mb: offTr.mbid || localMatch.mb,
        bpm: offTr.bpm || localMatch.bpm,
        isrc: offTr.isrc && offTr.isrc !== '—' ? offTr.isrc : localMatch.isrc,
      });
      updatedCount++;
    }
  }

  // Pass 4: Insert missing tracks
  for (let i = 0; i < officialTracks.length; i++) {
    if (matchedOfficialIndices.has(i)) continue;
    const offTr = officialTracks[i];
    if (!offTr) continue;
    await clientCreateTrack(albumId, {
      t: offTr.title,
      a: offTr.artist || artistName || releaseDetails.artist,
      al: albumNode.name,
      y: releaseDetails.year || 0,
      f: 'Digital',
      c: '—',
      bc: releaseDetails.barcode || '—',
      mb: offTr.mbid || '',
      isrc: offTr.isrc && offTr.isrc !== '—' ? offTr.isrc : '',
      len: offTr.length || 0,
      bpm: offTr.bpm || 0,
      key: '',
      sort_order: i + 1,
      cover_url: offTr.cover_url || releaseDetails.cover_url || '',
    });
    addedCount++;
  }

  // Pass 5: Re-number unmatched local tracks to the end
  const remainingLocal = currentLocal.filter(lt => !matchedLocalTrackIds.has(lt.id));
  for (let idx = 0; idx < remainingLocal.length; idx++) {
    const lt = remainingLocal[idx];
    if (lt) {
      await clientUpdateTrack(lt.id, { sort_order: officialTracks.length + idx + 1 });
    }
  }

  // Pass 6: Update album cover if empty
  if ((!albumNode.cover_url || albumNode.cover_url.trim() === '') && releaseDetails.cover_url) {
    await clientUpdateNode(albumId, { cover_url: releaseDetails.cover_url });
  }

  const finalTracks = await clientGetTracksByNodeId(albumId);
  return {
    success: true,
    addedCount,
    updatedCount,
    removedCount: dedupRes.removedCount,
    totalTracks: finalTracks.length,
    albumTitle: albumNode.name,
    artistName: artistName || releaseDetails.artist,
  };
}

export interface ResolvedShareLinksResult {
  universal?: string;
  spotify?: string;
  apple?: string;
  deezer?: string;
  ytmusic?: string;
  youtube?: string;
  discogs?: string;
  musicbrainz?: string;
  tidal?: string;
  amazon?: string;
  isDirect: boolean;
}

export async function resolveShareLinksApi(params: {
  type: 'track' | 'album' | 'artist';
  title: string;
  artist?: string;
  album?: string;
  isrc?: string;
  mb?: string;
}): Promise<ResolvedShareLinksResult | null> {
  if (await isBackendAvailable()) {
    try {
      const q = new URLSearchParams();
      q.set('type', params.type);
      q.set('title', params.title);
      if (params.artist) q.set('artist', params.artist);
      if (params.album) q.set('album', params.album);
      if (params.isrc) q.set('isrc', params.isrc);
      if (params.mb) q.set('mb', params.mb);

      const res = await apiFetch(`${API_BASE}/share/resolve?${q.toString()}`);
      if (res.ok) {
        const data = await res.json();
        if (data?.success && data?.links) {
          return data.links as ResolvedShareLinksResult;
        }
      }
    } catch {}
  }

  return browserResolveShareLinks(params);
}

const mediaNewsMemoryCache = new Map<string, MediaNewsResponse>();
const MEDIA_LIVE_STORAGE_KEY = 'fmsort_media_wire_live_cache_v1';

export function getCachedMediaNews(date?: string | null): MediaNewsResponse | null {
  const key = date?.trim() || 'live';
  const mem = mediaNewsMemoryCache.get(key);
  if (mem) return mem;
  if (key === 'live' && typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(MEDIA_LIVE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as MediaNewsResponse;
        if (parsed && Array.isArray(parsed.rankedWire) && parsed.rankedWire.length > 0) {
          mediaNewsMemoryCache.set('live', parsed);
          return parsed;
        }
      }
    } catch {}
  }
  return null;
}

export async function fetchMediaNews(options?: {
  refresh?: boolean;
  date?: string;
}): Promise<MediaNewsResponse> {
  const params = new URLSearchParams();
  if (options?.refresh) params.set('refresh', '1');
  if (options?.date) params.set('date', options.date);
  const qs = params.toString() ? `?${params.toString()}` : '';
  const res = await apiFetch(`${API_BASE}/media/news${qs}`);
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Failed to load media news (${res.status})`);
  }
  const payload = (await res.json()) as MediaNewsResponse;
  const key = options?.date?.trim() || 'live';
  mediaNewsMemoryCache.set(key, payload);
  if (key === 'live' && typeof window !== 'undefined') {
    try {
      localStorage.setItem(MEDIA_LIVE_STORAGE_KEY, JSON.stringify(payload));
    } catch {}
  }
  return payload;
}

export async function prefetchMediaNews(): Promise<void> {
  try {
    await fetchMediaNews();
  } catch {}
}

export async function fetchMediaArchives(): Promise<MediaArchiveSummary[]> {
  const res = await apiFetch(`${API_BASE}/media/archives`);
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  return Array.isArray(data?.archives) ? (data.archives as MediaArchiveSummary[]) : [];
}

// ==========================================
// Social: usernames, public profiles, follows (server only; signed-out visitors can look but not follow)
// ==========================================

/** A social call. Failures throw with the server's words, so they can be shown as they are. */
async function socialRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(url, init).catch(() => null);
  if (!res) throw new Error('Could not reach the server');
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error || `The server could not do that (${res.status})`), { status: res.status });
  return data as T;
}

const userPath = (username: string) => `${API_BASE}/users/${encodeURIComponent(username)}`;

export function fetchPublicProfile(username: string): Promise<{ profile: PublicProfile }> {
  return socialRequest(userPath(username));
}

export function fetchPublicLibrary(username: string): Promise<{ tree: LibraryNode[] }> {
  return socialRequest(`${userPath(username)}/library`);
}

/** Saves how your profile is arranged (sections, your own top picks, folders kept off it). */
export function saveProfileLayout(layout: import('./services/profileLayout').ProfileLayout): Promise<{ layout: import('./services/profileLayout').ProfileLayout }> {
  return socialRequest(`${API_BASE}/social/profile-layout`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ layout }),
  });
}

/**
 * Artwork for artists and albums a page shows without any, in the order asked: the image URL, '' for none
 * (yet), null while a background job looks for it. Anyone can ask; it is how the service fills gaps.
 */
export function requestArt(items: Array<{ kind: 'artist' | 'album'; artist: string; album?: string; broken?: string }>): Promise<{ results: Array<string | null> }> {
  return socialRequest(`${API_BASE}/art?items=${encodeURIComponent(JSON.stringify(items))}`);
}

/** Smart healing (server/heal/): what this page shows as missing. Anyone may ask; answers per item. */
export interface HealAnswer {
  status: 'pending' | 'fixed' | 'none' | 'held';
  value?: unknown;
}
export function requestHeal(items: Array<Record<string, unknown>>): Promise<{ results: HealAnswer[] }> {
  return socialRequest(`${API_BASE}/heal?items=${encodeURIComponent(JSON.stringify(items))}`);
}

export type HealReportReason = 'missing-tracks' | 'wrong-art' | 'wrong-info' | 'duplicate' | 'other';
export interface HealReportTarget {
  type: 'artist' | 'album' | 'track';
  id?: string;
  name: string;
  artist?: string;
  album?: string;
  cover?: string;
}
/** "Report a problem" (accounts only): queues a fix at the top of the queue; the outcome arrives as a notification. */
export function reportHealProblem(target: HealReportTarget, reason: HealReportReason, details = ''): Promise<{ id: string; status: string; queued: number }> {
  return socialRequest(`${API_BASE}/heal/report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target, reason, details }),
  });
}

export function fetchPeople(
  username: string,
  kind: PeopleListKind,
  offset = 0,
  opts: { q?: string; exceptFriends?: boolean; limit?: number } = {}
): Promise<{ people: PersonSummary[]; more: boolean; total?: number }> {
  const params = new URLSearchParams({ offset: String(offset) });
  if (opts.limit) params.set('limit', String(opts.limit));
  if (opts.q?.trim()) params.set('q', opts.q.trim());
  if (opts.exceptFriends) params.set('except', 'friends');
  return socialRequest(`${userPath(username)}/${kind}?${params}`);
}

export function searchPeople(query: string): Promise<{ people: PersonSummary[] }> {
  return socialRequest(`${API_BASE}/users/search?q=${encodeURIComponent(query)}`);
}

/** People to look at with nothing typed: newest first, and anyone waiting for a follow back before them. */
export function discoverPeople(): Promise<{ people: PersonSummary[] }> {
  return socialRequest(`${API_BASE}/users/discover`);
}

export function setFollowing(username: string, follow: boolean): Promise<{ relation: SocialRelation }> {
  return socialRequest(`${userPath(username)}/follow`, { method: follow ? 'PUT' : 'DELETE' });
}

export function removeFollower(username: string): Promise<{ relation: SocialRelation }> {
  return socialRequest(`${userPath(username)}/follower`, { method: 'DELETE' });
}

// ---- Privacy, notifications, blocks and reports (your own; signed out these answer 401) ----

export function fetchPrivacy(): Promise<{ privacy: PrivacySettings; offline?: boolean }> {
  return socialRequest(`${API_BASE}/social/privacy`);
}

export function savePrivacy(patch: Partial<PrivacySettings>): Promise<{ privacy: PrivacySettings }> {
  return socialRequest(`${API_BASE}/social/privacy`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ privacy: patch }),
  });
}

export function fetchNotifications(before = ''): Promise<{ notifications: SocialNotification[]; unread: number; more: boolean }> {
  return socialRequest(`${API_BASE}/social/notifications${before ? `?before=${encodeURIComponent(before)}` : ''}`);
}

export function fetchUnreadNotifications(): Promise<{ unread: number }> {
  return socialRequest(`${API_BASE}/social/notifications/unread`);
}

/** Marks the given notifications read, or all of them with no ids. */
export function markNotificationsRead(ids: string[] = []): Promise<{ unread: number }> {
  return socialRequest(`${API_BASE}/social/notifications/read`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
}

/** Your own level, XP breakdown and trust (null when it can't be computed). */
export function fetchOwnLevel(): Promise<{ level: import('./services/levels').OwnLevel | null }> {
  return socialRequest(`${API_BASE}/social/level`);
}

export function fetchBlocked(): Promise<{ blocked: { username: string; displayName: string; avatarUrl: string; blockedAt: string }[] }> {
  return socialRequest(`${API_BASE}/social/blocks`);
}

export function setBlocked(username: string, blocked: boolean): Promise<{ blocked: boolean }> {
  return socialRequest(`${userPath(username)}/block`, { method: blocked ? 'PUT' : 'DELETE' });
}

export interface FriendRating {
  username: string;
  displayName: string;
  avatarUrl: string;
  /** 0..100, or null (a Standout with no score). */
  rating: number | null;
  isPick: boolean;
  /** Albums: Standouts they marked on it. */
  standouts: number;
  /** Albums with no score of their own: the average of their track scores. Artists with none: the average of what they rated by them. */
  fromTracks: boolean;
  ratedAt: string | null;
  /** Their own row the rating is on, for reactions. Absent for averages of other things. */
  target?: { type: 'album' | 'artist' | 'track'; id: string };
  /** Reactions on it (from the page summary). */
  reactions?: import('./services/socialEverywhere').ReactionSummary;
  /** Artist pages: what else they rated by this artist. */
  works?: {
    albums: number;
    tracks: number;
    standouts: number;
    avg: number | null;
    items: { kind: 'album' | 'track'; name: string; album: string; rating: number | null; isPick: boolean }[];
  };
}

export interface FriendRatingsQuery {
  kind: 'album' | 'artist' | 'track';
  name: string;
  artist?: string;
  isrc?: string;
  mbid?: string;
  keys?: string[];
}

/** Ratings of the same album, artist or track by people you follow who let you see them. */
export function fetchFriendRatings(q: FriendRatingsQuery): Promise<{ people: FriendRating[]; count: number; avg: number | null }> {
  const p = new URLSearchParams({ kind: q.kind, name: q.name });
  if (q.artist) p.set('artist', q.artist);
  if (q.isrc) p.set('isrc', q.isrc);
  if (q.mbid) p.set('mbid', q.mbid);
  if (q.keys?.length) p.set('keys', q.keys.slice(0, 40).join(','));
  return socialRequest(`${API_BASE}/social/friend-ratings?${p}`);
}

export interface TasteRow {
  kind: 'album' | 'artist' | 'track';
  name: string;
  artist: string;
  album: string;
  cover: string;
  /** 0..100, or null where that side has no rating (a Standout alone, or not rated). */
  theirs: number | null;
  yours: number | null;
  theirPick: boolean;
  yourPick: boolean;
}

export type TasteMatch =
  | {
      available: true;
      /** 0..100, or null with too little in common. */
      score: number | null;
      shared: number;
      favourites: TasteRow[];
      disagreements: TasteRow[];
      theyLove: TasteRow[];
      youLove: TasteRow[];
    }
  | { available: false; reason: 'private' | 'self' };

/** How your ratings compare with someone's (only ratings they let you see). Signed in only. */
export function fetchTasteMatch(username: string): Promise<TasteMatch> {
  return socialRequest(`${API_BASE}/social/taste/${encodeURIComponent(username)}`);
}

export interface TastePerson {
  username: string;
  displayName: string;
  avatarUrl: string;
  score: number;
  shared: number;
}

/** People you don't follow yet, best taste match first. */
export function fetchTastePeople(limit = 30): Promise<{ people: TastePerson[]; computedAt: string | null }> {
  return socialRequest(`${API_BASE}/social/taste-people?limit=${limit}`);
}

export interface ActivityItem {
  id: string;
  kind: 'rated' | 'standout' | 'crate' | 'note' | 'follow' | 'show';
  createdAt: string;
  self: boolean;
  actor: { username: string; displayName: string; avatarUrl: string };
  subject: {
    type: 'album' | 'artist' | 'track' | 'crate' | 'user' | 'event';
    id: string;
    name: string;
    artist: string;
    album: string;
    cover: string;
    rating: number | null;
    isPick: boolean;
    note: string;
    exists: boolean;
  };
  target?: { username: string; displayName: string; avatarUrl: string };
  context?: { yourRating: number | null; youStandout: boolean };
  /** Shows (Live): the show as it is now, and what they said about it. */
  event?: LiveEvent;
  attending?: AttendanceStatus;
  /** Ratings, Standouts and shows: reactions on it. */
  reactions?: import('./services/socialEverywhere').ReactionSummary;
}

/** The Activity feed: you and the people you follow, newest first. `before` is the last page's `next`. */
export function fetchActivity(before = '', limit = 50): Promise<{ items: ActivityItem[]; next: string | null }> {
  const p = new URLSearchParams({ limit: String(limit) });
  if (before) p.set('before', before);
  return socialRequest(`${API_BASE}/social/activity?${p}`);
}

export interface SentReport {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  reason: ReportReason;
  createdAt: string;
}

/** Reports you have sent, newest first. */
export function fetchMyReports(): Promise<{ reports: SentReport[] }> {
  return socialRequest(`${API_BASE}/social/reports`);
}

export function reportProfile(username: string, reason: ReportReason, details = ''): Promise<{ id: string }> {
  return socialRequest(`${userPath(username)}/report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason, details }),
  });
}

export function checkUsernameAvailable(username: string): Promise<{ username: string; available: boolean; problem: string }> {
  return socialRequest(`${API_BASE}/users/check?username=${encodeURIComponent(username)}`);
}

export function changeUsername(username: string): Promise<{ username: string }> {
  return socialRequest(`${API_BASE}/auth/username`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  });
}

// ------------------------------------------------------------------ social everywhere

export interface SocialPerson {
  username: string;
  displayName: string;
  avatarUrl: string;
}

/** What a page sends: what it is, and (crates, albums, Recently Played) the tracks, artists and albums in it. */
export interface PageSocialScope {
  kind: 'album' | 'artist' | 'track' | 'crate' | 'recent';
  name?: string;
  artist?: string;
  isrc?: string;
  mbid?: string;
  keys?: string[];
  tracks?: { k: string; t: string; a: string; al?: string; isrc?: string; mbid?: string }[];
  artists?: string[];
  albums?: { name: string; artist: string }[];
}

export interface PageSocialRecent {
  person: SocialPerson;
  kind: 'rated' | 'standout' | 'added';
  type: 'album' | 'artist' | 'track';
  name: string;
  artist: string;
  album: string;
  cover: string;
  rating: number | null;
  tracks?: number;
  at: string;
}

export interface PageSocialData {
  ratings: { people: FriendRating[]; count: number; avg: number | null } | null;
  standouts: Record<string, { count: number; people: SocialPerson[] }>;
  recent: PageSocialRecent[];
  gaps: { person: SocialPerson; theirs: number; yours: number; diff: number }[];
  ask: { person: SocialPerson; line: string; weight: number }[];
  alsoPlayed: { person: SocialPerson; shared: number; items: { name: string; artist: string; cover: string }[] }[];
  yours: number | null;
}

/** Everything social one page shows, in one call. Signed-in accounts only. */
export function fetchPageSocial(scope: PageSocialScope): Promise<PageSocialData> {
  return socialRequest(`${API_BASE}/social/page`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(scope),
  });
}

/** Reacts to someone's rating or Standout; `reaction: null` takes it back. */
export function setReaction(input: {
  owner: string;
  subjectType: import('./services/socialEverywhere').SocialSubjectType;
  subjectId: string;
  reaction: import('./services/socialEverywhere').ReactionKey | null;
}): Promise<{ reactions: import('./services/socialEverywhere').ReactionSummary }> {
  return socialRequest(`${API_BASE}/social/reactions`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export interface SendSubject {
  type: 'album' | 'artist' | 'track' | 'event';
  /** Shows: which one (the server fills in the rest), and its date and time at the venue. */
  eventId?: string;
  date?: string;
  time?: string | null;
  status?: import('./services/live').LiveStatus;
  name: string;
  artist: string;
  album: string;
  cover: string;
  isrc?: string;
  mbid?: string;
}

/** People you can send music to right now. */
export function fetchSendTargets(): Promise<{ people: SocialPerson[] }> {
  return socialRequest(`${API_BASE}/social/send-targets`);
}

export function sendMusicTo(to: string[], subject: SendSubject, note: string): Promise<{ sent: string[]; refused: string[] }> {
  return socialRequest(`${API_BASE}/social/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ to, subject, note }),
  });
}

export interface InboxItem {
  id: string;
  from: SocialPerson;
  subject: SendSubject;
  note: string;
  createdAt: string;
  done: boolean;
}

export function fetchInbox(show: 'open' | 'all' = 'open', before = ''): Promise<{ items: InboxItem[]; open: number; next: string | null }> {
  const p = new URLSearchParams({ show });
  if (before) p.set('before', before);
  return socialRequest(`${API_BASE}/social/inbox?${p}`);
}

export function markInboxDone(id: string, done = true): Promise<{ ok: boolean }> {
  return socialRequest(`${API_BASE}/social/inbox/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ done }),
  });
}

export function fetchInboxAudience(): Promise<{ audience: import('./services/socialEverywhere').InboxAudience }> {
  return socialRequest(`${API_BASE}/social/inbox-settings`);
}

export function saveInboxAudience(audience: import('./services/socialEverywhere').InboxAudience): Promise<{ audience: import('./services/socialEverywhere').InboxAudience }> {
  return socialRequest(`${API_BASE}/social/inbox-settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audience }),
  });
}

/** All or nothing: an offline account takes no part in anything social (server/socialSafety.ts isOffline). */
export function saveSocialOffline(offline: boolean): Promise<{ offline: boolean }> {
  return socialRequest(`${API_BASE}/social/offline`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ offline }),
  });
}

// ---- Live: concerts and festivals (server/live/). Server only: signed out you can look, marking needs an account ----

const liveQuery = (params: Record<string, string | number | boolean | null | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, v === true ? '1' : String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
const viewerZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || '';

/** Where to look: a place from the list, or a position already rounded to about 5 km (roundPosition). */
export interface LiveWhere {
  place?: number;
  near?: { lat: number; lng: number };
}
const whereParams = (w?: LiveWhere) => (w?.place ? { place: w.place } : w?.near ? { near: `${w.near.lat},${w.near.lng}` } : {});

export interface LiveResults {
  events: LiveEvent[];
  total: number;
  next: number | null;
  genres: string[];
}
export interface LiveHome {
  available: boolean;
  prefs: LivePrefs;
  place: LivePlace | null;
  nearby: LiveResults | null;
  forYou: LiveEvent[];
  elsewhere: LiveEvent[];
  friends: LiveEvent[];
  mine: LiveEvent[];
  /** Shows you said you'd go to that have been: were you there? */
  ask: LiveEvent[];
  coverage: LiveCoverage;
}
export interface LiveSearchParams extends LiveWhere {
  q?: string;
  radius?: number;
  when?: string;
  from?: string;
  to?: string;
  artist?: string;
  mbid?: string;
  venue?: string;
  kind?: string;
  genre?: string;
  library?: boolean;
  friends?: boolean;
  onsale?: boolean;
  free?: boolean;
  sort?: string;
  offset?: number;
}

export function fetchLiveHome(where?: LiveWhere, radius?: number): Promise<LiveHome> {
  return socialRequest(`${API_BASE}/live${liveQuery({ ...whereParams(where), radius, tz: viewerZone() })}`);
}
export function searchLive({ place, near, ...rest }: LiveSearchParams): Promise<LiveResults & { available: boolean; coverage: LiveCoverage }> {
  return socialRequest(`${API_BASE}/live/events${liveQuery({ ...rest, ...whereParams({ place, near }), tz: viewerZone() })}`);
}
export interface LiveSuggestions {
  places: LivePlace[];
  artists: { name: string; mbid: string; shows: number; inLibrary: boolean }[];
  venues: { id: string; name: string; city: string; shows: number }[];
  festivals: { id: string; name: string; date: string; city: string }[];
}
export function suggestLive(q: string): Promise<LiveSuggestions> {
  return socialRequest(`${API_BASE}/live/suggest${liveQuery({ q })}`);
}
/** The town a rounded position is in. */
export function fetchLivePlace(near: { lat: number; lng: number }): Promise<{ place: LivePlace }> {
  return socialRequest(`${API_BASE}/live/place${liveQuery(whereParams({ near }))}`);
}
export interface LiveEventPageData {
  event: LiveEvent;
  /** Other shows by the same headliner. */
  more: LiveEvent[];
  reactions: Record<string, import('./services/socialEverywhere').ReactionSummary>;
}
export function fetchLiveEvent(id: string, where?: LiveWhere): Promise<LiveEventPageData> {
  return socialRequest(`${API_BASE}/live/events/${encodeURIComponent(id)}${liveQuery(whereParams(where))}`);
}
export interface AttendancePatch {
  /** null: no longer marked. */
  status?: AttendanceStatus | null;
  audience?: LiveAudience | null;
  company?: boolean;
  rating?: number | null;
  note?: string;
}
/** Marks a show for the signed-in account. Throws when it isn't saved. */
export function saveAttendance(id: string, patch: AttendancePatch): Promise<{ mine: MyAttendance | null; event: LiveEvent | null }> {
  return socialRequest(`${API_BASE}/live/events/${encodeURIComponent(id)}/attendance`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}
export interface ArtistShowsData {
  events: LiveEvent[];
  total: number;
  coverage: LiveCoverage;
}
export function fetchArtistShows(name: string, mbid = '', where?: LiveWhere, limit = 6): Promise<ArtistShowsData> {
  return socialRequest(`${API_BASE}/live/artist${liveQuery({ name, mbid, limit, ...whereParams(where) })}`);
}
export interface MarkedShow {
  event: LiveEvent;
  status: AttendanceStatus;
  company: boolean;
}
export function fetchMyShows(): Promise<{ upcoming: MarkedShow[]; past: MarkedShow[] }> {
  return socialRequest(`${API_BASE}/live/mine`);
}
/** Someone's shows, as far as they let you see. */
export function fetchPersonShows(username: string): Promise<{ upcoming: MarkedShow[]; past: MarkedShow[] }> {
  return socialRequest(`${API_BASE}/live/people/${encodeURIComponent(username)}`);
}
export function fetchLivePrefs(): Promise<{ prefs: LivePrefs }> {
  return socialRequest(`${API_BASE}/live/prefs`);
}
export function saveLivePrefs(patch: { homeId?: number | null; radiusKm?: number; units?: 'km' | 'mi'; alerts?: Partial<LiveAlerts> }): Promise<{ prefs: LivePrefs }> {
  return socialRequest(`${API_BASE}/live/prefs`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
}
