import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { migration021 } from '../server/migrations/021_playback_matches';
import { getMatch, putMatch } from '../server/playbackRoutes';

const fresh = () => {
  const db = new Database(':memory:');
  migration021.up(db as never);
  return db;
};
const ID = '4uLU6hMCjMI75M1A2tKUQC';
const ID2 = '7ouMYWpwJ422jRcDASZB7P';

describe('the shared playback match cache', () => {
  test('a match is stored and read back', () => {
    const db = fresh();
    putMatch('spotify', 'isrc:GBBKS9900091', ID, 0.95, db);
    expect(getMatch('spotify', 'isrc:GBBKS9900091', db)?.externalId).toBe(ID);
    expect(getMatch('apple', 'isrc:GBBKS9900091', db)).toBeNull();
  });

  test('a found match is not replaced by a weaker one, nor by "no match"', () => {
    const db = fresh();
    putMatch('spotify', 'isrc:GBBKS9900091', ID, 0.95, db);
    putMatch('spotify', 'isrc:GBBKS9900091', ID2, 0.85, db);
    putMatch('spotify', 'isrc:GBBKS9900091', null, 0, db);
    expect(getMatch('spotify', 'isrc:GBBKS9900091', db)?.externalId).toBe(ID);
    putMatch('spotify', 'isrc:GBBKS9900091', ID2, 1, db);
    expect(getMatch('spotify', 'isrc:GBBKS9900091', db)?.externalId).toBe(ID2);
  });

  test('"no match" is replaced by any found match', () => {
    const db = fresh();
    putMatch('apple', 't:aphex twin|flim', null, 0, db);
    expect(getMatch('apple', 't:aphex twin|flim', db)).toEqual(expect.objectContaining({ externalId: null }));
    putMatch('apple', 't:aphex twin|flim', '1440857781', 0.82, db);
    expect(getMatch('apple', 't:aphex twin|flim', db)?.externalId).toBe('1440857781');
  });

  test('a "no match" older than a week is asked again', () => {
    const db = fresh();
    db.prepare("INSERT INTO playback_matches (provider, match_key, external_id, confidence, matched_at) VALUES ('spotify', 'isrc:GBBKS9900091', NULL, 0, '2020-01-01T00:00:00.000Z')").run();
    expect(getMatch('spotify', 'isrc:GBBKS9900091', db)).toBeNull();
  });

  test('bad keys and ids are refused', () => {
    const db = fresh();
    expect(() => putMatch('spotify', 'nonsense', ID, 1, db)).toThrow();
    expect(() => putMatch('spotify', 'isrc:GBBKS9900091', 'bad id', 1, db)).toThrow();
    expect(() => putMatch('apple', 'isrc:GBBKS9900091', ID, 1, db)).toThrow();
  });
});
