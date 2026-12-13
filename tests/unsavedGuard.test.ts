import test from 'node:test';
import assert from 'node:assert/strict';

// A small in-memory localStorage for the draft copy
const store = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const guard = await import('../src/services/unsavedGuard.ts');

test('with nothing unsaved, navigation goes ahead straight away', () => {
  let ran = 0;
  assert.equal(guard.hasUnsavedChanges(), false);
  assert.equal(guard.guardUnsaved(() => ran++), true);
  assert.equal(ran, 1);
  const off = guard.registerUnsavedGuard({ isDirty: () => false, discard: () => {} });
  assert.equal(guard.guardUnsaved(() => ran++), true);
  assert.equal(ran, 2);
  off();
});

test('with unsaved edits, navigation waits for the question', () => {
  let ran = 0;
  const off = guard.registerUnsavedGuard({ isDirty: () => true, discard: () => {} });
  assert.equal(guard.hasUnsavedChanges(), true);
  assert.equal(guard.guardUnsaved(() => ran++), false);
  assert.equal(ran, 0);
  off();
  assert.equal(guard.hasUnsavedChanges(), false);
});

test('a stale unregister leaves the newer guard in place', () => {
  const offOld = guard.registerUnsavedGuard({ isDirty: () => true, discard: () => {} });
  const offNew = guard.registerUnsavedGuard({ isDirty: () => true, discard: () => {} });
  offOld();
  assert.equal(guard.hasUnsavedChanges(), true);
  offNew();
  assert.equal(guard.hasUnsavedChanges(), false);
});

test('drafts are kept per owner, expire after a week and can be cleared', () => {
  guard.writeProfileDraft('u:ann', { bio: 'hi' }, { hiddenSections: [] });
  const d = guard.readProfileDraft<{ bio: string }, unknown>('u:ann');
  assert.equal(d?.profile.bio, 'hi');
  assert.equal(guard.readProfileDraft('u:bob'), null);
  assert.equal(guard.readProfileDraft('u:ann', Date.now() + 8 * 24 * 60 * 60 * 1000), null);
  store.set('yama_profile_draft::bad', '{not json');
  assert.equal(guard.readProfileDraft('bad'), null);
  guard.clearProfileDraft('u:ann');
  assert.equal(guard.readProfileDraft('u:ann'), null);
});
