import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  DownloadCloud,
  Edit3,
  ExternalLink,
  FileDown,
  FileUp,
  FolderOpen,
  HardDrive,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react';
import { confirmDialog } from '../components/AppDialog';
import { mod } from '../keyLabels';

export type CatalogProviderMode = 'hybrid' | 'local' | 'online';
export type AdminDbName = 'catalog' | 'library';

export interface DbAdminViewProps {
  apiBase: string;
  onToast: (type: 'ok' | 'err', text: string) => void;
  onOpenOverride: (params: {
    type: 'artist' | 'album' | 'track';
    manCode?: string;
    entityKey?: string;
    title: string;
    artist?: string;
    album?: string;
  }) => void;
  onStatsRefresh?: () => void;
}

interface DbOverviewStats {
  providerMode: CatalogProviderMode;
  catalogDbSizeBytes: number;
  libraryDbSizeBytes: number;
  counts: {
    artists: number;
    albums: number;
    recordings: number;
    album_tracks: number;
    catalog_sync_jobs: number;
    nodes: number;
    tracks: number;
    curator_overrides: number;
    man_registry: number;
  };
  tables: {
    catalog: string[];
    library: string[];
  };
  syncJobs: Array<{
    id: number;
    source: string;
    status: string;
    summary: string;
    items_added: number;
    items_updated: number;
    duration_ms: number;
    error: string | null;
    started_at: string;
    finished_at: string;
  }>;
}

interface TableBrowseResult {
  dbName: AdminDbName;
  table: string;
  pk: string;
  editableCols: string[];
  columns: Array<{
    name: string;
    type: string;
    pk: boolean;
  }>;
  rows: Record<string, any>[];
  total: number;
  limit: number;
  offset: number;
}

interface SqlExecResult {
  isRead: boolean;
  columns: string[];
  rows: Record<string, any>[];
  rowCount: number;
  truncated: boolean;
  elapsedMs: number;
  changes?: number;
  lastInsertRowid?: number;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatCellPreview(val: any): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'object') return JSON.stringify(val);
  const str = String(val);
  return str.length > 90 ? `${str.slice(0, 87)}...` : str;
}

const PRESET_QUERIES: Record<AdminDbName, Array<{ label: string; sql: string }>> = {
  catalog: [
    {
      label: 'Best-known Artists',
      sql: 'SELECT id, name, disambiguation, origin, album_count, deezer_id, enriched FROM artists ORDER BY id LIMIT 50;',
    },
    {
      label: 'Releases of an Artist',
      sql: "SELECT al.id, al.title, al.date, t.value AS label, al.track_count, al.deezer_id FROM albums al LEFT JOIN terms t ON t.id = al.label WHERE al.artist = (SELECT id FROM artists WHERE name = 'Radiohead' ORDER BY id LIMIT 1) ORDER BY al.date;",
    },
    {
      label: 'Track List of a Release',
      sql: "SELECT p.pos, COALESCE(p.title, r.title) AS title, c.name AS artist, r.isrc, r.len FROM album_tracks p JOIN recordings r ON r.id = p.recording JOIN credits c ON c.id = r.credit WHERE p.album = (SELECT id FROM albums WHERE title = 'OK Computer' ORDER BY id LIMIT 1) ORDER BY p.pos;",
    },
    {
      label: 'Search Index Match Test',
      sql: "SELECT a.id, a.name, a.origin FROM artists a WHERE a.id IN (SELECT rowid FROM fts_artists WHERE fts_artists MATCH 'radiohead' ORDER BY rowid LIMIT 25);",
    },
    {
      label: 'Harvester Progress',
      sql: 'SELECT enriched, COUNT(*) AS artists FROM artists WHERE mbid IS NOT NULL AND (wikipedia_url IS NOT NULL OR wikidata_id IS NOT NULL OR deezer_id IS NOT NULL) GROUP BY enriched;',
    },
  ],
  library: [
    {
      label: 'Curator Overrides',
      sql: 'SELECT entity_type, entity_key, man_code, display_name, updated_at FROM curator_overrides ORDER BY updated_at DESC LIMIT 50;',
    },
    {
      label: 'MAN Registry',
      sql: 'SELECT man_code, entity_type, display_name, artist_name, album_name FROM man_registry ORDER BY last_seen_at DESC LIMIT 50;',
    },
    {
      label: 'Library Track Count by Artist',
      sql: 'SELECT artist, COUNT(*) AS tracks FROM tracks GROUP BY artist ORDER BY tracks DESC LIMIT 40;',
    },
  ],
};

export const DbAdminView: React.FC<DbAdminViewProps> = ({
  apiBase,
  onToast,
  onOpenOverride,
  onStatsRefresh,
}) => {
  const [overview, setOverview] = useState<DbOverviewStats | null>(null);
  const [dbName, setDbName] = useState<AdminDbName>('catalog');
  const [selectedTable, setSelectedTable] = useState<string>('artists');
  const [subTab, setSubTab] = useState<'browse' | 'insert' | 'sql' | 'jobs'>('browse');

  // Table browser state
  const [tableData, setTableData] = useState<TableBrowseResult | null>(null);
  const [loadingTable, setLoadingTable] = useState(false);
  const [tableQuery, setTableQuery] = useState('');
  const [sortCol, setSortCol] = useState<string>('');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [offset, setOffset] = useState(0);
  const limit = 40;

  // Row editor modal state
  const [editingRow, setEditingRow] = useState<Record<string, any> | null>(null);
  const [editDraft, setEditDraft] = useState<Record<string, string>>({});
  const [savingRow, setSavingRow] = useState(false);

  // Sync / Seed / Dump state
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [topicQuery, setTopicQuery] = useState('');
  const [showDumpPanel, setShowDumpPanel] = useState(false);
  const [dumpText, setDumpText] = useState('');
  const [dumpSource, setDumpSource] = useState('manual-dump');

  // Insert row form state
  const [insertTable, setInsertTable] = useState<'artists' | 'albums' | 'recordings'>('artists');
  const [insertForm, setInsertForm] = useState<Record<string, string>>({
    name: '',
    artistName: '',
    albumName: '',
    title: '',
    genres: '',
    origin: '',
    formed_year: '',
    year: '',
    label: '',
    format: '',
    isrc: '',
    image: '',
    summary: '',
  });

  // SQL Console state
  const [sqlText, setSqlText] = useState(PRESET_QUERIES.catalog[0]!.sql);
  const [allowWriteSql, setAllowWriteSql] = useState(false);
  const [sqlResult, setSqlResult] = useState<SqlExecResult | null>(null);
  const [sqlError, setSqlError] = useState<string | null>(null);
  const [runningSql, setRunningSql] = useState(false);
  const [copiedMan, setCopiedMan] = useState<string | null>(null);

  // MusicBrainz World Dump Sync state
  const [mbDataset, setMbDataset] = useState<'artist' | 'release-group' | 'release' | 'recording'>('release');
  const [mbFilePath, setMbFilePath] = useState('');
  const [mbLimit, setMbLimit] = useState('');
  const [mbStatus, setMbStatus] = useState<{
    running: boolean;
    dataset: string | null;
    phase: string;
    rowsProcessed: number;
    rowsInsertedOrUpdated: number;
    rowsPerSec: number;
    bytesProcessed?: number;
    totalBytes?: number;
    percent?: number;
    error: string | null;
  } | null>(null);
  const [localDumps, setLocalDumps] = useState<Array<{
    fileName: string;
    filePath: string;
    sizeBytes: number;
    inferredDataset: 'artist' | 'release-group' | 'release' | 'recording';
  }>>([]);

  // Continuous Background Harvester state
  const [enricherPreset, setEnricherPreset] = useState<'turbo' | 'fast' | 'gentle'>('turbo');
  const [enricherStatus, setEnricherStatus] = useState<{
    running: boolean;
    concurrency?: number;
    intervalMs: number;
    currentArtist: string | null;
    artistsProcessed: number;
    albumsAdded: number;
    tracksAdded: number;
    relatedDiscovered: number;
    errorsCount: number;
    lastError: string | null;
    cursorRowId?: number;
    maxArtistRowId?: number;
    progressPercent?: number;
  } | null>(null);

  // Database Integrity & Self-Repair state
  const [integrityDeep, setIntegrityDeep] = useState(false);
  const [integrityStatus, setIntegrityStatus] = useState<{
    running: boolean;
    deep: boolean;
    stepIndex: number;
    totalSteps: number;
    percent: number;
    currentStep: string;
    healthy: boolean | null;
    issuesFound: number;
    repairsApplied: number;
    checks: Array<{
      id: string;
      label: string;
      status: 'pending' | 'running' | 'ok' | 'repaired' | 'warning' | 'error';
      detail: string;
      repairedCount?: number;
    }>;
    startedAt: number | null;
    finishedAt: number | null;
    durationMs: number | null;
    error: string | null;
  } | null>(null);

  const loadMbStatus = useCallback(async () => {
    try {
      const [statusRes, dumpsRes, enricherRes, integrityRes] = await Promise.all([
        fetch(`${apiBase}/api/curator/db/mb-sync`),
        fetch(`${apiBase}/api/curator/db/mb-dumps`),
        fetch(`${apiBase}/api/curator/db/enricher`),
        fetch(`${apiBase}/api/curator/db/integrity`),
      ]);
      if (statusRes.ok) setMbStatus(await statusRes.json());
      if (dumpsRes.ok) {
        const d = await dumpsRes.json();
        setLocalDumps(Array.isArray(d?.files) ? d.files : []);
      }
      if (enricherRes.ok) setEnricherStatus(await enricherRes.json());
      if (integrityRes.ok) setIntegrityStatus(await integrityRes.json());
    } catch {}
  }, [apiBase]);

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/api/curator/db/overview`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load DB overview');
      setOverview(data);
    } catch (err: any) {
      onToast('err', err?.message || 'Failed to load database overview');
    }
  }, [apiBase, onToast]);

  const loadTable = useCallback(
    async (targetDb: AdminDbName, targetTable: string, targetOffset: number) => {
      if (!targetTable) return;
      setLoadingTable(true);
      try {
        const params = new URLSearchParams({
          db: targetDb,
          table: targetTable,
          limit: String(limit),
          offset: String(targetOffset),
        });
        if (tableQuery.trim()) params.set('q', tableQuery.trim());
        if (sortCol) {
          params.set('sortCol', sortCol);
          params.set('sortDir', sortDir);
        }
        const res = await fetch(`${apiBase}/api/curator/db/table?${params.toString()}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to read table');
        setTableData(data);
      } catch (err: any) {
        onToast('err', err?.message || 'Failed to query table');
      } finally {
        setLoadingTable(false);
      }
    },
    [apiBase, limit, onToast, sortCol, sortDir, tableQuery]
  );

  useEffect(() => {
    loadOverview();
    loadMbStatus();
  }, [loadMbStatus, loadOverview]);

  useEffect(() => {
    if (!mbStatus?.running && !enricherStatus?.running && !integrityStatus?.running) return;
    let tick = 0;
    const id = window.setInterval(() => {
      tick++;
      loadMbStatus();
      loadOverview();
      if (tick % 4 === 0) {
        loadTable(dbName, selectedTable, offset);
      }
    }, integrityStatus?.running ? 900 : 2500);
    return () => window.clearInterval(id);
  }, [dbName, enricherStatus?.running, integrityStatus?.running, loadMbStatus, loadOverview, loadTable, mbStatus?.running, offset, selectedTable]);

  const [pickingFile, setPickingFile] = useState(false);

  const handleBrowseDumpFile = async () => {
    setPickingFile(true);
    try {
      const res = await fetch(`${apiBase}/api/curator/db/pick-dump-file`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to open file manager');
      if (!data.cancelled && data.filePath) {
        setMbFilePath(data.filePath);
        if (data.inferredDataset) setMbDataset(data.inferredDataset);
        onToast('ok', `Selected ${data.filePath.split('/').pop()}`);
      }
    } catch (err: any) {
      onToast('err', err?.message || 'Could not open Finder picker');
    } finally {
      setPickingFile(false);
    }
  };

  const handleToggleEnricher = async (action: 'start' | 'stop') => {
    try {
      const cfg =
        enricherPreset === 'turbo'
          ? { concurrency: 4, intervalMs: 250 }
          : enricherPreset === 'fast'
          ? { concurrency: 2, intervalMs: 800 }
          : { concurrency: 1, intervalMs: 2500 };

      const res = await fetch(`${apiBase}/api/curator/db/enricher`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...cfg }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Enricher action failed');
      setEnricherStatus(data);
      onToast(
        'ok',
        action === 'start'
          ? 'Continuous background harvester started.'
          : 'Continuous background harvester stopped.'
      );
      if (action === 'stop') await loadOverview();
    } catch (err: any) {
      onToast('err', err?.message || 'Failed to update continuous harvester');
    }
  };

  const handleStartMbSync = async () => {
    try {
      const res = await fetch(`${apiBase}/api/curator/db/mb-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataset: mbDataset,
          filePath: mbFilePath.trim() || undefined,
          limit: mbLimit ? Number(mbLimit) : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to start MusicBrainz sync');
      onToast('ok', `Started MusicBrainz "${mbDataset}" world catalog ingestion.`);
      await loadMbStatus();
    } catch (err: any) {
      onToast('err', err?.message || 'Failed to start MusicBrainz sync');
    }
  };

  const handleRunIntegrity = async () => {
    try {
      const res = await fetch(`${apiBase}/api/curator/db/integrity`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deep: integrityDeep }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to start integrity verification');
      if (data.status) setIntegrityStatus(data.status);
      onToast(
        'ok',
        integrityDeep
          ? 'Started Deep Integrity Check & Auto-Repair...'
          : 'Started Integrity Check & Auto-Repair...'
      );
      await loadMbStatus();
    } catch (err: any) {
      onToast('err', err?.message || 'Failed to run database integrity check');
    }
  };

  useEffect(() => {
    loadTable(dbName, selectedTable, offset);
  }, [dbName, loadTable, offset, selectedTable]);

  const handleSwitchDb = (nextDb: AdminDbName) => {
    setDbName(nextDb);
    setOffset(0);
    setSortCol('');
    setTableQuery('');
    const tables = nextDb === 'catalog' ? overview?.tables.catalog : overview?.tables.library;
    const defaultTbl = nextDb === 'catalog' ? 'artists' : 'curator_overrides';
    setSelectedTable(tables?.includes(defaultTbl) ? defaultTbl : tables?.[0] || '');
    setSqlText(PRESET_QUERIES[nextDb][0]?.sql || 'SELECT 1;');
    setSqlResult(null);
    setSqlError(null);
  };

  const handleChangeProviderMode = async (mode: CatalogProviderMode) => {
    setBusyAction(`mode:${mode}`);
    try {
      const res = await fetch(`${apiBase}/api/curator/db/provider-mode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update provider mode');
      setOverview(prev => (prev ? { ...prev, providerMode: data.mode } : prev));
      onToast('ok', `Search engine switched to ${data.mode.toUpperCase()} mode.`);
    } catch (err: any) {
      onToast('err', err?.message || 'Failed to change provider mode');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSeedLibrary = async () => {
    setBusyAction('seed');
    try {
      const res = await fetch(`${apiBase}/api/curator/db/seed-library`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Seed failed');
      onToast(
        'ok',
        `Indexed library in ${data.durationMs}ms (+${data.artistsAdded} artists, +${data.albumsAdded} albums, +${data.tracksAdded} tracks).`
      );
      await loadOverview();
      await loadTable(dbName, selectedTable, offset);
      onStatsRefresh?.();
    } catch (err: any) {
      onToast('err', err?.message || 'Failed to seed from library');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRebuildFts = async () => {
    setBusyAction('rebuild');
    try {
      const res = await fetch(`${apiBase}/api/curator/db/rebuild-fts`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Rebuild failed');
      onToast('ok', `Rebuilt FTS5 full-text indexes in ${data.durationMs}ms.`);
    } catch (err: any) {
      onToast('err', err?.message || 'FTS5 rebuild failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSyncTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topicQuery.trim()) return;
    setBusyAction('topic');
    try {
      const res = await fetch(`${apiBase}/api/curator/db/sync-topic`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: topicQuery.trim(), enrichProfiles: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Topic sync failed');
      onToast(
        'ok',
        `Synced "${data.query}" in ${data.durationMs}ms (${data.newRowsInserted} new rows, ${data.profilesEnriched} artist profiles enriched).`
      );
      setTopicQuery('');
      await loadOverview();
      await loadTable(dbName, selectedTable, offset);
      onStatsRefresh?.();
    } catch (err: any) {
      onToast('err', err?.message || 'Failed to harvest topic');
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportDump = async () => {
    if (!dumpText.trim()) {
      onToast('err', 'Paste a JSON array or JSONL lines first.');
      return;
    }
    setBusyAction('dump');
    try {
      const res = await fetch(`${apiBase}/api/curator/db/import-dump`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText: dumpText,
          sourceLabel: dumpSource.trim() || 'dump-import',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Import failed');
      onToast(
        'ok',
        `Imported dump in ${data.durationMs}ms (+${data.added} new, ${data.updated} updated).`
      );
      setDumpText('');
      setShowDumpPanel(false);
      await loadOverview();
      await loadTable(dbName, selectedTable, offset);
      onStatsRefresh?.();
    } catch (err: any) {
      onToast('err', err?.message || 'Dump import failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDumpFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setDumpText(text);
    setDumpSource(file.name.replace(/\.(jsonl?|txt)$/i, '') || 'file-dump');
  };

  const openEditRow = (row: Record<string, any>) => {
    setEditingRow(row);
    const draft: Record<string, string> = {};
    for (const col of tableData?.columns || []) {
      const val = row[col.name];
      draft[col.name] = val === null || val === undefined ? '' : String(val);
    }
    setEditDraft(draft);
  };

  const handleSaveRow = async () => {
    if (!editingRow || !tableData?.pk) return;
    setSavingRow(true);
    try {
      const pk = tableData.pk;
      const patch: Record<string, any> = {};
      for (const col of tableData.columns) {
        if (col.name === pk || !tableData.editableCols.includes(col.name)) continue;
        const original = editingRow[col.name] === null || editingRow[col.name] === undefined
          ? ''
          : String(editingRow[col.name]);
        const nextVal = editDraft[col.name] ?? '';
        if (nextVal !== original) {
          patch[col.name] = nextVal === '' ? null : nextVal;
        }
      }
      if (Object.keys(patch).length === 0) {
        setEditingRow(null);
        return;
      }
      const res = await fetch(`${apiBase}/api/curator/db/row`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          db: dbName,
          table: tableData.table,
          pkValue: editingRow[pk],
          patch,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Row update failed');
      onToast('ok', `Updated row in ${tableData.table}.`);
      setEditingRow(null);
      await loadTable(dbName, selectedTable, offset);
      await loadOverview();
    } catch (err: any) {
      onToast('err', err?.message || 'Failed to update row');
    } finally {
      setSavingRow(false);
    }
  };

  const handleDeleteRow = async (row: Record<string, any>) => {
    if (!tableData?.pk) return;
    const pk = tableData.pk;
    const pkVal = row[pk];
    const confirmed = await confirmDialog({
      title: `Delete row ${pkVal}?`,
      message: `Removes the row where ${pk} = ${pkVal} from ${tableData.table}.`,
      confirmLabel: 'Delete row',
      danger: true,
    });
    if (!confirmed) return;
    try {
      const res = await fetch(`${apiBase}/api/curator/db/row`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ db: dbName, table: tableData.table, pkValue: pkVal }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Delete failed');
      onToast('ok', `Deleted row ${pkVal} from ${tableData.table}.`);
      await loadTable(dbName, selectedTable, offset);
      await loadOverview();
    } catch (err: any) {
      onToast('err', err?.message || 'Delete failed');
    }
  };

  const handleInsertRow = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('insert');
    try {
      let data: Record<string, any> = {};
      if (insertTable === 'artists') {
        data = {
          name: insertForm.name?.trim(),
          genres: (insertForm.genres || '').split(',').map(s => s.trim()).filter(Boolean),
          origin: insertForm.origin?.trim() || undefined,
          formed: insertForm.formed_year?.trim() || undefined,
          picture: insertForm.image?.trim() || undefined,
          bio: insertForm.summary?.trim() || undefined,
          source: 'curator-manual',
        };
      } else if (insertTable === 'albums') {
        data = {
          title: insertForm.title?.trim(),
          artistName: insertForm.artistName?.trim() || undefined,
          year: insertForm.year ? Number(insertForm.year) : undefined,
          label: insertForm.label?.trim() || undefined,
          format: insertForm.format?.trim() || undefined,
          genres: (insertForm.genres || '').split(',').map(s => s.trim()).filter(Boolean),
          cover_url: insertForm.image?.trim() || undefined,
          source: 'curator-manual',
        };
      } else {
        data = {
          title: insertForm.title?.trim(),
          artistName: insertForm.artistName?.trim() || undefined,
          albumName: insertForm.albumName?.trim() || undefined,
          year: insertForm.year ? Number(insertForm.year) : undefined,
          format: insertForm.format?.trim() || undefined,
          isrc: insertForm.isrc?.trim() || undefined,
          cover_url: insertForm.image?.trim() || undefined,
          source: 'curator-manual',
        };
      }

      const res = await fetch(`${apiBase}/api/curator/db/row`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ table: insertTable, data }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Insert failed');
      onToast('ok', `Inserted into ${insertTable} (${result.manCode}).`);
      setInsertForm({
        name: '',
        artistName: '',
        albumName: '',
        title: '',
        genres: '',
        origin: '',
        formed_year: '',
        year: '',
        label: '',
        format: '',
        isrc: '',
        image: '',
        summary: '',
      });
      setDbName('catalog');
      setSelectedTable(insertTable);
      setSubTab('browse');
      await loadOverview();
      await loadTable('catalog', insertTable, 0);
      onStatsRefresh?.();
    } catch (err: any) {
      onToast('err', err?.message || 'Insert failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunSql = async () => {
    setRunningSql(true);
    setSqlError(null);
    try {
      const res = await fetch(`${apiBase}/api/curator/db/sql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ db: dbName, sql: sqlText, allowWrite: allowWriteSql }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'SQL execution failed');
      setSqlResult(data);
      if (!data.isRead) {
        await loadOverview();
        await loadTable(dbName, selectedTable, offset);
      }
    } catch (err: any) {
      setSqlError(err?.message || 'SQL execution failed');
    } finally {
      setRunningSql(false);
    }
  };

  const handleCopyMan = (manCode: string) => {
    navigator.clipboard.writeText(manCode);
    setCopiedMan(manCode);
    setTimeout(() => setCopiedMan(null), 1500);
  };

  const handleCurateFromRow = (row: Record<string, any>) => {
    if (selectedTable === 'artists') {
      onOpenOverride({
        type: 'artist',
        manCode: row.man_code,
        entityKey: row.id,
        title: row.name,
      });
    } else if (selectedTable === 'albums') {
      onOpenOverride({
        type: 'album',
        manCode: row.man_code,
        title: row.title,
        artist: row.artist_name,
      });
    } else if (selectedTable === 'recordings') {
      onOpenOverride({
        type: 'track',
        manCode: row.man_code,
        title: row.title,
        artist: row.artist_name,
        album: row.album_name,
      });
    } else if (selectedTable === 'curator_overrides' || selectedTable === 'man_registry') {
      onOpenOverride({
        type: row.entity_type || 'artist',
        manCode: row.man_code,
        entityKey: row.entity_key,
        title: row.display_name || row.entity_key || row.man_code,
        artist: row.artist_name,
        album: row.album_name,
      });
    }
  };

  const activeTables = dbName === 'catalog'
    ? overview?.tables.catalog || []
    : overview?.tables.library || [];

  const isCuratableTable =
    selectedTable === 'artists' ||
    selectedTable === 'albums' ||
    selectedTable === 'recordings' ||
    selectedTable === 'curator_overrides' ||
    selectedTable === 'man_registry';

  return (
    <div className="cur-db-shell">
      {/* Left Navigation Sidebar */}
      <aside className="cur-db-sidebar">
        {/* Provider Mode Control */}
        <div className="cur-card">
          <div className="cur-card-header">
            <div className="cur-card-title">
              <Zap size={13} style={{ color: '#38bdf8' }} />
              <span>Catalog Provider Mode</span>
            </div>
            <span className="cur-badge cur-badge-blue">
              {(overview?.providerMode || 'hybrid').toUpperCase()}
            </span>
          </div>
          <div className="cur-mode-grid">
            {(['hybrid', 'local', 'online'] as CatalogProviderMode[]).map(mode => {
              const active = overview?.providerMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  disabled={busyAction !== null}
                  className={`cur-mode-btn ${active ? 'active' : ''}`}
                  onClick={() => handleChangeProviderMode(mode)}
                >
                  <span className="cur-mode-label">
                    {mode === 'hybrid' ? 'Hybrid' : mode === 'local' ? 'Local Only' : 'Online'}
                  </span>
                  <span className="cur-mode-desc">
                    {mode === 'hybrid'
                      ? 'Local FTS5 + API Harvest'
                      : mode === 'local'
                      ? '100% Offline catalog.db'
                      : 'External APIs Direct'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Database Switcher & Tables */}
        <div className="cur-card cur-db-tables-card">
          <div className="cur-seg-group" style={{ marginBottom: 10 }}>
            <button
              type="button"
              className={`cur-seg-btn ${dbName === 'catalog' ? 'active' : ''}`}
              onClick={() => handleSwitchDb('catalog')}
            >
              catalog.db
            </button>
            <button
              type="button"
              className={`cur-seg-btn ${dbName === 'library' ? 'active' : ''}`}
              onClick={() => handleSwitchDb('library')}
            >
              fmsort.db
            </button>
          </div>

          <div className="cur-db-table-list">
            {activeTables.map(tbl => {
              const isFts = tbl.includes('_fts_');
              return (
                <button
                  key={tbl}
                  type="button"
                  className={`cur-db-table-btn ${selectedTable === tbl ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedTable(tbl);
                    setOffset(0);
                    setSortCol('');
                    setSubTab('browse');
                  }}
                >
                  <Database size={12} style={{ opacity: isFts ? 0.5 : 0.85, flexShrink: 0 }} />
                  <span className="cur-db-table-name">{tbl}</span>
                  {isFts && <span className="cur-mini-tag">FTS5</span>}
                </button>
              );
            })}
          </div>
        </div>

        {/* Indexer & Sync Operations */}
        <div className="cur-card">
          <div className="cur-card-header">
            <div className="cur-card-title">
              <Sparkles size={13} style={{ color: '#a78bfa' }} />
              <span>Indexer &amp; Sync</span>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button
              type="button"
              className="cur-btn cur-btn-primary cur-btn-sm"
              disabled={busyAction !== null}
              onClick={handleSeedLibrary}
            >
              <HardDrive size={12} />
              <span>{busyAction === 'seed' ? 'Seeding Library...' : 'Seed from User Library'}</span>
            </button>

            <button
              type="button"
              className="cur-btn cur-btn-sm"
              disabled={busyAction !== null}
              onClick={handleRebuildFts}
            >
              <RefreshCw size={12} />
              <span>{busyAction === 'rebuild' ? 'Rebuilding FTS5...' : 'Rebuild FTS5 Index'}</span>
            </button>

            <form onSubmit={handleSyncTopic} className="cur-db-topic-form">
              <input
                type="text"
                className="cur-input"
                placeholder="Harvest query/genre..."
                value={topicQuery}
                onChange={e => setTopicQuery(e.target.value)}
              />
              <button
                type="submit"
                className="cur-btn cur-btn-sm"
                disabled={busyAction !== null || !topicQuery.trim()}
                title="Pull matching artists/albums/tracks from online providers into catalog.db"
              >
                <DownloadCloud size={12} />
              </button>
            </form>

            <button
              type="button"
              className="cur-btn cur-btn-sm"
              onClick={() => setShowDumpPanel(v => !v)}
            >
              <FileUp size={12} />
              <span>{showDumpPanel ? 'Hide Dump Importer' : 'Import JSON / JSONL Dump'}</span>
            </button>
          </div>
        </div>

        {/* MusicBrainz Open World Catalog Sync */}
        <div className="cur-card">
          <div className="cur-card-header">
            <div className="cur-card-title">
              <DownloadCloud size={13} style={{ color: '#38bdf8' }} />
              <span>MusicBrainz World Sync (CC0)</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {mbStatus?.running && <span className="cur-badge cur-badge-blue">{mbStatus.phase}</span>}
              <a
                href="https://data.metabrainz.org/pub/musicbrainz/data/json-dumps/"
                target="_blank"
                rel="noopener noreferrer"
                className="cur-chip-btn"
                title="Open official MusicBrainz JSON dumps folder"
                style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                <span>Get Dumps</span>
                <ExternalLink size={10} />
              </a>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <select
              className="cur-input"
              value={mbDataset}
              onChange={e => setMbDataset(e.target.value as 'artist' | 'release-group' | 'release' | 'recording')}
              disabled={Boolean(mbStatus?.running)}
            >
              <option value="release">Releases + Tracklists (full album tracks)</option>
              <option value="artist">Artists (~2.9M world artists)</option>
              <option value="release-group">Albums (~4.8M release groups)</option>
              <option value="recording">Tracks (standalone recordings)</option>
            </select>
            {localDumps.length > 0 && (
              <select
                className="cur-input"
                value={mbFilePath}
                onChange={e => {
                  const chosen = localDumps.find(d => d.filePath === e.target.value);
                  setMbFilePath(e.target.value);
                  if (chosen) setMbDataset(chosen.inferredDataset);
                }}
                disabled={Boolean(mbStatus?.running)}
              >
                <option value="">Select archive in data/dumps/ ({localDumps.length} found)...</option>
                {localDumps.map(d => (
                  <option key={d.filePath} value={d.filePath}>
                    {d.fileName} ({formatBytes(d.sizeBytes)})
                  </option>
                ))}
              </select>
            )}
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                type="text"
                className="cur-input"
                placeholder="Choose dump file (e.g. artist.tar.xz)..."
                value={mbFilePath}
                onChange={e => setMbFilePath(e.target.value)}
                disabled={Boolean(mbStatus?.running)}
                style={{ flex: 1, minWidth: 0 }}
              />
              <button
                type="button"
                className="cur-btn cur-btn-sm"
                disabled={Boolean(mbStatus?.running) || pickingFile}
                onClick={handleBrowseDumpFile}
                title="Select dump file from Finder"
              >
                <FolderOpen size={12} />
                <span>{pickingFile ? 'Picking...' : 'Browse'}</span>
              </button>
            </div>
            <input
              type="number"
              className="cur-input"
              placeholder="Optional row cap (blank = full dump)"
              value={mbLimit}
              onChange={e => setMbLimit(e.target.value)}
              disabled={Boolean(mbStatus?.running)}
            />
            <button
              type="button"
              className="cur-btn cur-btn-primary cur-btn-sm"
              disabled={Boolean(mbStatus?.running)}
              onClick={handleStartMbSync}
            >
              <DownloadCloud size={12} />
              <span>
                {mbStatus?.running
                  ? `Syncing (${mbStatus.rowsInsertedOrUpdated.toLocaleString()} rows · ${mbStatus.rowsPerSec}/s)`
                  : `Sync ${mbDataset} Dump`}
              </span>
            </button>
            {mbStatus && mbStatus.phase !== 'idle' && (
              <>
                <div className="cur-progress-wrap">
                  <div className="cur-progress-meta">
                    <span>
                      {mbStatus.phase}
                      {mbStatus.totalBytes && mbStatus.totalBytes > 0
                        ? ` (${formatBytes(mbStatus.bytesProcessed || 0)} / ${formatBytes(mbStatus.totalBytes)})`
                        : ''}
                    </span>
                    <span>
                      {typeof mbStatus.percent === 'number'
                        ? `${mbStatus.percent.toFixed(1)}%`
                        : mbStatus.running
                        ? '...'
                        : '100%'}
                    </span>
                  </div>
                  <div className="cur-progress-track">
                    <div
                      className={`cur-progress-fill ${
                        mbStatus.error
                          ? 'is-err'
                          : mbStatus.phase === 'done'
                          ? 'is-ok'
                          : mbStatus.running && !(mbStatus.percent && mbStatus.percent > 0)
                          ? 'is-indeterminate'
                          : ''
                      }`}
                      style={
                        mbStatus.running && !(mbStatus.percent && mbStatus.percent > 0)
                          ? undefined
                          : { width: `${Math.min(100, Math.max(0, mbStatus.percent ?? (mbStatus.phase === 'done' ? 100 : 0)))}%` }
                      }
                    />
                  </div>
                </div>
                <div className="cur-hint" style={{ fontSize: 11 }}>
                  {mbStatus.error
                    ? `Error: ${mbStatus.error}`
                    : `${mbStatus.rowsInsertedOrUpdated.toLocaleString()} written (${mbStatus.rowsPerSec.toLocaleString()}/s)`}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Continuous Background World Enricher */}
        <div className="cur-card">
          <div className="cur-card-header">
            <div className="cur-card-title">
              <RefreshCw size={13} style={{ color: '#a78bfa' }} className={enricherStatus?.running ? 'cur-spin' : ''} />
              <span>Continuous World Harvester</span>
            </div>
            <span className={`cur-badge ${enricherStatus?.running ? 'cur-badge-blue' : ''}`}>
              {enricherStatus?.running ? 'ACTIVE' : 'IDLE'}
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <select
              className="cur-input"
              value={enricherPreset}
              onChange={e => setEnricherPreset(e.target.value as 'turbo' | 'fast' | 'gentle')}
              disabled={Boolean(enricherStatus?.running)}
            >
              <option value="turbo">Turbo (4x parallel · 250ms)</option>
              <option value="fast">Fast (2x parallel · 800ms)</option>
              <option value="gentle">Gentle (1x · 2.5s)</option>
            </select>
            <button
              type="button"
              className={`cur-btn cur-btn-sm ${enricherStatus?.running ? '' : 'cur-btn-primary'}`}
              onClick={() => handleToggleEnricher(enricherStatus?.running ? 'stop' : 'start')}
            >
              <Play size={12} />
              <span>{enricherStatus?.running ? 'Stop Continuous Pull' : 'Start Continuous Pull'}</span>
            </button>
            {enricherStatus && (
              <>
                {(enricherStatus.maxArtistRowId ?? 0) > 0 && (
                  <div className="cur-progress-wrap">
                    <div className="cur-progress-meta">
                      <span>
                        Pass {(enricherStatus.cursorRowId || 0).toLocaleString()} / {(enricherStatus.maxArtistRowId || 0).toLocaleString()}
                      </span>
                      <span>{(enricherStatus.progressPercent ?? 0).toFixed(2)}%</span>
                    </div>
                    <div className="cur-progress-track">
                      <div
                        className="cur-progress-fill"
                        style={{
                          width: `${Math.min(100, Math.max(enricherStatus.running ? 1 : 0, enricherStatus.progressPercent ?? 0))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
                <div className="cur-hint" style={{ fontSize: 11, lineHeight: 1.35 }}>
                  {enricherStatus.currentArtist
                    ? `Pulling "${enricherStatus.currentArtist}"... `
                    : ''}
                  {enricherStatus.artistsProcessed} artists · +{enricherStatus.albumsAdded} albums · +{enricherStatus.tracksAdded} tracks · +{enricherStatus.relatedDiscovered} related
                </div>
              </>
            )}
          </div>
        </div>

        {/* Database Integrity & Self-Repair */}
        <div className="cur-card">
          <div className="cur-card-header">
            <div className="cur-card-title">
              <ShieldCheck size={13} style={{ color: '#4ade80' }} className={integrityStatus?.running ? 'cur-spin' : ''} />
              <span>Integrity &amp; Self-Repair</span>
            </div>
            <span
              className={`cur-status-pill ${
                integrityStatus?.running
                  ? 'is-repaired'
                  : integrityStatus?.error || integrityStatus?.healthy === false
                  ? 'is-err'
                  : (integrityStatus?.repairsApplied || 0) > 0
                  ? 'is-repaired'
                  : integrityStatus?.healthy
                  ? 'is-ok'
                  : ''
              }`}
            >
              {integrityStatus?.running
                ? 'SCANNING'
                : integrityStatus?.error || integrityStatus?.healthy === false
                ? 'ISSUES'
                : (integrityStatus?.repairsApplied || 0) > 0
                ? 'REPAIRED'
                : integrityStatus?.healthy
                ? 'HEALTHY'
                : 'IDLE'}
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <label className="cur-checkbox-label">
              <input
                type="checkbox"
                checked={integrityDeep}
                disabled={Boolean(integrityStatus?.running)}
                onChange={e => setIntegrityDeep(e.target.checked)}
              />
              <span>Deep B-tree &amp; FK scan (slower on multi-GB DB)</span>
            </label>
            <button
              type="button"
              className="cur-btn cur-btn-primary cur-btn-sm"
              disabled={Boolean(integrityStatus?.running)}
              onClick={handleRunIntegrity}
            >
              <ShieldCheck size={12} />
              <span>
                {integrityStatus?.running
                  ? `Verifying (${integrityStatus.stepIndex}/${integrityStatus.totalSteps})...`
                  : 'Verify & Auto-Repair'}
              </span>
            </button>
            {integrityStatus && (integrityStatus.running || integrityStatus.checks.length > 0 || integrityStatus.error) && (
              <>
                <div className="cur-progress-wrap">
                  <div className="cur-progress-meta">
                    <span>{integrityStatus.currentStep}</span>
                    <span>{integrityStatus.percent}%</span>
                  </div>
                  <div className="cur-progress-track">
                    <div
                      className={`cur-progress-fill ${
                        integrityStatus.error || integrityStatus.healthy === false
                          ? 'is-err'
                          : !integrityStatus.running && integrityStatus.healthy
                          ? 'is-ok'
                          : ''
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, integrityStatus.percent))}%` }}
                    />
                  </div>
                </div>
                {integrityStatus.finishedAt && (
                  <div className="cur-hint" style={{ fontSize: 11 }}>
                    {integrityStatus.error
                      ? `Error: ${integrityStatus.error}`
                      : `${integrityStatus.issuesFound} issues · ${integrityStatus.repairsApplied} auto-repaired · ${integrityStatus.durationMs ?? 0}ms`}
                  </div>
                )}
                {integrityStatus.checks.length > 0 && (
                  <div className="cur-integrity-list">
                    {integrityStatus.checks.map(chk => (
                      <div key={chk.id} className="cur-integrity-row">
                        <div className="cur-integrity-head">
                          <span>{chk.label}</span>
                          <span
                            className={`cur-status-pill ${
                              chk.status === 'ok'
                                ? 'is-ok'
                                : chk.status === 'repaired'
                                ? 'is-repaired'
                                : chk.status === 'warning'
                                ? 'is-warn'
                                : chk.status === 'error'
                                ? 'is-err'
                                : ''
                            }`}
                          >
                            {chk.status}
                          </span>
                        </div>
                        {chk.detail && <div className="cur-integrity-detail">{chk.detail}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Portability & Postgres Migration Exports */}
        <div className="cur-card">
          <div className="cur-card-header">
            <div className="cur-card-title">
              <FileDown size={13} style={{ color: '#34d399' }} />
              <span>Export &amp; DB Migration</span>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <a
              className="cur-btn cur-btn-sm"
              href={`${apiBase}/api/curator/db/export?format=postgres&includeSchema=true`}
              download="fmsort_postgres_migration.sql"
              onClick={() => onToast('ok', 'Downloading PostgreSQL DDL + full data dump...')}
            >
              <FileDown size={12} />
              <span>Postgres Migration (.sql)</span>
            </a>
            <a
              className="cur-btn cur-btn-sm"
              href={`${apiBase}/api/curator/db/export?format=json`}
              download="fmsort_snapshot_v2.json"
              onClick={() => onToast('ok', 'Downloading full v2.0.0 JSON snapshot...')}
            >
              <FileDown size={12} />
              <span>Full App Snapshot (.json)</span>
            </a>
            <a
              className="cur-btn cur-btn-sm"
              href={`${apiBase}/api/curator/db/export?format=catalog-jsonl`}
              download="fmsort_catalog_world.jsonl"
              onClick={() => onToast('ok', 'Downloading streaming catalog NDJSON...')}
            >
              <FileDown size={12} />
              <span>Catalog World Dump (.jsonl)</span>
            </a>
          </div>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="cur-db-main">
        {/* Metrics Overview Strip */}
        <div className="cur-db-metrics">
          <div className="cur-metric-tile">
            <div className="cur-metric-label">Catalog Artists</div>
            <div className="cur-metric-val">{overview?.counts.artists ?? 0}</div>
          </div>
          <div className="cur-metric-tile">
            <div className="cur-metric-label">Catalog Albums</div>
            <div className="cur-metric-val">{overview?.counts.albums ?? 0}</div>
          </div>
          <div className="cur-metric-tile">
            <div className="cur-metric-label">Catalog Recordings</div>
            <div className="cur-metric-val">{overview?.counts.recordings ?? 0}</div>
          </div>
          <div className="cur-metric-tile">
            <div className="cur-metric-label">Catalog Size</div>
            <div className="cur-metric-val">{formatBytes(overview?.catalogDbSizeBytes ?? 0)}</div>
          </div>
          <div className="cur-metric-tile">
            <div className="cur-metric-label">Library / Overrides</div>
            <div className="cur-metric-val">
              {overview?.counts.tracks ?? 0} / {overview?.counts.curator_overrides ?? 0}
            </div>
          </div>
        </div>

        {/* Collapsible JSON / JSONL Dump Importer */}
        {showDumpPanel && (
          <div className="cur-card cur-dump-panel">
            <div className="cur-card-header">
              <div className="cur-card-title">Bulk JSON / JSONL Catalog Importer</div>
              <label className="cur-btn cur-btn-sm" style={{ cursor: 'pointer' }}>
                <FileUp size={12} />
                <span>Choose .json / .jsonl</span>
                <input
                  type="file"
                  accept=".json,.jsonl,.txt"
                  style={{ display: 'none' }}
                  onChange={handleDumpFileUpload}
                />
              </label>
            </div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
              <input
                type="text"
                className="cur-input"
                placeholder="Source label (e.g. mb-dump-2026)"
                value={dumpSource}
                onChange={e => setDumpSource(e.target.value)}
                style={{ maxWidth: 260 }}
              />
              <span className="cur-hint">
                Records accept <code>type: artist | album | track</code> (or inferred fields like <code>name</code> / <code>title</code>).
              </span>
            </div>
            <textarea
              className="cur-textarea cur-sql-textarea"
              rows={5}
              placeholder={'{"type":"artist","name":"Stereolab","genres":["Post-Rock","Krautrock"],"origin":"London, UK"}\n{"type":"album","title":"Dots and Loops","artist":"Stereolab","year":1997,"label":"Duophonic"}'}
              value={dumpText}
              onChange={e => setDumpText(e.target.value)}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
              <button type="button" className="cur-btn cur-btn-sm" onClick={() => setShowDumpPanel(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="cur-btn cur-btn-primary cur-btn-sm"
                disabled={busyAction !== null}
                onClick={handleImportDump}
              >
                {busyAction === 'dump' ? 'Importing...' : 'Ingest Dump into FTS5 Catalog'}
              </button>
            </div>
          </div>
        )}

        {/* Sub-tab Toolbar */}
        <div className="cur-db-toolbar">
          <div className="cur-seg-group">
            <button
              type="button"
              className={`cur-seg-btn ${subTab === 'browse' ? 'active' : ''}`}
              onClick={() => setSubTab('browse')}
            >
              Browse ({selectedTable})
            </button>
            <button
              type="button"
              className={`cur-seg-btn ${subTab === 'insert' ? 'active' : ''}`}
              onClick={() => setSubTab('insert')}
            >
              <Plus size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} />
              Insert Entity
            </button>
            <button
              type="button"
              className={`cur-seg-btn ${subTab === 'sql' ? 'active' : ''}`}
              onClick={() => setSubTab('sql')}
            >
              <Terminal size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} />
              SQL Console
            </button>
            <button
              type="button"
              className={`cur-seg-btn ${subTab === 'jobs' ? 'active' : ''}`}
              onClick={() => setSubTab('jobs')}
            >
              Sync Jobs ({overview?.syncJobs?.length ?? 0})
            </button>
          </div>

          {subTab === 'browse' && (
            <div className="cur-db-filter-bar">
              <div className="cur-man-input-wrap" style={{ minWidth: 220 }}>
                <Search size={12} style={{ color: '#94a3b8' }} />
                <input
                  type="text"
                  className="cur-man-input"
                  placeholder={`Filter ${selectedTable}...`}
                  value={tableQuery}
                  onChange={e => {
                    setTableQuery(e.target.value);
                    setOffset(0);
                  }}
                />
              </div>
              <button
                type="button"
                className="cur-btn cur-btn-sm"
                onClick={() => loadTable(dbName, selectedTable, offset)}
                title="Refresh table"
              >
                <RefreshCw size={12} className={loadingTable ? 'cur-spin' : ''} />
              </button>
            </div>
          )}
        </div>

        {/* Sub-tab 1: Interactive Table Browser */}
        {subTab === 'browse' && (
          <div className="cur-card cur-db-table-card">
            <div className="cur-db-table-scroll">
              <table className="cur-db-table">
                <thead>
                  <tr>
                    <th style={{ width: 112 }}>Actions</th>
                    {(tableData?.columns || []).map(col => (
                      <th
                        key={col.name}
                        onClick={() => {
                          if (sortCol === col.name) {
                            setSortDir(d => (d === 'ASC' ? 'DESC' : 'ASC'));
                          } else {
                            setSortCol(col.name);
                            setSortDir('ASC');
                          }
                          setOffset(0);
                        }}
                        style={{ cursor: 'pointer' }}
                        title="Click to sort"
                      >
                        <span>{col.name}</span>
                        {col.pk && <span className="cur-pk-dot" title="Primary Key">PK</span>}
                        {sortCol === col.name && (
                          <span style={{ marginLeft: 4, color: '#38bdf8' }}>
                            {sortDir === 'ASC' ? '▲' : '▼'}
                          </span>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(tableData?.rows || []).length === 0 ? (
                    <tr>
                      <td colSpan={(tableData?.columns.length || 1) + 1} className="cur-db-empty">
                        {loadingTable ? 'Loading rows...' : 'No rows matching query in this table.'}
                      </td>
                    </tr>
                  ) : (
                    (tableData?.rows || []).map((row, idx) => (
                      <tr key={tableData?.pk ? String(row[tableData.pk]) : idx}>
                        <td className="cur-db-row-actions">
                          {tableData?.pk && (
                            <>
                              {tableData.editableCols.length > 0 && (
                                <button
                                  type="button"
                                  className="cur-icon-btn"
                                  title="Edit Row"
                                  onClick={() => openEditRow(row)}
                                >
                                  <Edit3 size={12} />
                                </button>
                              )}
                              <button
                                type="button"
                                className="cur-icon-btn cur-icon-btn-danger"
                                title="Delete Row"
                                onClick={() => handleDeleteRow(row)}
                              >
                                <Trash2 size={12} />
                              </button>
                            </>
                          )}
                          {isCuratableTable && (
                            <button
                              type="button"
                              className="cur-icon-btn cur-icon-btn-accent"
                              title="Open in Curator Studio"
                              onClick={() => handleCurateFromRow(row)}
                            >
                              <Zap size={12} />
                            </button>
                          )}
                          {typeof row.man_code === 'string' && row.man_code && (
                            <button
                              type="button"
                              className="cur-icon-btn"
                              title={`Copy ${row.man_code}`}
                              onClick={() => handleCopyMan(row.man_code)}
                            >
                              {copiedMan === row.man_code ? <Check size={12} color="#34d399" /> : <Copy size={12} />}
                            </button>
                          )}
                        </td>
                        {(tableData?.columns || []).map(col => (
                          <td key={col.name} className={col.name === 'man_code' || col.name === 'id' ? 'cur-mono-cell' : ''}>
                            {formatCellPreview(row[col.name])}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="cur-db-pagination">
              <span className="cur-hint">
                Showing {tableData?.total === 0 ? 0 : offset + 1}–
                {Math.min(offset + (tableData?.rows.length || 0), tableData?.total || 0)} of{' '}
                <strong>{tableData?.total ?? 0}</strong> rows
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="cur-btn cur-btn-sm"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - limit))}
                >
                  Prev
                </button>
                <button
                  type="button"
                  className="cur-btn cur-btn-sm"
                  disabled={!tableData || offset + limit >= tableData.total}
                  onClick={() => setOffset(offset + limit)}
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Sub-tab 2: Direct Insert Row into Local Catalog */}
        {subTab === 'insert' && (
          <form className="cur-card" onSubmit={handleInsertRow}>
            <div className="cur-card-header">
              <div className="cur-card-title">Insert Local Catalog Entity (Auto-MAN + FTS5 Indexed)</div>
              <div className="cur-seg-group">
                {(['artists', 'albums', 'recordings'] as const).map(tbl => (
                  <button
                    key={tbl}
                    type="button"
                    className={`cur-seg-btn ${insertTable === tbl ? 'active' : ''}`}
                    onClick={() => setInsertTable(tbl)}
                  >
                    {tbl.replace('catalog_', '')}
                  </button>
                ))}
              </div>
            </div>

            <div className="cur-db-insert-grid">
              {insertTable === 'artists' ? (
                <>
                  <label className="cur-field">
                    <span>Artist Name *</span>
                    <input
                      type="text"
                      required
                      className="cur-input"
                      value={insertForm.name || ''}
                      onChange={e => setInsertForm(f => ({ ...f, name: e.target.value }))}
                    />
                  </label>
                  <label className="cur-field">
                    <span>Origin / Scene</span>
                    <input
                      type="text"
                      className="cur-input"
                      placeholder="e.g. London, United Kingdom"
                      value={insertForm.origin || ''}
                      onChange={e => setInsertForm(f => ({ ...f, origin: e.target.value }))}
                    />
                  </label>
                  <label className="cur-field">
                    <span>Formed Year</span>
                    <input
                      type="number"
                      className="cur-input"
                      value={insertForm.formed_year || ''}
                      onChange={e => setInsertForm(f => ({ ...f, formed_year: e.target.value }))}
                    />
                  </label>
                  <label className="cur-field">
                    <span>Genres (comma-separated)</span>
                    <input
                      type="text"
                      className="cur-input"
                      placeholder="Post-Punk, Dream Pop"
                      value={insertForm.genres || ''}
                      onChange={e => setInsertForm(f => ({ ...f, genres: e.target.value }))}
                    />
                  </label>
                </>
              ) : (
                <>
                  <label className="cur-field">
                    <span>{insertTable === 'albums' ? 'Album Title *' : 'Track Title *'}</span>
                    <input
                      type="text"
                      required
                      className="cur-input"
                      value={insertForm.title || ''}
                      onChange={e => setInsertForm(f => ({ ...f, title: e.target.value }))}
                    />
                  </label>
                  <label className="cur-field">
                    <span>Artist Name</span>
                    <input
                      type="text"
                      className="cur-input"
                      value={insertForm.artistName || ''}
                      onChange={e => setInsertForm(f => ({ ...f, artistName: e.target.value }))}
                    />
                  </label>
                  {insertTable === 'recordings' && (
                    <label className="cur-field">
                      <span>Album Name</span>
                      <input
                        type="text"
                        className="cur-input"
                        value={insertForm.albumName || ''}
                        onChange={e => setInsertForm(f => ({ ...f, albumName: e.target.value }))}
                      />
                    </label>
                  )}
                  <label className="cur-field">
                    <span>Release Year</span>
                    <input
                      type="number"
                      className="cur-input"
                      value={insertForm.year || ''}
                      onChange={e => setInsertForm(f => ({ ...f, year: e.target.value }))}
                    />
                  </label>
                  {insertTable === 'albums' ? (
                    <label className="cur-field">
                      <span>Label</span>
                      <input
                        type="text"
                        className="cur-input"
                        value={insertForm.label || ''}
                        onChange={e => setInsertForm(f => ({ ...f, label: e.target.value }))}
                      />
                    </label>
                  ) : (
                    <label className="cur-field">
                      <span>ISRC</span>
                      <input
                        type="text"
                        className="cur-input"
                        value={insertForm.isrc || ''}
                        onChange={e => setInsertForm(f => ({ ...f, isrc: e.target.value }))}
                      />
                    </label>
                  )}
                </>
              )}

              <label className="cur-field">
                <span>Artwork / Image URL</span>
                <input
                  type="text"
                  className="cur-input"
                  value={insertForm.image || ''}
                  onChange={e => setInsertForm(f => ({ ...f, image: e.target.value }))}
                />
              </label>
            </div>

            {insertTable === 'artists' && (
              <label className="cur-field" style={{ marginTop: 10 }}>
                <span>Biography / Editorial Notes</span>
                <textarea
                  rows={3}
                  className="cur-textarea"
                  value={insertForm.summary || ''}
                  onChange={e => setInsertForm(f => ({ ...f, summary: e.target.value }))}
                />
              </label>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
              <button type="submit" className="cur-btn cur-btn-primary cur-btn-sm" disabled={busyAction !== null}>
                <Plus size={12} />
                <span>{busyAction === 'insert' ? 'Inserting...' : `Insert into ${insertTable}`}</span>
              </button>
            </div>
          </form>
        )}

        {/* Sub-tab 3: phpMyAdmin SQL Console */}
        {subTab === 'sql' && (
          <div className="cur-card">
            <div className="cur-card-header">
              <div className="cur-card-title">
                <Terminal size={13} style={{ color: '#38bdf8' }} />
                <span>SQL Query Console ({dbName === 'catalog' ? 'catalog.db' : 'fmsort.db'})</span>
              </div>
              <div className="cur-sql-presets">
                {PRESET_QUERIES[dbName].map(preset => (
                  <button
                    key={preset.label}
                    type="button"
                    className="cur-chip-btn"
                    onClick={() => setSqlText(preset.sql)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <textarea
              className="cur-textarea cur-sql-textarea"
              rows={5}
              value={sqlText}
              onChange={e => setSqlText(e.target.value)}
              onKeyDown={e => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleRunSql();
                }
              }}
            />

            <div className="cur-sql-controls">
              <label className="cur-checkbox-label">
                <input
                  type="checkbox"
                  checked={allowWriteSql}
                  onChange={e => setAllowWriteSql(e.target.checked)}
                />
                <span>Allow write statements (INSERT / UPDATE / DELETE)</span>
              </label>
              <button
                type="button"
                className="cur-btn cur-btn-primary cur-btn-sm"
                disabled={runningSql}
                onClick={handleRunSql}
              >
                <Play size={12} />
                <span>{runningSql ? 'Executing...' : mod('Run SQL (⌘+Enter)')}</span>
              </button>
            </div>

            {sqlError && <div className="cur-sql-error">{sqlError}</div>}

            {sqlResult && (
              <div style={{ marginTop: 12 }}>
                <div className="cur-hint" style={{ marginBottom: 6 }}>
                  {sqlResult.isRead
                    ? `Returned ${sqlResult.rowCount} rows in ${sqlResult.elapsedMs}ms${sqlResult.truncated ? ' (truncated to 500)' : ''}.`
                    : `Executed write query in ${sqlResult.elapsedMs}ms (${sqlResult.changes ?? 0} rows changed).`}
                </div>
                {sqlResult.isRead && sqlResult.columns.length > 0 && (
                  <div className="cur-db-table-scroll">
                    <table className="cur-db-table">
                      <thead>
                        <tr>
                          {sqlResult.columns.map(col => (
                            <th key={col}>{col}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sqlResult.rows.map((r, i) => (
                          <tr key={i}>
                            {sqlResult.columns.map(col => (
                              <td key={col}>{formatCellPreview(r[col])}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Sub-tab 4: Sync Jobs Audit Log */}
        {subTab === 'jobs' && (
          <div className="cur-card cur-db-table-card">
            <div className="cur-db-table-scroll">
              <table className="cur-db-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Source</th>
                    <th>Status</th>
                    <th>Summary</th>
                    <th>Added</th>
                    <th>Updated</th>
                    <th>Duration</th>
                    <th>Started</th>
                  </tr>
                </thead>
                <tbody>
                  {(overview?.syncJobs || []).length === 0 ? (
                    <tr>
                      <td colSpan={8} className="cur-db-empty">
                        No catalog sync jobs recorded yet.
                      </td>
                    </tr>
                  ) : (
                    (overview?.syncJobs || []).map(job => (
                      <tr key={job.id}>
                        <td>{job.id}</td>
                        <td>{job.source}</td>
                        <td>
                          <span className={`cur-badge ${job.status === 'completed' ? 'cur-badge-blue' : ''}`}>
                            {job.status}
                          </span>
                        </td>
                        <td>{job.summary}</td>
                        <td>{job.items_added}</td>
                        <td>{job.items_updated}</td>
                        <td>{job.duration_ms}ms</td>
                        <td>{job.started_at}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Inline Row Editor Modal */}
      {editingRow && tableData?.pk && (
        <div className="cur-modal-backdrop" onClick={() => setEditingRow(null)}>
          <div className="cur-modal" onClick={e => e.stopPropagation()}>
            <div className="cur-card-header">
              <div className="cur-card-title">
                Edit Row ({tableData.table} · {tableData.pk}={String(editingRow[tableData.pk])})
              </div>
            </div>
            <div className="cur-modal-body">
              {tableData.columns.map(col => {
                const isReadOnly = col.name === tableData.pk || !tableData.editableCols.includes(col.name);
                const val = editDraft[col.name] ?? '';
                const isLong = val.length > 80 || col.name.includes('json') || col.name === 'summary' || col.name === 'bio';
                return (
                  <label key={col.name} className="cur-field" style={{ marginBottom: 8 }}>
                    <span>
                      {col.name} <small style={{ opacity: 0.6 }}>({col.type || 'TEXT'}{isReadOnly ? ', readonly' : ''})</small>
                    </span>
                    {isLong ? (
                      <textarea
                        rows={3}
                        disabled={isReadOnly}
                        className="cur-textarea"
                        value={val}
                        onChange={e => setEditDraft(d => ({ ...d, [col.name]: e.target.value }))}
                      />
                    ) : (
                      <input
                        type="text"
                        disabled={isReadOnly}
                        className="cur-input"
                        value={val}
                        onChange={e => setEditDraft(d => ({ ...d, [col.name]: e.target.value }))}
                      />
                    )}
                  </label>
                );
              })}
            </div>
            <div className="cur-modal-footer">
              <button type="button" className="cur-btn cur-btn-sm" onClick={() => setEditingRow(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="cur-btn cur-btn-primary cur-btn-sm"
                disabled={savingRow}
                onClick={handleSaveRow}
              >
                {savingRow ? 'Saving...' : 'Save Row'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
