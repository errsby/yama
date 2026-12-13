import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Playback providers beyond Deezer (server/playbackProviders.ts). Each test runs in its own process with a
// fresh app database and a throwaway MusicKit-style key, so nothing real is read or written.
const PRELUDE = `
  import assert from 'node:assert/strict';
  import { generateKeyPairSync, verify } from 'node:crypto';
  import { initDb } from './server/db.ts';
  import * as P from './server/playbackProviders.ts';
  initDb();
  const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pem = ec.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const rejects = (fn, re) => assert.throws(fn, err => err instanceof P.PlaybackConfigError && re.test(err.message));
`;

function run(body: string, env: Record<string, string> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yama-playback-'));
  try {
    const res = Bun.spawnSync(['bun', '-e', `${PRELUDE}${body}`], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        SPOTIFY_CLIENT_ID: '',
        APPLE_MUSIC_TEAM_ID: '',
        APPLE_MUSIC_KEY_ID: '',
        APPLE_MUSIC_PRIVATE_KEY: '',
        ...env,
        FMSORT_DB_PATH: path.join(dir, 'fmsort.db'),
      },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(res.exitCode, 0, `${res.stdout.toString()}\n${res.stderr.toString()}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('nothing is offered beyond Deezer until it is set up and switched on', () => {
  run(`
    const ids = P.playbackPublicView().providers.filter(p => p.enabled).map(p => p.id);
    assert.deepEqual(ids, ['deezer']);
    assert.equal(P.appleDeveloperToken(), null);
    rejects(() => P.savePlaybackProvider('spotify', { enabled: true }), /client id/);
    rejects(() => P.savePlaybackProvider('apple', { enabled: true }), /Team ID/);
  `);
});

test('Spotify: checks the client id, then offers only the public bits', () => {
  run(`
    rejects(() => P.savePlaybackProvider('spotify', { clientId: 'not-an-id' }), /32 letters/);
    P.savePlaybackProvider('spotify', { clientId: '0123456789abcdef0123456789abcdef', enabled: true });
    const sp = P.playbackPublicView().providers.find(p => p.id === 'spotify');
    assert.equal(sp.enabled, true);
    assert.equal(sp.clientId, '0123456789abcdef0123456789abcdef');
    assert.equal(sp.redirectPath, '/callback/spotify');
    P.savePlaybackProvider('spotify', { enabled: false });
    const off = P.playbackPublicView().providers.find(p => p.id === 'spotify');
    assert.equal(off.enabled, false);
    assert.equal(off.clientId, undefined);
  `);
});

test('Apple Music: rejects keys that are not EC P-256, and never shows the key', () => {
  run(`
    rejects(() => P.savePlaybackProvider('apple', { privateKey: 'hello' }), /not a private key/);
    rejects(() => P.savePlaybackProvider('apple', { privateKey: rsa }), /EC P-256/);
    rejects(() => P.savePlaybackProvider('apple', { teamId: 'short' }), /10 letters/);
    rejects(() => P.savePlaybackProvider('apple', { origins: 'ftp://x' }), /site address/);
    P.savePlaybackProvider('apple', { teamId: 'abcde12345', keyId: 'KEY1234567', privateKey: pem, origins: 'https://ymfm.pw, https://ymfm.pw/' });
    const view = P.playbackAdminView().apple;
    assert.equal(view.teamId, 'ABCDE12345');
    assert.equal(view.privateKeySet, true);
    assert.deepEqual(view.origins, ['https://ymfm.pw']);
    assert.ok(!JSON.stringify(P.playbackAdminView()).includes('PRIVATE KEY'));
    assert.ok(!JSON.stringify(P.playbackPublicView()).includes('PRIVATE KEY'));
  `);
});

test('Apple Music: the developer token is a valid ES256 JWT signed with the stored key', () => {
  run(`
    P.savePlaybackProvider('apple', { teamId: 'ABCDE12345', keyId: 'KEY1234567', privateKey: pem, origins: ['https://ymfm.pw'], enabled: true });
    const t = P.appleDeveloperToken();
    assert.ok(t);
    const [h, p, s] = t.token.split('.');
    const header = JSON.parse(Buffer.from(h, 'base64url').toString());
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
    assert.deepEqual(header, { alg: 'ES256', kid: 'KEY1234567', typ: 'JWT' });
    assert.equal(payload.iss, 'ABCDE12345');
    assert.deepEqual(payload.origin, ['https://ymfm.pw']);
    assert.ok(payload.exp - payload.iat <= 12 * 3600);
    const ok = verify('sha256', Buffer.from(h + '.' + p), { key: ec.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'));
    assert.equal(ok, true);
    assert.equal(P.appleDeveloperToken().token, t.token, 'cached until near expiry');
    assert.equal(P.playbackPublicView().providers.find(x => x.id === 'apple').enabled, true);
  `);
});

test('environment variables win over the panel and lock those fields', () => {
  run(`
    const sp = P.playbackAdminView().spotify;
    assert.equal(sp.clientId, 'ffffffffffffffffffffffffffffffff');
    assert.equal(sp.locked.clientId, true);
    rejects(() => P.savePlaybackProvider('spotify', { clientId: '0123456789abcdef0123456789abcdef' }), /.env/);
    P.savePlaybackProvider('spotify', { enabled: true });
    assert.equal(P.playbackPublicView().providers.find(p => p.id === 'spotify').enabled, true);
  `, { SPOTIFY_CLIENT_ID: 'ffffffffffffffffffffffffffffffff' });
});
