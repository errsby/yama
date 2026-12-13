import { describe, expect, test } from 'bun:test';
import {
  type Workspace,
  MEDIA_PAGE_ID,
  isAppPageId,
  isNonLibraryPageId,
  insertTabAfter,
  moveTab,
  nextActiveAfterClosing,
  profilePageId,
  profileSlugFromPageId,
  pushClosedTabs,
  setTabPinned,
} from '../src/services/workspaceTabs';
import { LOCAL_PROFILE_NODE_ID } from '../src/types';

const tab = (id: string, extra: Partial<Workspace> = {}): Workspace => ({ id, nodeId: `n-${id}`, history: [], historyIndex: 0, ...extra });
const ids = (tabs: Workspace[]) => tabs.map(t => t.id).join(',');

describe('workspace tab pages', () => {
  test('profiles, Media and your own profile are app pages; Discover is not in the library either', () => {
    expect(profilePageId('Yama_Fan')).toBe('page:profile:yama_fan');
    expect(profileSlugFromPageId(profilePageId('err'))).toBe('err');
    expect(profileSlugFromPageId('folder-1')).toBe('');
    expect(isAppPageId(MEDIA_PAGE_ID)).toBe(true);
    expect(isAppPageId(LOCAL_PROFILE_NODE_ID)).toBe(true);
    expect(isAppPageId(profilePageId('err'))).toBe(true);
    expect(isAppPageId('discover:album:1')).toBe(false);
    expect(isNonLibraryPageId('discover:album:1')).toBe(true);
    expect(isNonLibraryPageId('folder-1')).toBe(false);
  });
});

describe('workspace tab order', () => {
  test('moving a tab stays inside its group', () => {
    const tabs = [tab('p', { pinned: true }), tab('a'), tab('b'), tab('c')];
    expect(ids(moveTab(tabs, 'c', 1))).toBe('p,c,a,b');
    expect(ids(moveTab(tabs, 'c', 0))).toBe('p,c,a,b'); // cannot pass the pinned tab
    expect(ids(moveTab(tabs, 'a', 4))).toBe('p,b,c,a');
    expect(ids(moveTab(tabs, 'p', 3))).toBe('p,a,b,c');
  });

  test('pinning moves a tab to the pinned group', () => {
    const tabs = [tab('a'), tab('b'), tab('c')];
    expect(ids(setTabPinned(tabs, 'c', true))).toBe('c,a,b');
  });

  test('new tabs open next to the tab you are on, after pinned tabs', () => {
    const tabs = [tab('p', { pinned: true }), tab('a'), tab('b')];
    expect(ids(insertTabAfter(tabs, 'a', tab('x')))).toBe('p,a,x,b');
    expect(ids(insertTabAfter(tabs, 'p', tab('x')))).toBe('p,x,a,b');
    expect(ids(insertTabAfter(tabs, null, tab('x')))).toBe('p,a,b,x');
  });

  test('closing the active tab shows its right neighbour, else its left', () => {
    const tabs = [tab('a'), tab('b'), tab('c'), tab('d')];
    expect(nextActiveAfterClosing(tabs, 'b', ['b'])?.id).toBe('c');
    expect(nextActiveAfterClosing(tabs, 'd', ['d'])?.id).toBe('c');
    expect(nextActiveAfterClosing(tabs, 'b', ['b', 'c', 'd'])?.id).toBe('a');
    expect(nextActiveAfterClosing(tabs, 'a', ['a', 'b', 'c', 'd'])).toBeNull();
  });

  test('recently closed keeps the newest first and a limit', () => {
    const closed = pushClosedTabs([], [tab('a'), tab('b')]);
    expect(ids(closed)).toBe('b,a');
    const many = Array.from({ length: 20 }, (_, i) => tab(`t${i}`));
    expect(pushClosedTabs(closed, many)).toHaveLength(12);
  });
});

describe('ensureUniqueTabIds', () => {
  const { ensureUniqueTabIds } = require('../src/services/workspaceTabs');
  test('leaves unique tabs untouched (same array)', () => {
    const tabs: Workspace[] = [
      { id: 'a', nodeId: 'x', history: ['x'], historyIndex: 0 },
      { id: 'b', nodeId: 'y', history: ['y'], historyIndex: 0 },
    ];
    expect(ensureUniqueTabIds(tabs)).toBe(tabs);
  });
  test('gives later duplicates new ids and keeps the first and the pages', () => {
    const tabs: Workspace[] = [
      { id: 'ws-1', nodeId: 'a', history: ['a'], historyIndex: 0 },
      { id: 'ws-2', nodeId: 'b', history: ['b'], historyIndex: 0 },
      { id: 'ws-1', nodeId: 'c', history: ['c'], historyIndex: 0 },
      { id: '', nodeId: 'd', history: ['d'], historyIndex: 0 },
    ];
    const fixed: Workspace[] = ensureUniqueTabIds(tabs);
    expect(fixed[0]!.id).toBe('ws-1');
    expect(fixed[1]!.id).toBe('ws-2');
    expect(new Set(fixed.map(t => t.id)).size).toBe(4);
    expect(fixed.map(t => t.nodeId)).toEqual(['a', 'b', 'c', 'd']);
  });
});
