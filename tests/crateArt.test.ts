import { afterEach, expect, spyOn, test } from 'bun:test';
import { newCrateArtUrl, parseCrateArtId, renderCrateArtSvg } from '../src/services/crateArt';

const g = globalThis as Record<string, unknown>;
const saved = { window: g.window, localStorage: g.localStorage };
const asUser = (salt: string) => {
  g.window = {};
  g.localStorage = { getItem: () => salt, setItem: () => {} };
};
afterEach(() => Object.assign(g, saved));

test('thumbnail slugs depend on the user info and do not expose it', () => {
  const now = spyOn(Date, 'now').mockReturnValue(1);
  const random = spyOn(Math, 'random').mockReturnValue(0.5);
  try {
    asUser('usr_aaaa_1');
    const first = newCrateArtUrl('Jazz');
    expect(newCrateArtUrl('Jazz')).toBe(first);
    asUser('usr_bbbb_2');
    expect(newCrateArtUrl('Jazz')).not.toBe(first);
    expect(first).toMatch(/^\/api\/crate-art\/v1\/[0-9a-f]{8}\.svg$/);
  } finally {
    now.mockRestore();
    random.mockRestore();
  }
});

test('a saved slug always draws the same picture', () => {
  const id = parseCrateArtId(newCrateArtUrl('Jazz'))!;
  expect(renderCrateArtSvg(id)).toBe(renderCrateArtSvg(id));
});
