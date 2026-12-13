import { describe, expect, test } from 'bun:test';
import type { Track } from '../src/types';
import {
  dayKey,
  decadeSpread,
  groupDiscography,
  listeningStats,
  mergeDiscography,
  playCounts,
  recentlyAdded,
  releaseKind,
  songKey,
  streaks,
  summarizeTracks,
  topBy,
  type Release,
} from '../src/services/pageStats';

let nextId = 1;
const track = (p: Partial<Track>): Track => ({
  id: nextId++,
  node_id: 'n',
  t: 'Song',
  a: 'Artist',
  al: 'Album',
  y: 0,
  f: 'Digital',
  c: '—',
  bc: '—',
  mb: '',
  isrc: '',
  len: 0,
  bpm: 0,
  key: '',
  sort_order: 0,
  ...p,
});

describe('summarizeTracks', () => {
  test('counts albums, artists, ratings, Standouts, years and formats', () => {
    const s = summarizeTracks([
      track({ a: 'Boards of Canada', al: 'Geogaddi', y: 2002, len: 100, rating: 80, f: 'CD' }),
      track({ a: 'Boards of Canada', al: 'Geogaddi (Deluxe Edition)', y: 2002, len: 50, rating: 60, is_pick: true, f: 'CD' }),
      track({ a: 'Aphex Twin feat. Someone', al: 'Drukqs', y: 2001, len: 0, f: 'Vinyl' }),
    ]);
    expect(s.tracks).toBe(3);
    expect(s.albums).toBe(2); // the deluxe edition is the same album
    expect(s.artists).toBe(2);
    expect(s.seconds).toBe(150);
    expect(s.rated).toBe(2);
    expect(s.avg).toBe(70);
    expect(s.standouts).toBe(1);
    expect(s.firstYear).toBe(2001);
    expect(s.lastYear).toBe(2002);
    expect(s.formats).toEqual([['CD', 2], ['Vinyl', 1]]);
  });

  test('nothing rated gives no average', () => {
    expect(summarizeTracks([track({})]).avg).toBeNull();
    expect(summarizeTracks([]).tracks).toBe(0);
  });
});

describe('topBy / decades / recently added', () => {
  const tracks = [
    track({ a: 'A', al: 'X', y: 1977 }),
    track({ a: 'B', al: 'Y', y: 1981, cover_url: 'y.jpg' }),
    track({ a: 'B', al: 'Y', y: 1981 }),
    track({ a: 'The B', al: 'Z', y: 1989 }),
  ];
  test('artists by track count, "The" ignored', () => {
    const top = topBy(tracks, 'artist');
    expect(top[0]?.name).toBe('B');
    expect(top[0]?.count).toBe(3);
    expect(top[1]?.name).toBe('A');
  });
  test('albums keep their artist and first cover', () => {
    const top = topBy(tracks, 'album', 1);
    expect(top[0]).toMatchObject({ name: 'Y', artist: 'B', count: 2, cover: 'y.jpg' });
  });
  test('decades oldest first', () => {
    expect(decadeSpread(tracks)).toEqual([['1970s', 1], ['1980s', 3]]);
  });
  test('recently added newest first, by album', () => {
    const list = recentlyAdded([
      track({ al: 'Old', created_at: '2024-01-01 10:00:00' }),
      track({ al: 'New', created_at: '2026-05-01T10:00:00Z' }),
      track({ al: 'New', created_at: '2026-04-01T10:00:00Z' }),
      track({ al: 'No date' }),
    ]);
    expect(list.map(e => e.name)).toEqual(['New', 'Old']);
    expect(list[0]?.count).toBe(2);
  });
});

describe('plays', () => {
  test('play counts match loosely on artist and title', () => {
    const counts = playCounts([track({ a: 'Burial', t: 'Archangel' }), track({ a: 'burial', t: 'Archangel (Remastered)' })]);
    expect(counts.get(songKey({ a: 'Burial', t: 'Archangel' }))).toBe(2);
  });

  test('streaks: current run reaches yesterday, longest is kept', () => {
    const today = new Date(2026, 11, 13, 12);
    const days = new Set(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-11', '2026-12-12']);
    expect(streaks(days, today)).toEqual({ current: 2, longest: 4 });
    days.add('2026-12-13');
    expect(streaks(days, today).current).toBe(3);
    expect(streaks(new Set(), today)).toEqual({ current: 0, longest: 0 });
  });

  test('listening stats by weekday, hour, week and month', () => {
    const now = new Date(2026, 11, 13, 20); // a Sunday evening
    const at = (daysAgo: number, hour: number) => Math.floor(new Date(2026, 11, 13 - daysAgo, hour).getTime() / 1000);
    const stats = listeningStats(
      [
        track({ a: 'A', al: 'X', played_at: at(0, 19), len: 60 }),
        track({ a: 'A', al: 'X', played_at: at(1, 19), len: 60 }),
        track({ a: 'B', al: 'Y', played_at: at(10, 8) }),
        track({ a: 'C', al: 'Z', played_at: at(40, 8) }),
        track({ a: 'D', played_at: 0 }),
      ],
      now
    );
    expect(stats.plays).toBe(5);
    expect(stats.timed).toBe(4);
    expect(stats.seconds).toBe(120);
    expect(stats.byHour[19]).toBe(2);
    expect(stats.byHour[8]).toBe(2);
    expect(stats.byWeekday[0]).toBe(1); // Sunday
    expect(stats.week.plays).toBe(2);
    expect(stats.week.artists[0]?.name).toBe('A');
    expect(stats.month.plays).toBe(3);
    expect(stats.streak.current).toBe(2);
    expect(stats.activeDays).toBe(4);
    expect(dayKey(now)).toBe('2026-12-13');
  });
});

describe('discography', () => {
  test('release kinds from format, title and track count', () => {
    expect(releaseKind('Selected Ambient Works', 'Album', 13)).toBe('Album');
    expect(releaseKind('Windowlicker', 'Single', 3)).toBe('Single');
    expect(releaseKind('Come to Daddy', 'EP', 8)).toBe('EP');
    expect(releaseKind('Greatest Hits', 'Album', 20)).toBe('Compilation');
    expect(releaseKind('Something', '', 2)).toBe('Single');
    expect(releaseKind('Something', 'Digital', 5)).toBe('EP');
    expect(releaseKind('Something', 'Digital', 0)).toBe('Album');
  });

  const owned: Release[] = [
    { key: 'geogaddi', title: 'Geogaddi', year: 0, cover: '', kind: 'Album', owned: true, nodeId: 'n1', trackCount: 23 },
  ];
  test('the full discography marks owned releases and adds the rest', () => {
    const merged = mergeDiscography(owned, [
      { key: 'geogaddi', title: 'Geogaddi', year: 2002, cover: 'g.jpg', kind: 'Album', deezerId: 5, trackCount: 23 },
      { key: 'twoism', title: 'Twoism', year: 1995, cover: '', kind: 'EP', deezerId: 6, trackCount: 6 },
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ owned: true, nodeId: 'n1', deezerId: 5, year: 2002, cover: 'g.jpg' });
    expect(merged[1]).toMatchObject({ owned: false, title: 'Twoism' });
    expect(mergeDiscography(owned, null)).toHaveLength(1);
  });

  test('grouped by kind, newest first, empty kinds left out', () => {
    const groups = groupDiscography([
      { key: 'a', title: 'A', year: 1998, cover: '', kind: 'Album', owned: true, trackCount: 10 },
      { key: 'b', title: 'B', year: 2005, cover: '', kind: 'Album', owned: false, trackCount: 10 },
      { key: 'c', title: 'C', year: 2000, cover: '', kind: 'Single', owned: false, trackCount: 1 },
    ]);
    expect(groups.map(g => g.kind)).toEqual(['Album', 'Single']);
    expect(groups[0]?.releases.map(r => r.title)).toEqual(['B', 'A']);
  });
});
