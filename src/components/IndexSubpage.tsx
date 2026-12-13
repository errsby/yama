/**
 * Former modals as Index subpages. Wrap a window in <AsIndexSubpage> where the app mounts it: while it is open
 * the Index drawer opens (expanding it if collapsed) on Index › <title>, and the window's own content is drawn
 * inside the drawer instead of over the app. Its behaviour stays its own: saving, validation, Enter and Esc.
 *
 *   parent  where Back goes: a page it belongs under (Settings for Backup) or, with none, the Index home
 *   onClose the window's own close: called when you leave the subpage (Back, another Index page)
 *
 * Subpages stack: one opened from another (a "Delete folder?" from Edit folder) shows on top, and Back or its
 * answer returns to the one under it, still as you left it. Leaving the Index page closes them all.
 */
import React, { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { IndexPageId } from './IndexPages';
import './IndexSubpage.css';

export interface IndexSubpageInfo {
  id: string;
  title: string;
  parent: IndexPageId;
}

type Entry = IndexSubpageInfo & { close: () => void };
let stack: Entry[] = [];
let slot: HTMLElement | null = null;
/** The Index page showing when nothing is stacked, and whether the Index is open (for dialogs' Back). */
let context: { page: IndexPageId; open: boolean } = { page: 'home', open: false };
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
interface Snapshot {
  stack: IndexSubpageInfo[];
  slot: HTMLElement | null;
}
let snapshot: Snapshot = { stack: [], slot: null };
const refresh = () => {
  snapshot = { stack: stack.map(({ id, title, parent }) => ({ id, title, parent })), slot };
  listeners.forEach(l => l());
};
const top = (): Entry | undefined => stack[stack.length - 1];

/** The subpage on top (title and Back target for the header). */
export const getIndexSubpage = (): IndexSubpageInfo | null => snapshot.stack[snapshot.stack.length - 1] ?? null;
/** The subpage under the top one, when Back returns to it. */
export const getIndexSubpageBelow = (): IndexSubpageInfo | null => snapshot.stack[snapshot.stack.length - 2] ?? null;
export const useIndexSubpage = () => useSyncExternalStore(subscribe, () => snapshot, () => snapshot);

/** The app tells the store where the Index is, so a dialog opened from Settings goes back to Settings. */
export function setIndexContext(page: IndexPageId, open: boolean): void {
  if (page !== 'tool') context = { page, open };
  else context = { ...context, open };
}
/** Where Back goes for a subpage opened now: the page you were on (when the Index was open), else the hub. */
export const currentIndexParent = (): IndexPageId => (context.open ? context.page : 'home');

/** Back from the top subpage: closes it. True when another subpage is under it (the Index stays on 'tool'). */
export function closeTopIndexSubpage(): boolean {
  const t = stack.pop();
  refresh();
  t?.close();
  return stack.length > 0;
}

/** The app left the subpages (another Index page): close every one, top first. */
export function leaveIndexSubpage(): void {
  if (!stack.length) return;
  const closing = [...stack].reverse();
  stack = [];
  refresh();
  closing.forEach(e => e.close());
}

/** Where the drawer draws the subpages. */
export const IndexSubpageSlot: React.FC = () => {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    slot = ref.current;
    refresh();
    return () => {
      if (slot === ref.current) {
        slot = null;
        refresh();
      }
    };
  }, []);
  return <div ref={ref} className="ix-subpage-slot" />;
};

interface Props {
  id: string;
  open: boolean;
  title: string;
  parent?: IndexPageId;
  onClose: () => void;
  children: React.ReactNode;
}

export const AsIndexSubpage: React.FC<Props> = ({ id, open, title, parent = 'home', onClose, children }) => {
  const state = useIndexSubpage();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const wasOpen = useRef(false);

  useEffect(() => {
    const mine = stack.find(e => e.id === id);
    if (open && !wasOpen.current) {
      stack = [...stack.filter(e => e.id !== id), { id, title, parent, close: () => onCloseRef.current() }];
      refresh();
      window.dispatchEvent(new CustomEvent('yama:open-index', { detail: 'tool' }));
    } else if (open && mine && (mine.title !== title || mine.parent !== parent)) {
      mine.title = title;
      mine.parent = parent;
      refresh();
    } else if (!open && wasOpen.current && mine) {
      // Closed by itself (saved, cancelled, answered, Esc)
      const wasTop = top()?.id === id;
      stack = stack.filter(e => e.id !== id);
      refresh();
      // Nothing under it: back to where it belongs
      if (wasTop && !stack.length) window.dispatchEvent(new CustomEvent('yama:index-back-from', { detail: parent }));
    }
    wasOpen.current = open;
  }, [open, id, title, parent]);

  // Unmounted while open (a dialog answered, or its owner went away): like closing by itself
  const parentRef = useRef(parent);
  parentRef.current = parent;
  useEffect(
    () => () => {
      if (!stack.some(e => e.id === id)) return;
      const wasTop = top()?.id === id;
      stack = stack.filter(e => e.id !== id);
      refresh();
      if (wasTop && !stack.length) window.dispatchEvent(new CustomEvent('yama:index-back-from', { detail: parentRef.current }));
    },
    [id]
  );

  const at = state.stack.findIndex(e => e.id === id);
  if (!open || at < 0 || !state.slot) return null;
  const isTop = at === state.stack.length - 1;
  // Ones under the top stay mounted (and keep what you typed), just hidden
  return createPortal(
    <div className="ix-subpage" hidden={!isTop} data-subpage={id}>
      {children}
    </div>,
    state.slot
  );
};
