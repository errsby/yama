/**
 * Workspace tabs: what a tab in the workspace drawer can show, and the pure helpers the
 * drawer uses to reorder, pin and close tabs like a browser.
 *
 * A tab holds a page id in `Workspace.nodeId`:
 * - a library node id, or a Discover page (`discover:...`);
 * - your own profile (`LOCAL_PROFILE_NODE_ID`);
 * - someone's public profile (`page:profile:<username>`);
 * - the Media center (`page:media`);
 * - Live (`page:live`), or one show (`page:live:<event id>`).
 */
import { isProfileNode } from '../types';

export interface Workspace {
  id: string;
  /** The page this tab shows (see the module comment). */
  nodeId: string;
  history: string[];
  historyIndex: number;
  /** Pinned tabs sit first, show only their icon and have no close button. */
  pinned?: boolean;
  /** Last known title and artwork, for pages that are not in the library tree (profiles, Discover). */
  label?: string;
  cover?: string | null;
}

export const MEDIA_PAGE_ID = 'page:media';
const PROFILE_PAGE_PREFIX = 'page:profile:';

const LIVE_PAGE_ID = 'page:live';
/** Live's page id: the page itself ('home') or one show, by its id. */
export const livePageId = (target: string) => (target === 'home' ? LIVE_PAGE_ID : `${LIVE_PAGE_ID}:${target}`);
/** 'home', an event id, or '' when the page isn't Live. */
export const liveTargetFromPageId = (pageId: string | undefined | null): string =>
  pageId === LIVE_PAGE_ID ? 'home' : pageId?.startsWith(`${LIVE_PAGE_ID}:`) ? pageId.slice(LIVE_PAGE_ID.length + 1) : '';

export const profilePageId = (username: string) => `${PROFILE_PAGE_PREFIX}${username.toLowerCase()}`;

export const profileSlugFromPageId = (pageId: string | undefined | null): string =>
  pageId && pageId.startsWith(PROFILE_PAGE_PREFIX) ? pageId.slice(PROFILE_PAGE_PREFIX.length) : '';

export const isDiscoverPageId = (pageId: string | undefined | null) => Boolean(pageId && pageId.startsWith('discover:'));

/** Pages that are not part of the library tree, and whose tab content the library reload must not touch. */
export const isAppPageId = (pageId: string | undefined | null): boolean =>
  Boolean(pageId) && (pageId === MEDIA_PAGE_ID || Boolean(liveTargetFromPageId(pageId)) || Boolean(profileSlugFromPageId(pageId)) || isProfileNode(pageId || ''));

/** Any page a tab can hold that is not a library node. */
export const isNonLibraryPageId = (pageId: string | undefined | null) => isAppPageId(pageId) || isDiscoverPageId(pageId);

export const newWorkspaceId = () => `ws-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

export const makeWorkspace = (pageId: string, extra?: Partial<Workspace>): Workspace => ({
  id: newWorkspaceId(),
  nodeId: pageId,
  history: pageId ? [pageId] : [],
  historyIndex: 0,
  ...extra,
});

/**
 * Gives every tab its own id. Tabs saved by older versions can share one (the first tab was always "ws-1"),
 * and two tabs with one id act as one: both light up, and a page opened in either replaces both.
 * Returns the same array when nothing needed fixing.
 */
export const ensureUniqueTabIds = (tabs: Workspace[]): Workspace[] => {
  const seen = new Set<string>();
  let changed = false;
  const fixed = tabs.map(t => {
    if (t.id && !seen.has(t.id)) {
      seen.add(t.id);
      return t;
    }
    changed = true;
    let id = newWorkspaceId();
    while (seen.has(id)) id = newWorkspaceId();
    seen.add(id);
    return { ...t, id };
  });
  return changed ? fixed : tabs;
};

/** Keeps pinned tabs first, in their current order. */
export const normalizeTabOrder = (tabs: Workspace[]): Workspace[] => {
  const pinned = tabs.filter(t => t.pinned);
  if (pinned.length === 0 || pinned.length === tabs.length) return tabs;
  return [...pinned, ...tabs.filter(t => !t.pinned)];
};

/** Moves a tab to an index, staying inside its group (pinned or not). */
export const moveTab = (tabs: Workspace[], tabId: string, toIndex: number): Workspace[] => {
  const from = tabs.findIndex(t => t.id === tabId);
  if (from === -1) return tabs;
  const tab = tabs[from];
  if (!tab) return tabs;
  const rest = tabs.filter(t => t.id !== tabId);
  const pinnedCount = rest.filter(t => t.pinned).length;
  const lo = tab.pinned ? 0 : pinnedCount;
  const hi = tab.pinned ? pinnedCount : rest.length;
  const at = Math.max(lo, Math.min(hi, toIndex > from ? toIndex - 1 : toIndex));
  const next = [...rest.slice(0, at), tab, ...rest.slice(at)];
  return next.every((t, i) => t === tabs[i]) ? tabs : next;
};

export const setTabPinned = (tabs: Workspace[], tabId: string, pinned: boolean): Workspace[] =>
  normalizeTabOrder(tabs.map(t => (t.id === tabId ? { ...t, pinned } : t)));

/** Inserts a tab just after another (where a browser opens a tab from a link), else at the end. */
export const insertTabAfter = (tabs: Workspace[], afterId: string | null, tab: Workspace): Workspace[] => {
  const idx = afterId ? tabs.findIndex(t => t.id === afterId) : -1;
  if (idx === -1) return normalizeTabOrder([...tabs, tab]);
  const at = Math.max(idx + 1, tabs.filter(t => t.pinned).length);
  return normalizeTabOrder([...tabs.slice(0, at), tab, ...tabs.slice(at)]);
};

/** The tab to show after closing some: the nearest one to the right of the active tab, else to its left. */
export const nextActiveAfterClosing = (tabs: Workspace[], activeId: string, closingIds: string[]): Workspace | null => {
  const closing = new Set(closingIds);
  const idx = tabs.findIndex(t => t.id === activeId);
  if (idx === -1) return tabs.find(t => !closing.has(t.id)) || null;
  for (let i = idx + 1; i < tabs.length; i++) {
    const t = tabs[i];
    if (t && !closing.has(t.id)) return t;
  }
  for (let i = idx - 1; i >= 0; i--) {
    const t = tabs[i];
    if (t && !closing.has(t.id)) return t;
  }
  return null;
};

export const CLOSED_TABS_LIMIT = 12;

export const pushClosedTabs = (closed: Workspace[], tabs: Workspace[]): Workspace[] =>
  [...tabs.filter(t => t.nodeId).reverse(), ...closed].slice(0, CLOSED_TABS_LIMIT);
