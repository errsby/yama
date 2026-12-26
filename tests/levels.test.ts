import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  baselineXp,
  bandFor,
  levelFromXp,
  nextTrustStep,
  totalXpForLevel,
  trustFor,
  xpForNextLevel,
  xpFromActions,
  XP_RULES,
  MAX_LEVEL,
} from '../src/services/levels.ts';

test('the curve is gentle and consistent', () => {
  assert.equal(totalXpForLevel(1), 0);
  assert.equal(totalXpForLevel(2), 60);
  assert.equal(totalXpForLevel(3), 150);
  for (let l = 1; l < 30; l++) assert.equal(totalXpForLevel(l + 1) - totalXpForLevel(l), xpForNextLevel(l));
  assert.equal(levelFromXp(0).level, 1);
  assert.equal(levelFromXp(59).level, 1);
  assert.equal(levelFromXp(60).level, 2);
  const mid = levelFromXp(100);
  assert.equal(mid.level, 2);
  assert.equal(mid.toNext, 50);
  assert.ok(mid.progress > 0.4 && mid.progress < 0.5);
  assert.equal(levelFromXp(-5).xp, 0);
  const top = levelFromXp(10_000_000);
  assert.equal(top.level, MAX_LEVEL);
  assert.equal(top.nextLevelXp, null);
  assert.equal(top.progress, 1);
  assert.equal(bandFor(1), 'Listener');
  assert.equal(bandFor(3), 'Crate Digger');
  assert.equal(bandFor(7), 'Selector');
  assert.equal(levelFromXp(totalXpForLevel(7)).title, 'Selector');
});

test('daily and total caps', () => {
  const day = (d: number, h = 10) => `2026-12-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`;
  // 30 ratings in one day: capped at 40 XP (20 ratings' worth); the next day counts again
  const burst = Array.from({ length: 30 }, () => ({ source: 'rated' as const, at: day(1) }));
  assert.equal(xpFromActions(burst).xp, XP_RULES.rated.dailyCap);
  const twoDays = [...burst, { source: 'rated' as const, at: day(2) }];
  assert.equal(xpFromActions(twoDays).xp, 42);
  // Caps are per source: notes the same day still count
  const mixed = [...burst, { source: 'note' as const, at: day(1) }];
  assert.deepEqual(xpFromActions(mixed).bySource, { rated: 40, note: 5 });
  // A day boundary is UTC
  assert.equal(xpFromActions([...burst.slice(0, 20), { source: 'rated', at: '2026-12-01T23:59:59.000Z' }, { source: 'rated', at: '2026-12-02T00:00:01.000Z' }]).xp, 42);
  // Total cap: friends stop counting at 250
  const friends = Array.from({ length: 40 }, (_, i) => ({ source: 'friend' as const, at: day(1 + (i % 9)) }));
  assert.equal(xpFromActions(friends).xp, 250);
  // Baseline is capped per kind
  assert.equal(baselineXp({ ratings: 10, standouts: 1, notes: 0, crates: 2 }), 10 + 2 + 8);
  assert.equal(baselineXp({ ratings: 100000, standouts: 100000, notes: 100000, crates: 100000 }), 400 + 150 + 150 + 100);
});

test('trust policy', () => {
  assert.equal(trustFor({ accountDays: 0, level: 50, standing: 'good' }), 0);
  assert.equal(trustFor({ accountDays: 400, level: 1, standing: 'good' }), 0);
  assert.equal(trustFor({ accountDays: 3, level: 2, standing: 'good' }), 1);
  assert.equal(trustFor({ accountDays: 30, level: 8, standing: 'good' }), 2);
  assert.equal(trustFor({ accountDays: 29, level: 30, standing: 'good' }), 1);
  assert.equal(trustFor({ accountDays: 200, level: 25, standing: 'good' }), 3);
  assert.equal(trustFor({ accountDays: 200, level: 25, standing: 'under_review' }), 1);
  assert.equal(trustFor({ accountDays: 200, level: 25, standing: 'restricted' }), 0);
  assert.deepEqual(nextTrustStep({ accountDays: 5, level: 2, standing: 'good' }), { level: 2, minDays: 30, minLevel: 8 });
  assert.equal(nextTrustStep({ accountDays: 200, level: 25, standing: 'good' }), null);
  assert.equal(nextTrustStep({ accountDays: 5, level: 2, standing: 'under_review' }), null);
});

test('levels rebuild from events, count each thing once, and stay out of other people’s view', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmsort-levels-'));
  const script = `
    import assert from 'node:assert/strict';
    import { db, initDb } from './server/db.ts';
    import { runMigrations } from './server/migrations/runner.ts';
    import { computeLevel, ownLevel, rebuildAllLevels, LEVELS_START } from './server/levels.ts';
    import { canUse } from './server/trust.ts';
    runMigrations(db);
    initDb();
    const addUser = (id, created) => db.prepare("INSERT INTO users (id, email, display_name, role, created_at, status, username) VALUES (?, ?, ?, 'user', ?, 'active', ?)").run(id, id + '@t.local', id, created, id);
    // An old account with a library (gets a baseline) and a new one (starts at zero)
    addUser('old', '2025-01-01 00:00:00');
    // (a day old whenever this runs: trust rises with the account's age, so a fixed date stops being new)
    const joined = new Date(Date.now() - 86400000).toISOString();
    const joinedLater = new Date(Date.now() - 3600000).toISOString();
    addUser('new', joined.slice(0, 19).replace('T', ' '));
    db.prepare("INSERT INTO nodes (id, type, name, user_id, rating) VALUES ('alb1', 'Album', 'A', 'old', 80)").run();
    db.prepare("INSERT INTO nodes (id, type, name, user_id) VALUES ('crate1', 'Folder', 'C', 'old')").run();
    const before = computeLevel('old');
    assert.equal(before.own.bySource.baseline, 1 + 4);
    const ev = (user, kind, subject, at) => db.prepare("INSERT INTO activity_events (id, user_id, kind, subject_type, subject_id, created_at) VALUES (?, ?, ?, 'album', ?, ?)").run(crypto.randomUUID(), user, kind, subject, at);
    // After the baseline: a note, the same album rated three times (counts once), a new crate
    const later = new Date(Date.now() + 1000).toISOString();
    ev('old', 'note', 'alb1', later);
    ev('old', 'rated', 'alb2', later);
    ev('old', 'rated', 'alb2', new Date(Date.now() + 2000).toISOString());
    ev('old', 'rated', 'alb2', new Date(Date.now() + 3000).toISOString());
    // An event from before the baseline is already in it
    ev('old', 'crate', 'crate1', '2025-06-01T00:00:00.000Z');
    const after = computeLevel('old');
    assert.equal(after.own.bySource.note, 5);
    assert.equal(after.own.bySource.rated, 2);
    assert.equal(after.own.bySource.crate, undefined);
    assert.equal(after.own.bySource.activeDay, 5);
    // Dropping the cache and rebuilding gives the same answer; the baseline is kept
    const xp = after.own.xp;
    db.exec('DELETE FROM user_levels');
    assert.equal(rebuildAllLevels(), 2);
    assert.equal(ownLevel('old').xp, xp);
    assert.equal(db.query('SELECT COUNT(*) AS n FROM level_baselines').get().n, 2);
    // New accounts: no baseline, events since joining count
    assert.ok(joined >= LEVELS_START);
    ev('new', 'crate', 'c-new', joinedLater);
    const fresh = computeLevel('new');
    assert.equal(fresh.own.bySource.baseline, undefined);
    assert.equal(fresh.own.bySource.crate, 5);
    // Friends (mutual follows) count
    db.prepare("INSERT INTO follows (follower_id, followee_id) VALUES ('old', 'new'), ('new', 'old')").run();
    assert.equal(computeLevel('new').own.bySource.friend, 10);
    // A level-up after the first computation is announced once
    for (let i = 0; i < 20; i++) ev('new', 'note', 'n' + i, joinedLater);
    const up = computeLevel('new');
    assert.ok(up.own.level >= 2);
    computeLevel('new');
    assert.equal(db.query("SELECT COUNT(*) AS n FROM notifications WHERE user_id = 'new' AND kind = 'level_up'").get().n, 1);
    // Trust: new accounts start at 0; suspended is 0; nothing is enforced yet
    assert.equal(up.trust, 0);
    assert.equal(canUse('new', 'comment'), true);
    db.prepare("UPDATE users SET status = 'suspended' WHERE id = 'old'").run();
    assert.equal(computeLevel('old').trust, 0);
  `;
  try {
    const res = Bun.spawnSync(['bun', '-e', script], {
      cwd: process.cwd(),
      env: { ...process.env, FMSORT_DB_PATH: path.join(dir, 'fmsort.db') },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(res.exitCode, 0, res.stderr.toString());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
