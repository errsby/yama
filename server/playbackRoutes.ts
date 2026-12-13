/**
 * Playback sources beyond Deezer, the account side (config and the MusicKit token are in playbackProviders.ts):
 *
 *   GET    /api/playback/links               your linked Spotify / Apple Music accounts (tokens included: they are yours)
 *   PUT    /api/playback/links/:provider     save a link { token, name? }   (account only)
 *   DELETE /api/playback/links/:provider     forget it                      (account only)
 *   GET    /api/playback/match?provider=&key=   the shared match for a track, if one was found
 *   PUT    /api/playback/match               record a match { provider, key, externalId | null, confidence }
 *
 * Tokens are never logged. Signed out, links live in the browser and never reach these routes.
 */
import type { Database } from 'bun:sqlite';
import { db as defaultDb, deleteUserSetting, getUserSetting, setUserSetting } from './db';
import { AccountError, countAttempt } from './accounts';
import { playbackPublicView } from './playbackProviders';
import { isValidExternalId, type ExternalSourceId } from '../src/services/playback/logic';
import type { RequestUserContext } from './stores/types.ts';

const PROVIDERS: readonly ExternalSourceId[] = ['spotify', 'apple'];
const isProvider = (v: unknown): v is ExternalSourceId => typeof v === 'string' && (PROVIDERS as readonly string[]).includes(v);
const linkKey = (p: ExternalSourceId) => `playback_link_${p}`;

/** "No match" answers are asked again after a week: the provider's catalogue grows. */
const NO_MATCH_DAYS = 7;
const KEY_RE = /^(isrc:[A-Z]{2}[A-Z0-9]{3}\d{7}|t:[^\n]{3,200})$/;

interface StoredLink {
  token: string;
  /** The provider's account name, and its plan ('premium', 'free'), as the provider reported them. */
  name?: string;
  plan?: string;
  linkedAt: string;
}

function readLink(userId: string, p: ExternalSourceId): StoredLink | null {
  try {
    const raw = getUserSetting(userId, linkKey(p));
    const v = raw ? (JSON.parse(raw) as Partial<StoredLink>) : null;
    if (!v || typeof v.token !== 'string' || !v.token) return null;
    return {
      token: v.token,
      ...(typeof v.name === 'string' ? { name: v.name } : {}),
      ...(typeof v.plan === 'string' ? { plan: v.plan } : {}),
      linkedAt: String(v.linkedAt || ''),
    };
  } catch {
    return null;
  }
}

const enabledProviders = () => new Set(playbackPublicView().providers.filter(p => p.enabled && p.id !== 'deezer').map(p => p.id));

export function getMatch(provider: ExternalSourceId, key: string, db: Database = defaultDb) {
  const row = db
    .query('SELECT external_id, confidence, matched_at FROM playback_matches WHERE provider = ? AND match_key = ?')
    .get(provider, key) as { external_id: string | null; confidence: number; matched_at: string } | undefined;
  if (!row) return null;
  if (row.external_id === null && Date.now() - Date.parse(row.matched_at) > NO_MATCH_DAYS * 86_400_000) return null;
  return { externalId: row.external_id, confidence: row.confidence, matchedAt: row.matched_at };
}

/**
 * Records a match. A found match is never replaced by a weaker one, and never by "no match"; a "no
 * match" is replaced by any found one.
 */
export function putMatch(provider: ExternalSourceId, key: string, externalId: string | null, confidence: number, db: Database = defaultDb) {
  if (!KEY_RE.test(key)) throw new AccountError('That match key is not valid.');
  if (externalId !== null && !isValidExternalId(provider, externalId)) throw new AccountError('That track id is not valid.');
  const conf = Math.max(0, Math.min(1, Number(confidence) || 0));
  const existing = db.query('SELECT external_id, confidence FROM playback_matches WHERE provider = ? AND match_key = ?').get(provider, key) as
    | { external_id: string | null; confidence: number }
    | undefined;
  if (existing && existing.external_id !== null) {
    if (externalId === null || conf < existing.confidence) return getMatch(provider, key, db);
  }
  db.prepare(
    `INSERT INTO playback_matches (provider, match_key, external_id, confidence, matched_at)
     VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     ON CONFLICT(provider, match_key) DO UPDATE SET external_id = excluded.external_id, confidence = excluded.confidence, matched_at = excluded.matched_at`
  ).run(provider, key, externalId, conf);
  return getMatch(provider, key, db);
}

/** Handles /api/playback/links and /api/playback/match. Returns the JSON body, or undefined if not ours. */
export async function handlePlaybackRoute(args: {
  req: Request;
  url: URL;
  path: string;
  method: string;
  user: RequestUserContext | null;
}): Promise<{ status?: number; body: unknown } | undefined> {
  const { req, url, path, method, user } = args;
  if (!path.startsWith('/api/playback/links') && path !== '/api/playback/match') return undefined;

  try {
    if (path === '/api/playback/links' && method === 'GET') {
      if (!user?.authenticated) return { body: { links: {} } };
      const links: Record<string, { linked: true } & StoredLink> = {};
      for (const p of PROVIDERS) {
        const l = readLink(user.userId, p);
        if (l) links[p] = { linked: true, ...l };
      }
      return { body: { links } };
    }

    const linkMatch = path.match(/^\/api\/playback\/links\/([a-z]+)$/);
    if (linkMatch) {
      const provider = linkMatch[1];
      if (!isProvider(provider)) return { status: 404, body: { error: 'Unknown provider' } };
      if (!user?.authenticated) return { status: 401, body: { error: 'Sign in to save to the server' } };
      if (method === 'DELETE') {
        deleteUserSetting(user.userId, linkKey(provider));
        return { body: { linked: false } };
      }
      if (method === 'PUT') {
        if (!enabledProviders().has(provider)) return { status: 409, body: { error: 'That service is not set up on Yama yet.' } };
        countAttempt(`pblink:${user.userId}`, 30);
        const body = (await req.json().catch(() => ({}))) as { token?: unknown; name?: unknown; plan?: unknown };
        const token = typeof body.token === 'string' ? body.token.trim() : '';
        if (!token || token.length > 4096) throw new AccountError('That sign-in could not be saved.');
        const name = typeof body.name === 'string' ? body.name.slice(0, 120) : undefined;
        const plan = typeof body.plan === 'string' ? body.plan.slice(0, 40) : undefined;
        const stored: StoredLink = { token, ...(name ? { name } : {}), ...(plan ? { plan } : {}), linkedAt: new Date().toISOString() };
        setUserSetting(user.userId, linkKey(provider), JSON.stringify(stored));
        return { body: { linked: true, name, plan, linkedAt: stored.linkedAt } };
      }
      return { status: 405, body: { error: 'Method not allowed' } };
    }

    if (path === '/api/playback/match' && method === 'GET') {
      const provider = url.searchParams.get('provider');
      const key = url.searchParams.get('key') || '';
      if (!isProvider(provider) || !KEY_RE.test(key)) return { status: 400, body: { error: 'Bad request' } };
      return { body: { match: getMatch(provider, key) } };
    }

    if (path === '/api/playback/match' && method === 'PUT') {
      if (!user?.authenticated) return { status: 401, body: { error: 'Sign in to save to the server' } };
      countAttempt(`pbmatch:${user.userId}`, 600);
      const body = (await req.json().catch(() => ({}))) as { provider?: unknown; key?: unknown; externalId?: unknown; confidence?: unknown };
      if (!isProvider(body.provider)) throw new AccountError('Unknown provider');
      const externalId = body.externalId === null ? null : typeof body.externalId === 'string' ? body.externalId : undefined;
      if (externalId === undefined) throw new AccountError('That track id is not valid.');
      return { body: { match: putMatch(body.provider, String(body.key || ''), externalId, Number(body.confidence)) } };
    }
  } catch (err) {
    if (err instanceof AccountError) return { status: err.status, body: { error: err.message } };
    throw err;
  }
  return undefined;
}
