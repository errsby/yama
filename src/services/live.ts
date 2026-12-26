/**
 * Live: concerts and festivals. Shapes and small rules shared by the server (server/live/) and the web app.
 * No network and no storage here. Dates and times of a show are always the venue's own.
 */

export type LiveKind = 'concert' | 'festival';
export type LiveStatus = 'scheduled' | 'cancelled' | 'postponed' | 'rescheduled';
/** 'went' is "I was there": only for a show that has happened. */
export type AttendanceStatus = 'interested' | 'going' | 'went';
export type LiveAudience = 'public' | 'friends' | 'self';
export type SaleState = '' | 'onsale' | 'soon' | 'offsale' | 'free';

export interface LiveArtist {
  name: string;
  mbid: string;
  headliner: boolean;
  image: string;
  inLibrary?: boolean;
}

export interface LiveVenue {
  id: string;
  name: string;
  address: string;
  city: string;
  region: string;
  country: string;
  lat: number | null;
  lng: number | null;
}

export interface LivePerson {
  username: string;
  displayName: string;
  avatarUrl: string;
  status: AttendanceStatus;
  /** "Looking for company": they'd like someone to go with. */
  company: boolean;
  /** One past show's page: what they made of it, when their settings let you see it. */
  rating?: number | null;
  note?: string;
}

export interface MyAttendance {
  status: AttendanceStatus;
  /** null: follows the account's Shows privacy setting. */
  audience: LiveAudience | null;
  company: boolean;
  rating: number | null;
  note: string;
}

export interface LiveEvent {
  id: string;
  kind: LiveKind;
  name: string;
  status: LiveStatus;
  /** The venue's own calendar date, YYYY-MM-DD. */
  date: string;
  endDate: string | null;
  /** The venue's own clock, HH:MM, or null when no time was announced. */
  time: string | null;
  previousDate: string | null;
  tz: string;
  /** Exact start in ms, only when a time is known. */
  startsAt: number | null;
  past: boolean;
  venue: LiveVenue | null;
  genre: string;
  image: string;
  price: { min: number; max: number; currency: string } | null;
  sale: SaleState;
  onSaleAt: number | null;
  artists: LiveArtist[];
  distanceKm: number | null;
  ticketUrl: string;
  sources: { provider: string; label: string; url: string }[];
  /** Why it is suggested, in a few words, or ''. */
  reason: string;
  mine: MyAttendance | null;
  /** People you follow who let you see it. Never counts anyone hidden from you. */
  people: LivePerson[];
  /** Development example, never a real show. */
  example?: boolean;
}

export interface LivePlace {
  id: number;
  name: string;
  region: string;
  country: string;
  lat: number;
  lng: number;
}

/** How current the listings behind a page are. */
export interface LiveCoverage {
  /** updating: a refresh is on its way, ask again soon. limited: only the open community source is set up. */
  state: 'fresh' | 'updating' | 'stale';
  updatedAt: number | null;
  /** A ticketing source with area search is set up on this server. */
  listings: boolean;
  sources: string[];
}

export interface LiveAlerts {
  friends: boolean;
  nearby: boolean;
  changes: boolean;
  reminders: boolean;
}

export interface LivePrefs {
  /** Saved only when you choose to, always a town or city, never an exact position. */
  home: LivePlace | null;
  radiusKm: number;
  units: 'km' | 'mi';
  alerts: LiveAlerts;
}

export const DEFAULT_LIVE_PREFS: LivePrefs = {
  home: null,
  radiusKm: 50,
  units: 'km',
  alerts: { friends: true, nearby: true, changes: true, reminders: true },
};

export const LIVE_NOTE_MAX = 280;
export const RADIUS_MIN_KM = 5;
export const RADIUS_MAX_KM = 500;
/** What the radius control steps through, in the unit shown. */
export const RADIUS_STEPS = [5, 10, 25, 50, 100, 200, 300] as const;

export const isLiveAudience = (v: unknown): v is LiveAudience => v === 'public' || v === 'friends' || v === 'self';
export const isAttendanceStatus = (v: unknown): v is AttendanceStatus => v === 'interested' || v === 'going' || v === 'went';

export const isEventId = (v: unknown): v is string => typeof v === 'string' && /^ev_[a-f0-9]{16}$/.test(v);

// ------------------------------------------------------------------ places and distance

/**
 * A device position is rounded to a grid of about 5 km before it leaves the device. That is enough to find
 * shows nearby and too coarse to say where someone is.
 */
export const LOCATION_GRID = 0.05;
export function roundPosition(lat: number, lng: number, grid = LOCATION_GRID): { lat: number; lng: number } {
  const snap = (v: number) => Number((Math.round(v / grid) * grid).toFixed(2));
  return { lat: snap(lat), lng: snap(lng) };
}

const RAD = Math.PI / 180;
/** Great-circle distance in km. */
export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const dLat = (bLat - aLat) * RAD;
  const dLng = (bLng - aLng) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * RAD) * Math.cos(bLat * RAD) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const KM_PER_MILE = 1.609344;
export const toUnit = (km: number, units: 'km' | 'mi') => (units === 'mi' ? km / KM_PER_MILE : km);
export const fromUnit = (n: number, units: 'km' | 'mi') => (units === 'mi' ? n * KM_PER_MILE : n);

/** "Under 5 km", "12 km", "7 mi": never more exact than the position it was worked out from. */
export function distanceText(km: number | null, units: 'km' | 'mi'): string {
  if (km === null || !Number.isFinite(km)) return '';
  const v = toUnit(km, units);
  const least = units === 'mi' ? 3 : 5;
  if (v < least) return `Under ${least} ${units}`;
  return `${Math.round(v).toLocaleString('en')} ${units}`;
}

export const placeText = (p: { name: string; region?: string; country?: string }) =>
  [p.name, p.region && p.region !== p.name ? p.region : '', p.country].filter(Boolean).join(', ');
export const venueCity = (v: LiveVenue | null) => (v ? [v.city, v.country].filter(Boolean).join(', ') : '');

// ------------------------------------------------------------------ dates

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export const isLocalDate = (v: unknown): v is string => typeof v === 'string' && isDate(v);
export const isLocalTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

const formats = new Map<string, Intl.DateTimeFormat>();
function zoneFormat(tz: string): Intl.DateTimeFormat {
  let f = formats.get(tz);
  if (!f) {
    const opts: Intl.DateTimeFormatOptions = { hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' };
    try {
      f = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: tz || 'UTC' });
    } catch {
      f = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' });
    }
    formats.set(tz, f);
  }
  return f;
}
export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The date and time on the wall in `tz` at a moment. */
export function wallClock(ms: number, tz: string): { date: string; time: string } {
  const p: Record<string, string> = {};
  for (const part of zoneFormat(tz).formatToParts(ms)) p[part.type] = part.value;
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** The moment a wall-clock date and time happens in `tz`. */
export function zonedTime(date: string, time: string, tz: string): number {
  const wanted = Date.parse(`${date}T${time}:00Z`);
  let guess = wanted;
  // Twice settles it either side of a clock change
  for (let i = 0; i < 2; i++) {
    const w = wallClock(guess, tz);
    guess += wanted - Date.parse(`${w.date}T${w.time}:00Z`);
  }
  return guess;
}

export type WhenKey = 'any' | 'tonight' | 'weekend' | 'week' | 'month' | 'custom';
export const WHEN_OPTIONS: { key: WhenKey; label: string }[] = [
  { key: 'any', label: 'Any date' },
  { key: 'tonight', label: 'Tonight' },
  { key: 'weekend', label: 'This weekend' },
  { key: 'week', label: 'Next 7 days' },
  { key: 'month', label: 'Next 30 days' },
  { key: 'custom', label: 'Pick dates' },
];

/** First and last date for a choice, from `today` where the shows are. The weekend is Friday to Sunday. */
export function whenRange(when: WhenKey, today: string): { from: string; to: string | null } {
  if (when === 'tonight') return { from: today, to: today };
  if (when === 'week') return { from: today, to: addDays(today, 6) };
  if (when === 'month') return { from: today, to: addDays(today, 29) };
  if (when === 'weekend') {
    const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 Sunday … 5 Friday
    const toFriday = dow === 0 || dow === 6 ? 0 : 5 - dow;
    const from = addDays(today, toFriday);
    const last = dow === 0 ? today : dow === 6 ? addDays(today, 1) : addDays(from, 2);
    return { from, to: last };
  }
  return { from: today, to: null };
}

const DATE_FMT = new Map<string, Intl.DateTimeFormat>();
const fmtDate = (date: string, opts: Intl.DateTimeFormatOptions, locale?: string) => {
  const k = `${locale || ''}${JSON.stringify(opts)}`;
  let f = DATE_FMT.get(k);
  if (!f) DATE_FMT.set(k, (f = new Intl.DateTimeFormat(locale, { ...opts, timeZone: 'UTC' })));
  return f.format(Date.parse(`${date}T00:00:00Z`));
};

/** "Fri 12 Mar", with the year when it isn't this one. */
export function liveDateText(date: string, thisYear = new Date().getFullYear(), locale?: string): string {
  const year = Number(date.slice(0, 4));
  return fmtDate(date, { weekday: 'short', day: 'numeric', month: 'short', ...(year !== thisYear ? { year: 'numeric' } : {}) }, locale);
}
export const liveMonth = (date: string, locale?: string) => fmtDate(date, { month: 'short' }, locale);
export const liveDay = (date: string) => String(Number(date.slice(8, 10)));

/** "Fri 12 Mar · 19:30", "Fri 12 – Sun 14 Mar", "Fri 12 Mar · Time to be announced". */
export function liveWhenText(e: Pick<LiveEvent, 'date' | 'endDate' | 'time'>, opts: { tba?: boolean; locale?: string } = {}): string {
  const start = liveDateText(e.date, undefined, opts.locale);
  if (e.endDate && e.endDate > e.date) return `${start} – ${liveDateText(e.endDate, undefined, opts.locale)}`;
  if (e.time) return `${start} · ${e.time}`;
  return opts.tba ? `${start} · Time to be announced` : start;
}

export const LIVE_STATUS_TEXT: Record<LiveStatus, string> = {
  scheduled: '',
  cancelled: 'Cancelled',
  postponed: 'Postponed',
  rescheduled: 'New date',
};

/** The show's title on a card: the bill for a concert, its own name for a festival. */
export function liveTitle(e: Pick<LiveEvent, 'kind' | 'name' | 'artists'>): string {
  const heads = e.artists.filter(a => a.headliner);
  if (e.kind === 'festival' || heads.length === 0) return e.name;
  if (heads.length > 3) return `${heads.slice(0, 2).map(a => a.name).join(', ')} and ${heads.length - 2} more`;
  return heads.map(a => a.name).join(', ');
}

export function priceText(p: LiveEvent['price'], sale: SaleState = ''): string {
  if (sale === 'free') return 'Free';
  if (!p || !p.currency) return '';
  const f = (n: number) => {
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: p.currency, maximumFractionDigits: n % 1 ? 2 : 0 }).format(n);
    } catch {
      return `${n} ${p.currency}`;
    }
  };
  return p.max > p.min ? `${f(p.min)}–${f(p.max)}` : f(p.min);
}

/** Who is going, in words: "Ada and Ben are going", "Ada is interested", "Ada was there". */
export function peopleText(people: LivePerson[], past = false): string {
  const say = (list: LivePerson[], one: string, many: string) => {
    const names = list.map(p => p.displayName || p.username);
    if (names.length === 0) return '';
    if (names.length === 1) return `${names[0]} ${one}`;
    if (names.length === 2) return `${names[0]} and ${names[1]} ${many}`;
    return `${names[0]} and ${names.length - 1} others ${many}`;
  };
  if (past) return say(people.filter(p => p.status === 'went'), 'was there', 'were there');
  const going = people.filter(p => p.status === 'going');
  return going.length ? say(going, 'is going', 'are going') : say(people.filter(p => p.status === 'interested'), 'is interested', 'are interested');
}

export const livePath = (id: string) => `/live/${id}`;
/** The event id in /live/<id>, or ''. */
export function eventFromPath(pathname: string): string {
  const id = /^\/live\/([^/]+)\/?$/.exec(pathname || '')?.[1] || '';
  return isEventId(id) ? id : '';
}
export const isLivePath = (pathname: string) => /^\/live(\/[^/]*)?\/?$/.test(pathname || '');

/** Opens the venue in a maps site: the venue's position, never the viewer's. */
export function venueMapUrl(v: LiveVenue): string {
  const q = [v.name, v.city, v.country].filter(Boolean).join(', ');
  return v.lat !== null && v.lng !== null
    ? `https://www.openstreetmap.org/?mlat=${v.lat}&mlon=${v.lng}#map=16/${v.lat}/${v.lng}`
    : `https://www.openstreetmap.org/search?query=${encodeURIComponent(q)}`;
}

// ------------------------------------------------------------------ calendar file

const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([;,])/g, '\\$1');
const icsStamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
/** Lines are at most 75 bytes; the rest continues on lines that start with a space. */
function icsFold(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '';
  for (const ch of line) {
    if (enc.encode(cur + ch).length > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
    }
    cur += ch;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/** The show as an .ics file: an exact time when one is known, else an all-day entry on the venue's date. */
export function eventIcs(e: LiveEvent, origin: string, now = Date.now()): string {
  const url = `${origin}${livePath(e.id)}`;
  const day = (d: string) => d.replace(/-/g, '');
  const multi = Boolean(e.endDate && e.endDate > e.date);
  const when =
    e.startsAt !== null && !multi
      ? [`DTSTART:${icsStamp(e.startsAt)}`, `DTEND:${icsStamp(e.startsAt + 3 * 3_600_000)}`]
      : [`DTSTART;VALUE=DATE:${day(e.date)}`, `DTEND;VALUE=DATE:${day(addDays(multi ? e.endDate! : e.date, 1))}`];
  const bill = e.artists.map(a => a.name).join(', ');
  const place = e.venue ? [e.venue.name, e.venue.address, e.venue.city, e.venue.country].filter(Boolean).join(', ') : '';
  return (
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Yama//Live//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:${e.id}@yama`,
      `DTSTAMP:${icsStamp(now)}`,
      ...when,
      `SUMMARY:${icsText(liveTitle(e))}`,
      ...(place ? [`LOCATION:${icsText(place)}`] : []),
      `DESCRIPTION:${icsText([bill, e.time ? '' : 'Time to be announced', url].filter(Boolean).join('\n'))}`,
      `URL:${url}`,
      `STATUS:${e.status === 'cancelled' ? 'CANCELLED' : e.status === 'postponed' ? 'TENTATIVE' : 'CONFIRMED'}`,
      'END:VEVENT',
      'END:VCALENDAR',
    ]
      .map(icsFold)
      .join('\r\n') + '\r\n'
  );
}
