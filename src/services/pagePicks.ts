/**
 * Your own picks for the top lists on library pages (an artist's top tracks, a crate's top artists and
 * albums). Like the profile's top lists: empty means "worked out from what you keep", and the owner can
 * replace that with their own choice, in order. Stored per page id: on the server for accounts (user
 * setting page_picks), in this browser's IndexedDB when signed out.
 */

export const PAGE_PICK_LISTS = ['tracks', 'artists', 'albums'] as const;
export type PagePickList = (typeof PAGE_PICK_LISTS)[number];

/** One page's picks: track ids for tracks, artist / album keys (as the page lists them) for the others. */
export type PagePickSet = Partial<Record<PagePickList, string[]>>;
export type PagePicks = Record<string, PagePickSet>;

export const PAGE_PICK_LIMIT = 5;
const MAX_PAGES = 500;
const MAX_KEY = 300;

const cleanList = (v: unknown): string[] => {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    if (typeof item !== 'string') continue;
    const s = item.trim().slice(0, MAX_KEY);
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= PAGE_PICK_LIMIT) break;
  }
  return out;
};

/** Anything (stored JSON, a request body) made into valid picks. Empty lists and pages are dropped. */
export function normalizePagePicks(raw: unknown): PagePicks {
  const out: PagePicks = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  let pages = 0;
  for (const [id, set] of Object.entries(raw as Record<string, unknown>)) {
    if (!id || id.length > 120 || !set || typeof set !== 'object') continue;
    const clean: PagePickSet = {};
    for (const list of PAGE_PICK_LISTS) {
      const keys = cleanList((set as Record<string, unknown>)[list]);
      if (keys.length) clean[list] = keys;
    }
    if (Object.keys(clean).length === 0) continue;
    out[id] = clean;
    if (++pages >= MAX_PAGES) break;
  }
  return out;
}

/** The picks with one page's list replaced (an empty list goes back to automatic). */
export function withPagePicks(all: PagePicks, pageId: string, list: PagePickList, keys: readonly string[]): PagePicks {
  const page: PagePickSet = { ...(all[pageId] || {}), [list]: [...keys] };
  return normalizePagePicks({ ...all, [pageId]: page });
}

/**
 * What a top list shows: your picks in your order (skipping any no longer on the page), or the automatic
 * list when you picked nothing, or nothing you picked is still there.
 */
export function resolvePicks<T>(keys: readonly string[] | undefined, byKey: ReadonlyMap<string, T>, auto: readonly T[]): { items: T[]; picked: boolean } {
  if (!keys || keys.length === 0) return { items: [...auto], picked: false };
  const items = keys.map(k => byKey.get(k)).filter((x): x is T => x !== undefined);
  return items.length ? { items, picked: true } : { items: [...auto], picked: false };
}
