import test from 'node:test';
import assert from 'node:assert/strict';
import { PAGE_PICK_LIMIT, normalizePagePicks, resolvePicks, withPagePicks } from '../src/services/pagePicks.ts';

test('page picks are cleaned: unknown lists, duplicates, blanks and empty pages dropped, lists capped', () => {
  const raw = {
    a1: { tracks: ['t1', 't1', ' ', 't2', 7], junk: ['x'] },
    empty: { artists: [] },
    c1: { artists: Array.from({ length: 9 }, (_, i) => `r${i}`) },
    bad: 'nope',
  };
  const out = normalizePagePicks(raw);
  assert.deepEqual(Object.keys(out), ['a1', 'c1']);
  assert.deepEqual(out.a1, { tracks: ['t1', 't2'] });
  assert.equal(out.c1?.artists?.length, PAGE_PICK_LIMIT);
  assert.deepEqual(normalizePagePicks(null), {});
  assert.deepEqual(normalizePagePicks(['a']), {});
});

test('replacing one list keeps the rest; an empty list returns to automatic', () => {
  let all = withPagePicks({}, 'c1', 'artists', ['r1', 'r2']);
  all = withPagePicks(all, 'c1', 'albums', ['al1']);
  assert.deepEqual(all.c1, { artists: ['r1', 'r2'], albums: ['al1'] });
  all = withPagePicks(all, 'c1', 'artists', []);
  assert.deepEqual(all.c1, { albums: ['al1'] });
  all = withPagePicks(all, 'c1', 'albums', []);
  assert.deepEqual(all, {});
});

test('resolving: picks in order, missing ones skipped, automatic when nothing is left', () => {
  const byKey = new Map([['a', 'A'], ['b', 'B'], ['c', 'C']]);
  assert.deepEqual(resolvePicks(undefined, byKey, ['C']), { items: ['C'], picked: false });
  assert.deepEqual(resolvePicks(['b', 'gone', 'a'], byKey, ['C']), { items: ['B', 'A'], picked: true });
  assert.deepEqual(resolvePicks(['gone'], byKey, ['C']), { items: ['C'], picked: false });
});
