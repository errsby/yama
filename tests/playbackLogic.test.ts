import { describe, expect, test } from 'bun:test';
import {
  bestMatch,
  fallbacksAfter,
  isValidExternalId,
  matchCacheKey,
  MATCH_THRESHOLD,
  resolveSourceOrder,
  scoreCandidate,
  tokenStorageFor,
} from '../src/services/playback/logic';

const track = { t: 'Windowlicker', a: 'Aphex Twin', len: 367, isrc: 'GBBKS9900091' };

describe('matching a library track to a provider track', () => {
  test('the same ISRC is a sure match', () => {
    expect(scoreCandidate(track, { id: 'x', title: 'Windowlicker', artist: 'Aphex Twin', durationMs: 367000, isrc: 'GBBKS9900091' })).toBe(1);
  });

  test('the same ISRC with plainly different names is not trusted', () => {
    expect(scoreCandidate(track, { id: 'x', title: 'Something Else Entirely', artist: 'Another Band', isrc: 'GBBKS9900091' })).toBeLessThan(MATCH_THRESHOLD);
  });

  test('no ISRC: same title, artist and length match; remaster tags and feat. credits are ignored', () => {
    const t = { t: 'Hyperballad', a: 'Björk', len: 321 };
    expect(scoreCandidate(t, { id: 'x', title: 'Hyperballad - Remastered 2002', artist: 'Bjork', durationMs: 322000 })).toBeGreaterThanOrEqual(MATCH_THRESHOLD);
    expect(scoreCandidate({ t: 'Song (feat. B)', a: 'A' }, { id: 'y', title: 'Song', artist: 'A feat. B' })).toBeGreaterThanOrEqual(MATCH_THRESHOLD);
  });

  test('a live or remix version, or another artist, is not taken for the studio track', () => {
    const t = { t: 'Teardrop', a: 'Massive Attack', len: 330 };
    expect(scoreCandidate(t, { id: 'x', title: 'Teardrop (Live)', artist: 'Massive Attack', durationMs: 420000 })).toBeLessThan(MATCH_THRESHOLD);
    expect(scoreCandidate(t, { id: 'y', title: 'Teardrop', artist: 'Newton Faulkner', durationMs: 290000 })).toBeLessThan(MATCH_THRESHOLD);
  });

  test('different ISRCs count against an otherwise good match', () => {
    const t = { t: 'Teardrop', a: 'Massive Attack', len: 330, isrc: 'GBAAA9800001' };
    const same = scoreCandidate(t, { id: 'x', title: 'Teardrop', artist: 'Massive Attack', durationMs: 330000 });
    const other = scoreCandidate(t, { id: 'x', title: 'Teardrop', artist: 'Massive Attack', durationMs: 330000, isrc: 'GBAAA0600002' });
    expect(other).toBeLessThan(same);
  });

  test('bestMatch picks the best trusted candidate, or nothing', () => {
    const cands = [
      { id: 'live', title: 'Windowlicker (Live)', artist: 'Aphex Twin', durationMs: 400000 },
      { id: 'real', title: 'Windowlicker', artist: 'Aphex Twin', durationMs: 367000 },
    ];
    expect(bestMatch({ t: 'Windowlicker', a: 'Aphex Twin', len: 367 }, cands)?.candidate.id).toBe('real');
    expect(bestMatch({ t: 'Flim', a: 'Aphex Twin', len: 177 }, cands)).toBeNull();
  });

  test('cache keys: ISRC first, else artist and title; nothing when neither is usable', () => {
    expect(matchCacheKey(track)).toBe('isrc:GBBKS9900091');
    expect(matchCacheKey({ t: 'Hyperballad', a: 'Björk' })).toBe('t:bjork|hyperballad');
    expect(matchCacheKey({ t: '', a: '' })).toBe('');
  });
});

describe('which source plays', () => {
  const on = { enabled: true, linked: true };
  test('your saved order wins; unknown entries are ignored; Deezer is always there', () => {
    expect(resolveSourceOrder(['spotify', 'deezer', 'apple'], { spotify: on, apple: on })).toEqual(['spotify', 'deezer', 'apple']);
    expect(resolveSourceOrder(['nope', 'apple'], { spotify: on, apple: on })).toEqual(['apple', 'deezer', 'spotify']);
    expect(resolveSourceOrder(null, {})).toEqual(['deezer']);
  });

  test('sources not enabled, or not linked, are left out', () => {
    expect(resolveSourceOrder(['spotify', 'apple', 'deezer'], { spotify: { enabled: true, linked: false }, apple: { enabled: false, linked: true } })).toEqual(['deezer']);
  });

  test('falling back tries the sources after the one that failed', () => {
    expect(fallbacksAfter(['spotify', 'apple', 'deezer'], 'spotify')).toEqual(['apple', 'deezer']);
    expect(fallbacksAfter(['spotify', 'deezer'], 'deezer')).toEqual([]);
  });
});

describe('tokens', () => {
  test('accounts keep tokens on the server; signed out, this browser', () => {
    expect(tokenStorageFor(true)).toBe('server');
    expect(tokenStorageFor(false)).toBe('browser');
  });

  test('provider track ids are checked before they are cached', () => {
    expect(isValidExternalId('spotify', '4uLU6hMCjMI75M1A2tKUQC')).toBe(true);
    expect(isValidExternalId('spotify', 'not-an-id')).toBe(false);
    expect(isValidExternalId('apple', '1440857781')).toBe(true);
    expect(isValidExternalId('apple', 'abc')).toBe(false);
    expect(isValidExternalId('apple', 12)).toBe(false);
  });
});
