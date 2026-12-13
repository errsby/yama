import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import {
  buildExportPayload,
  buildPostgresSqlDump,
  serializeCatalogNdjson,
  type ExportDataPayload,
  type SqlReader,
} from './stores/postgresExport';

export type { ExportDataPayload };

function bunReader(db: Database): SqlReader {
  return {
    all(sql: string, ...params: any[]) {
      return db.query(sql).all(...params) as any[];
    },
  };
}

export function exportDatabaseToJson(
  dbPath = 'data/fmsort.db',
  userId?: string,
  catalogDbPath = 'data/catalog.db'
): ExportDataPayload {
  const libDb = new Database(dbPath, { readonly: true });
  let catDb: Database | null = null;
  try {
    if (!userId && existsSync(catalogDbPath)) {
      catDb = new Database(catalogDbPath, { readonly: true });
    }
    return buildExportPayload({
      libraryReader: bunReader(libDb),
      catalogReader: catDb ? bunReader(catDb) : null,
      userId,
    });
  } finally {
    libDb.close();
    catDb?.close();
  }
}

export function exportToPostgresSql(
  payload: ExportDataPayload,
  options: { includeSchema?: boolean } = {}
): string {
  return buildPostgresSqlDump(payload, options);
}

export function exportCatalogToNdjson(catalogDbPath = 'data/catalog.db'): string {
  if (!existsSync(catalogDbPath)) return '';
  const catDb = new Database(catalogDbPath, { readonly: true });
  try {
    const reader = bunReader(catDb);
    return serializeCatalogNdjson({
      artists: reader.all('SELECT * FROM catalog_artists'),
      albums: reader.all('SELECT * FROM catalog_albums'),
      tracks: reader.all('SELECT * FROM catalog_tracks'),
      syncJobs: [],
    });
  } finally {
    catDb.close();
  }
}

// CLI direct execution (`npm run export:db`)
if (import.meta.main) {
  try {
    const dbPath = process.env.DB_PATH || 'data/fmsort.db';
    const catalogDbPath = process.env.CATALOG_DB_PATH || 'data/catalog.db';
    console.log(`[Export] Reading database from ${dbPath} (and ${catalogDbPath})...`);

    const payload = exportDatabaseToJson(dbPath, undefined, catalogDbPath);
    console.log(
      `[Export] Found ${payload.stats.usersCount} users, ${payload.stats.nodesCount} nodes, ${payload.stats.tracksCount} tracks, ${payload.stats.curatorOverridesCount} overrides, ${payload.stats.catalogArtistsCount} catalog artists.`
    );

    mkdirSync('data/exports', { recursive: true });

    const jsonPath = 'data/exports/fmsort_export.json';
    writeFileSync(jsonPath, JSON.stringify(payload, null, 2), 'utf-8');
    console.log(`[Export] Wrote full v2.0.0 JSON dump to ${jsonPath}`);

    const sqlPath = 'data/exports/fmsort_postgres.sql';
    writeFileSync(sqlPath, exportToPostgresSql(payload, { includeSchema: true }), 'utf-8');
    console.log(`[Export] Wrote PostgreSQL DDL + data migration to ${sqlPath}`);

    if (payload.catalog) {
      const ndjsonPath = 'data/exports/catalog_world.jsonl';
      writeFileSync(ndjsonPath, serializeCatalogNdjson(payload.catalog), 'utf-8');
      console.log(`[Export] Wrote catalog NDJSON dump to ${ndjsonPath}`);
    }

    console.log('[Export] Complete!');
  } catch (err) {
    console.error('[Export] Failed:', err);
    process.exit(1);
  }
}
