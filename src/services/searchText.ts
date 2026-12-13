/**
 * Text matching for every "type to find" box (library palette, page filter, drawer filter, people search).
 * Both sides are folded the same way, so special characters never stop a match:
 *  - accents and other marks are dropped (Björk = bjork, Sigur Rós = sigur ros, V̅ = v);
 *  - curly quotes, dashes and look-alike punctuation count as their plain forms;
 *  - other punctuation is a word break, and is also ignored inside words (AC/DC = ac dc = acdc);
 *  - every word of the query must appear, in any order (radiohead ok computer).
 * A query made only of punctuation ("!!!", "?") is matched literally, so such names stay findable.
 */

const LOOKALIKES: Array<[RegExp, string]> = [
  [/[‘’‚‛′`´]/g, "'"],
  [/[“”„‟″]/g, '"'],
  [/[‐-―−]/g, '-'],
  [/…/g, '...'],
  [/[Øø]/g, 'o'],
  [/[Łł]/g, 'l'],
  [/ß/g, 'ss'],
  [/[Ææ]/g, 'ae'],
  [/[Œœ]/g, 'oe'],
  [/[ĐđÐð]/g, 'd'],
  [/[Þþ]/g, 'th'],
  [/[ı]/g, 'i'],
  [/ə/g, 'e'],
];

/** Lowercase, accents and marks removed, look-alike characters made plain. Punctuation is kept. */
export function foldChars(raw: string): string {
  let s = String(raw || '').normalize('NFKD').replace(/\p{M}/gu, '');
  for (const [re, to] of LOOKALIKES) s = s.replace(re, to);
  return s.toLowerCase();
}

/** Folded text with every run of non-letters/digits turned into one space. */
export function foldSearch(raw: string): string {
  return foldChars(raw).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export interface SearchQuery {
  /** Folded words, all of which must appear. Empty for a punctuation-only query. */
  words: string[];
  /** The folded query with punctuation kept, for punctuation-only queries. */
  literal: string;
}

// Filters call this once per row with the same query: keep the last few answers
const parsed = new Map<string, SearchQuery | null>();

export function parseSearchQuery(raw: string): SearchQuery | null {
  const key = String(raw || '');
  const hit = parsed.get(key);
  if (hit !== undefined) return hit;
  const literal = foldChars(key).trim();
  const result = literal ? { words: foldSearch(key).split(' ').filter(Boolean), literal } : null;
  if (parsed.size > 32) parsed.clear();
  parsed.set(key, result);
  return result;
}

/** One piece of text, folded for matching (compute once per item when matching many). */
export interface SearchHay {
  spaced: string;
  compact: string;
  literal: string;
}

export function searchHay(...parts: Array<string | number | null | undefined>): SearchHay {
  const text = parts.filter(p => p !== null && p !== undefined && p !== '').join(' ');
  const spaced = ` ${foldSearch(text)} `;
  return { spaced, compact: spaced.replace(/ /g, ''), literal: foldChars(text) };
}

/** Does the text match the query? Words may appear anywhere, in any order; "acdc" also finds "AC/DC". */
export function hayMatches(hay: SearchHay, query: SearchQuery | null): boolean {
  if (!query) return true;
  if (query.words.length === 0) return hay.literal.includes(query.literal);
  return query.words.every(w => hay.spaced.includes(w) || hay.compact.includes(w));
}

/** Convenience for a one-off check. */
export function textMatches(query: string, ...parts: Array<string | number | null | undefined>): boolean {
  return hayMatches(searchHay(...parts), parseSearchQuery(query));
}
