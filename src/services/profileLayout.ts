/**
 * How someone arranges their profile: which overview sections show, what fills the "top" lists, and which
 * library folders stay off their profile. Shared by the server (which stores and enforces it) and the app.
 *
 * Every list that is worked out from amounts (top artists by tracks kept, highest rated, biggest crates) has
 * an automatic default and can be replaced by the owner's own picks. Adding another pickable list is one
 * entry in PICK_LISTS plus its field below.
 */
import type { LibraryNode } from '../types';

/** Overview sections the owner can hide. The Level section is your own only and always shown to you. */
export const PROFILE_SECTIONS = [
  { id: 'about', label: 'About me' },
  { id: 'details', label: 'Details' },
  { id: 'taste', label: 'Taste' },
  { id: 'stats', label: 'Stats' },
  { id: 'recent', label: 'Recently played' },
  { id: 'artists', label: 'Top artists' },
  { id: 'rated', label: 'Highest rated' },
  { id: 'crates', label: 'Crates' },
  { id: 'shows', label: 'Shows' },
] as const;
export type ProfileSectionId = (typeof PROFILE_SECTIONS)[number]['id'];

/** A rated thing on the profile: a track, or an album or artist page, by its id in the owner's library. */
export interface RatedPick {
  kind: 'track' | 'node';
  id: string;
}

export interface ProfileLayout {
  hiddenSections: ProfileSectionId[];
  /** Your own top artists, by name, in order. Empty: worked out from what you keep. */
  topArtists: string[];
  /** Your own highest rated, in order. Empty: your best-rated tracks, albums and artists. */
  topRated: RatedPick[];
  /** Crates to feature, by node id, in order. Empty: the biggest ones. */
  featuredCrates: string[];
  /** Folders (any depth) kept off your profile, with everything in them. */
  hiddenNodeIds: string[];
}

export const PICK_LIMIT = 5;
export const CRATE_PICK_LIMIT = 10;
const MAX_HIDDEN_NODES = 500;
const MAX_ID = 120;

export const EMPTY_LAYOUT: ProfileLayout = { hiddenSections: [], topArtists: [], topRated: [], featuredCrates: [], hiddenNodeIds: [] };

const SECTION_IDS = new Set<string>(PROFILE_SECTIONS.map(s => s.id));

const strings = (v: unknown, max: number, maxLen = MAX_ID): string[] => {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    if (typeof item !== 'string') continue;
    const s = item.trim().slice(0, maxLen);
    const key = s.toLowerCase();
    if (!s || seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
};

/** Anything (stored JSON, a request body) made into a valid layout. Unknown or oversized parts are dropped. */
export function normalizeLayout(raw: unknown): ProfileLayout {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rated: RatedPick[] = [];
  const seen = new Set<string>();
  if (Array.isArray(o.topRated)) {
    for (const p of o.topRated) {
      const kind = (p as RatedPick)?.kind;
      const id = (p as RatedPick)?.id;
      if ((kind !== 'track' && kind !== 'node') || typeof id !== 'string' || !id.trim() || id.length > MAX_ID) continue;
      const key = `${kind}:${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rated.push({ kind, id });
      if (rated.length >= PICK_LIMIT) break;
    }
  }
  return {
    hiddenSections: strings(o.hiddenSections, PROFILE_SECTIONS.length).filter((s): s is ProfileSectionId => SECTION_IDS.has(s)),
    topArtists: strings(o.topArtists, PICK_LIMIT, 200),
    topRated: rated,
    featuredCrates: strings(o.featuredCrates, CRATE_PICK_LIMIT),
    hiddenNodeIds: strings(o.hiddenNodeIds, MAX_HIDDEN_NODES),
  };
}

export const sameLayout = (a: ProfileLayout, b: ProfileLayout) => JSON.stringify(normalizeLayout(a)) === JSON.stringify(normalizeLayout(b));

/** The library without the hidden folders (and everything inside them). Returns the same array when nothing is hidden. */
export function withoutHidden<T extends Pick<LibraryNode, 'id'> & { children?: T[] }>(nodes: T[], hiddenIds: readonly string[]): T[] {
  if (hiddenIds.length === 0) return nodes;
  const hidden = new Set(hiddenIds);
  const walk = (list: T[]): T[] =>
    list.filter(n => !hidden.has(String(n.id))).map(n => (n.children && n.children.length ? { ...n, children: walk(n.children) } : n));
  return walk(nodes);
}

/** Moves an item one place up (-1) or down (+1) in a list, for reordering picks. */
export function moveItem<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const to = index + delta;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(to, 0, item as T);
  return next;
}
