import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { needsAccount } from '../server/authContext.ts';

test('signed-out visitors can sign in and browse, but nothing they send is stored', () => {
  for (const path of ['/api/auth/login', '/api/auth/register', '/api/auth/logout']) {
    assert.equal(needsAccount('POST', path), false, path);
  }
  for (const path of ['/api/auth/me', '/api/search/stream', '/api/discover/artist/1', '/api/media/user/abc.png']) {
    assert.equal(needsAccount('GET', path), false, path);
  }
  for (const path of ['/api/tree', '/api/settings', '/api/export', '/api/workspaces', '/api/auth/profile', '/api/media/user']) {
    assert.equal(needsAccount('GET', path), true, path);
  }
});

test('every write route in the server needs an account unless it is for signing in', () => {
  const open: string[] = [];
  for (const file of ['server/index.ts', 'server/authRoutes.ts']) {
    for (const [, path, method] of readFileSync(file, 'utf8').matchAll(/path === '([^']+)' && method === '(POST|PUT|PATCH|DELETE)'/g)) {
      if (!needsAccount(method!, path!)) open.push(path!);
    }
  }
  assert.deepEqual(open.sort(), ['/api/auth/login', '/api/auth/logout', '/api/auth/register', '/api/deezer/link-arl']);
});
