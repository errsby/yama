/**
 * Example shows for working on Live without a listings key. DEVELOPMENT ONLY.
 *
 *   LIVE_FIXTURES=true FMSORT_DB_PATH=/path/to/a/scratch.db bun scripts/liveFixtures.ts [username]
 *
 * Every row is marked fixture = 1: the server leaves them out of everything unless it runs with
 * LIVE_FIXTURES=true, which production never honours (server/live/store.ts), deletes them when it starts
 * without it, and the apps label them "Example". Nothing here is a real show. With a username, a few of that
 * account's friends are marked as going, so the social parts have something to show.
 */
import { db } from '../server/db';
import { ingestListings } from '../server/live/ingest';
import { fixturesAllowed } from '../server/live/store';
import type { Listing } from '../server/live/providers/types';
import { addDays } from '../src/services/live';

if (!fixturesAllowed() || !process.env.FMSORT_DB_PATH) {
  console.error('Refusing: set LIVE_FIXTURES=true and FMSORT_DB_PATH to a scratch database.');
  process.exit(1);
}
const today = new Date().toISOString().slice(0, 10);
const V: Record<string, [string, string, string, number, number, string]> = {
  roundhouse: ['Example Hall', 'London', 'GB', 51.5432, -0.1519, 'Europe/London'],
  barbican: ['Example Arts Centre', 'London', 'GB', 51.5202, -0.095, 'Europe/London'],
  brudenell: ['Example Social Club', 'Leeds', 'GB', 53.812, -1.567, 'Europe/London'],
  york: ['Example Barn', 'York', 'GB', 53.957, -1.082, 'Europe/London'],
  manchester: ['Example Warehouse', 'Manchester', 'GB', 53.476, -2.229, 'Europe/London'],
  berlin: ['Example Kraftwerk', 'Berlin', 'DE', 52.511, 13.419, 'Europe/Berlin'],
  newyork: ['Example Ballroom', 'New York', 'US', 40.717, -73.956, 'America/New_York'],
};
type Row = [string, string[], keyof typeof V, number, string | null, string, Partial<Listing>?];
const ROWS: Row[] = [
  ['Four Tet', ['Four Tet', 'Example Support'], 'brudenell', 9, '20:00', 'Electronic', { price: { min: 24, max: 32, currency: 'GBP' }, sale: 'onsale' }],
  ['Four Tet', ['Four Tet'], 'manchester', 10, '22:00', 'Electronic', { sale: 'onsale' }],
  ['Four Tet', ['Four Tet'], 'roundhouse', 12, '19:30', 'Electronic', { sale: 'offsale' }],
  ['Four Tet', ['Four Tet'], 'berlin', 19, '21:00', 'Electronic', { sale: 'onsale' }],
  ['Nala Sinephro', ['Nala Sinephro'], 'brudenell', 23, '19:30', 'Jazz', { price: { min: 18, max: 18, currency: 'GBP' }, sale: 'onsale' }],
  ['Jon Hopkins', ['Jon Hopkins', 'Example Strings'], 'york', 31, '19:00', 'Electronic', { sale: 'soon', onSaleAt: Date.now() + 5 * 86_400_000 }],
  ['Fontaines D.C.', ['Fontaines D.C.', 'Example Openers'], 'manchester', 44, '18:30', 'Rock', { status: 'rescheduled', sale: 'onsale' }],
  ['Kamasi Washington', ['Kamasi Washington'], 'barbican', 52, '20:00', 'Jazz', { sale: 'onsale' }],
  ['Floating Points', ['Floating Points'], 'brudenell', 0, '23:00', 'Electronic', { sale: 'onsale' }],
  ['Beth Gibbons', ['Beth Gibbons'], 'york', 61, null, 'Alternative', { status: 'postponed' }],
  ['Charli xcx', ['Charli xcx'], 'manchester', 70, '19:00', 'Pop', { status: 'cancelled' }],
  ['Mk.gee', ['Mk.gee'], 'newyork', 15, '20:00', 'Alternative', { price: { min: 45, max: 45, currency: 'USD' }, sale: 'onsale' }],
  ['Example Weekender', ['Aphex Twin', 'Floating Points', 'Example Collective', 'Nala Sinephro', 'Jon Hopkins', 'Example Trio'], 'york', 88, null, 'Electronic', { kind: 'festival', endDate: addDays(today, 90), sale: 'onsale' }],
  ['Example Local Night', ['Example Collective'], 'brudenell', 4, '19:00', 'Folk', { sale: 'free' }],
  ['Example Quartet', ['Example Quartet'], 'brudenell', 6, '20:00', 'Jazz'],
  ['Jon Hopkins', ['Jon Hopkins'], 'brudenell', -9, '19:30', 'Electronic'],
  ['Aphex Twin', ['Aphex Twin'], 'manchester', -120, '21:00', 'Electronic'],
];
const listings: Listing[] = ROWS.map(([name, artists, v, days, time, genre, over], i) => {
  const [venue, city, country, lat, lng, tz] = V[v]!;
  return {
    provider: 'example', externalId: `example-${i}`, url: '', kind: 'concert', name, status: 'scheduled', date: addDays(today, days), endDate: null, time, tz,
    venue: { externalId: venue, name: venue, address: '1 Example Street', city, region: '', country, lat, lng, tz },
    genre, image: '', price: null, onSaleAt: null, sale: '', artists: artists.map((n, j) => ({ name: n, mbid: '', headliner: over?.kind === 'festival' ? j < 2 : j === 0, image: '' })), ...over,
  };
});
const changes = ingestListings(listings, { fixture: true, announced: false });
const id = (i: number) => changes[i]!.eventId;

const username = process.argv[2];
const me = username ? (db.query('SELECT id FROM users WHERE username = ?').get(username) as { id: string } | null) : null;
if (me) {
  const friends = (
    db.query('SELECT a.followee_id AS id FROM follows a JOIN follows b ON b.follower_id = a.followee_id AND b.followee_id = a.follower_id WHERE a.follower_id = ? ORDER BY a.followee_id LIMIT 6').all(me.id) as { id: string }[]
  ).map(f => f.id);
  const mark = db.prepare('INSERT OR REPLACE INTO live_attendance (user_id, event_id, status, company, rating, note) VALUES (?, ?, ?, ?, ?, ?)');
  const plan: [number, number, string, number, number | null, string][] = [
    [0, 0, 'going', 0, null, ''], [1, 0, 'going', 1, null, ''], [2, 0, 'interested', 0, null, ''], [3, 4, 'interested', 1, null, ''], [4, 5, 'going', 0, null, ''],
    [0, 12, 'interested', 0, null, ''], [1, 12, 'going', 0, null, ''], [2, 2, 'going', 0, null, ''], [0, 15, 'went', 0, 88, ''], [1, 15, 'went', 0, null, ''],
  ];
  for (const [f, e, status, company, rating, note] of plan) if (friends[f]) mark.run(friends[f]!, id(e), status, company, rating, note);
  mark.run(me.id, id(4), 'interested', 0, null, '');
  mark.run(me.id, id(15), 'going', 0, null, '');
  mark.run(me.id, id(16), 'went', 0, 90, 'Example note');
}
console.log(`${listings.length} example shows${me ? `, with marks for @${username} and friends` : ''}`);
process.exit(0);
