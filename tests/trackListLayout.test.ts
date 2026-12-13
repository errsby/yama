import { expect, test } from 'bun:test';
import type { ColumnKey, Track } from '../src/types';
import {
  EMPTY_TRACK_FILTERS,
  activeFilterCount,
  collectFacets,
  columnsMinWidth,
  fitColumns,
  flexColumnWidths,
  titleMetaParts,
  trackPassesFilters,
} from '../src/services/trackListLayout';

const DEFAULT: ColumnKey[] = ['track_no', 'title', 'artist', 'album', 'year', 'format', 'cat', 'mbid', 'isrc', 'len'];

const track = (over: Partial<Track>): Track => ({
  id: 1, node_id: 'n', t: 'Archangel', a: 'Burial', al: 'Untrue', y: 2007, f: 'Vinyl', c: 'HDBCD002',
  bc: '', mb: '', isrc: 'GBCFB0700001', len: 241, bpm: 0, key: '', sort_order: 1, ...over,
});

test('wide pages keep every chosen column', () => {
  const fit = fitColumns(DEFAULT, 2000);
  expect(fit.shown).toEqual(DEFAULT);
  expect(fit.hidden).toEqual([]);
  expect(fit.titleMeta).toEqual([]);
});

test('an unmeasured width shows everything', () => {
  expect(fitColumns(DEFAULT, 0).shown).toEqual(DEFAULT);
});

test('identifiers go first, artist and title stay', () => {
  const fit = fitColumns(DEFAULT, 760);
  expect(fit.shown).toContain('title');
  expect(fit.shown).toContain('artist');
  expect(fit.shown).toContain('album');
  expect(fit.hidden).toContain('mbid');
  expect(fit.hidden).toContain('cat');
  expect(fit.minWidth).toBeLessThanOrEqual(760);
});

test('a phone keeps the title and moves artist and album under it', () => {
  const fit = fitColumns(DEFAULT, 360);
  expect(fit.shown).toEqual(['title', 'len']);
  expect(fit.titleMeta).toEqual(['artist', 'album', 'year', 'format']);
  expect(fit.stacked).toBe(true);
  expect(fit.minWidth).toBeLessThanOrEqual(360);
});

test('a phone in Rate Mode keeps the rating and moves the length under the title', () => {
  const fit = fitColumns(['track_no', 'title', 'rating', 'artist', 'album', 'len'], 390);
  expect(fit.shown).toEqual(['title', 'rating']);
  expect(fit.titleMeta).toEqual(['artist', 'album', 'len']);
});

test('order is preserved and title is never dropped', () => {
  const fit = fitColumns(DEFAULT, 10);
  expect(fit.shown).toEqual(['title']);
  expect(fit.minWidth).toBe(columnsMinWidth(['title'], true));
});

test('title meta skips empty values', () => {
  expect(titleMetaParts(track({ al: '', y: 0 }), ['artist', 'album', 'year'])).toEqual(['Burial']);
  expect(titleMetaParts(track({}), ['artist', 'year', 'len'])).toEqual(['Burial', '2007', '4:01']);
});

test('filters', () => {
  const t = track({});
  expect(trackPassesFilters(t, EMPTY_TRACK_FILTERS)).toBe(true);
  expect(trackPassesFilters(t, { ...EMPTY_TRACK_FILTERS, formats: ['CD'] })).toBe(false);
  expect(trackPassesFilters(t, { ...EMPTY_TRACK_FILTERS, formats: ['Vinyl'] })).toBe(true);
  expect(trackPassesFilters(t, { ...EMPTY_TRACK_FILTERS, yearFrom: 2008 })).toBe(false);
  expect(trackPassesFilters(t, { ...EMPTY_TRACK_FILTERS, yearFrom: 2000, yearTo: 2007 })).toBe(true);
  expect(trackPassesFilters(track({ y: 0 }), { ...EMPTY_TRACK_FILTERS, yearTo: 2020 })).toBe(false);
  expect(trackPassesFilters(t, { ...EMPTY_TRACK_FILTERS, missing: ['isrc'] })).toBe(false);
  expect(trackPassesFilters(t, { ...EMPTY_TRACK_FILTERS, missing: ['mbid'] })).toBe(true);
  expect(trackPassesFilters(track({ isrc: '—' }), { ...EMPTY_TRACK_FILTERS, missing: ['isrc', 'mbid'] })).toBe(true);
  expect(activeFilterCount({ formats: ['CD', 'Vinyl'], yearFrom: 1990, yearTo: null, missing: ['isrc'] })).toBe(3);
});

test('facets list formats by count and the year span', () => {
  const facets = collectFacets([track({}), track({ f: 'CD', y: 1999 }), track({ f: 'Vinyl', y: 2012 }), track({ f: '', y: 0 })]);
  expect(facets.formats).toEqual([{ value: 'Vinyl', count: 2 }, { value: 'CD', count: 1 }]);
  expect(facets.minYear).toBe(1999);
  expect(facets.maxYear).toBe(2012);
});

test('title gets the largest share of the free room', () => {
  const fit = fitColumns(DEFAULT, 1100);
  const w = flexColumnWidths(fit, 1100);
  const fixed = fit.minWidth - 170 - 120 - 120;
  const title = 1100 - fixed - (w.artist ?? 0) - (w.album ?? 0);
  expect(title).toBeGreaterThan(w.artist ?? 0);
  expect(w.artist).toBeGreaterThanOrEqual(120);
  expect(w.title).toBeUndefined();
});
