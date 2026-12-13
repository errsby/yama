import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../server/migrations/runner.ts';
import {
  deleteUserMedia,
  detectImageMagic,
  getUserMediaUsageBytes,
  listUserMedia,
  saveUserMediaUpload,
  serveUserMedia,
} from '../server/userMedia.ts';

function makePngBytes(extraByte = 0): Uint8Array {
  // Valid 8-byte PNG signature + IHDR chunk bytes
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    extraByte,
  ]);
}

function makeWebpBytes(): Uint8Array {
  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00,
    0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
  ]);
}

function createTempMigratedDb(): { db: Database; dir: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmsort-mu-test-'));
  const dbPath = path.join(dir, 'test.db');
  const db = new Database(dbPath, { create: true });
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  runMigrations(db, dbPath);
  return {
    db,
    dir,
    cleanup: () => {
      try { db.close(); } catch {}
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('detectImageMagic verifies binary headers and rejects disguised HTML/SVG', () => {
  assert.deepEqual(detectImageMagic(makePngBytes()), { ext: 'png', mime: 'image/png' });
  assert.deepEqual(detectImageMagic(makeWebpBytes()), { ext: 'webp', mime: 'image/webp' });
  const fakeSvg = new TextEncoder().encode('<svg onload="alert(1)"></svg>');
  assert.equal(detectImageMagic(fakeSvg), null);
});

test('userMedia deduplicates content, replaces old avatar cleanly, and serves immutable files', async () => {
  const { db, dir, cleanup } = createTempMigratedDb();
  const mediaDir = path.join(dir, 'user-media');

  try {
    db.prepare(`INSERT INTO users (id, email, display_name, role) VALUES ('usr_a', 'a@example.com', 'User A', 'user')`).run();
    db.prepare(`INSERT INTO users (id, email, display_name, role) VALUES ('usr_b', 'b@example.com', 'User B', 'user')`).run();

    const file1 = new File([makePngBytes(1)], 'avatar.png', { type: 'image/png' });
    const saved1 = await saveUserMediaUpload({ userId: 'usr_a', file: file1, kind: 'avatar', db, mediaDir });
    assert.ok(saved1.url.startsWith('/api/media/user/'));
    assert.ok(saved1.filename.endsWith('.png'));
    assert.equal(getUserMediaUsageBytes('usr_a', db), file1.size);

    // Identical bytes uploaded by User B share the deduplicated file on disk
    const file1Copy = new File([makePngBytes(1)], 'copy.png', { type: 'image/png' });
    const savedB = await saveUserMediaUpload({ userId: 'usr_b', file: file1Copy, kind: 'avatar', db, mediaDir });
    assert.equal(savedB.filename, saved1.filename);

    // Replacing User A's avatar updates users.avatar_url and preserves shared file for User B
    const file2 = new File([makeWebpBytes()], 'avatar2.webp', { type: 'image/webp' });
    const saved2 = await saveUserMediaUpload({ userId: 'usr_a', file: file2, kind: 'avatar', db, mediaDir });
    assert.notEqual(saved2.filename, saved1.filename);
    assert.equal(listUserMedia('usr_a', db).length, 1);

    const userARow = db.query('SELECT avatar_url FROM users WHERE id = ?').get('usr_a') as { avatar_url: string };
    assert.equal(userARow.avatar_url, saved2.url);
    assert.ok(fs.existsSync(path.join(mediaDir, saved1.filename)), 'file1 still referenced by usr_b');
    assert.ok(fs.existsSync(path.join(mediaDir, saved2.filename)));

    // Serve valid file & reject path traversal
    const okResp = serveUserMedia(saved2.filename, mediaDir);
    assert.ok(okResp);
    assert.equal(okResp.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(serveUserMedia('../etc/passwd', mediaDir), null);

    // Deleting User A's avatar clears users.avatar_url and deletes unreferenced file2
    assert.equal(deleteUserMedia({ userId: 'usr_a', mediaId: saved2.id, db, mediaDir }), true);
    const userAAfter = db.query('SELECT avatar_url FROM users WHERE id = ?').get('usr_a') as { avatar_url: string };
    assert.equal(userAAfter.avatar_url, '');
    assert.equal(fs.existsSync(path.join(mediaDir, saved2.filename)), false);

    // Spoofed SVG upload fails
    const spoofed = new File([new TextEncoder().encode('<svg><script>1</script></svg>')], 'evil.png', { type: 'image/png' });
    await assert.rejects(
      () => saveUserMediaUpload({ userId: 'usr_a', file: spoofed, kind: 'avatar', db, mediaDir }),
      /Unsupported or invalid image/
    );
  } finally {
    cleanup();
  }
});

test('migration 010 creates user_media and nodes.system_key cleanly', () => {
  const { db, cleanup } = createTempMigratedDb();
  try {
    const tables = db.query("SELECT name FROM sqlite_master WHERE type='table'").all().map((r: any) => r.name);
    assert.ok(tables.includes('user_media'));
    assert.ok(tables.includes('users'));
    assert.ok(tables.includes('sessions'));
    assert.ok(tables.includes('user_settings'));
    assert.ok(tables.includes('user_workspaces'));

    const nodeCols = db.query('PRAGMA table_info(nodes)').all().map((c: any) => c.name);
    assert.ok(nodeCols.includes('system_key'));
    assert.ok(nodeCols.includes('user_id'));
  } finally {
    cleanup();
  }
});

test('multi-tenant db helpers isolate nodes, tracks, settings, and imports across users', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmsort-tenant-iso-'));
  const dbPath = path.join(dir, 'fmsort.db');
  try {
    const script = `
      import assert from 'node:assert/strict';
      import {
        db,
        initDb,
        createNode,
        getFullTree,
        updateNode,
        deleteNode,
        createTrack,
        getTrackById,
        updateTrack,
        deleteTrack,
        pasteItems,
        getUserSetting,
        setUserSetting,
        exportLibrary,
        importLibrary,
      } from './server/db.ts';

      initDb();
      db.prepare("INSERT INTO users (id, email, display_name, role) VALUES ('usr_a', 'a@test.local', 'Alice', 'user')").run();
      db.prepare("INSERT INTO users (id, email, display_name, role) VALUES ('usr_b', 'b@test.local', 'Bob', 'user')").run();

      const aNode = createNode({ id: 'shared_id_test', parent_id: null, type: 'Folder', name: 'Alice Crate' }, 'usr_a');
      const aTrack = createTrack({ node_id: aNode.id, t: 'Track A', a: 'Artist A', al: 'Album A' }, 'usr_a');
      const bNode = createNode({ parent_id: null, type: 'Folder', name: 'Bob Crate' }, 'usr_b');

      // Tree & track isolation
      assert.equal(getFullTree('usr_a').length, 1);
      assert.equal(getFullTree('usr_b').length, 1);
      assert.equal(getFullTree('usr_b')[0].name, 'Bob Crate');
      assert.equal(getTrackById(aTrack.id, 'usr_b'), null);

      // Cross-tenant mutation rejections
      assert.equal(updateNode(aNode.id, { name: 'Hacked' }, 'usr_b'), false);
      assert.equal(deleteNode(aNode.id, 'usr_b'), false);
      assert.equal(updateTrack(aTrack.id, { title: 'Hacked' }, 'usr_b'), false);
      assert.equal(deleteTrack(aTrack.id, 'usr_b'), false);
      assert.throws(() => createTrack({ node_id: aNode.id, t: 'X', a: 'Y', al: 'Z' }, 'usr_b'));

      // Paste cannot steal another user's track
      const pasteRes = pasteItems({ targetNodeId: bNode.id, trackIds: [aTrack.id], nodeIds: [aNode.id], operation: 'copy' }, 'usr_b');
      assert.equal(pasteRes.createdTracksCount, 0);
      assert.equal(pasteRes.createdNodesCount, 0);

      // User settings isolation
      setUserSetting('usr_a', 'rate_scale', '100pt');
      assert.equal(getUserSetting('usr_a', 'rate_scale'), '100pt');
      assert.equal(getUserSetting('usr_b', 'rate_scale'), null);

      // Exporting Alice and importing into Bob remaps colliding node IDs & preserves Alice's data
      const aliceBackup = exportLibrary('usr_a');
      importLibrary(aliceBackup, 'usr_b');
      assert.equal(getFullTree('usr_a').length, 1);
      assert.equal(getFullTree('usr_a')[0].id, 'shared_id_test');
      assert.equal(getFullTree('usr_b').length, 1);
      assert.notEqual(getFullTree('usr_b')[0].id, 'shared_id_test');
      assert.equal(getFullTree('usr_b')[0].tracks.length, 1);
    `;
    const res = Bun.spawnSync(['bun', '-e', script], {
      cwd: process.cwd(),
      env: { ...process.env, FMSORT_DB_PATH: dbPath },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(res.exitCode, 0, res.stderr.toString());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
