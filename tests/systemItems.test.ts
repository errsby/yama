import { expect, test } from 'bun:test';
import { SYSTEM_RECENTLY_PLAYED_ID, getSystemItems } from '../src/types';

test('finds system items under their fixed id and under a per-user id', () => {
  const ids = (list: string[]) => getSystemItems(list.map((id) => ({ id }))).map((n) => n.id);
  expect(ids(['a', SYSTEM_RECENTLY_PLAYED_ID, 'b'])).toEqual([SYSTEM_RECENTLY_PLAYED_ID]);
  expect(ids(['a', 'rp_usr_1', 'b'])).toEqual(['rp_usr_1']);
  expect(ids(['system', 'a'])).toEqual([]);
});
