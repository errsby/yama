import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createContinuousEnricher, type EnricherStatus } from '../server/importers/continuousEnricher.ts';
import { expandHomePath, inferMbDatasetFromPath, listLocalMbDumpFiles } from '../server/importers/musicbrainzDump.ts';

test('expandHomePath, inferMbDatasetFromPath, and listLocalMbDumpFiles resolve paths and detect valid dump archives', () => {
  assert.equal(expandHomePath('~/Downloads/artist.tar.xz'), path.join(os.homedir(), 'Downloads/artist.tar.xz'));
  assert.equal(expandHomePath('/tmp/test.jsonl'), '/tmp/test.jsonl');
  assert.equal(inferMbDatasetFromPath('/Users/err/Downloads/release-group.tar.xz'), 'release-group');
  assert.equal(inferMbDatasetFromPath('/Users/err/Downloads/recording.tar.xz'), 'recording');
  assert.equal(inferMbDatasetFromPath('/Users/err/Downloads/artist.tar.xz'), 'artist');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmsort-dumps-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'artist.tar.xz'), 'non-empty');
    fs.writeFileSync(path.join(tmpDir, 'mbdump-release-group.tar.xz'), 'non-empty');
    fs.writeFileSync(path.join(tmpDir, 'recording.jsonl.gz'), 'non-empty');
    fs.writeFileSync(path.join(tmpDir, 'empty.tar.xz'), '');
    fs.writeFileSync(path.join(tmpDir, 'README.txt'), 'ignored');

    const files = listLocalMbDumpFiles(tmpDir);
    assert.equal(files.length, 3);
    assert.deepEqual(
      files.map(f => [f.fileName, f.inferredDataset]),
      [
        ['artist.tar.xz', 'artist'],
        ['mbdump-release-group.tar.xz', 'release-group'],
        ['recording.jsonl.gz', 'recording'],
      ]
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createContinuousEnricher accumulates results, checkpoints, and wraps to a new pass', async () => {
  const queue = ['mb:1', 'mb:2'];
  const processed: string[] = [];
  const checkpoints: EnricherStatus[] = [];
  const controller = createContinuousEnricher({
    pickNextArtist: exclude => {
      const id = queue.find(q => !exclude.has(q));
      return id ? { id, name: id } : null;
    },
    async processArtist(candidate, options) {
      assert.equal(options.albumDetailsLimit, 30);
      processed.push(candidate.id);
      return { rowsFilled: 3, albumsAdded: 1, tracksAdded: 2 };
    },
    onCheckpoint: st => checkpoints.push(st),
  });
  for (let i = 0; i < 3; i++) await controller.stepOnce();
  assert.deepEqual(processed, ['mb:1', 'mb:2', 'mb:1']);
  const st = controller.getStatus();
  assert.equal(st.artistsProcessed, 3);
  assert.equal(st.rowsFilled, 9);
  assert.equal(st.tracksAdded, 6);

  assert.equal(controller.start({ intervalMs: 2500 }).intervalMs, 2500);
  assert.equal(controller.stop().running, false);
  assert.equal(checkpoints.length, 1);
});

test('createContinuousEnricher restores stats and survives a failing artist', async () => {
  const controller = createContinuousEnricher({
    initialStats: { artistsProcessed: 120, albumsAdded: 900, tracksAdded: 4500 },
    pickNextArtist: () => ({ id: 'mb:abc', name: 'Wire' }),
    async processArtist() {
      throw new Error('database is locked');
    },
  });
  assert.equal(await controller.stepOnce(), true);
  const st = controller.getStatus();
  assert.equal(st.artistsProcessed, 120); // a failure is not counted as done
  assert.equal(st.errorsCount, 1);
  assert.equal(st.lastError, 'database is locked');
});
