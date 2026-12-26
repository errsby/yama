/** Live (server/live/): dates and distances, reading sources, merging, matching, ranking, privacy, alerts, deletion. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  distanceKm, distanceText, eventFromPath, eventIcs, isLocalDate, peopleText, roundPosition, wallClock, whenRange, zonedTime, type LiveEvent,
} from '../src/services/live.ts';
import { DEFAULT_PRIVACY, normalizePrivacy } from '../src/services/privacy.ts';

test('dates are the venue’s own', () => {
  assert.equal(new Date(zonedTime('2027-07-01', '20:00', 'America/New_York')).toISOString(), '2027-07-02T00:00:00.000Z');
  assert.equal(new Date(zonedTime('2027-01-15', '19:30', 'Asia/Tokyo')).toISOString(), '2027-01-15T10:30:00.000Z');
  // Either side of the clocks going forward in London (28 March 2027)
  assert.equal(new Date(zonedTime('2027-03-27', '20:00', 'Europe/London')).toISOString(), '2027-03-27T20:00:00.000Z');
  assert.equal(new Date(zonedTime('2027-03-28', '20:00', 'Europe/London')).toISOString(), '2027-03-28T19:00:00.000Z');
  assert.deepEqual(wallClock(Date.parse('2027-01-01T02:00:00Z'), 'America/Los_Angeles'), { date: '2026-12-31', time: '18:00' });
  assert.equal(isLocalDate('2027-02-29'), false);
  assert.equal(isLocalDate('2028-02-29'), true);
});

test('date choices', () => {
  assert.deepEqual(whenRange('tonight', '2027-01-06'), { from: '2027-01-06', to: '2027-01-06' });
  // Wednesday, Friday, Saturday, Sunday
  assert.deepEqual(whenRange('weekend', '2027-01-06'), { from: '2027-01-08', to: '2027-01-10' });
  assert.deepEqual(whenRange('weekend', '2027-01-08'), { from: '2027-01-08', to: '2027-01-10' });
  assert.deepEqual(whenRange('weekend', '2027-01-09'), { from: '2027-01-09', to: '2027-01-10' });
  assert.deepEqual(whenRange('weekend', '2027-01-10'), { from: '2027-01-10', to: '2027-01-10' });
  assert.deepEqual(whenRange('week', '2026-12-29'), { from: '2026-12-29', to: '2027-01-04' });
});

test('positions are rounded and distances never claim more than they know', () => {
  assert.deepEqual(roundPosition(53.79648, -1.54785), { lat: 53.8, lng: -1.55 });
  assert.ok(Math.abs(distanceKm(51.5074, -0.1278, 48.8566, 2.3522) - 343.5) < 2);
  assert.equal(distanceText(1.2, 'km'), 'Under 5 km');
  assert.equal(distanceText(16.1, 'mi'), '10 mi');
});

const event = (over: Partial<LiveEvent> = {}): LiveEvent => ({
  id: 'ev_0123456789abcdef', kind: 'concert', name: 'A show', status: 'scheduled', date: '2027-07-01', endDate: null, time: '20:00', previousDate: null,
  tz: 'America/New_York', startsAt: zonedTime('2027-07-01', '20:00', 'America/New_York'), past: false,
  venue: { id: 'v', name: 'The Hall; Room 2', address: '1 Main St', city: 'New York', region: '', country: 'US', lat: 1, lng: 2 },
  genre: '', image: '', price: null, sale: '', onSaleAt: null, artists: [{ name: 'Somebody, Else', mbid: '', headliner: true, image: '' }],
  distanceKm: null, ticketUrl: '', sources: [], reason: '', mine: null, people: [], ...over,
});

test('calendar files', () => {
  const ics = eventIcs(event(), 'https://yama.test', 0);
  assert.match(ics, /DTSTART:20270702T000000Z\r\nDTEND:20270702T030000Z/);
  assert.match(ics, /SUMMARY:Somebody\\, Else/);
  assert.match(ics, /LOCATION:The Hall\\; Room 2/);
  // No time announced: all day on the venue's date, never a made-up hour
  const day = eventIcs(event({ time: null, startsAt: null }), 'https://yama.test', 0);
  assert.match(day, /DTSTART;VALUE=DATE:20270701\r\nDTEND;VALUE=DATE:20270702/);
  assert.match(day, /Time to be announced/);
  assert.match(eventIcs(event({ endDate: '2027-07-04' }), 'https://yama.test', 0), /DTEND;VALUE=DATE:20270705/);
  assert.match(eventIcs(event({ status: 'cancelled' }), 'https://yama.test', 0), /STATUS:CANCELLED/);
  assert.ok(eventIcs(event({ name: 'x', artists: [{ name: 'Ü'.repeat(120), mbid: '', headliner: true, image: '' }] }), 'https://yama.test').split('\r\n').every(l => Buffer.byteLength(l) <= 75));
});

test('links and wording', () => {
  assert.equal(eventFromPath('/live/ev_0123456789abcdef'), 'ev_0123456789abcdef');
  assert.equal(eventFromPath('/live/<script>'), '');
  const p = (displayName: string, status: 'going' | 'interested' | 'went') => ({ username: displayName, displayName, avatarUrl: '', status, company: false });
  assert.equal(peopleText([p('Ada', 'going'), p('Ben', 'going'), p('Cy', 'interested')]), 'Ada and Ben are going');
  assert.equal(peopleText([p('Ada', 'went')], true), 'Ada was there');
});

test('shows start as friends only, for accounts from before the setting too', () => {
  assert.equal(DEFAULT_PRIVACY.shows, 'friends');
  assert.equal(normalizePrivacy({ profile: 'public', activity: 'public' }).shows, 'friends');
});

const PRELUDE = `
  import assert from 'node:assert/strict';
  import { Database } from 'bun:sqlite';
  import { db, initDb } from './server/db.ts';
  import { runMigrations } from './server/migrations/runner.ts';
  import { ingestListings, pruneListings } from './server/live/ingest.ts';
  import { searchEvents, artistEvents, forYou, friendsEvents, oneEvent, suggest, eventsById } from './server/live/query.ts';
  import { setAttendance, attendanceFor } from './server/live/attendance.ts';
  import { announceChanges, announceNearby, remindTomorrow } from './server/live/notify.ts';
  import { getLivePrefs, setLivePrefs } from './server/live/prefs.ts';
  import { nearestPlace, searchPlaces, placeForArea } from './server/live/places.ts';
  import { handleLiveRoute, exportLive } from './server/live/routes.ts';
  import { clearIdentityCache, clearLibraryCache } from './server/live/artists.ts';
  import { setLiveCatalog, fixturesAllowed } from './server/live/store.ts';
  import { zonedTime, addDays } from './src/services/live.ts';
  console.log = () => {};
  runMigrations(db);
  initDb();
  const place = db.prepare('INSERT INTO live_places (id, name, name_key, alt_keys, region, country, lat, lng, population, tz) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  place.run(1, 'London', 'london', '|londres|', 'England', 'GB', 51.5085, -0.1257, 8900000, 'Europe/London');
  place.run(2, 'Leeds', 'leeds', '', 'England', 'GB', 53.7965, -1.5478, 536000, 'Europe/London');
  place.run(3, 'Leeds', 'leeds', '', 'Alabama', 'US', 33.5482, -86.5444, 11900, 'America/Chicago');
  place.run(4, 'Köln', 'koln', '|cologne|koeln|', 'North Rhine-Westphalia', 'DE', 50.9333, 6.95, 963000, 'Europe/Berlin');
  place.run(5, 'Tokyo', 'tokyo', '', 'Tokyo', 'JP', 35.6895, 139.6917, 9700000, 'Asia/Tokyo');
  place.run(6, 'Suva', 'suva', '', 'Central', 'FJ', -18.1416, 178.4415, 77000, 'Pacific/Fiji');
  const LONDON = { lat: 51.5, lng: -0.15 }, LEEDS = { lat: 53.8, lng: -1.55 };
  const NOW = Date.now();
  const day = n => addDays(new Date(NOW).toISOString().slice(0, 10), n);
  const venue = (name, city, lat, lng, over = {}) => ({ externalId: name, name, address: '', city, region: '', country: 'GB', lat, lng, tz: 'Europe/London', ...over });
  const ROUND = venue('Roundhouse', 'London', 51.543, -0.1519);
  const artists = (...names) => names.map((n, i) => (typeof n === 'string' ? { name: n, mbid: '', headliner: i === 0, image: '' } : { image: '', headliner: i === 0, mbid: '', ...n }));
  let seq = 0;
  const listing = (over = {}) => ({ provider: 'ticketmaster', externalId: 'x' + ++seq, url: 'https://tickets.test/' + seq, kind: 'concert', name: 'Burial', status: 'scheduled', date: day(20), endDate: null,
    time: '19:30', tz: 'Europe/London', venue: ROUND, genre: 'Electronic', image: '', price: null, onSaleAt: null, sale: 'onsale', artists: artists('Burial'), ...over });
  const user = (id, name = id) => db.prepare("INSERT INTO users (id, email, display_name, username, role, status) VALUES (?, ?, ?, ?, 'user', 'active')").run(id, id + '@t.local', name, id);
  const follow = (a, b) => db.prepare('INSERT INTO follows (follower_id, followee_id) VALUES (?, ?)').run(a, b);
  const friends = (a, b) => { follow(a, b); follow(b, a); };
  const setting = (id, key, value) => db.prepare('INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value').run(id, key, typeof value === 'string' ? value : JSON.stringify(value));
  const album = (uid, artist, name, n = 3, over = {}) => {
    const id = uid + name;
    db.prepare("INSERT INTO nodes (id, type, name, user_id, rating) VALUES (?, 'Album', ?, ?, ?)").run(id, name, uid, over.rating ?? null);
    for (let i = 0; i < n; i++) db.prepare('INSERT INTO tracks (node_id, title, artist, album, user_id, rating, is_pick) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, name + i, artist, name, uid, over.trackRating ?? null, over.pick ? 1 : 0);
  };
  const notes = (id, kind) => db.query('SELECT kind, actor_id, subject_id, data FROM notifications WHERE user_id = ? AND kind = ?').all(id, kind).map(n => ({ ...n, data: JSON.parse(n.data) }));
  const names = r => r.events.map(e => e.name);
  const get = (path, uid) => { const url = new URL('http://localhost' + path); return handleLiveRoute({ req: new Request(url), url, path: url.pathname, method: 'GET', user: uid ? { userId: uid, authenticated: true, role: 'user' } : null, ip: '10.0.0.1' }); };
  const put = (path, uid, body, method = 'PUT') => { const url = new URL('http://localhost' + path); return handleLiveRoute({ req: new Request(url, { method, body: JSON.stringify(body) }), url, path: url.pathname, method, user: uid ? { userId: uid, authenticated: true, role: 'user' } : null, ip: '10.0.0.1' }); };
`;

function run(name: string, body: string, env: Record<string, string> = {}) {
  test(name, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yama-live-'));
    const file = path.join(process.cwd(), `.live-test-${process.pid}-${Math.random().toString(36).slice(2)}.ts`);
    fs.writeFileSync(file, `// @ts-nocheck\n${PRELUDE}\n${body}\n;process.stdout.write('ok');process.exit(0);`);
    try {
      const out = spawnSync('bun', [file], {
        env: { ...process.env, FMSORT_DB_PATH: path.join(dir, 'fmsort.db'), LIVE_REFRESH: 'true', DISABLE_ART_JOBS: '', TICKETMASTER_API_KEY: '', LIVE_FIXTURES: '', NODE_ENV: 'test', ...env },
        encoding: 'utf8',
      });
      assert.equal(out.stdout, 'ok', out.stderr);
    } finally {
      fs.rmSync(file, { force: true });
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

run('search: radius, dates in the venue’s time zone, filters, paging', `
  ingestListings([
    listing({ name: 'Near', artists: artists('Near') }),
    listing({ name: 'Edge', artists: artists('Edge'), venue: venue('Brighton Dome', 'Brighton', 50.823, -0.139), date: day(3) }),
    listing({ name: 'Leeds show', artists: artists('North'), venue: venue('Brudenell', 'Leeds', 53.812, -1.567), genre: 'Rock', sale: 'offsale' }),
    listing({ name: 'No position', artists: artists('Lost'), venue: null }),
    listing({ name: 'Over', artists: artists('Over'), date: day(-3) }),
    listing({ name: 'Fest', kind: 'festival', artists: artists('A', 'B', 'C'), date: day(-1), endDate: day(1), time: null }),
  ]);
  assert.deepEqual(names(searchEvents(null, { at: LONDON, radiusKm: 25 })).sort(), ['Fest', 'Near']);
  assert.deepEqual(names(searchEvents(null, { at: LONDON, radiusKm: 100 })).sort(), ['Edge', 'Fest', 'Near']);
  assert.deepEqual(names(searchEvents(null, { at: LONDON, radiusKm: 400, sort: 'distance' })), ['Fest', 'Near', 'Edge', 'Leeds show']);
  // A festival that began yesterday is on tonight; what is over never shows
  assert.deepEqual(names(searchEvents(null, { at: LONDON, radiusKm: 25, when: 'tonight' })), ['Fest']);
  assert.deepEqual(names(searchEvents(null, { q: 'leeds' })), ['Leeds show']);
  assert.deepEqual(names(searchEvents(null, { q: 'no position' })), ['No position']);
  assert.deepEqual(names(searchEvents(null, { kind: 'festival' })), ['Fest']);
  assert.deepEqual(names(searchEvents(null, { genre: 'Rock' })), ['Leeds show']);
  assert.equal(names(searchEvents(null, { onSale: true })).includes('Leeds show'), false);
  assert.deepEqual(names(searchEvents(null, { from: day(2), to: day(4) })), ['Edge']);
  const first = searchEvents(null, { limit: 2 }); const second = searchEvents(null, { limit: 2, offset: first.next });
  assert.equal(first.total, 5); assert.equal(new Set([...names(first), ...names(second)]).size, 4);
  assert.equal(searchEvents(null, { limit: 2, offset: 4 }).next, null);

  // Tonight in Tokyo is Tokyo's night: 1 January there while it is still 31 December in London
  const noon = Date.parse('2027-12-31T16:00:00Z');
  const hall = venue('Budokan', 'Tokyo', 35.693, 139.75, { country: 'JP', tz: 'Asia/Tokyo' });
  ingestListings([listing({ name: 'Old year', artists: artists('O'), venue: hall, tz: 'Asia/Tokyo', date: '2027-12-31', time: '18:00' }), listing({ name: 'New year', artists: artists('N'), venue: hall, tz: 'Asia/Tokyo', date: '2028-01-01', time: '18:00' })], { now: noon });
  assert.deepEqual(names(searchEvents(null, { at: { lat: 35.7, lng: 139.7 }, when: 'tonight' }, db, noon)), ['New year']);

  // Across the date line: Fiji and Samoa are neighbours
  ingestListings([listing({ name: 'Apia show', artists: artists('S'), tz: 'Pacific/Apia', venue: venue('Hall', 'Apia', -13.83, -171.76, { country: 'WS', tz: 'Pacific/Apia' }) })]);
  assert.deepEqual(names(searchEvents(null, { at: { lat: -18.15, lng: 178.45 }, radiusKm: 1300 })), ['Apia show']);

  assert.equal(searchPlaces('leeds')[0].country, 'GB');
  assert.equal(searchPlaces('leeds al')[0].country, 'US');
  assert.equal(searchPlaces('leeds united states')[0].country, 'US');
  assert.equal(searchPlaces('cologne')[0].name, 'Köln');
  assert.equal(searchPlaces('köln')[0].name, 'Köln');
  assert.equal(nearestPlace(51.45, -0.3).name, 'London');
  assert.equal(placeForArea('Leeds').country, 'GB');
  assert.deepEqual(suggest('brud', null).venues.map(v => v.name), ['Brudenell']);
`);

run('one show from several sources, early and late shows, packages, changes', `
  const mb = (over = {}) => listing({ provider: 'musicbrainz', time: null, genre: '', sale: '', url: 'https://musicbrainz.org/event/1', ...over });
  const count = () => db.query('SELECT COUNT(*) AS c FROM live_events WHERE merged_into IS NULL').get().c;
  const id = 'b1b1b1b1-0000-4000-8000-000000000001';
  // The open source first, then tickets: one show, with the best of both
  ingestListings([mb({ externalId: 'm1', name: 'Burial at Roundhouse', artists: artists({ name: 'Burial', mbid: id }, 'Support Act'), venue: { ...ROUND, name: 'The Roundhouse, London', externalId: 'p1', lat: 51.5432, lng: -0.1517 } })]);
  ingestListings([listing({ externalId: 't1', price: { min: 20, max: 35, currency: 'GBP' } })]);
  assert.equal(count(), 1);
  let e = searchEvents(null, {}).events[0];
  assert.equal(e.name, 'Burial'); assert.equal(e.time, '19:30'); assert.equal(e.price.max, 35);
  assert.deepEqual(e.artists.map(a => [a.name, a.mbid]), [['Burial', id], ['Support Act', '']]);
  assert.deepEqual(e.sources.map(s => s.provider), ['ticketmaster', 'musicbrainz']);
  assert.equal(e.ticketUrl, 'https://tickets.test/' + e.ticketUrl.split('/').pop());
  // A ticket package for the same start is the same show; a late show is its own
  ingestListings([listing({ externalId: 't1-vip', name: 'Burial - VIP package' }), listing({ externalId: 't1-late', time: '23:00' })]);
  assert.equal(count(), 2);
  // Another artist the same night in the same place is another show; so is a namesake
  ingestListings([listing({ externalId: 't2', name: 'Someone', artists: artists('Someone') }), listing({ externalId: 't3', name: 'Burial (US)', time: '15:00', artists: artists({ name: 'Burial', mbid: 'b2b2b2b2-0000-4000-8000-000000000002' }) })]);
  assert.equal(count(), 4);
  // Read again: nothing new, nothing doubled
  ingestListings([listing({ externalId: 't1', price: { min: 20, max: 35, currency: 'GBP' } })]);
  assert.equal(count(), 4);

  // Moved: the same show on a new date, still one, and the old date kept
  let [c] = ingestListings([listing({ externalId: 't1', date: day(40), status: 'rescheduled' })]);
  assert.deepEqual(c.date, { from: day(20), to: day(40) });
  e = eventsById([c.eventId], null).get(c.eventId);
  assert.equal(e.status, 'rescheduled'); assert.equal(e.previousDate, day(20)); assert.equal(e.id, c.eventId);
  // The other source lists the new date as a show of its own: folded in, and its old id still leads here
  ingestListings([listing({ externalId: 'late', name: 'Moved', artists: artists('Mover'), date: day(50) })]);
  const other = ingestListings([mb({ externalId: 'm9', name: 'Mover', artists: artists('Mover'), date: day(60) })])[0].eventId;
  const moved = ingestListings([listing({ externalId: 'late', name: 'Moved', artists: artists('Mover'), date: day(60) })])[0].eventId;
  assert.notEqual(other, moved);
  assert.equal(oneEvent(other, null, null).event.id, moved);
  // Cancelled wins from either source, and is never offered as on sale
  [c] = ingestListings([mb({ externalId: 'm9', name: 'Mover', artists: artists('Mover'), date: day(60), status: 'cancelled' })]);
  assert.equal(c.status.to, 'cancelled');
  e = eventsById([moved], null).get(moved); assert.equal(e.status, 'cancelled'); assert.equal(e.ticketUrl, ''); assert.equal(e.sale, '');
  // No time, no price, no venue is still a show
  const bare = ingestListings([mb({ externalId: 'm10', name: 'Bare', artists: [], venue: null, tz: '' })])[0].eventId;
  e = eventsById([bare], null).get(bare); assert.equal(e.time, null); assert.equal(e.startsAt, null); assert.equal(e.venue, null); assert.equal(e.price, null);
  // Listings long past or no longer listed go; one someone marked stays
  user('ann');
  const old = ingestListings([listing({ name: 'Old', artists: artists('Old'), date: day(-60) }), listing({ name: 'Kept', artists: artists('Kept'), date: day(-60) })]);
  setAttendance('ann', old[1].eventId, { status: 'went' });
  pruneListings();
  assert.equal(oneEvent(old[0].eventId, null, null), null); assert.equal(oneEvent(old[1].eventId, null, null).event.name, 'Kept');
  assert.equal(pruneListings(db, NOW + 25 * 86400000) > 0, true);
`);

run('who an artist is: ids first, namesakes kept apart', `
  const cat = new Database(':memory:');
  cat.exec('CREATE TABLE artists (id INTEGER PRIMARY KEY, mbid BLOB, name TEXT, fan_count INTEGER, album_count INTEGER, picture TEXT, related_artists_json TEXT, member_of_json TEXT, members_json TEXT)');
  const blob = u => Buffer.from(u.replace(/-/g, ''), 'hex');
  const KNOWN = 'aaaaaaaa-0000-4000-8000-000000000001', OTHER = 'aaaaaaaa-0000-4000-8000-000000000002', T1 = 'aaaaaaaa-0000-4000-8000-000000000003', T2 = 'aaaaaaaa-0000-4000-8000-000000000004';
  const add = cat.prepare('INSERT INTO artists (mbid, name, fan_count, related_artists_json) VALUES (?, ?, ?, ?)');
  add.run(blob(KNOWN), 'Burial', 60000, JSON.stringify([{ name: 'Four Tet' }])); add.run(blob(OTHER), 'Burial', 12, null);
  add.run(blob(T1), 'Twin', 500, null); add.run(blob(T2), 'Twin', 400, null);
  setLiveCatalog(cat);
  ingestListings([
    listing({ name: 'The one', artists: artists({ name: 'Burial', mbid: KNOWN }) }),
    listing({ name: 'The metal band', artists: artists({ name: 'Burial', mbid: OTHER }), date: day(21) }),
    listing({ name: 'No id', artists: artists('BURIAL'), date: day(22) }),
    listing({ name: 'Which twin', artists: artists('Twin'), date: day(23) }),
    listing({ name: 'Renamed', artists: artists({ name: 'Burial (UK)', mbid: KNOWN }), date: day(24) }),
    listing({ name: 'Related', artists: artists('Four Tet'), date: day(25) }),
  ]);
  assert.deepEqual(names(artistEvents(null, { name: 'Burial' }, null)), ['The one', 'No id']);
  assert.deepEqual(names(artistEvents(null, { name: 'Burial', mbid: KNOWN }, null)), ['The one', 'No id', 'Renamed']);
  assert.deepEqual(names(artistEvents(null, { name: 'Burial', mbid: OTHER }, null)), ['The metal band', 'No id'].slice(0, 2));
  assert.deepEqual(names(artistEvents(null, { name: 'Twin' }, null)), []);
  user('ann'); album('ann', 'Burial', 'Untrue'); album('ann', 'Twin', 'Two');
  const { near } = forYou('ann', LONDON, 50);
  assert.deepEqual(near.map(e => e.name).sort(), ['No id', 'Related', 'The one']);
  assert.equal(near.find(e => e.name === 'Related').reason, 'Related to Burial, in your library');
  assert.equal(near.find(e => e.name === 'The one').reason, 'You have 1 album by Burial');
`);

run('for you: ranked by what the library says, with a reason', `
  user('ann'); setLiveCatalog(null);
  album('ann', 'Loved', 'L1', 8, { pick: true, trackRating: 95 }); album('ann', 'Loved', 'L2', 8);
  album('ann', 'Kept', 'K1', 3); album('ann', 'Disliked', 'D1', 10, { trackRating: 20 }); album('ann', 'Rated feat. Guest', 'R1', 2);
  db.prepare("INSERT INTO nodes (id, type, name, user_id, rating) VALUES ('r', 'Artist', 'Rated', 'ann', 90)").run();
  ingestListings(['Kept', 'Disliked', 'Loved', 'Stranger', 'Rated'].map((n, i) => listing({ name: n, artists: artists(n), date: day(10 + i) })));
  ingestListings([listing({ name: 'Loved away', artists: artists('Loved'), venue: venue('Brudenell', 'Leeds', 53.812, -1.567), date: day(30) }), listing({ name: 'Loved off', artists: artists('Loved'), date: day(31), status: 'cancelled' })]);
  let r = forYou('ann', LONDON, 50);
  assert.deepEqual(r.near.map(e => e.name), ['Loved', 'Rated', 'Kept']);
  assert.deepEqual(r.near.map(e => e.reason), ['8 of your Standouts are by Loved', 'You rated Rated highly', 'You have 1 album by Kept']);
  assert.deepEqual(r.away.map(e => e.name), ['Loved away']);
  assert.equal(r.near[0].artists[0].inLibrary, true);
  // Once marked it isn't a suggestion any more
  setAttendance('ann', r.near[0].id, { status: 'interested' });
  assert.deepEqual(forYou('ann', LONDON, 50).near.map(e => e.name), ['Rated', 'Kept']);
  assert.deepEqual(names(searchEvents('ann', { library: true, at: LONDON })).sort(), ['Kept', 'Loved', 'Loved off', 'Rated']);
`);

run('who can see that you are going', `
  for (const u of ['ann', 'bo', 'cy', 'dee', 'eve', 'off']) user(u);
  friends('ann', 'bo'); follow('cy', 'ann'); friends('ann', 'eve'); friends('ann', 'off');
  const id = ingestListings([listing()])[0].eventId;
  const seen = (who, everyone = true) => attendanceFor(who, [id], { everyone }).get(id).people.map(p => p.username);
  const page = who => oneEvent(id, who, null).event.people.map(p => p.username);
  setAttendance('ann', id, { status: 'going' });
  // Friends by default: not someone who only follows, a stranger, or anyone signed out
  assert.deepEqual([seen('bo'), seen('cy'), seen('dee'), seen(null), seen('ann')], [['ann'], [], [], [], []]);
  assert.deepEqual(friendsEvents('bo', null).length, 1); assert.equal(friendsEvents('cy', null).length, 0);
  assert.equal(searchEvents('bo', { friends: true }).total, 1);
  // Neither the list nor the total says there is something hidden
  const hidden = searchEvents('cy', { friends: true }); assert.equal(hidden.total, 0); assert.deepEqual(hidden.events, []);
  assert.equal(JSON.stringify(oneEvent(id, 'cy', null)).includes('ann'), false);
  // Its own audience, either way
  setAttendance('ann', id, { audience: 'self' }); assert.deepEqual(page('bo'), []);
  setAttendance('ann', id, { audience: 'public' }); assert.deepEqual([page('cy'), page('dee')], [['ann'], ['ann']]);
  setAttendance('ann', id, { audience: null });
  setting('ann', 'privacy', { shows: 'self' }); assert.deepEqual(page('bo'), []);
  setting('ann', 'privacy', { shows: 'public', profile: 'friends' }); assert.deepEqual([page('bo'), page('dee')], [['ann'], []]);
  setting('ann', 'privacy', { shows: 'public' }); assert.deepEqual(page('dee'), ['ann']);
  // Blocked either way, or offline: gone, whatever the audience
  db.prepare("INSERT INTO blocks (blocker_id, blocked_id) VALUES ('ann', 'dee')").run(); assert.deepEqual(page('dee'), []);
  db.prepare("INSERT INTO blocks (blocker_id, blocked_id) VALUES ('eve', 'ann')").run(); assert.deepEqual(page('eve'), []);
  setting('ann', 'social_offline', '1'); assert.deepEqual(page('bo'), []); setting('ann', 'social_offline', '0');
  setting('off', 'social_offline', '1'); assert.deepEqual(page('off'), []);
  // The profile's list follows the same rules, without saying what is held back
  assert.equal((await get('/api/live/people/ann', 'bo')).upcoming.length, 1);
  await assert.rejects(get('/api/live/people/ann', 'dee'), /No one has that username/);
  setting('ann', 'privacy', { shows: 'friends' });
  assert.deepEqual(await get('/api/live/people/ann', 'cy'), { upcoming: [], past: [] });
  assert.deepEqual(await get('/api/live/people/ann', null), { upcoming: [], past: [] });

  // The feed, reactions and the Inbox keep to it too
  const { activityFeed } = await import('./server/activity.ts');
  const { setReaction, sendMusic, inbox } = await import('./server/socialEverywhere.ts');
  const feed = who => activityFeed(who).items.filter(i => i.kind === 'show' && !i.self);
  assert.equal(feed('bo')[0].attending, 'going'); assert.equal(feed('bo')[0].subject.name, 'Burial');
  assert.equal(feed('cy').length, 0);
  assert.equal(setReaction('bo', { owner: 'ann', subjectType: 'event', subjectId: id, reaction: 'love' }).total, 1);
  assert.throws(() => setReaction('cy', { owner: 'ann', subjectType: 'event', subjectId: id, reaction: 'love' }), /isn’t there/);
  assert.equal((await get('/api/live/events/' + id, 'ann')).reactions.ann.total, 1);
  setAttendance('ann', id, { audience: 'self' }); assert.equal(feed('bo').length, 0);
  assert.throws(() => setReaction('bo', { owner: 'ann', subjectType: 'event', subjectId: id, reaction: 'banger' }), /isn’t there/);
  sendMusic('ann', { to: ['bo'], subject: { type: 'event', eventId: id, name: 'Made up' }, note: 'Come?' });
  const got = inbox('bo').items[0].subject;
  assert.equal(got.name, 'Burial'); assert.equal(got.eventId, id); assert.equal(got.album, 'Roundhouse, London');
  assert.throws(() => sendMusic('ann', { to: ['bo'], subject: { type: 'event', eventId: 'ev_ffffffffffffffff', name: 'Made up', date: day(1) } }), /Nothing to send/);
  setAttendance('ann', id, { status: null });
  assert.equal(db.query("SELECT COUNT(*) AS c FROM reactions WHERE subject_type = 'event'").get().c, 0);
`);

run('marks: what can be said when', `
  user('ann');
  const [next, past, off] = ingestListings([listing(), listing({ date: day(-2), artists: artists('P'), name: 'P' }), listing({ date: day(-2), artists: artists('C'), name: 'C', status: 'cancelled' })]).map(c => c.eventId);
  assert.throws(() => setAttendance('usr_local_admin', next, { status: 'going' }), /Sign in/);
  assert.throws(() => setAttendance('ann', next, { status: 'went' }), /once the show has started/);
  assert.throws(() => setAttendance('ann', next, { status: 'maybe' }), /interested or going/);
  assert.throws(() => setAttendance('ann', next, { status: 'going', rating: 80 }), /after you’ve been/);
  assert.throws(() => setAttendance('ann', next, { status: 'going', audience: 'everyone' }), /Unknown audience/);
  assert.throws(() => setAttendance('ann', past, { status: 'going' }), /has been/);
  assert.throws(() => setAttendance('ann', off, { status: 'went' }), /cancelled/);
  assert.throws(() => setAttendance('ann', 'ev_0000000000000000', { status: 'going' }), /isn’t listed/);
  assert.deepEqual(setAttendance('ann', past, { status: 'went', rating: 88, note: 'x'.repeat(400) }), { status: 'went', audience: null, company: false, rating: 88, note: 'x'.repeat(280) });
  assert.equal(setAttendance('ann', next, { status: 'going', company: true }).company, true);
  assert.equal(await put('/api/live/events/' + next + '/attendance', null, { status: 'going' }), undefined);
  assert.equal(exportLive('ann').shows.length, 2);
  const { needsAccount } = await import('./server/authContext.ts');
  assert.equal(needsAccount('PUT', '/api/live/events/x/attendance'), true); assert.equal(needsAccount('PUT', '/api/live/prefs'), true);
`);

run('the saved place is a town, never a position', `
  user('ann');
  await put('/api/live/prefs', 'ann', { homeId: 2, lat: 53.79648123, lng: -1.5, radiusKm: 9999, units: 'mi', alerts: { nearby: false, other: true } });
  const raw = db.query("SELECT value FROM user_settings WHERE user_id = 'ann' AND key = 'live'").get().value;
  assert.equal(raw.includes('53.79648123'), false);
  const p = getLivePrefs('ann'); assert.equal(p.home.name, 'Leeds'); assert.equal(p.radiusKm, 500); assert.equal(p.units, 'mi'); assert.deepEqual(p.alerts, { friends: true, nearby: false, changes: true, reminders: true });
  assert.throws(() => setLivePrefs('ann', { homeId: 999 }), /isn’t in the list/);
  await put('/api/live/prefs', 'ann', { homeId: null }); assert.equal(getLivePrefs('ann').home, null);
  assert.equal((await get('/api/live/place?near=51.5432,-0.1519', null)).place.name, 'London');
`);

run('alerts: once each, few, and off when switched off', `
  for (const u of ['ann', 'bo', 'cy']) user(u);
  friends('ann', 'bo'); friends('ann', 'cy');
  const id = ingestListings([listing({ externalId: 'a' })])[0].eventId;
  setAttendance('bo', id, { status: 'interested' }); setAttendance('cy', id, { status: 'interested' });
  setLivePrefs('cy', { alerts: { friends: false } });
  // A friend is going: one alert, and not again for changing their mind
  setAttendance('ann', id, { status: 'interested' }); assert.equal(notes('bo', 'show_friend').length, 0);
  setAttendance('ann', id, { status: 'going' }); assert.equal(notes('bo', 'show_friend').length, 1); assert.equal(notes('cy', 'show_friend').length, 0);
  assert.equal(notes('bo', 'show_friend')[0].data.venue, 'Roundhouse');
  setAttendance('ann', id, { audience: 'self' }); assert.equal(notes('bo', 'show_friend').length, 0);
  setAttendance('ann', id, { audience: null }); db.prepare("UPDATE notifications SET read_at = 'x'").run();
  setAttendance('ann', id, { status: null }); setAttendance('ann', id, { status: 'going' }); assert.equal(notes('bo', 'show_friend').length, 1);

  // Moved, then cancelled: one each, to everyone who marked it
  const change = over => { const c = ingestListings([listing({ externalId: 'a', ...over })]); announceChanges(c); announceChanges(c); };
  change({ date: day(33), status: 'rescheduled' });
  assert.equal(notes('bo', 'show_changed').length, 1); assert.equal(notes('bo', 'show_changed')[0].data.change, 'moved'); assert.equal(notes('bo', 'show_changed')[0].data.previousDate, day(20));
  change({ date: day(33), status: 'rescheduled' }); assert.equal(notes('bo', 'show_changed').length, 1);
  setLivePrefs('cy', { alerts: { changes: false } });
  change({ date: day(33), status: 'cancelled' });
  assert.ok(notes('bo', 'show_changed').some(n => n.data.change === 'cancelled')); assert.equal(notes('cy', 'show_changed').some(n => n.data.change === 'cancelled'), false);

  // The day before, once, only for going, from mid-morning where the show is
  const soon = ingestListings([listing({ name: 'Soon', artists: artists('Soon'), date: '2027-06-10', time: '20:00' })], { now: Date.parse('2027-06-01T00:00:00Z') })[0].eventId;
  setAttendance('ann', soon, { status: 'going' }); setAttendance('bo', soon, { status: 'interested' });
  assert.equal(remindTomorrow(db, Date.parse('2027-06-09T08:00:00Z')), 0);
  assert.equal(remindTomorrow(db, Date.parse('2027-06-09T10:00:00Z')), 1); assert.equal(remindTomorrow(db, Date.parse('2027-06-09T11:00:00Z')), 0);

  // New shows near the saved place, by artists in the library: grouped, capped, never for the first look at a source
  setLivePrefs('ann', { homeId: 1, radiusKm: 50 });
  for (const n of ['A1', 'A2', 'A3', 'A4', 'A5']) album('ann', n, n + ' album');
  clearLibraryCache('ann');
  announceNearby();
  await Bun.sleep(5);
  ingestListings([listing({ name: 'Baseline', artists: artists('A1') })], { announced: false });
  await Bun.sleep(5); assert.equal(announceNearby(), 0);
  ingestListings([...['A1', 'A2', 'A3', 'A4', 'A5'].map((n, i) => listing({ name: n, artists: artists(n), date: day(60 + i) })), listing({ name: 'A1 again', artists: artists('A1'), date: day(70) }), listing({ name: 'A2 far', artists: artists('A2'), date: day(71), venue: venue('Brudenell', 'Leeds', 53.812, -1.567) })]);
  await Bun.sleep(5); assert.equal(announceNearby(), 3); assert.equal(announceNearby(), 0);
  const near = notes('ann', 'show_near'); assert.equal(near.length, 3);
  assert.equal(near.some(n => n.data.name === 'A2 far'), false);
  ingestListings([listing({ name: 'A1 third', artists: artists('A1'), date: day(80) })]);
  await Bun.sleep(5); assert.equal(announceNearby(db, Date.now() + 2 * 86400000), near.some(n => n.data.artist === 'A1') ? 0 : 1);
`);

run('sources: reading Ticketmaster and MusicBrainz, resuming, freshness, never a real position', `
  const { parseTicketmaster, geohash } = await import('./server/live/providers/ticketmaster.ts');
  const { setLiveFetchForTests } = await import('./server/live/providers/http.ts');
  const { setRetryWaitForTests, feedWindows } = await import('./server/live/providers/musicbrainz.ts');
  const { setSpacingForTests } = await import('./server/heal/limits.ts');
  const { areaCell, areaNeeds, artistNeeds, feedNeeds, requestRefresh, refreshOne, coverageOf } = await import('./server/live/refresh.ts');
  console.warn = () => {};
  setSpacingForTests(false); setRetryWaitForTests(1);
  assert.equal(geohash(57.64911, 10.40744, 8), 'u4pruydq');
  const tm = { id: 'G1', name: 'Nala Sinephro', url: 'https://www.ticketmaster.co.uk/x', test: false,
    dates: { start: { localDate: day(12), localTime: '19:30:00', noSpecificTime: false }, timezone: 'Europe/London', status: { code: 'onsale' } },
    classifications: [{ primary: true, segment: { name: 'Music' }, genre: { name: 'Jazz' } }], priceRanges: [{ type: 'standard', currency: 'GBP', min: 25, max: 40 }],
    images: [{ url: 'https://s1.ticketm.net/a.jpg', width: 640, ratio: '16_9', fallback: false }],
    _embedded: { venues: [{ id: 'V1', name: 'Barbican', city: { name: 'London' }, country: { countryCode: 'GB' }, location: { latitude: '51.5202', longitude: '-0.0950' }, timezone: 'Europe/London' }],
      attractions: [{ id: 'K1', name: 'Nala Sinephro', externalLinks: { musicbrainz: [{ id: 'cccccccc-0000-4000-8000-000000000001' }] } }] } };
  const l = parseTicketmaster(tm);
  assert.equal(l.time, '19:30'); assert.equal(l.sale, 'onsale'); assert.equal(l.genre, 'Jazz'); assert.equal(l.artists[0].mbid, 'cccccccc-0000-4000-8000-000000000001');
  assert.equal(parseTicketmaster({ ...tm, dates: { ...tm.dates, status: { code: 'canceled' } } }).status, 'cancelled');
  assert.equal(parseTicketmaster({ ...tm, dates: { ...tm.dates, start: { localDate: day(12), localTime: '00:00:00', noSpecificTime: true } } }).time, null);
  assert.equal(parseTicketmaster({ ...tm, dates: { start: { dateTBD: true } } }), null);
  assert.equal(parseTicketmaster({ ...tm, classifications: [{ primary: true, segment: { name: 'Sports' } }] }), null);
  assert.equal(parseTicketmaster({ ...tm, name: 'Barbican Parking', _embedded: { venues: tm._embedded.venues } }), null);
  assert.equal(parseTicketmaster({ ...tm, url: 'javascript:alert(1)' }).url, '');

  // Without a key nothing is asked of Ticketmaster, and the page is told
  assert.deepEqual(areaNeeds(51.5, -0.1, 30), []); assert.equal(coverageOf([]).listings, false); assert.deepEqual(coverageOf([]).sources, ['MusicBrainz']);

  const event = (id, name, begin, extra = {}) => ({ id, type: 'Concert', name, 'life-span': { begin, end: begin }, relations: [{ type: 'main performer', artist: { id: 'dddddddd-0000-4000-8000-00000000000' + id, name: 'Artist ' + id } }, { type: 'held at', place: { id: 'p' + id, name: 'Place ' + id } }], ...extra });
  const pages = [[event('1', 'One', day(5)), event('2', 'Two', '2027'), event('3', 'Festival 2017', '2027-08-01')], [event('4', 'Four', day(6), { time: '20:00:00' })]];
  let fails = 0, asked = [];
  setLiveFetchForTests(async url => {
    asked.push(decodeURIComponent(url)); const u = new URL(url);
    if (u.pathname.endsWith('/place')) return Response.json({ places: ['1', '4'].map(n => ({ id: 'p' + n, name: 'Place ' + n, coordinates: { latitude: '51.52', longitude: '-0.1' }, area: { name: 'London', type: 'City' } })) });
    const offset = Number(u.searchParams.get('offset'));
    if (offset + Number(u.searchParams.get('limit')) > 500) return Response.json({ error: 'Must retrieve at most 500 search results' }, { status: 400 });
    // One window is over the 500 a search may give; the others past the first are empty
    const start = u.searchParams.get('query').slice(7, 17);
    if (start === feedWindows()[8][0]) return Response.json({ count: 900, events: Array(100).fill({}) });
    if (start !== feedWindows()[0][0]) return Response.json({ count: 0, events: [] });
    if (offset === 100 && fails-- > 0) return Response.json({ error: 'The MusicBrainz web server is currently busy. Please try again later.' }, { status: 503 });
    return Response.json({ count: 101, events: [...(pages[offset / 100] || []), ...(offset === 0 ? Array(97).fill({}) : [])] });
  });
  fails = 6;
  requestRefresh(feedNeeds(), 5); assert.equal(coverageOf([]).state, 'updating');
  await refreshOne();
  // The first page is kept, and the next try goes on from the second
  assert.deepEqual(names(searchEvents(null, {})), ['One']);
  assert.equal(await refreshOne(), false); // waits its turn
  db.exec('UPDATE live_refresh SET run_after = 0'); asked = [];
  await refreshOne();
  assert.ok(asked[0].includes('offset=100'));
  // Every window was asked for, none past the limit, and together they leave no day out
  const events = asked.filter(u => u.includes('/event?')); const windows = feedWindows();
  assert.equal(events.length, windows.length + 4); assert.ok(events.every(u => Number(new URL(u).searchParams.get('offset')) <= 400));
  windows.slice(1).forEach(([start], i) => assert.equal(Date.parse(start) - Date.parse(windows[i][1]), 86_400_000)); assert.deepEqual(names(searchEvents(null, {})), ['One', 'Four']);
  const four = searchEvents(null, {}).events[1]; assert.equal(four.time, '20:00'); assert.equal(four.tz, 'Europe/London'); assert.equal(four.venue.country, 'GB'); assert.equal(four.ticketUrl, '');
  assert.equal(db.query('SELECT SUM(announced) AS n FROM live_events').get().n, 0);
  assert.equal(coverageOf([]).state, 'fresh'); asked = []; requestRefresh(feedNeeds(), 5); assert.equal(await refreshOne(), false); assert.equal(asked.length, 0);

  // With a key: an area is asked for by the middle of its square, once for everyone in it
  process.env.TICKETMASTER_API_KEY = 'test-key';
  assert.deepEqual(areaCell(53.8, -1.55, 25), { lat: 53.75, lng: -1.75, radiusKm: 60 });
  setLiveFetchForTests(async url => { asked.push(url); return Response.json({ page: { totalPages: 1 }, _embedded: { events: [tm] } }); });
  requestRefresh(areaNeeds(51.543, -0.151, 30), 1);
  assert.equal(await refreshOne(), true); assert.equal(asked.length, 5);
  for (const u of asked) { assert.equal(new URL(u).searchParams.get('geoPoint'), geohash(51.75, -0.25)); assert.equal(/51\\.54|0\\.15|ann|yama/i.test(u), false); }
  asked = []; requestRefresh(areaNeeds(51.6, -0.05, 30), 1); assert.equal(await refreshOne(), false);
  assert.equal(searchEvents(null, { q: 'nala' }).total, 1);
  // An area nobody could be told about anything new in yet: a baseline
  assert.equal(db.query("SELECT announced FROM live_events WHERE name = 'Nala Sinephro'").get().announced, 0);
  // The key never reaches an error message
  setLiveFetchForTests(async () => { throw new TypeError('fetch failed for https://x/?apikey=test-key'); });
  requestRefresh(artistNeeds('Someone New'), 1); await refreshOne();
  assert.equal(JSON.stringify(db.query('SELECT error FROM live_refresh').all()).includes('test-key'), false);
`);

run('example shows never reach production', `
  assert.equal(fixturesAllowed({ LIVE_FIXTURES: 'true' }, '/tmp/x'), true);
  assert.equal(fixturesAllowed({}, '/tmp/x'), false);
  assert.equal(fixturesAllowed({ LIVE_FIXTURES: 'true', NODE_ENV: 'production' }, '/tmp/x'), false);
  assert.equal(fixturesAllowed({ LIVE_FIXTURES: 'true', INVOCATION_ID: 'abc' }, '/tmp/x'), false);
  for (const d of ['fmsort', 'fmsort-staging', 'fmsort-dev']) assert.equal(fixturesAllowed({ LIVE_FIXTURES: 'true' }, '/home/err/' + d), false);
  user('ann'); album('ann', 'Burial', 'Untrue'); setLivePrefs('ann', { homeId: 1 });
  db.prepare("INSERT INTO settings (key, value) VALUES ('live_near_cursor', '1')").run();
  const id = ingestListings([listing()], { fixture: true })[0].eventId;
  // A real listing never merges into an example
  ingestListings([listing({ provider: 'musicbrainz' })]);
  assert.equal(searchEvents(null, {}).total, 1); assert.equal(oneEvent(id, 'ann', null), null); assert.equal(artistEvents(null, { name: 'Burial' }, null).total, 1);
  assert.deepEqual(suggest('burial', null).artists.map(a => a.shows), [1]);
  announceNearby(); assert.equal(notes('ann', 'show_near').length, 1); assert.notEqual(notes('ann', 'show_near')[0].subject_id, id);
  const { startLive } = await import('./server/live/index.ts'); process.env.LIVE_REFRESH = 'false'; startLive()();
  assert.equal(db.query('SELECT COUNT(*) AS c FROM live_events WHERE fixture = 1').get().c, 0);
`);

run('deleting an account removes its marks, alerts and place', `
  const { registerAccount } = await import('./server/accounts.ts').catch(() => ({}));
  const { deleteAccount } = await import('./server/accountDeletion.ts');
  for (const u of ['ann', 'bo']) user(u);
  friends('ann', 'bo');
  db.prepare("UPDATE users SET password_hash = ? WHERE id = 'ann'").run(await Bun.password.hash('secret-ann'));
  const id = ingestListings([listing()])[0].eventId;
  setLivePrefs('ann', { homeId: 2 }); setAttendance('bo', id, { status: 'going' }); setAttendance('ann', id, { status: 'going' });
  const left = () => ['live_attendance', 'live_notices', 'user_settings'].map(t => db.query('SELECT COUNT(*) AS c FROM ' + t + " WHERE user_id = 'ann'").get().c);
  assert.ok(left().slice(0, 2).every((n, i) => n > 0 || i === 1));
  await deleteAccount({ userId: 'ann', password: 'secret-ann' });
  assert.deepEqual(left(), [0, 0, 0]);
  assert.equal(notes('bo', 'show_friend').length, 0);
  assert.deepEqual(oneEvent(id, 'bo', null).event.people, []); assert.equal(oneEvent(id, 'bo', null).event.mine.status, 'going');
`);
