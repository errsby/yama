import type { ColumnKey, Track } from '../types';
import { fmtDuration } from '../utils';

/**
 * Track list layout and filters, kept free of React so they can be tested.
 *
 * The table fits its columns to the width it has. When the columns the user
 * chose don't fit, the least important ones are dropped, never Title. When
 * Artist, Album or Year are dropped, their values move under the title, so
 * narrow screens still show who and what each track is.
 */

/** Room for the "…" column at the end of every row. */
export const ACTIONS_COLUMN_WIDTH = 36;

/** The narrowest each column can be and still read well. */
export const COLUMN_MIN_WIDTH: Record<ColumnKey, number> = {
  track_no: 38,
  title: 170,
  rating: 106,
  notes: 150,
  artist: 120,
  album: 120,
  year: 52,
  format: 70,
  cat: 96,
  bc: 86,
  mbid: 76,
  isrc: 92,
  len: 76,
  bpm: 48,
  key: 46,
};

/** Dropped first to last. Title is never dropped. */
const DROP_ORDER: ColumnKey[] = [
  'key',
  'bpm',
  'bc',
  'mbid',
  'cat',
  'isrc',
  'notes',
  'format',
  'track_no',
  'year',
  'album',
  'len',
  'artist',
  'rating',
];

/** Below this table width the row stacks: Artist, Album, Year and Format move under the title. */
export const STACK_BELOW = 520;
const STACKED_KEYS: ColumnKey[] = ['artist', 'album', 'year', 'format', 'track_no'];

/** Values that move under the title when their column is dropped, in reading order. */
export const TITLE_META_KEYS = ['artist', 'album', 'year', 'format', 'len'] as const;
export type TitleMetaKey = (typeof TITLE_META_KEYS)[number];

export interface ColumnFit {
  /** The columns to draw, in the order they were given. */
  shown: ColumnKey[];
  /** Chosen columns that didn't fit. */
  hidden: ColumnKey[];
  /** Dropped values to show under the title. */
  titleMeta: TitleMetaKey[];
  /** The table's minimum width for the shown columns. */
  minWidth: number;
  /** Phone layout: artist and album live under the title. */
  stacked: boolean;
}

/** A stacked title cell holds the play button, cover, title and a second line, so it needs more room. */
const STACKED_TITLE_MIN = 210;

export function columnsMinWidth(keys: readonly ColumnKey[], stacked = false): number {
  return keys.reduce(
    (sum, key) => sum + (stacked && key === 'title' ? STACKED_TITLE_MIN : COLUMN_MIN_WIDTH[key]),
    ACTIONS_COLUMN_WIDTH
  );
}

/**
 * Fits the wanted columns (in display order) into `width` pixels.
 * A width of 0 or less means "not measured yet": everything is shown.
 */
export function fitColumns(wanted: readonly ColumnKey[], width: number): ColumnFit {
  let shown = [...wanted];
  // Phone widths: one stacked "title / artist · album" cell reads better than two squeezed columns.
  const stacked = width > 0 && width < STACK_BELOW;
  if (stacked) {
    shown = shown.filter(k => !STACKED_KEYS.includes(k));
  }
  if (width > 0) {
    for (const key of DROP_ORDER) {
      if (columnsMinWidth(shown, stacked) <= width) break;
      if (shown.includes(key)) shown = shown.filter(k => k !== key);
    }
  }
  const hidden = wanted.filter(k => !shown.includes(k));
  // Wider tables only move who and what (and the length) under the title; phones move the details too.
  const metaKeys: readonly TitleMetaKey[] = stacked ? TITLE_META_KEYS : ['artist', 'album', 'len'];
  const titleMeta = shown.includes('title')
    ? metaKeys.filter(k => hidden.includes(k))
    : [];
  return { shown, hidden, titleMeta, minWidth: columnsMinWidth(shown, stacked), stacked };
}

/** How the room left after the fixed columns is shared out. Title gets the most. */
const FLEX_WEIGHT: Partial<Record<ColumnKey, number>> = { title: 1.6, artist: 1, album: 1 };

/**
 * Pixel widths for Artist and Album at this table width. Title is left out: it takes
 * whatever remains, so rounding never leaves a gap. Other columns use their fixed width.
 */
export function flexColumnWidths(fit: ColumnFit, width: number): Partial<Record<ColumnKey, number>> {
  const flex = fit.shown.filter(k => FLEX_WEIGHT[k] !== undefined);
  const fixed = fit.shown
    .filter(k => FLEX_WEIGHT[k] === undefined)
    .reduce((sum, k) => sum + COLUMN_MIN_WIDTH[k], ACTIONS_COLUMN_WIDTH);
  const room = Math.max(width, fit.minWidth) - fixed;
  const totalWeight = flex.reduce((sum, k) => sum + (FLEX_WEIGHT[k] ?? 0), 0);
  const out: Partial<Record<ColumnKey, number>> = {};
  for (const k of flex) {
    if (k === 'title') continue;
    out[k] = Math.max(COLUMN_MIN_WIDTH[k], Math.floor((room * (FLEX_WEIGHT[k] ?? 0)) / totalWeight));
  }
  return out;
}

/** The line under a title for dropped columns, e.g. "Burial · Untrue · 2007". */
export function titleMetaParts(track: Pick<Track, 'a' | 'al' | 'y' | 'f' | 'len'>, keys: readonly TitleMetaKey[]): string[] {
  const parts: string[] = [];
  for (const key of keys) {
    const value =
      key === 'artist' ? track.a :
      key === 'album' ? track.al :
      key === 'year' ? (track.y ? String(track.y) : '') :
      key === 'len' ? (track.len ? fmtDuration(track.len) : '') :
      track.f;
    if (value && value !== '—') parts.push(value);
  }
  return parts;
}

// ---------------------------------------------------------------------------
// Filters

export type MissingField = 'isrc' | 'mbid' | 'cat' | 'bc' | 'year';

export const MISSING_FIELD_LABELS: Record<MissingField, string> = {
  isrc: 'ISRC',
  mbid: 'MBID',
  cat: 'Catalog no.',
  bc: 'Barcode',
  year: 'Year',
};

export interface TrackFilters {
  /** Show only these formats (empty = any). */
  formats: string[];
  yearFrom: number | null;
  yearTo: number | null;
  /** Show only tracks missing every one of these. */
  missing: MissingField[];
}

export const EMPTY_TRACK_FILTERS: TrackFilters = { formats: [], yearFrom: null, yearTo: null, missing: [] };

export function activeFilterCount(f: TrackFilters): number {
  return (f.formats.length > 0 ? 1 : 0) + (f.yearFrom !== null || f.yearTo !== null ? 1 : 0) + f.missing.length;
}

const isBlank = (v: string | number | null | undefined): boolean =>
  v === null || v === undefined || v === '' || v === '—' || v === 0;

function fieldValue(t: Track, field: MissingField): string | number | null | undefined {
  switch (field) {
    case 'isrc': return t.isrc;
    case 'mbid': return t.mb;
    case 'cat': return t.c;
    case 'bc': return t.bc;
    case 'year': return t.y;
  }
}

export function trackPassesFilters(t: Track, f: TrackFilters): boolean {
  if (f.formats.length > 0 && !f.formats.includes((t.f || '').trim())) return false;
  if (f.yearFrom !== null || f.yearTo !== null) {
    if (!t.y) return false;
    if (f.yearFrom !== null && t.y < f.yearFrom) return false;
    if (f.yearTo !== null && t.y > f.yearTo) return false;
  }
  for (const field of f.missing) {
    if (!isBlank(fieldValue(t, field))) return false;
  }
  return true;
}

export interface FilterFacets {
  formats: { value: string; count: number }[];
  minYear: number | null;
  maxYear: number | null;
}

/** The formats and year span present in a page's tracks, for the filter picker. */
export function collectFacets(tracks: readonly Track[]): FilterFacets {
  const formats = new Map<string, number>();
  let minYear: number | null = null;
  let maxYear: number | null = null;
  for (const t of tracks) {
    const f = (t.f || '').trim();
    if (f && f !== '—') formats.set(f, (formats.get(f) ?? 0) + 1);
    if (t.y) {
      if (minYear === null || t.y < minYear) minYear = t.y;
      if (maxYear === null || t.y > maxYear) maxYear = t.y;
    }
  }
  return {
    formats: [...formats.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)),
    minYear,
    maxYear,
  };
}
