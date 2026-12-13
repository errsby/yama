import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  Disc3,
  ExternalLink,
  History,
  Image as ImageIcon,
  KeyRound,
  Music,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  User,
  Zap,
} from 'lucide-react';
import { confirmDialog } from '../components/AppDialog';
import {
  computeManCode,
  normalizeCuratorKey,
  normalizeManInput,
  type CuratorEntityType,
  type CuratorHistoryEntry,
  type CuratorOverrideRecord,
} from '../services/curatorTypes';
import type { ArtistMemberRelation } from '../services/artistProfileShared';
import { DbAdminView } from './DbAdminView';

interface CatalogCandidate {
  entityType: CuratorEntityType;
  entityKey: string;
  manCode: string;
  displayName: string;
  artistName?: string;
  albumName?: string;
  year?: number;
  coverUrl?: string;
  deezerId?: number;
  source: 'library' | 'online' | 'man';
  hasOverride: boolean;
}

interface CuratorStats {
  total: number;
  artists: number;
  albums: number;
  tracks: number;
  historyCount: number;
}

interface LoadedEntityState {
  entityType: CuratorEntityType;
  entityKey: string;
  manCode: string;
  displayName: string;
  artistName: string;
  albumName: string;
  baseline: Record<string, any> | null;
  override: CuratorOverrideRecord | null;
  history: CuratorHistoryEntry[];
}

function getApiBase(): string {
  if (typeof window === 'undefined') return '';
  if (window.location.port === '3002' || window.location.port === '5173') return '';
  // Served from its own hostname (manage.ymfm.pw via Cloudflare Tunnel): same origin
  const host = window.location.hostname;
  if (host !== 'localhost' && host !== '127.0.0.1') return '';
  return 'http://localhost:3002';
}

/** Where "Open Yama" goes: the app on :3001 next to :3002, or the bare domain next to manage.<domain>. */
export function getAppUrl(): string {
  if (typeof window === 'undefined') return '/';
  const { protocol, hostname, port } = window.location;
  if (port === '3002') return `${protocol}//${hostname}:3001`;
  if (hostname.startsWith('manage.')) return `${protocol}//${hostname.slice('manage.'.length)}`;
  return '/';
}

const API_BASE = getApiBase();

async function apiJson<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

function parseCommaList(raw: string): string[] {
  return raw
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

function formatCommaList(val: unknown): string {
  return Array.isArray(val) ? val.join(', ') : '';
}

function isSameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export const CuratorApp: React.FC<{ initialMode?: 'studio' | 'db'; onBack?: () => void }> = ({ initialMode = 'studio', onBack }) => {
  const [stats, setStats] = useState<CuratorStats>({
    total: 0,
    artists: 0,
    albums: 0,
    tracks: 0,
    historyCount: 0,
  });
  const [panelMode, setPanelMode] = useState<'studio' | 'db'>(initialMode);
  const [sidebarTab, setSidebarTab] = useState<'overrides' | 'catalog'>('overrides');
  const [typeFilter, setTypeFilter] = useState<CuratorEntityType | 'all'>('all');
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [overridesList, setOverridesList] = useState<CuratorOverrideRecord[]>([]);
  const [catalogResults, setCatalogResults] = useState<CatalogCandidate[]>([]);
  const [globalHistory, setGlobalHistory] = useState<CuratorHistoryEntry[]>([]);
  const [manInput, setManInput] = useState('');

  const [loadingList, setLoadingList] = useState(false);
  const [loadingEntity, setLoadingEntity] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [copiedMan, setCopiedMan] = useState(false);

  const [selected, setSelected] = useState<LoadedEntityState | null>(null);
  const [draftOverrides, setDraftOverrides] = useState<Record<string, any>>({});
  const [draftPriorityFields, setDraftPriorityFields] = useState<string[]>([]);
  const [curatorNote, setCuratorNote] = useState('');
  const [isLocked, setIsLocked] = useState(false);

  // Quick manual open box inside Catalog tab
  const [manualType, setManualType] = useState<CuratorEntityType>('artist');
  const [manualName, setManualName] = useState('');
  const [manualArtist, setManualArtist] = useState('');

  const notify = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg(prev => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  const refreshSidebarAndStats = useCallback(async () => {
    setLoadingList(true);
    try {
      const [ovRes, histRes] = await Promise.all([
        apiJson<{ items: CuratorOverrideRecord[]; stats: CuratorStats }>(
          `/api/curator/overrides?type=${encodeURIComponent(typeFilter)}&q=${encodeURIComponent(sidebarSearch)}`
        ),
        apiJson<{ items: CuratorHistoryEntry[] }>(`/api/curator/history?limit=30`),
      ]);
      setOverridesList(ovRes.items || []);
      if (ovRes.stats) setStats(ovRes.stats);
      setGlobalHistory(histRes.items || []);
    } catch (err: any) {
      notify(err?.message || 'Failed to load curator overrides');
    } finally {
      setLoadingList(false);
    }
  }, [typeFilter, sidebarSearch, notify]);

  useEffect(() => {
    if (sidebarTab === 'overrides') {
      refreshSidebarAndStats();
    }
  }, [sidebarTab, refreshSidebarAndStats]);

  // Debounced catalog browser search (library + online + MAN)
  useEffect(() => {
    if (sidebarTab !== 'catalog') return;
    let cancelled = false;
    setLoadingList(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiJson<{
          artists: CatalogCandidate[];
          albums: CatalogCandidate[];
          tracks: CatalogCandidate[];
        }>(`/api/curator/catalog?q=${encodeURIComponent(sidebarSearch)}`);
        if (cancelled) return;
        const merged =
          typeFilter === 'artist'
            ? res.artists
            : typeFilter === 'album'
              ? res.albums
              : typeFilter === 'track'
                ? res.tracks
                : [...res.artists, ...res.albums, ...res.tracks];
        setCatalogResults(merged);
      } catch (err: any) {
        if (!cancelled) notify(err?.message || 'Catalog lookup failed');
      } finally {
        if (!cancelled) setLoadingList(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [sidebarTab, sidebarSearch, typeFilter, notify]);

  const loadEntityForEditing = useCallback(
    async (params: {
      entityType: CuratorEntityType;
      entityKey?: string;
      displayName?: string;
      artistName?: string;
      albumName?: string;
      deezerId?: number;
    }) => {
      setLoadingEntity(true);
      try {
        const key =
          params.entityKey ||
          normalizeCuratorKey(params.entityType, {
            name: params.displayName,
            title: params.displayName,
            artist: params.artistName,
            album: params.albumName,
          });

        const qs = new URLSearchParams({
          type: params.entityType,
          key,
          name: params.displayName || '',
          title: params.displayName || '',
          artist: params.artistName || '',
          album: params.albumName || '',
        });
        if (params.deezerId) qs.set('deezerId', String(params.deezerId));

        const data = await apiJson<{
          entityType: CuratorEntityType;
          entityKey: string;
          manCode: string;
          baseline: Record<string, any> | null;
          override: CuratorOverrideRecord | null;
          history: CuratorHistoryEntry[];
        }>(`/api/curator/entity?${qs.toString()}`);

        const ov = data.override?.overrides || {};
        setSelected({
          entityType: data.entityType,
          entityKey: data.entityKey,
          manCode: data.manCode || computeManCode(data.entityType, data.entityKey),
          displayName:
            data.override?.display_name ||
            params.displayName ||
            data.baseline?.name ||
            data.baseline?.title ||
            data.entityKey,
          artistName:
            data.override?.artist_name ||
            params.artistName ||
            data.baseline?.artist ||
            '',
          albumName:
            data.override?.album_name ||
            params.albumName ||
            data.baseline?.album ||
            '',
          baseline: data.baseline,
          override: data.override,
          history: data.history || [],
        });
        setDraftOverrides({ ...ov });
        setDraftPriorityFields(Array.isArray(data.override?.priority_fields) ? data.override!.priority_fields : []);
        setCuratorNote(data.override?.curator_note || '');
        setIsLocked(Boolean(data.override?.is_locked));
      } catch (err: any) {
        notify(err?.message || 'Failed to inspect entity');
      } finally {
        setLoadingEntity(false);
      }
    },
    [notify]
  );

  const handleLoadByMan = useCallback(
    async (rawCode: string) => {
      const normalized = normalizeManInput(rawCode);
      if (!normalized) {
        notify('Invalid MAN code format (expected MAN-A-..., MAN-L-..., or MAN-T-...)');
        return;
      }
      setLoadingEntity(true);
      try {
        const resolved = await apiJson<{
          man_code: string;
          entityType: CuratorEntityType;
          entityKey: string;
          displayName: string;
          artistName: string;
          albumName: string;
          externalIds?: { deezerId?: number };
        }>(`/api/curator/man/${encodeURIComponent(normalized)}`);

        await loadEntityForEditing({
          entityType: resolved.entityType,
          entityKey: resolved.entityKey,
          displayName: resolved.displayName,
          artistName: resolved.artistName,
          albumName: resolved.albumName,
          deezerId: resolved.externalIds?.deezerId,
        });
        setManInput(resolved.man_code);
        notify(`Loaded ${resolved.man_code}`);
      } catch (err: any) {
        notify(err?.message || `Could not resolve ${normalized}`);
        setLoadingEntity(false);
      }
    },
    [loadEntityForEditing, notify]
  );

  // Support deep linking via ?man=MAN-...
  useEffect(() => {
    refreshSidebarAndStats();
    const params = new URLSearchParams(window.location.search);
    const manParam = params.get('man');
    if (manParam) {
      setManInput(manParam);
      handleLoadByMan(manParam);
    }
  }, []);

  const setDraftField = (field: string, value: any) => {
    setDraftOverrides(prev => {
      const next = { ...prev };
      const isEmpty =
        value === undefined ||
        value === null ||
        (typeof value === 'string' && value.trim() === '') ||
        (Array.isArray(value) && value.length === 0);
      if (isEmpty) {
        delete next[field];
        setDraftPriorityFields(pf => pf.filter(f => f !== field));
      } else {
        next[field] = value;
      }
      return next;
    });
  };

  const togglePriorityField = (field: string) => {
    setDraftPriorityFields(prev =>
      prev.includes(field) ? prev.filter(f => f !== field) : [...prev, field]
    );
  };

  const handleSave = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      const res = await apiJson<{
        override: CuratorOverrideRecord | null;
        stats: CuratorStats;
        history: CuratorHistoryEntry[];
      }>('/api/curator/overrides', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityType: selected.entityType,
          entityKey: selected.entityKey,
          displayName: selected.displayName,
          artistName: selected.artistName,
          albumName: selected.albumName,
          overrides: draftOverrides,
          priorityFields: draftPriorityFields,
          replaceAllFields: true,
          isLocked,
          curatorNote,
        }),
      });
      if (res.stats) setStats(res.stats);
      setSelected(prev =>
        prev
          ? {
              ...prev,
              override: res.override,
              history: res.history || prev.history,
            }
          : null
      );
      setDraftOverrides({ ...(res.override?.overrides || {}) });
      setDraftPriorityFields(Array.isArray(res.override?.priority_fields) ? res.override!.priority_fields : []);
      await refreshSidebarAndStats();
      notify(`Saved global overrides for ${selected.displayName}`);
    } catch (err: any) {
      notify(err?.message || 'Failed to save overrides');
    } finally {
      setSaving(false);
    }
  };

  const handleResetField = async (field: string) => {
    if (!selected) return;
    setDraftOverrides(prev => {
      const next = { ...prev };
      delete next[field];
      return next;
    });
    if (!selected.override?.overrides?.[field]) return;

    try {
      const res = await apiJson<{
        override: CuratorOverrideRecord | null;
        stats: CuratorStats;
        history: CuratorHistoryEntry[];
      }>('/api/curator/overrides/reset-fields', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityType: selected.entityType,
          entityKey: selected.entityKey,
          fields: [field],
        }),
      });
      if (res.stats) setStats(res.stats);
      setSelected(prev =>
        prev
          ? {
              ...prev,
              override: res.override,
              history: res.history || prev.history,
            }
          : null
      );
      await refreshSidebarAndStats();
      notify(`Reset "${field}" back to pulled online data`);
    } catch (err: any) {
      notify(err?.message || `Failed to reset ${field}`);
    }
  };

  const handleResetAll = async () => {
    if (!selected) return;
    const confirmed = await confirmDialog({
      title: `Reset all overrides for "${selected.displayName}"?`,
      message: 'Every field goes back to the pulled online data.',
      confirmLabel: 'Reset overrides',
      danger: true,
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      const res = await apiJson<{
        stats: CuratorStats;
        history: CuratorHistoryEntry[];
      }>('/api/curator/overrides/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityType: selected.entityType,
          entityKey: selected.entityKey,
        }),
      });
      if (res.stats) setStats(res.stats);
      setDraftOverrides({});
      setDraftPriorityFields([]);
      setCuratorNote('');
      setIsLocked(false);
      setSelected(prev =>
        prev
          ? {
              ...prev,
              override: null,
              history: res.history || prev.history,
            }
          : null
      );
      await refreshSidebarAndStats();
      notify(`Reset "${selected.displayName}" to online defaults`);
    } catch (err: any) {
      notify(err?.message || 'Failed to reset entity');
    } finally {
      setSaving(false);
    }
  };

  const handleRevertHistory = async (historyId: number) => {
    setSaving(true);
    try {
      const res = await apiJson<{
        override: CuratorOverrideRecord | null;
        stats: CuratorStats;
        history: CuratorHistoryEntry[];
      }>('/api/curator/overrides/revert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ historyId }),
      });
      if (res.stats) setStats(res.stats);
      if (selected) {
        setSelected(prev =>
          prev
            ? {
                ...prev,
                override: res.override,
                history: res.history || prev.history,
              }
            : null
        );
        setDraftOverrides({ ...(res.override?.overrides || {}) });
        setDraftPriorityFields(Array.isArray(res.override?.priority_fields) ? res.override!.priority_fields : []);
        setCuratorNote(res.override?.curator_note || '');
      }
      await refreshSidebarAndStats();
      notify(`Reverted snapshot #${historyId}`);
    } catch (err: any) {
      notify(err?.message || 'Failed to revert snapshot');
    } finally {
      setSaving(false);
    }
  };

  const handleUploadImageField = async (field: string, file: File) => {
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiJson<{ url: string }>('/api/curator/media', {
        method: 'POST',
        body: fd,
      });
      setDraftField(field, res.url);
      notify(`Uploaded image for ${field} (click Save Overrides to publish)`);
    } catch (err: any) {
      notify(err?.message || 'Image upload failed');
    }
  };

  const getFieldValue = (field: string, baselineFallback = ''): string => {
    if (draftOverrides[field] !== undefined) return String(draftOverrides[field]);
    const bVal = selected?.baseline?.[field];
    if (bVal !== undefined && bVal !== null) return String(bVal);
    return baselineFallback;
  };

  const isFieldOverridden = (field: string): boolean => draftOverrides[field] !== undefined;
  const isFieldPriority = (field: string): boolean => isLocked || draftPriorityFields.includes(field);

  const renderFieldActionButtons = (field: string, label: string, overridden: boolean) => {
    const priority = isFieldPriority(field);
    return (
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
        {(overridden || selected?.override?.overrides?.[field] !== undefined) && (
          <>
            <button
              type="button"
              className={`cur-priority-btn ${priority ? 'is-active' : ''}`}
              onClick={() => togglePriorityField(field)}
              disabled={isLocked}
              title={
                isLocked
                  ? 'All fields marked Priority below'
                  : priority
                    ? `Priority ON: "${label}" overrides pulled/unedited library metadata globally`
                    : `Enable Priority Override for "${label}" (forces curated value over existing items/images)`
              }
            >
              <Zap size={10} />
              <span>{priority ? 'Priority' : 'Make Priority'}</span>
            </button>
            <button
              type="button"
              className="cur-field-reset-btn"
              onClick={() => handleResetField(field)}
              title={`Revert ${label} to online data`}
            >
              <RotateCcw size={10} />
              <span>Reset</span>
            </button>
          </>
        )}
      </div>
    );
  };

  const renderTextField = (
    field: string,
    label: string,
    opts?: { multiline?: boolean; placeholder?: string; wide?: boolean; type?: 'text' | 'number'; baselineKey?: string }
  ) => {
    const bKey = opts?.baselineKey || field;
    const onlineVal = selected?.baseline?.[bKey];
    const onlineStr =
      onlineVal !== undefined && onlineVal !== null && String(onlineVal).trim() !== ''
        ? String(onlineVal)
        : '';
    const overridden = isFieldOverridden(field);
    const value =
      draftOverrides[field] !== undefined
        ? String(draftOverrides[field])
        : opts?.type === 'number'
          ? ''
          : '';

    return (
      <div key={field} className={`cur-field ${opts?.wide ? 'is-wide' : ''}`}>
        <div className="cur-field-head">
          <span className="cur-field-label">
            <span>{label}</span>
            {overridden && <span className="cur-overridden-tag">Overridden</span>}
          </span>
          {renderFieldActionButtons(field, label, overridden)}
        </div>

        {opts?.multiline ? (
          <textarea
            className={`cur-textarea ${overridden ? 'is-overridden' : ''}`}
            value={value}
            placeholder={onlineStr ? `Online: ${onlineStr.slice(0, 140)}…` : opts?.placeholder || `Override ${label}...`}
            onChange={e => setDraftField(field, e.target.value)}
          />
        ) : (
          <input
            type={opts?.type || 'text'}
            className={`cur-input ${overridden ? 'is-overridden' : ''}`}
            value={value}
            placeholder={onlineStr ? `Online: ${onlineStr}` : opts?.placeholder || `Override ${label}...`}
            onChange={e => {
              if (opts?.type === 'number') {
                const v = e.target.value.trim();
                setDraftField(field, v === '' ? undefined : Number(v));
              } else {
                setDraftField(field, e.target.value);
              }
            }}
          />
        )}

        {onlineStr && (
          <div className="cur-online-hint" title={onlineStr}>
            Online: {onlineStr}
          </div>
        )}
      </div>
    );
  };

  const renderTagField = (field: string, label: string, placeholder: string) => {
    const onlineList = Array.isArray(selected?.baseline?.[field]) ? selected!.baseline![field] : [];
    const overridden = isFieldOverridden(field);
    const val = formatCommaList(draftOverrides[field]);
    return (
      <div key={field} className="cur-field is-wide">
        <div className="cur-field-head">
          <span className="cur-field-label">
            <span>{label} (comma-separated)</span>
            {overridden && <span className="cur-overridden-tag">Overridden</span>}
          </span>
          {renderFieldActionButtons(field, label, overridden)}
        </div>
        <input
          type="text"
          className={`cur-input ${overridden ? 'is-overridden' : ''}`}
          value={val}
          placeholder={onlineList.length > 0 ? `Online: ${onlineList.join(', ')}` : placeholder}
          onChange={e => {
            const parsed = parseCommaList(e.target.value);
            setDraftField(field, parsed);
          }}
        />
        {onlineList.length > 0 && (
          <div className="cur-online-hint">Online: {onlineList.join(', ')}</div>
        )}
      </div>
    );
  };

  const renderImageField = (field: string, label: string, baselineFallbackKey?: string) => {
    const onlineUrl =
      selected?.baseline?.[field] ||
      (baselineFallbackKey ? selected?.baseline?.[baselineFallbackKey] : '') ||
      selected?.baseline?.thumb ||
      '';
    const overridden = isFieldOverridden(field);
    const val = draftOverrides[field] !== undefined ? String(draftOverrides[field]) : '';
    return (
      <div key={field} className="cur-field is-wide">
        <div className="cur-field-head">
          <span className="cur-field-label">
            <ImageIcon size={11} />
            <span>{label}</span>
            {overridden && <span className="cur-overridden-tag">Overridden</span>}
          </span>
          {renderFieldActionButtons(field, label, overridden)}
        </div>
        <div className="cur-image-row">
          <input
            type="text"
            className={`cur-input ${overridden ? 'is-overridden' : ''}`}
            value={val}
            placeholder={onlineUrl ? `Online: ${onlineUrl}` : 'Paste image URL (https://...) or upload ->'}
            onChange={e => setDraftField(field, e.target.value)}
          />
          <label className="cur-btn cur-btn-sm" style={{ flexShrink: 0 }} title="Upload custom image file">
            <Upload size={12} />
            <span>Upload</span>
            <input
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={e => {
                const file = e.target.files?.[0];
                if (file) handleUploadImageField(field, file);
                e.currentTarget.value = '';
              }}
            />
          </label>
        </div>
        {onlineUrl && <div className="cur-online-hint">Online: {onlineUrl}</div>}
      </div>
    );
  };

  const membersValue: ArtistMemberRelation[] = Array.isArray(draftOverrides.members)
    ? draftOverrides.members
    : [];

  const activeHeroImage =
    draftOverrides.picture ||
    draftOverrides.cover_url ||
    selected?.baseline?.picture ||
    selected?.baseline?.cover_url ||
    selected?.baseline?.thumb ||
    '';

  const hasUnsavedChanges =
    selected !== null &&
    (!isSameValue(draftOverrides, selected.override?.overrides || {}) ||
      !isSameValue(draftPriorityFields, selected.override?.priority_fields || []) ||
      curatorNote !== (selected.override?.curator_note || '') ||
      isLocked !== Boolean(selected.override?.is_locked));

  const visibleHistory = selected ? selected.history : globalHistory;

  return (
    <div className="cur-shell">
      {/* Top Bar */}
      <header className="cur-topbar">
        {onBack && (
          <button type="button" className="cur-btn cur-btn-sm" onClick={onBack}>
            ← Control
          </button>
        )}
        <div className="cur-brand">
          <div className="cur-brand-icon">
            <Sparkles size={16} />
          </div>
          <div>
            <div className="cur-brand-title">Yama Curator Panel</div>
            <div className="cur-brand-sub">Detailed tools: metadata, artwork and the database</div>
          </div>
        </div>

        {/* Topbar View Switcher: Curator Studio vs phpMyAdmin DB Console */}
        <div className="cur-seg-group cur-mode-nav">
          <button
            type="button"
            className={`cur-seg-btn ${panelMode === 'studio' ? 'active' : ''}`}
            onClick={() => setPanelMode('studio')}
          >
            <Sparkles size={12} style={{ marginRight: 5, verticalAlign: 'middle' }} />
            Curator Studio
          </button>
          <button
            type="button"
            className={`cur-seg-btn ${panelMode === 'db' ? 'active' : ''}`}
            onClick={() => setPanelMode('db')}
          >
            <Database size={12} style={{ marginRight: 5, verticalAlign: 'middle' }} />
            DB &amp; Index Admin
          </button>
        </div>

        {/* Paste MAN Loader */}
        <form
          className="cur-man-loader"
          onSubmit={e => {
            e.preventDefault();
            handleLoadByMan(manInput);
          }}
        >
          <div className="cur-man-input-wrap">
            <KeyRound size={13} style={{ color: '#38bdf8', flexShrink: 0 }} />
            <input
              type="text"
              className="cur-man-input"
              placeholder="Paste MAN code (e.g. MAN-A-9F3C81A4)..."
              value={manInput}
              onChange={e => setManInput(e.target.value)}
            />
          </div>
          <button type="submit" className="cur-btn cur-btn-primary cur-btn-sm">
            Load MAN
          </button>
        </form>

        <div className="cur-topbar-stats">
          <span className="cur-stat-chip">{stats.artists} Artists</span>
          <span className="cur-stat-chip">{stats.albums} Albums</span>
          <span className="cur-stat-chip">{stats.tracks} Tracks</span>
          <a
            href={getAppUrl()}
            target="_blank"
            rel="noopener noreferrer"
            className="cur-btn cur-btn-sm"
          >
            <span>Open Yama</span>
            <ExternalLink size={12} />
          </a>
        </div>
      </header>

      {/* Main Workspace */}
      {panelMode === 'db' ? (
        <DbAdminView
          apiBase=""
          onToast={(_type, text) => notify(text)}
          onStatsRefresh={() => refreshSidebarAndStats()}
          onOpenOverride={async params => {
            setPanelMode('studio');
            if (params.manCode) {
              setManInput(params.manCode);
              await handleLoadByMan(params.manCode);
            } else {
              await loadEntityForEditing({
                entityType: params.type,
                entityKey: params.entityKey,
                displayName: params.title,
                artistName: params.artist,
                albumName: params.album,
              });
            }
          }}
        />
      ) : (
      <div className="cur-workspace">
        {/* Left Sidebar */}
        <aside className="cur-sidebar">
          <div className="cur-sidebar-tabs">
            <button
              type="button"
              className={`cur-sidebar-tab ${sidebarTab === 'overrides' ? 'is-active' : ''}`}
              onClick={() => setSidebarTab('overrides')}
            >
              Overrides ({stats.total})
            </button>
            <button
              type="button"
              className={`cur-sidebar-tab ${sidebarTab === 'catalog' ? 'is-active' : ''}`}
              onClick={() => setSidebarTab('catalog')}
            >
              Browse &amp; Pull
            </button>
          </div>

          <div className="cur-sidebar-controls">
            <input
              type="search"
              className="cur-search-input"
              placeholder={
                sidebarTab === 'overrides'
                  ? 'Filter overrides or MAN...'
                  : 'Search library, Deezer, or paste MAN...'
              }
              value={sidebarSearch}
              onChange={e => setSidebarSearch(e.target.value)}
            />

            <div className="cur-type-pills">
              {(['all', 'artist', 'album', 'track'] as const).map(t => (
                <button
                  key={t}
                  type="button"
                  className={`cur-type-pill ${typeFilter === t ? 'is-active' : ''}`}
                  onClick={() => setTypeFilter(t)}
                >
                  {t === 'all' ? 'All' : t === 'artist' ? 'Artists' : t === 'album' ? 'Albums' : 'Tracks'}
                </button>
              ))}
            </div>

            {sidebarTab === 'catalog' && (
              <form
                onSubmit={e => {
                  e.preventDefault();
                  if (!manualName.trim()) return;
                  loadEntityForEditing({
                    entityType: manualType,
                    displayName: manualName.trim(),
                    artistName: manualType === 'artist' ? manualName.trim() : manualArtist.trim(),
                    albumName: manualType === 'album' ? manualName.trim() : '',
                  });
                }}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 5,
                  paddingTop: 6,
                  borderTop: '1px solid rgba(255,255,255,0.06)',
                }}
              >
                <div style={{ display: 'flex', gap: 4 }}>
                  <select
                    className="cur-search-input"
                    style={{ width: 92, height: 28, fontSize: 11 }}
                    value={manualType}
                    onChange={e => setManualType(e.target.value as CuratorEntityType)}
                  >
                    <option value="artist">Artist</option>
                    <option value="album">Album</option>
                    <option value="track">Track</option>
                  </select>
                  <input
                    type="text"
                    className="cur-search-input"
                    style={{ height: 28, fontSize: 11 }}
                    placeholder={manualType === 'artist' ? 'Artist name...' : 'Title...'}
                    value={manualName}
                    onChange={e => setManualName(e.target.value)}
                  />
                </div>
                {manualType !== 'artist' && (
                  <input
                    type="text"
                    className="cur-search-input"
                    style={{ height: 28, fontSize: 11 }}
                    placeholder="Artist name (for album/track key)..."
                    value={manualArtist}
                    onChange={e => setManualArtist(e.target.value)}
                  />
                )}
                <button type="submit" className="cur-btn cur-btn-sm cur-btn-primary">
                  <Plus size={12} />
                  <span>Open / Create Override</span>
                </button>
              </form>
            )}
          </div>

          <div className="cur-sidebar-list">
            {loadingList ? (
              <div style={{ padding: 16, fontSize: 12, color: 'var(--muted)', textAlign: 'center' }}>
                Loading...
              </div>
            ) : sidebarTab === 'overrides' ? (
              overridesList.length === 0 ? (
                <div style={{ padding: 20, fontSize: 12, color: 'var(--muted)', textAlign: 'center' }}>
                  No overrides yet. Switch to <b>Browse &amp; Pull</b> or paste a <b>MAN</b> code above.
                </div>
              ) : (
                overridesList.map(rec => {
                  const thumb = rec.overrides?.picture || rec.overrides?.cover_url || '';
                  const isSel =
                    selected?.entityType === rec.entity_type && selected?.entityKey === rec.entity_key;
                  return (
                    <button
                      key={`${rec.entity_type}:${rec.entity_key}`}
                      type="button"
                      className={`cur-list-item ${isSel ? 'is-selected' : ''}`}
                      onClick={() =>
                        loadEntityForEditing({
                          entityType: rec.entity_type,
                          entityKey: rec.entity_key,
                          displayName: rec.display_name,
                          artistName: rec.artist_name,
                          albumName: rec.album_name,
                        })
                      }
                    >
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={rec.display_name}
                          className={`cur-thumb ${rec.entity_type === 'artist' ? 'is-round' : ''}`}
                        />
                      ) : (
                        <div className={`cur-thumb ${rec.entity_type === 'artist' ? 'is-round' : ''}`}>
                          {rec.entity_type === 'artist' ? (
                            <User size={14} />
                          ) : rec.entity_type === 'album' ? (
                            <Disc3 size={14} />
                          ) : (
                            <Music size={14} />
                          )}
                        </div>
                      )}
                      <div className="cur-item-meta">
                        <div className="cur-item-title">{rec.display_name}</div>
                        <div className="cur-item-sub">
                          {rec.artist_name && rec.entity_type !== 'artist'
                            ? `${rec.artist_name} · `
                            : ''}
                          {Object.keys(rec.overrides || {}).length} field(s)
                        </div>
                      </div>
                      <div className="cur-item-badges">
                        <span className="cur-badge is-override">{rec.entity_type}</span>
                        <span className="cur-badge is-man">{rec.man_code}</span>
                      </div>
                    </button>
                  );
                })
              )
            ) : catalogResults.length === 0 ? (
              <div style={{ padding: 20, fontSize: 12, color: 'var(--muted)', textAlign: 'center' }}>
                Search library items or online catalog above.
              </div>
            ) : (
              catalogResults.map(cand => {
                const isSel =
                  selected?.entityType === cand.entityType && selected?.entityKey === cand.entityKey;
                return (
                  <button
                    key={`${cand.entityType}:${cand.entityKey}`}
                    type="button"
                    className={`cur-list-item ${isSel ? 'is-selected' : ''}`}
                    onClick={() =>
                      loadEntityForEditing({
                        entityType: cand.entityType,
                        entityKey: cand.entityKey,
                        displayName: cand.displayName,
                        artistName: cand.artistName,
                        albumName: cand.albumName,
                        deezerId: cand.deezerId,
                      })
                    }
                  >
                    {cand.coverUrl ? (
                      <img
                        src={cand.coverUrl}
                        alt={cand.displayName}
                        className={`cur-thumb ${cand.entityType === 'artist' ? 'is-round' : ''}`}
                      />
                    ) : (
                      <div className={`cur-thumb ${cand.entityType === 'artist' ? 'is-round' : ''}`}>
                        {cand.entityType === 'artist' ? (
                          <User size={14} />
                        ) : cand.entityType === 'album' ? (
                          <Disc3 size={14} />
                        ) : (
                          <Music size={14} />
                        )}
                      </div>
                    )}
                    <div className="cur-item-meta">
                      <div className="cur-item-title">{cand.displayName}</div>
                      <div className="cur-item-sub">
                        {[cand.artistName && cand.entityType !== 'artist' ? cand.artistName : '', cand.source]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                    <div className="cur-item-badges">
                      <span className={`cur-badge ${cand.hasOverride ? 'is-override' : ''}`}>
                        {cand.hasOverride ? 'edited' : cand.entityType}
                      </span>
                      <span className="cur-badge is-man">{cand.manCode}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Center Editor */}
        <main className="cur-editor-pane">
          {loadingEntity ? (
            <div className="cur-empty-hero">
              <RefreshCw size={24} className="spin" style={{ color: '#38bdf8', marginBottom: 10 }} />
              <div>Loading live online baseline &amp; curator overrides...</div>
            </div>
          ) : !selected ? (
            <div className="cur-empty-hero">
              <Sparkles size={28} style={{ color: '#38bdf8', marginBottom: 10 }} />
              <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>Curator Override Studio</h2>
              <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--muted)', lineHeight: 1.6 }}>
                Select an override on the left, browse your library or online catalog, or right-click any
                Artist, Album, or Track in Yama → <b>Advanced Tools → Copy MAN</b> and paste its MAN code above.
              </p>
              <div style={{ display: 'flex', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="cur-badge is-man">MAN-A-•••••••• (Artist)</span>
                <span className="cur-badge is-man">MAN-L-•••••••• (Album)</span>
                <span className="cur-badge is-man">MAN-T-•••••••• (Track)</span>
              </div>
            </div>
          ) : (
            <>
              {/* Entity Header */}
              <div className="cur-editor-header">
                <div className="cur-editor-hero-left">
                  {activeHeroImage ? (
                    <img
                      src={activeHeroImage}
                      alt={selected.displayName}
                      className={`cur-hero-artwork ${selected.entityType === 'artist' ? 'is-round' : ''}`}
                    />
                  ) : (
                    <div
                      className={`cur-hero-artwork ${selected.entityType === 'artist' ? 'is-round' : ''}`}
                    >
                      {selected.entityType === 'artist' ? (
                        <User size={24} />
                      ) : selected.entityType === 'album' ? (
                        <Disc3 size={24} />
                      ) : (
                        <Music size={24} />
                      )}
                    </div>
                  )}

                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap', marginBottom: 4 }}>
                      <span className="cur-badge is-override">{selected.entityType}</span>
                      <button
                        type="button"
                        className="cur-man-copy-btn"
                        onClick={() => {
                          navigator.clipboard.writeText(selected.manCode);
                          setCopiedMan(true);
                          notify(`Copied ${selected.manCode}`);
                          window.setTimeout(() => setCopiedMan(false), 1200);
                        }}
                        title="Copy MAN code"
                      >
                        {copiedMan ? <Check size={11} /> : <Copy size={11} />}
                        <span>{selected.manCode}</span>
                      </button>
                      <span className="cur-badge">
                        {Object.keys(draftOverrides).length} override field(s)
                      </span>
                    </div>
                    <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
                      {getFieldValue(selected.entityType === 'artist' ? 'name' : 'title', selected.displayName)}
                    </h2>
                    <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                      Key: <code>{selected.entityKey}</code>
                      {selected.baseline ? ' · Live online baseline loaded' : ' · Custom / local entry'}
                    </div>
                  </div>
                </div>

                <div className="cur-editor-actions">
                  <button
                    type="button"
                    className="cur-btn cur-btn-danger"
                    onClick={handleResetAll}
                    disabled={saving || (!selected.override && Object.keys(draftOverrides).length === 0)}
                    title="Clear all curator overrides and revert to pulled online data"
                  >
                    <RotateCcw size={13} />
                    <span>Reset All to Online</span>
                  </button>
                  <button
                    type="button"
                    className="cur-btn cur-btn-primary"
                    onClick={handleSave}
                    disabled={saving || !hasUnsavedChanges}
                  >
                    <Save size={13} />
                    <span>{saving ? 'Saving…' : 'Save Overrides'}</span>
                  </button>
                </div>
              </div>

              {/* Entity-specific Fields */}
              {selected.entityType === 'artist' && (
                <>
                  <div className="cur-section-card">
                    <h3 className="cur-section-title">Identity &amp; Images</h3>
                    <div className="cur-fields-grid">
                      {renderTextField('name', 'Artist Display Name')}
                      {renderTextField('realName', 'Real Name')}
                      {renderTextField('artistType', 'Artist Type', { placeholder: 'Group, Person, Duo...' })}
                      {renderTextField('disambiguation', 'Disambiguation', { placeholder: 'e.g. UK post-punk band' })}
                      {renderTextField('origin', 'Origin / City')}
                      {renderTextField('country', 'Country Code / Region')}
                      {renderTextField('yearsActive', 'Years Active', { placeholder: 'e.g. 1979 – 1983' })}
                      {renderTextField('formed', 'Formed Date')}
                      {renderTextField('disbanded', 'Disbanded / Ended')}
                      {renderImageField('picture', 'Artist Avatar Image URL')}
                      {renderImageField('backdropUrl', 'Hero Backdrop Image URL', 'picture')}
                    </div>
                  </div>

                  <div className="cur-section-card">
                    <h3 className="cur-section-title">Biography &amp; Taxonomy</h3>
                    <div className="cur-fields-grid">
                      {renderTextField('description', 'Short Description', { wide: true })}
                      {renderTextField('bio', 'Artist Biography', { multiline: true, wide: true })}
                      {renderTagField('genres', 'Primary Genres', 'Post-Punk, Electronic, Ambient')}
                      {renderTagField('styles', 'Style Descriptors / Tags', 'Atmospheric, Dream Pop')}
                      {renderTagField('labels', 'Record Labels', 'Fiction Records, 4AD')}
                      {renderTagField('aliases', 'Also Known As / Aliases', 'Alternate names')}
                      {renderTagField('instruments', 'Instruments', 'Synthesizer, Guitar')}
                      {renderTagField('influences', 'Influenced By', 'Joy Division, Brian Eno')}
                      {renderTagField('relatedArtists', 'Related Acts', 'Side projects / collaborations')}
                    </div>
                  </div>

                  <div className="cur-section-card">
                    <div className="cur-field-head" style={{ marginBottom: 10 }}>
                      <h3 className="cur-section-title" style={{ margin: 0 }}>
                        Band Members Override
                      </h3>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {isFieldOverridden('members') && (
                          <button
                            type="button"
                            className="cur-field-reset-btn"
                            onClick={() => handleResetField('members')}
                          >
                            <RotateCcw size={10} />
                            <span>Reset Members</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="cur-btn cur-btn-sm"
                          onClick={() => {
                            const seed =
                              membersValue.length > 0
                                ? membersValue
                                : Array.isArray(selected.baseline?.members)
                                  ? selected.baseline!.members
                                  : [];
                            setDraftField('members', [...seed, { name: '', role: '', years: '', active: true }]);
                          }}
                        >
                          <Plus size={12} />
                          <span>Add Member</span>
                        </button>
                      </div>
                    </div>

                    {membersValue.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                        Using live online members ({Array.isArray(selected.baseline?.members) ? selected.baseline!.members.length : 0} pulled). Click <b>Add Member</b> to override.
                      </div>
                    ) : (
                      membersValue.map((m, idx) => (
                        <div key={`mem-${idx}`} className="cur-member-row">
                          <input
                            type="text"
                            className="cur-input"
                            placeholder="Member name"
                            value={m.name}
                            onChange={e => {
                              const next = [...membersValue];
                              next[idx] = { ...m, name: e.target.value };
                              setDraftField('members', next);
                            }}
                          />
                          <input
                            type="text"
                            className="cur-input"
                            placeholder="Role (vocals, synth...)"
                            value={m.role || ''}
                            onChange={e => {
                              const next = [...membersValue];
                              next[idx] = { ...m, role: e.target.value };
                              setDraftField('members', next);
                            }}
                          />
                          <input
                            type="text"
                            className="cur-input"
                            placeholder="Years"
                            value={m.years || ''}
                            onChange={e => {
                              const next = [...membersValue];
                              next[idx] = { ...m, years: e.target.value };
                              setDraftField('members', next);
                            }}
                          />
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--muted)' }}>
                            <input
                              type="checkbox"
                              checked={m.active !== false}
                              onChange={e => {
                                const next = [...membersValue];
                                next[idx] = { ...m, active: e.target.checked };
                                setDraftField('members', next);
                              }}
                            />
                            Active
                          </label>
                          <button
                            type="button"
                            className="cur-btn cur-btn-sm cur-btn-danger"
                            onClick={() => {
                              const next = membersValue.filter((_, i) => i !== idx);
                              setDraftField('members', next);
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="cur-section-card">
                    <h3 className="cur-section-title">Reference &amp; Streaming Links</h3>
                    <div className="cur-fields-grid">
                      {renderTextField('rymUrl', 'RateYourMusic URL')}
                      {renderTextField('wikipediaUrl', 'Wikipedia URL')}
                      {renderTextField('musicbrainzUrl', 'MusicBrainz URL')}
                      {renderTextField('discogsUrl', 'Discogs URL')}
                      {renderTextField('spotifyUrl', 'Spotify URL')}
                      {renderTextField('bandcampUrl', 'Bandcamp URL')}
                      {renderTextField('soundcloudUrl', 'SoundCloud URL')}
                      {renderTextField('deezerUrl', 'Deezer URL')}
                      {renderTextField('officialUrl', 'Official Site URL')}
                    </div>
                  </div>
                </>
              )}

              {selected.entityType === 'album' && (
                <div className="cur-section-card">
                  <h3 className="cur-section-title">Album Overrides (Applies Globally)</h3>
                  <div className="cur-fields-grid">
                    {renderTextField('title', 'Album Title')}
                    {renderTextField('artist', 'Artist Name')}
                    {renderImageField('cover_url', 'Album Cover Image URL')}
                    {renderTextField('year', 'Release Year', { type: 'number' })}
                    {renderTextField('release_date', 'Release Date (YYYY-MM-DD)')}
                    {renderTextField('record_type', 'Release Type', { placeholder: 'Album, EP, Single, Compilation' })}
                    {renderTextField('format', 'Format', { placeholder: 'Vinyl LP, CD, Digital' })}
                    {renderTextField('label', 'Record Label')}
                    {renderTextField('catalog_no', 'Catalog Number')}
                    {renderTextField('barcode', 'Barcode / UPC')}
                    {renderTagField('genres', 'Genres', 'Electronic, Techno')}
                    {renderTextField('notes', 'Curator Album Notes', { multiline: true, wide: true })}
                  </div>
                </div>
              )}

              {selected.entityType === 'track' && (
                <div className="cur-section-card">
                  <h3 className="cur-section-title">Track Overrides (Applies Globally)</h3>
                  <div className="cur-fields-grid">
                    {renderTextField('title', 'Track Title')}
                    {renderTextField('artist', 'Artist Name')}
                    {renderTextField('album', 'Album Name')}
                    {renderImageField('cover_url', 'Track / Single Artwork URL')}
                    {renderTextField('year', 'Year', { type: 'number' })}
                    {renderTextField('len', 'Duration (seconds)', { type: 'number' })}
                    {renderTextField('bpm', 'BPM', { type: 'number' })}
                    {renderTextField('key', 'Musical Key', { placeholder: 'e.g. Am, F#' })}
                    {renderTextField('format', 'Format')}
                    {renderTextField('isrc', 'ISRC')}
                    {renderTextField('mbid', 'MBID')}
                    {renderTextField('catalog_no', 'Catalog Number')}
                    {renderTextField('barcode', 'Barcode')}
                  </div>
                </div>
              )}

              {/* Curator Governance & Note */}
              <div className="cur-section-card">
                <h3 className="cur-section-title">Priority Precedence &amp; Curator Note</h3>
                <p style={{ margin: '0 0 10px', fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.5 }}>
                  Standard overrides apply when users first pull from search; user edits afterwards take precedence. Enable{' '}
                  <b>Priority (⚡)</b> on images/fields or toggle <b>Priority All Fields</b> below to force overrides platform-wide across unedited items &amp; artwork.
                </p>
                <div className="cur-fields-grid">
                  <div className="cur-field is-wide">
                    <input
                      type="text"
                      className="cur-input"
                      placeholder="Reason or source for this override (e.g., Fixed UK band bio vs Beach Boys album)..."
                      value={curatorNote}
                      onChange={e => setCuratorNote(e.target.value)}
                    />
                  </div>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#d4d4d8' }}>
                    <input
                      type="checkbox"
                      checked={isLocked}
                      onChange={e => setIsLocked(e.target.checked)}
                    />
                    <ShieldCheck size={14} style={{ color: '#38bdf8' }} />
                    <span>Priority All Fields (forces all curated values globally across platform)</span>
                  </label>
                </div>
              </div>
            </>
          )}
        </main>

        {/* Right History & Revert Rail */}
        <aside className="cur-history-pane">
          <div className="cur-history-header">
            <History size={14} style={{ color: '#38bdf8' }} />
            <span>{selected ? 'Entity Revisions & Revert' : 'Recent Global Revisions'}</span>
          </div>
          <div className="cur-history-list">
            {visibleHistory.length === 0 ? (
              <div style={{ padding: 16, fontSize: 12, color: 'var(--muted)' }}>
                No revision history recorded yet.
              </div>
            ) : (
              visibleHistory.map(h => (
                <div key={h.id} className="cur-history-card">
                  <div className="cur-history-top">
                    <span className="cur-badge is-override">{h.action.replace('_', ' ')}</span>
                    <span style={{ color: 'var(--dim)', fontSize: 10.5 }}>{h.created_at}</span>
                  </div>
                  <div style={{ fontSize: 12, fontWeight: 600 }}>
                    {h.display_name || h.entity_key}
                    <span style={{ color: 'var(--dim)', fontWeight: 400 }}> ({h.entity_type})</span>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                    {Object.keys(h.new_overrides || {}).length} overridden field(s)
                    {h.curator_note ? ` · "${h.curator_note}"` : ''}
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
                    <button
                      type="button"
                      className="cur-btn cur-btn-sm"
                      disabled={saving}
                      onClick={async () => {
                        if (!selected) {
                          await loadEntityForEditing({
                            entityType: h.entity_type,
                            entityKey: h.entity_key,
                            displayName: h.display_name,
                          });
                        }
                        await handleRevertHistory(h.id);
                      }}
                    >
                      <RotateCcw size={11} />
                      <span>Revert to Snapshot</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>
      )}

      {toastMsg && <div className="cur-toast-banner">{toastMsg}</div>}
    </div>
  );
};
