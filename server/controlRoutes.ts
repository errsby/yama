/**
 * The curator panel's Control page (manage.<domain>): a plain status summary, library backups, and the
 * account tools. Account management itself lives in accountRoutes.ts; this file only routes the panel's
 * /api/admin/* calls there and adds usernames to the account list.
 *
 * Gates: everything here needs the curator panel unlocked (Curator or Administrator). Accounts and backups
 * also need an Administrator (canManageAccounts in authContext.ts).
 */
import fs from 'node:fs';
import path from 'node:path';
import { AccountError, isRegistrationOpen } from './accounts';
import { handleAccountRoute } from './accountRoutes';
import { canManageAccounts } from './authContext';
import { catalogDb, CATALOG_DB_PATH, getCatalogEnricherStatus, initCatalogDb } from './catalogDb';
import { db, DEFAULT_USER_ID } from './db';
import { roleLabel } from '../src/services/roles';
import { dismissReviewed, healOverview, mergeReviewed, retryJobs, revertFix, setHealSwitch, type HealSwitch } from './heal/admin';
import { PlaybackConfigError, playbackAdminView, savePlaybackProvider, testApplePlayback, type PlaybackPatch } from './playbackProviders';
import type { RequestUserContext } from './stores/types';

const DATA_DIR = 'data';
const LIBRARY_DB = path.join(DATA_DIR, 'fmsort.db');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const STARTED_AT = new Date().toISOString();

const fileSize = (p: string) => {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
};

const count = (sql: string, ...args: any[]) => Number((db.query(sql).get(...args) as { n: number } | null)?.n ?? 0);

async function probe(url: string): Promise<{ ok: boolean; ms: number; body?: any }> {
  const started = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    const body = (res.headers.get('content-type') || '').includes('json') ? await res.json().catch(() => null) : null;
    return { ok: res.status < 500, ms: Date.now() - started, body };
  } catch {
    return { ok: false, ms: Date.now() - started };
  }
}

async function status(user: RequestUserContext | null) {
  initCatalogDb();
  const appPort = Number(process.env.PORT || 3001);
  const searchPort = Number(process.env.CATALOG_SEARCH_PORT || 3003);
  const [app, search] = await Promise.all([
    probe(`http://127.0.0.1:${appPort}/`),
    probe(`http://127.0.0.1:${searchPort}/api/stats`),
  ]);
  const harvester = getCatalogEnricherStatus();
  // Row ids are dense, so the largest id is a close count that costs nothing
  const maxId = (table: string) => Number((catalogDb.query(`SELECT COALESCE(MAX(id), 0) AS n FROM ${table}`).get() as any)?.n || 0);
  let disk: { free: number; total: number } | null = null;
  try {
    const s = fs.statfsSync(DATA_DIR);
    disk = { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch {}

  return {
    viewer: {
      name: user?.displayName || '',
      role: roleLabel(user?.role),
      isAdmin: canManageAccounts(user),
    },
    server: { startedAt: STARTED_AT, bun: Bun.version },
    services: {
      app: { ok: app.ok, ms: app.ms },
      catalogSearch: { ok: search.ok, ms: search.ms },
      harvester: {
        running: Boolean(harvester.running),
        artistsProcessed: Number(harvester.artistsProcessed || 0),
        progressPercent: Number(harvester.progressPercent || 0),
        currentArtist: harvester.currentArtist ?? null,
      },
    },
    settings: {
      signInRequired: process.env.AUTH_REQUIRED === 'true' || process.env.AUTH_REQUIRED === '1',
      registrationOpen: isRegistrationOpen(),
    },
    library: {
      sizeBytes: fileSize(LIBRARY_DB) + fileSize(`${LIBRARY_DB}-wal`),
      accounts: count('SELECT COUNT(*) AS n FROM users WHERE id != ?', DEFAULT_USER_ID),
      suspended: count("SELECT COUNT(*) AS n FROM users WHERE id != ? AND status = 'suspended'", DEFAULT_USER_ID),
      crates: count('SELECT COUNT(*) AS n FROM nodes WHERE deleted_at IS NULL'),
      tracks: count('SELECT COUNT(*) AS n FROM tracks WHERE deleted_at IS NULL'),
    },
    catalog: {
      sizeBytes: fileSize(CATALOG_DB_PATH) + fileSize(`${CATALOG_DB_PATH}-wal`),
      artists: maxId('artists'),
      albums: maxId('albums'),
      recordings: maxId('recordings'),
    },
    disk,
  };
}

function listBackups() {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs
    .readdirSync(BACKUP_DIR)
    .filter(f => f.endsWith('.db'))
    .map(f => {
      const s = fs.statSync(path.join(BACKUP_DIR, f));
      return { name: f, sizeBytes: s.size, createdAt: s.mtime.toISOString() };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** A consistent copy of the library database (accounts, crates, ratings). The catalog is too large for this. */
function backUpLibrary() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const target = path.join(BACKUP_DIR, `library-${stamp}.db`);
  if (fs.existsSync(target)) throw new AccountError('A backup was just made. Wait a second and try again.', 409);
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  return { name: path.basename(target), sizeBytes: fileSize(target) };
}

/** Adds each account's username, which the account list in accounts.ts does not return. */
function withUsernames(result: unknown): unknown {
  if (!result || typeof result !== 'object' || !Array.isArray((result as any).accounts)) return result;
  let names = new Map<string, string>();
  try {
    names = new Map((db.query('SELECT id, username FROM users').all() as { id: string; username: string | null }[]).map(r => [r.id, r.username || '']));
  } catch {
    // before migration 013 there is no username column
  }
  return {
    ...(result as object),
    accounts: (result as any).accounts.map((a: any) => ({ ...a, username: names.get(a.id) || '' })),
  };
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

/** The response, or null when the path is not a Control page route. */
export async function handleControlRoute(params: {
  req: Request;
  path: string;
  method: string;
  user: RequestUserContext | null;
  ip: string;
}): Promise<Response | null> {
  const { path: p, method, user } = params;
  const isControl = p.startsWith('/api/control/');
  const isAdmin = p.startsWith('/api/admin/');
  if (!isControl && !isAdmin) return null;
  try {
    if (isAdmin) return json(withUsernames(await handleAccountRoute(params)));

    if (p === '/api/control/status' && method === 'GET') return json(await status(user));

    if (p === '/api/control/backups') {
      if (!canManageAccounts(user)) throw new AccountError('Administrators only', 403);
      if (method === 'GET') return json({ backups: listBackups(), folder: path.resolve(BACKUP_DIR) });
      if (method === 'POST') return json({ created: backUpLibrary(), backups: listBackups(), folder: path.resolve(BACKUP_DIR) });
    }
    // Smart healing (server/heal/): anyone on the panel sees it; administrators change it
    if (p === '/api/control/heal' && method === 'GET') return json(healOverview());
    if (p.startsWith('/api/control/heal/') && method === 'POST') {
      if (!canManageAccounts(user) || !user?.authenticated) throw new AccountError('Administrators only', 403);
      const body = (await params.req.json().catch(() => ({}))) as Record<string, unknown>;
      try {
        if (p === '/api/control/heal/switch') {
          const name = String(body.name || '') as HealSwitch;
          if (!['enabled', 'dryRun', 'catalogWrites'].includes(name)) throw new AccountError('Unknown switch', 400);
          return json({ ...setHealSwitch(name, body.on === true), overview: healOverview() });
        }
        if (p === '/api/control/heal/retry') {
          const status = body.status === 'held' || body.status === 'dry' || body.status === 'none' ? body.status : null;
          if (!status) throw new AccountError('Say which jobs to run again', 400);
          return json({ requeued: retryJobs(status), overview: healOverview() });
        }
        if (p === '/api/control/heal/review') {
          const key = String(body.key || '');
          if (!key.startsWith('duplicate:')) throw new AccountError('Say which item', 400);
          const said =
            body.action === 'merge'
              ? mergeReviewed(key, typeof body.keep === 'number' ? body.keep : null, `panel:${user?.userId || 'admin'}`)
              : body.action === 'dismiss'
                ? dismissReviewed(key)
                : null;
          if (!said) throw new AccountError('Merge or Not the same?', 400);
          return json({ said, overview: healOverview() });
        }
        if (p === '/api/control/heal/revert') {
          const id = Number(body.id);
          if (!Number.isInteger(id) || id <= 0) throw new AccountError('Say which fix to undo', 400);
          return json({ said: revertFix(id, `panel:${user?.userId || 'admin'}`), overview: healOverview() });
        }
      } catch (err) {
        if (err instanceof AccountError) throw err;
        throw new AccountError(err instanceof Error ? err.message : 'That did not work', 409);
      }
    }
    // Playback providers (server/playbackProviders.ts): anyone on the panel sees them (no secrets); administrators change them
    if (p === '/api/control/playback' && method === 'GET') return json(playbackAdminView());
    if (p.startsWith('/api/control/playback/') && method === 'POST') {
      if (!canManageAccounts(user) || !user?.authenticated) throw new AccountError('Administrators only', 403);
      const body = (await params.req.json().catch(() => ({}))) as Record<string, unknown>;
      try {
        if (p === '/api/control/playback/save') {
          const provider = body.provider === 'spotify' || body.provider === 'apple' ? body.provider : null;
          if (!provider) throw new PlaybackConfigError('Unknown provider');
          savePlaybackProvider(provider, (body.patch || {}) as PlaybackPatch);
          return json(playbackAdminView());
        }
        if (p === '/api/control/playback/test-apple') return json(await testApplePlayback());
      } catch (err) {
        if (err instanceof PlaybackConfigError) throw new AccountError(err.message, 400);
        throw err;
      }
    }
    return json({ error: 'Not found' }, 404);
  } catch (err) {
    if (err instanceof AccountError) return json({ error: err.message }, err.status);
    console.error('[Control]', err);
    return json({ error: err instanceof Error ? err.message : 'Something went wrong' }, 500);
  }
}
