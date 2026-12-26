/**
 * MusicBrainz events: community-entered concerts and festivals, open data (CC0), no key. Worldwide but thin:
 * about 1,400 upcoming shows in all, so the whole list is read once a day, by date
 * range (a search gives at most 500 results). It has no ticket links or prices.
 * It asks for at most one request a second, which http.ts keeps well under.
 */
import { isLocalDate } from '../../../src/services/live';
import type { LiveStatus } from '../../../src/services/live';
import { nearestPlace, placeForArea } from '../places';
import { num, str } from '../store';
import { liveGet } from './http';
import { ProviderBusy, type Listing, type ListingVenue, type LiveProvider } from './types';

const BASE = 'https://musicbrainz.org/ws/2';
const PAGE = 100;
const PERFORMER = new Set(['main performer', 'support act', 'guest performer', 'orchestra', 'conductor', 'host']);
const HEADLINE = new Set(['main performer', 'orchestra']);

/** It is often busy for a moment: ask a few times before giving up on this run. */
async function get(path: string): Promise<any> {
  for (let i = 0; ; i++) {
    try {
      return await liveGet('musicbrainz', `${BASE}/${path}`);
    } catch (err) {
      if (!(err instanceof ProviderBusy) || i >= 5) throw err;
      await Bun.sleep(retryWaitMs * (i + 1));
    }
  }
}
let retryWaitMs = 5000;
export const setRetryWaitForTests = (ms: number): void => {
  retryWaitMs = ms;
};

const relations = (e: any): any[] => (Array.isArray(e?.relations) ? e.relations : []);

/** A place as MusicBrainz gives it. It names the town, not the country: that comes from the position. */
export function parsePlace(p: any): ListingVenue {
  const lat = num(p?.coordinates?.latitude);
  const lng = num(p?.coordinates?.longitude);
  const near = lat !== null && lng !== null ? nearestPlace(lat, lng) : null;
  const area = /city|municipality|town|village/i.test(str(p?.area?.type)) ? str(p?.area?.name, 120) : '';
  return {
    externalId: str(p?.id, 36),
    name: str(p?.name, 160),
    address: str(p?.address, 200),
    city: area || near?.name || str(p?.area?.name, 120),
    region: near?.region || '',
    country: near?.country || '',
    lat: near ? lat : null,
    lng: near ? lng : null,
    tz: near?.tz || '',
  };
}

export function parseMusicbrainz(e: any, places: Map<string, ListingVenue>): Listing | null {
  const type = str(e?.type);
  if (!e?.id || !str(e.name) || (type && type !== 'Concert' && type !== 'Festival')) return null;
  const date = str(e['life-span']?.begin, 10);
  const end = str(e['life-span']?.end, 10);
  if (!isLocalDate(date)) return null;
  // "Festival 2017" dated 2027 is a slip of the keyboard, not a show
  const years = (str(e.name).match(/\b(19|20)\d{2}\b/g) || []).map(Number);
  if (years.length && Math.max(...years) < Number(date.slice(0, 4)) - 1) return null;
  const performers = relations(e).filter(r => r?.artist?.name && PERFORMER.has(r.type));
  const byId = new Map<string, Listing['artists'][number]>();
  for (const r of [...performers.filter(r => HEADLINE.has(r.type)), ...performers.filter(r => !HEADLINE.has(r.type))]) {
    if (!byId.has(r.artist.id)) byId.set(r.artist.id, { name: str(r.artist.name, 160), mbid: str(r.artist.id, 36), headliner: HEADLINE.has(r.type), image: '' });
  }
  const placeRel = relations(e).find(r => r?.place?.id);
  const areaRel = relations(e).find(r => r?.area?.name);
  let venue: ListingVenue | null = placeRel ? places.get(placeRel.place.id) ?? parsePlace(placeRel.place) : null;
  const areaName = str(areaRel?.area?.name, 120);
  if ((!venue || venue.lat === null) && areaName) {
    const p = placeForArea(areaName);
    // Only the town is known: its centre places the show well enough to find it nearby
    venue = {
      externalId: venue?.externalId || `area:${str(areaRel.area.id, 36)}`,
      name: venue?.name || areaName,
      address: venue?.address || '',
      city: areaName,
      region: p?.region || '',
      country: p?.country || '',
      lat: p?.lat ?? null,
      lng: p?.lng ?? null,
      tz: p?.tz || '',
    };
  }
  const time = str(e.time, 5);
  const status: LiveStatus = e.cancelled === true ? 'cancelled' : 'scheduled';
  const festival = type === 'Festival';
  return {
    provider: 'musicbrainz',
    externalId: str(e.id, 36),
    url: `https://musicbrainz.org/event/${str(e.id, 36)}`,
    kind: festival ? 'festival' : 'concert',
    name: str(e.name, 240),
    status,
    date,
    endDate: isLocalDate(end) && end > date ? end : null,
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(time) && time !== '00:00' ? time : null,
    tz: venue?.tz || '',
    venue,
    genre: '',
    image: '',
    price: null,
    onSaleAt: null,
    sale: '',
    artists: [...byId.values()].slice(0, 80),
  };
}

/** Positions of the places these events are at (the event search names them only). */
async function placesFor(events: any[]): Promise<Map<string, ListingVenue>> {
  const ids = [...new Set(events.flatMap(e => relations(e).map(r => r?.place?.id).filter(Boolean)))] as string[];
  const out = new Map<string, ListingVenue>();
  for (let i = 0; i < ids.length; i += 60) {
    const q = `pid:(${ids.slice(i, i + 60).join(' OR ')})`;
    const json = await get(`place?query=${encodeURIComponent(q)}&fmt=json&limit=100`);
    for (const p of (json?.places || []) as any[]) if (p?.id) out.set(p.id, parsePlace(p));
  }
  return out;
}

const parseAll = async (events: any[]): Promise<Listing[]> => {
  const places = await placesFor(events);
  return events.map(e => parseMusicbrainz(e, places)).filter((l): l is Listing => l !== null);
};

/** A search gives at most this many results, whatever the offset */
const MOST = 500;
/**
 * The next two years as date ranges small enough to stay under that: weeks for two months (where most shows are), then
 * months for ten more, then the rest.
 */
export function feedWindows(now = Date.now()): [string, string][] {
  const day = (n: number): string => new Date(now + n * 86_400_000).toISOString().slice(0, 10);
  const out: [string, string][] = [];
  let at = -1; // yesterday: still today somewhere
  for (const days of [...Array<number>(8).fill(7), ...Array<number>(10).fill(30)]) {
    out.push([day(at), day(at + days - 1)]);
    at += days;
  }
  out.push([day(at), `${Number(day(0).slice(0, 4)) + 2}-12-31`]);
  return out;
}

export const musicbrainz: LiveProvider = {
  id: 'musicbrainz',
  label: 'MusicBrainz',
  priority: 2,
  configured: () => process.env.LIVE_MUSICBRAINZ !== 'false',

  /** `from` is where to carry on: the window's number × 1000, plus the offset in it. */
  async feed(from, onPage) {
    const windows = feedWindows();
    let offset = from % 1000;
    for (let w = Math.floor(from / 1000); w < windows.length; w++, offset = 0) {
      const [start, end] = windows[w]!;
      const q = encodeURIComponent(`begin:[${start} TO ${end}]`);
      while (offset + PAGE <= MOST) {
        const json = await get(`event?query=${q}&fmt=json&limit=${PAGE}&offset=${offset}`);
        const events = (json?.events || []) as any[];
        offset += PAGE;
        const more = events.length === PAGE && offset < Number(json?.count || 0) && offset + PAGE <= MOST;
        onPage(await parseAll(events), more ? w * 1000 + offset : (w + 1) * 1000);
        if (!more) break;
      }
    }
  },

  async show(externalId) {
    const json = await get(`event/${encodeURIComponent(externalId)}?inc=artist-rels+place-rels+area-rels&fmt=json`);
    return json ? ((await parseAll([json]))[0] ?? null) : null;
  },
};
