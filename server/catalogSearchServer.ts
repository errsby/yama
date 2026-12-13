/**
 * Read-only search over the compact catalog (CATALOG_COMPACT_PATH), on its own port (CATALOG_SEARCH_PORT, 3003).
 * GET /                       search page
 * GET /api/search?q=&limit=   artists, albums, tracks
 * GET /api/artist/:idOrName   artist with releases and tracks
 * GET /api/artist-profile/:name
 * GET /api/album/:id          release with its track list
 * GET /api/stats              row counts and file size
 */
import { Database } from 'bun:sqlite';
import { statSync } from 'node:fs';
import { searchCatalog, readDiscoverArtist, readAlbum, readArtistProfile, setPublicIdStyle } from './catalogStore';

setPublicIdStyle('mbid');

const DB_PATH = process.env.CATALOG_COMPACT_PATH || '/home/err/fmsort-scratch/compact.db';
const PORT = Number(process.env.CATALOG_SEARCH_PORT || 3003);
const HOST = process.env.HOST || '0.0.0.0';

const db = new Database(DB_PATH, { readonly: true });
db.exec('PRAGMA query_only = ON; PRAGMA cache_size = -262144; PRAGMA mmap_size = 8589934592;');

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300' },
  });

let statsCache: unknown = null;
function stats() {
  if (!statsCache) {
    const count = (t: string) => Number((db.query(`SELECT MAX(rowid) AS n FROM ${t}`).get() as { n: number | null }).n || 0);
    statsCache = {
      artists: count('artists'),
      albums: count('albums'),
      recordings: count('recordings'),
      bytes: statSync(DB_PATH).size,
    };
  }
  return statsCache;
}

const tail = (path: string, prefix: string) => decodeURIComponent(path.slice(prefix.length));

const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    if (req.method !== 'GET' && req.method !== 'HEAD') return json({ error: 'Read-only' }, 405);
    try {
      if (path === '/' || path === '/index.html') {
        return new Response(Bun.file(new URL('./catalogSearchPage.html', import.meta.url)), {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      if (path === '/api/search') {
        const q = (url.searchParams.get('q') || '').slice(0, 200);
        const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 12, 1), 50);
        return json(searchCatalog(db, q, limit));
      }
      if (path.startsWith('/api/artist-profile/')) {
        const r = readArtistProfile(db, tail(path, '/api/artist-profile/'));
        return r ? json(r) : json({ error: 'Not found' }, 404);
      }
      if (path.startsWith('/api/artist/')) {
        const r = readDiscoverArtist(db, tail(path, '/api/artist/'));
        return r ? json(r) : json({ error: 'Not found' }, 404);
      }
      if (path.startsWith('/api/album/')) {
        const r = readAlbum(db, tail(path, '/api/album/'));
        return r ? json(r) : json({ error: 'Not found' }, 404);
      }
      if (path === '/api/stats') return json(stats());
      // Releases without a Deezer cover: same answer the main app gives
      const cover = path.match(/^\/api\/media\/cover\/([0-9a-f-]{36})$/i);
      if (cover) return Response.redirect(`https://coverartarchive.org/release-group/${cover[1]}/front-250`, 302);
      return json({ error: 'Not found' }, 404);
    } catch (err) {
      console.error('catalog search error', path, err);
      return json({ error: 'Search failed' }, 500);
    }
  },
});

console.log(`Catalog search on http://${HOST}:${server.port} (${DB_PATH})`);
