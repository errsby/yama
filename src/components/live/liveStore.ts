/**
 * What the Live page is showing, kept outside the page so Back returns to it as you left it, and shared with
 * the other places shows appear (artist pages, profiles, activity). Nothing here is saved, except a signed-out
 * visitor's place, radius and units, which stay in this browser.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  fetchLivePlace,
  fetchLivePrefs,
  fetchPersonShows,
  isLibraryOnServer,
  saveAttendance,
  saveLivePrefs,
  type AttendancePatch,
  type LiveHome,
  type LiveResults,
  type LiveWhere,
  type MarkedShow,
} from '../../api';
import { DEFAULT_LIVE_PREFS, roundPosition, type LiveCoverage, type LiveEvent, type LivePlace, type LivePrefs, type WhenKey } from '../../services/live';
import { onViewerChange } from '../../services/viewerCaches';

// ------------------------------------------------------------------ getting there

export const OPEN_LIVE_EVENT = 'yama:open-live';
export interface OpenLiveDetail {
  /** An event id, or nothing for the Live page itself. */
  event?: string;
  newTab?: boolean;
}
const open = (detail: OpenLiveDetail) => window.dispatchEvent(new CustomEvent<OpenLiveDetail>(OPEN_LIVE_EVENT, { detail }));

/** Opens a show's own page. */
export const openLiveEvent = (id: string, newTab = false) => open({ event: id, newTab });
/** Opens the Live page, on a search when one is given. */
export function openLive(filters?: Partial<LiveFilters>, place?: LivePlace | null): void {
  if (filters) setLive({ filters: { ...NO_FILTERS, ...filters }, ...(place !== undefined ? { place } : {}) });
  open({});
}

// ------------------------------------------------------------------ what the page shows

export interface LiveFilters {
  q: string;
  /** Picked from the suggestions, so a namesake isn't mixed in. */
  artist: string;
  mbid: string;
  venue: string;
  venueName: string;
  when: WhenKey;
  from: string;
  to: string;
  kind: '' | 'concert' | 'festival';
  genre: string;
  library: boolean;
  friends: boolean;
  onsale: boolean;
  free: boolean;
  sort: 'date' | 'distance' | 'relevance';
  /** "See all" from the front page: the list, with nothing filtered. */
  all: boolean;
}
export const NO_FILTERS: LiveFilters = {
  q: '', artist: '', mbid: '', venue: '', venueName: '', when: 'any', from: '', to: '', kind: '', genre: '', library: false, friends: false, onsale: false, free: false, sort: 'date', all: false,
};
/** Something is being looked for: the results list shows instead of the front page. */
export const isSearching = (f: LiveFilters) =>
  f.all || Boolean(f.q.trim() || f.artist || f.venue || f.kind || f.genre || f.library || f.friends || f.onsale || f.free) || f.when !== 'any';

export interface LiveState {
  filters: LiveFilters;
  /** undefined: not chosen yet (the saved place is used). null: anywhere. */
  place: LivePlace | null | undefined;
  prefs: LivePrefs;
  prefsReady: boolean;
  signedIn: boolean;
  home: LiveHome | null;
  results: (LiveResults & { key: string; coverage: LiveCoverage }) | null;
}

const LOCAL_KEY = 'yama:live';
const readLocal = (): LivePrefs => {
  try {
    const v = JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null') as Partial<LivePrefs> | null;
    if (v) return { ...DEFAULT_LIVE_PREFS, home: v.home?.id ? v.home : null, radiusKm: Number(v.radiusKm) || 50, units: v.units === 'mi' ? 'mi' : 'km' };
  } catch {}
  // Miles where roads are signed in miles
  return { ...DEFAULT_LIVE_PREFS, units: /-(US|GB|LR|MM)\b/.test(navigator.language || '') ? 'mi' : 'km' };
};

const fresh = (): LiveState => ({ filters: NO_FILTERS, place: undefined, prefs: DEFAULT_LIVE_PREFS, prefsReady: false, signedIn: false, home: null, results: null });
let state = fresh();
const listeners = new Set<() => void>();
export function setLive(patch: Partial<LiveState>): void {
  state = { ...state, ...patch };
  listeners.forEach(l => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const useLive = () => useSyncExternalStore(subscribe, () => state, () => state);
export const getLive = () => state;

let loadingPrefs: Promise<void> | null = null;
/** The saved place, radius and units: the account's, or this browser's when signed out. Asked for once. */
export function loadPrefs(): Promise<void> {
  if (state.prefsReady) return Promise.resolve();
  loadingPrefs ??= (async () => {
    const signedIn = await isLibraryOnServer().catch(() => false);
    const prefs = signedIn ? await fetchLivePrefs().then(r => r.prefs).catch(() => DEFAULT_LIVE_PREFS) : readLocal();
    setLive({ prefs, signedIn, prefsReady: true });
  })().finally(() => {
    loadingPrefs = null;
  });
  return loadingPrefs;
}
onViewerChange(() => {
  loadingPrefs = null;
  setLive(fresh());
});

/** Saves the place, radius, units or alerts. Signed in it throws when the server didn't save it. */
export async function changePrefs(patch: { home?: LivePlace | null; radiusKm?: number; units?: 'km' | 'mi'; alerts?: Partial<LivePrefs['alerts']> }): Promise<void> {
  if (await isLibraryOnServer()) {
    const { prefs } = await saveLivePrefs({ ...(patch.home !== undefined ? { homeId: patch.home?.id ?? null } : {}), radiusKm: patch.radiusKm, units: patch.units, alerts: patch.alerts });
    setLive({ prefs, home: patch.home !== undefined || patch.radiusKm ? null : state.home });
    return;
  }
  const { alerts: _alerts, ...rest } = patch;
  const prefs = { ...state.prefs, ...rest };
  localStorage.setItem(LOCAL_KEY, JSON.stringify({ home: prefs.home, radiusKm: prefs.radiusKm, units: prefs.units }));
  setLive({ prefs, home: patch.home !== undefined || patch.radiusKm ? null : state.home });
}

/** The place being looked at: chosen now, else the saved one, else anywhere. */
export const activePlace = (s: LiveState): LivePlace | null => (s.place === undefined ? s.prefs.home : s.place);
export const whereOf = (p: LivePlace | null): LiveWhere | undefined => (p ? { place: p.id } : undefined);

/**
 * Asks the browser where this device is (only ever from a tap), rounds it to about 5 km before it leaves the
 * device, and turns it into a town. Only the town is used from then on.
 */
export async function locate(): Promise<LivePlace> {
  if (!('geolocation' in navigator)) throw new Error('This browser can’t share its location. Type a town instead.');
  const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: false, maximumAge: 15 * 60_000, timeout: 15_000 })
  ).catch((err: GeolocationPositionError) => {
    throw new Error(err.code === 1 ? 'Location is turned off for this site. Type a town instead.' : 'Couldn’t find where you are. Type a town instead.');
  });
  return (await fetchLivePlace(roundPosition(pos.coords.latitude, pos.coords.longitude))).place;
}

// ------------------------------------------------------------------ marks, everywhere at once

const MARKED_EVENT = 'yama:live-marked';

const swap = (list: LiveEvent[], e: LiveEvent) => list.map(x => (x.id === e.id ? { ...x, mine: e.mine, people: x.people.length || e.people.length ? e.people : x.people } : x));

/** Marks a show and updates every list it is in. Throws when it isn't saved. */
export async function mark(id: string, patch: AttendancePatch): Promise<LiveEvent | null> {
  const res = await saveAttendance(id, patch);
  if (res.event) {
    const e = res.event;
    const h = state.home;
    const inMine = h?.mine.some(x => x.id === e.id);
    setLive({
      home: h && {
        ...h,
        nearby: h.nearby && { ...h.nearby, events: swap(h.nearby.events, e) },
        forYou: swap(h.forYou, e),
        elsewhere: swap(h.elsewhere, e),
        friends: swap(h.friends, e),
        mine: e.mine && !e.past ? (inMine ? swap(h.mine, e) : [...h.mine, e].sort((a, b) => a.date.localeCompare(b.date))) : h.mine.filter(x => x.id !== e.id),
        ask: h.ask.filter(x => x.id !== e.id || e.mine?.status === 'going'),
      },
      results: state.results && { ...state.results, events: swap(state.results.events, e) },
    });
    window.dispatchEvent(new CustomEvent(MARKED_EVENT, { detail: e }));
  }
  return res.event;
}

/** A list of shows that follows marks made elsewhere. */
export function useMarked(events: LiveEvent[] | null): LiveEvent[] | null {
  const [list, setList] = useState(events);
  useEffect(() => setList(events), [events]);
  useEffect(() => {
    const on = (e: Event) => setList(prev => prev && swap(prev, (e as CustomEvent<LiveEvent>).detail));
    window.addEventListener(MARKED_EVENT, on);
    return () => window.removeEventListener(MARKED_EVENT, on);
  }, []);
  return list;
}

/** How long to wait before asking again while the server is fetching listings, then it stops asking. */
export const UPDATE_WAITS = [3000, 5000, 9000, 15_000, 25_000];

/** Someone's shows, as far as they let you see; null while loading or when there are none. */
export function usePersonShows(username: string | undefined): { upcoming: LiveEvent[]; past: LiveEvent[] } | null {
  const [data, setData] = useState<{ username: string; upcoming: MarkedShow[]; past: MarkedShow[] } | null>(null);
  useEffect(() => {
    if (!username) return;
    let live = true;
    fetchPersonShows(username)
      .then(d => live && setData({ username, ...d }))
      .catch(() => live && setData(null));
    return () => {
      live = false;
    };
  }, [username]);
  if (!data || data.username !== username || (!data.upcoming.length && !data.past.length)) return null;
  return { upcoming: data.upcoming.map(m => m.event), past: data.past.map(m => m.event) };
}
