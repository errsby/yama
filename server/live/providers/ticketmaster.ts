/**
 * Ticketmaster Discovery API v2: area search, artists, tickets. Needs a key (TICKETMASTER_API_KEY).
 * https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/
 * Its terms allow storing listings only as long as needed to provide the service, so listings are refreshed
 * daily and dropped once past or gone (refresh.ts prune).
 */
import type { LiveStatus, SaleState } from '../../../src/services/live';
import { isLocalDate, isTimeZone } from '../../../src/services/live';
import { httpsUrl, num, str } from '../store';
import { liveGet } from './http';
import type { Listing, LiveProvider } from './types';

const BASE = 'https://app.ticketmaster.com/discovery/v2';
const key = () => (process.env.TICKETMASTER_API_KEY || '').trim();
const PAGE = 200;
/** The API stops at 1,000 results per query, so a year is asked for in slices. */
const MAX_PAGES = 5;
const WINDOWS_DAYS = [0, 10, 30, 75, 180, 400];

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';
/** The API takes a geohash. The point given is already rounded (refresh.ts areaCell). */
export function geohash(lat: number, lng: number, length = 7): string {
  let [latLo, latHi, lngLo, lngHi] = [-90, 90, -180, 180];
  let out = '';
  let bits = 0;
  let value = 0;
  let even = true;
  while (out.length < length) {
    if (even) {
      const mid = (lngLo + lngHi) / 2;
      if (lng >= mid) [value, lngLo] = [value * 2 + 1, mid];
      else [value, lngHi] = [value * 2, mid];
    } else {
      const mid = (latLo + latHi) / 2;
      if (lat >= mid) [value, latLo] = [value * 2 + 1, mid];
      else [value, latHi] = [value * 2, mid];
    }
    even = !even;
    if (++bits === 5) {
      out += BASE32[value];
      bits = 0;
      value = 0;
    }
  }
  return out;
}

const STATUS: Record<string, LiveStatus> = { canceled: 'cancelled', cancelled: 'cancelled', postponed: 'postponed', rescheduled: 'rescheduled' };

/** The widest picture that isn't a stock one, but not a huge file. */
function picture(images: unknown): string {
  const list = (Array.isArray(images) ? images : []).filter((i: any) => i && !i.fallback && httpsUrl(i.url));
  const best = list.sort((a: any, b: any) => Math.abs((a.width || 0) - 640) - Math.abs((b.width || 0) - 640) || Number(b.ratio === '16_9') - Number(a.ratio === '16_9'))[0] as any;
  return best ? httpsUrl(best.url) : '';
}

const real = (s: unknown) => (/^undefined$/i.test(str(s)) ? '' : str(s, 80));

export function parseTicketmaster(e: any, now = Date.now()): Listing | null {
  const start = e?.dates?.start;
  const date = str(start?.localDate, 10);
  if (!e?.id || !str(e.name) || e.test || !isLocalDate(date) || start?.dateTBD || start?.dateTBA) return null;
  const venue = e._embedded?.venues?.[0];
  const attractions = ((e._embedded?.attractions || []) as any[]).filter(a => str(a?.name) && !a.test);
  const cls = (e.classifications || []).find((c: any) => c?.primary) || e.classifications?.[0];
  const segment = str(cls?.segment?.name).toLowerCase();
  if (segment && segment !== 'music' && segment !== 'undefined') return null;
  // Parking, lockers and hospitality are sold as if they were shows
  if (/\b(parking|car park|locker|shuttle|camping add|upgrade only|hospitality package)\b/i.test(e.name) && attractions.length === 0) return null;
  const isFestival = /festival/i.test(`${cls?.type?.name || ''} ${cls?.subType?.name || ''}`) || (/\bfest(ival)?\b/i.test(e.name) && attractions.length !== 1);
  const endDate = str(e.dates?.end?.localDate, 10);
  const time = !start.noSpecificTime && !start.timeTBA ? str(start.localTime, 5) : '';
  const range = (e.priceRanges || []).find((p: any) => p?.type === 'standard') || e.priceRanges?.[0];
  const min = num(range?.min);
  const max = num(range?.max);
  const onSaleAt = Date.parse(e.sales?.public?.startDateTime || '') || null;
  const offSaleAt = Date.parse(e.sales?.public?.endDateTime || '') || null;
  const code = str(e.dates?.status?.code).toLowerCase();
  const sale: SaleState =
    min === 0 && max === 0 ? 'free' : onSaleAt && onSaleAt > now ? 'soon' : code === 'offsale' || (offSaleAt !== null && offSaleAt < now) ? 'offsale' : code === 'onsale' ? 'onsale' : '';
  const lat = num(venue?.location?.latitude);
  const lng = num(venue?.location?.longitude);
  const placed = lat !== null && lng !== null && (lat !== 0 || lng !== 0);
  const tz = [e.dates?.timezone, venue?.timezone].find(isTimeZone) || '';
  return {
    provider: 'ticketmaster',
    externalId: str(e.id, 60),
    url: httpsUrl(e.url),
    kind: isFestival ? 'festival' : 'concert',
    name: str(e.name, 240),
    status: STATUS[code] || 'scheduled',
    date,
    endDate: isLocalDate(endDate) && endDate > date ? endDate : null,
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : null,
    tz,
    venue: venue && (str(venue.name) || venue.city?.name)
      ? {
          externalId: str(venue.id, 60),
          name: str(venue.name, 160) || str(venue.city?.name, 120),
          address: str(venue.address?.line1, 200),
          city: str(venue.city?.name, 120),
          region: str(venue.state?.name, 120),
          country: str(venue.country?.countryCode, 2).toUpperCase(),
          lat: placed ? lat : null,
          lng: placed ? lng : null,
          tz,
        }
      : null,
    genre: real(cls?.genre?.name) === 'Other' ? '' : real(cls?.genre?.name),
    image: picture(e.images) || picture(attractions[0]?.images),
    price: min !== null && max !== null && max > 0 && /^[A-Z]{3}$/.test(str(range?.currency)) ? { min, max, currency: range.currency } : null,
    onSaleAt,
    sale,
    artists: attractions.slice(0, 80).map((a, i) => ({
      name: str(a.name, 160),
      mbid: str(a.externalLinks?.musicbrainz?.[0]?.id, 36).toLowerCase().match(/^[0-9a-f-]{36}$/)?.[0] || '',
      headliner: i === 0,
      image: picture(a.images),
    })),
  };
}

const get = (path: string, params: Record<string, string>) =>
  liveGet('ticketmaster', `${BASE}/${path}.json?${new URLSearchParams({ apikey: key(), locale: '*', ...params })}`);
const parseAll = (json: any): Listing[] => ((json?._embedded?.events || []) as any[]).map(e => parseTicketmaster(e)).filter((l): l is Listing => l !== null);
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}/, '');

export const ticketmaster: LiveProvider = {
  id: 'ticketmaster',
  label: 'Ticketmaster',
  priority: 1,
  configured: () => Boolean(key()),

  async area({ lat, lng, radiusKm }, onPage) {
    const from = Date.now() - 12 * 3_600_000;
    for (let w = 0; w < WINDOWS_DAYS.length - 1; w++) {
      const window = { startDateTime: iso(from + WINDOWS_DAYS[w]! * 86_400_000), endDateTime: iso(from + WINDOWS_DAYS[w + 1]! * 86_400_000) };
      for (let page = 0; page < MAX_PAGES; page++) {
        const json = await get('events', {
          geoPoint: geohash(lat, lng),
          radius: String(Math.round(radiusKm)),
          unit: 'km',
          classificationName: 'music',
          sort: 'date,asc',
          size: String(PAGE),
          page: String(page),
          ...window,
        });
        onPage(parseAll(json));
        if (page + 1 >= Number(json?.page?.totalPages || 0)) break;
      }
    }
  },

  async artist({ name, mbid }) {
    const found = await get('attractions', { keyword: name, classificationName: 'music', size: '20' });
    const same = ((found?._embedded?.attractions || []) as any[]).filter(a => {
      const id = str(a?.externalLinks?.musicbrainz?.[0]?.id).toLowerCase();
      if (mbid && id) return id === mbid;
      return str(a?.name).toLowerCase() === name.toLowerCase();
    });
    const out: Listing[] = [];
    for (const a of same.slice(0, 2)) {
      if (!Number(a?.upcomingEvents?._total ?? 1)) continue;
      out.push(...parseAll(await get('events', { attractionId: str(a.id, 60), sort: 'date,asc', size: String(PAGE) })));
    }
    return out;
  },

  async show(externalId) {
    const json = await get(`events/${encodeURIComponent(externalId)}`, {});
    return json ? parseTicketmaster(json) : null;
  },
};
