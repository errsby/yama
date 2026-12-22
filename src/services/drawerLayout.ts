/**
 * Where the floating drawers go. Every drawer position comes from here, worked out from the measured
 * sizes and from the space the docked sidebars leave free, so drawers can't end up under a sidebar,
 * off screen or on top of each other. Saved positions are never rewritten to fit: they are fitted
 * when drawn, so a drawer returns to its spot once there is room again.
 */

export interface Size {
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

/** The part of the window drawers may use. */
export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Distance to the window edge for dragged drawers. */
export const EDGE = 10;
/** Distance to the window edge for a drawer that was never moved. */
export const MARGIN = 16;
/** Space between two drawers. */
export const GAP = 8;

/** Below this width there is no room for a sidebar next to the page. */
export const NARROW_WIDTH = 760;
/** What sidebars always leave for the page itself. */
export const MIN_PAGE_WIDTH = 560;
export const LIBRARY_WIDTH = 340;
export const MIN_SEARCH_WIDTH = 300;
export const MIN_LIBRARY_HEIGHT = 200;

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(Math.max(min, max), value));

export const clampToArea = (pos: Point, size: Size, area: Area): Point => ({
  x: Math.round(clamp(pos.x, area.left + EDGE, area.right - EDGE - size.w)),
  y: Math.round(clamp(pos.y, area.top + EDGE, area.bottom - EDGE - size.h)),
});

export const maxDockedLibraryWidth = (windowWidth: number): number =>
  Math.max(220, Math.min(500, windowWidth - 440));

/** Music search sidebar: full width on phones, otherwise whatever leaves the page usable. */
export function fitSearchWidth(preferred: number, windowWidth: number, libraryWidth: number): number {
  if (windowWidth < NARROW_WIDTH) return windowWidth;
  return Math.round(clamp(preferred, MIN_SEARCH_WIDTH, Math.min(800, windowWidth - libraryWidth - MIN_PAGE_WIDTH)));
}

/**
 * Settings › Interface › Sidebar drawers: the Index (and a detached library) as a permanent sidebar on
 * that side instead of floating windows. Kept per browser; phones always float.
 */
export type DrawerSidebarSide = 'off' | 'left' | 'right';
export const DRAWER_SIDEBAR_KEY = 'fmsort_drawer_sidebar';
export const INDEX_SIDEBAR_WIDTH_KEY = 'fmsort_index_sidebar_width';
export const readDrawerSidebar = (): DrawerSidebarSide => {
  try {
    const v = localStorage.getItem(DRAWER_SIDEBAR_KEY);
    return v === 'left' || v === 'right' ? v : 'off';
  } catch {
    return 'off';
  }
};

/** Whether a docked library and the search sidebar fit next to the page. */
export const fitsBothSidebars = (windowWidth: number, libraryWidth: number): boolean =>
  windowWidth - libraryWidth - MIN_SEARCH_WIDTH >= MIN_PAGE_WIDTH;

export function placeDock(saved: Point | null, dock: Size, area: Area): Point {
  if (saved) return clampToArea(saved, dock, area);
  return { x: area.left + MARGIN, y: Math.round(area.bottom - MARGIN - dock.h) };
}

export interface ActionsPlacement {
  side: 'above' | 'below' | 'beside';
  x: number;
  y: number;
}

/**
 * The selection action bar hangs off the dock. With the library open on top of the dock it goes
 * beside the dock when there is room, so selecting in the library doesn't move the list.
 */
export function placeActions(
  dockAt: Point,
  dock: Size,
  actions: Size,
  area: Area,
  libraryOnDock: boolean
): ActionsPlacement {
  const besideX = dockAt.x + dock.w + GAP;
  if (libraryOnDock && besideX + actions.w <= area.right - EDGE) {
    return { side: 'beside', x: besideX, y: Math.round(dockAt.y + (dock.h - actions.h) / 2) };
  }
  const x = clampToArea({ x: dockAt.x, y: 0 }, actions, area).x;
  const aboveY = dockAt.y - GAP - actions.h;
  return aboveY >= area.top + EDGE
    ? { side: 'above', x, y: aboveY }
    : { side: 'below', x, y: dockAt.y + dock.h + GAP };
}

export interface LibraryPlacement {
  /** `free`: where the user dragged it. Otherwise the side of the anchor it opens on. */
  side: 'free' | 'above' | 'below';
  x: number;
  y: number;
  height: number;
}

/** The floating library: where it was dragged to, or attached to `anchor` (the dock or the bar). */
export function placeLibrary(
  saved: Point | null,
  wanted: Size,
  area: Area,
  anchor: { x: number; top: number; bottom: number }
): LibraryPlacement {
  if (saved) {
    const height = Math.min(wanted.h, area.bottom - area.top - 2 * EDGE);
    return { side: 'free', height, ...clampToArea(saved, { w: wanted.w, h: height }, area) };
  }
  const roomAbove = anchor.top - GAP - area.top - EDGE;
  const roomBelow = area.bottom - EDGE - anchor.bottom - GAP;
  const above = roomAbove >= wanted.h || roomAbove >= roomBelow;
  const height = Math.round(Math.max(0, Math.min(wanted.h, above ? roomAbove : roomBelow)));
  return {
    side: above ? 'above' : 'below',
    x: clampToArea({ x: anchor.x, y: 0 }, wanted, area).x,
    y: Math.round(above ? anchor.top - GAP - height : anchor.bottom + GAP),
    height,
  };
}
