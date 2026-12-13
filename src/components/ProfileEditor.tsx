/**
 * Editing your profile in place: the overview tab becomes the editor (no window). These are its parts:
 * the name and picture fields, the "your own picks" editor for the top lists, the list of folders you can
 * keep off your profile, and the bar that saves it all at once.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, RotateCcw, Search, Trash2, Upload, X } from 'lucide-react';
import type { LibraryNode, LocalProfileData } from '../types';
import { isSystemNode } from '../types';
import { checkUsernameAvailable, isLibraryOnServer, uploadUserMedia } from '../api';
import { normalizeUsername, usernameProblem } from '../services/usernames';
import { moveItem } from '../services/profileLayout';
import { CoverArt } from './CoverArt';
import { PROFILE_ACCENT_PRESETS } from './LocalProfileHeader';

// ---------------------------------------------------------------- avatar

async function resizeAvatarFile(file: File, maxSize = 512): Promise<{ file: File; dataUrl: string }> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const sx = Math.floor((bitmap.width - side) / 2);
  const sy = Math.floor((bitmap.height - side) / 2);
  const target = Math.min(maxSize, side);
  const canvas = document.createElement('canvas');
  canvas.width = target;
  canvas.height = target;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, target, target);
  bitmap.close();
  const encode = (type: string) => new Promise<Blob | null>(resolve => canvas.toBlob(b => resolve(b), type, 0.85));
  let blob = await encode('image/webp');
  let ext = 'webp';
  if (!blob || blob.type !== 'image/webp') {
    blob = await encode('image/jpeg');
    ext = 'jpg';
  }
  if (!blob) throw new Error('Could not read that image');
  return { file: new File([blob], `avatar.${ext}`, { type: blob.type }), dataUrl: canvas.toDataURL(blob.type, 0.85) };
}

/** Whether a new username is free, checked as it is typed. '' when it is fine (or unchanged). */
export function useUsernameProblem(handle: string, savedHandle: string, isAccount: boolean): string {
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (!isAccount) return setProblem('');
    const wanted = normalizeUsername(handle);
    if (wanted === normalizeUsername(savedHandle)) return setProblem('');
    const local = usernameProblem(wanted);
    if (local) return setProblem(local);
    let live = true;
    const timer = window.setTimeout(() => {
      checkUsernameAvailable(wanted)
        .then(res => live && setProblem(res.problem))
        .catch(() => live && setProblem(''));
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [handle, savedHandle, isAccount]);
  return problem;
}

// ---------------------------------------------------------------- name, picture, colour

export const IdentityEditor: React.FC<{
  draft: LocalProfileData;
  onChange: (patch: Partial<LocalProfileData>) => void;
  usernameProblem: string;
  fallbackAvatar?: string;
}> = ({ draft, onChange, usernameProblem: problem, fallbackAvatar }) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const accent = draft.accentColor || '#38bdf8';

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.files?.[0];
    e.target.value = '';
    if (!raw) return;
    setUploadError('');
    setUploading(true);
    try {
      const { file, dataUrl } = await resizeAvatarFile(raw);
      if (await isLibraryOnServer()) onChange({ avatarUrl: (await uploadUserMedia(file, 'avatar')).url });
      else onChange({ avatarUrl: dataUrl });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'That picture did not upload');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="pe-identity">
      <div className="pe-avatar-row">
        <button type="button" className="pe-avatar" onClick={() => fileRef.current?.click()} disabled={uploading} title="Change picture" aria-label="Change picture">
          <CoverArt
            src={draft.avatarUrl.trim() || fallbackAvatar || null}
            alt=""
            size={64}
            type="artist"
            seed={draft.handle || draft.displayName || 'you'}
            rounded="full"
            style={{ boxShadow: `0 0 0 2px ${accent}88` }}
          />
          <span className="pe-avatar-over">
            <Upload size={14} aria-hidden="true" />
            {uploading ? '…' : 'Change'}
          </span>
        </button>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={onFile} />
        <div className="pe-avatar-side">
          {draft.avatarUrl && (
            <button type="button" className="pe-link" onClick={() => onChange({ avatarUrl: '' })}>
              <Trash2 size={11} aria-hidden="true" /> Remove picture
            </button>
          )}
          <div className="pe-swatches" role="radiogroup" aria-label="Accent colour">
            {PROFILE_ACCENT_PRESETS.map(p => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={accent === p.id}
                className={`pe-swatch${accent === p.id ? ' is-on' : ''}`}
                style={{ background: p.id }}
                title={p.label}
                aria-label={p.label}
                onClick={() => onChange({ accentColor: p.id })}
              />
            ))}
          </div>
        </div>
      </div>
      {uploadError && <p className="pe-error">{uploadError}</p>}
      <label className="pe-field">
        <span>Display name</span>
        <input type="text" value={draft.displayName} maxLength={60} onChange={e => onChange({ displayName: e.target.value })} placeholder="Your name" />
      </label>
      <label className="pe-field">
        <span>Username</span>
        <span className="pe-prefixed">
          <b aria-hidden="true">@</b>
          <input
            type="text"
            value={draft.handle}
            maxLength={21}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={Boolean(problem)}
            onChange={e => onChange({ handle: e.target.value.replace(/^@+/, '') })}
          />
        </span>
        <small className={problem ? 'pe-error' : 'pe-hint'}>{problem || `${window.location.host}/${normalizeUsername(draft.handle) || '…'}`}</small>
      </label>
    </div>
  );
};

// ---------------------------------------------------------------- your own picks for a top list

export interface PickOption {
  key: string;
  title: string;
  sub?: string;
  cover?: string | null;
  type: 'artist' | 'album' | 'track' | 'folder';
}

/** Your chosen items in order (move, remove) and a search to add more from what you have. */
export const PickEditor: React.FC<{
  label: string;
  options: PickOption[];
  chosen: string[];
  limit: number;
  onChange: (keys: string[]) => void;
}> = ({ label, options, chosen, limit, onChange }) => {
  const [q, setQ] = useState('');
  const byKey = useMemo(() => new Map(options.map(o => [o.key, o])), [options]);
  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const taken = new Set(chosen);
    return options.filter(o => !taken.has(o.key) && (!needle || `${o.title} ${o.sub || ''}`.toLowerCase().includes(needle))).slice(0, 8);
  }, [q, options, chosen]);
  const full = chosen.length >= limit;
  return (
    <div className="pe-picks">
      <ol className="pe-chosen" aria-label={`Your ${label}`}>
        {chosen.map((key, i) => {
          const o = byKey.get(key);
          return (
            <li key={key} className="pe-chosen-row">
              <span className="pf-rank">{i + 1}</span>
              <CoverArt src={o?.cover || null} alt="" size={26} type={o?.type || 'album'} seed={o?.title || key} rounded={o?.type === 'artist' ? 'full' : 4} />
              <span className="po-row-text">
                <span className="po-row-title">{o?.title || 'No longer in your library'}</span>
                {o?.sub && <span className="po-row-sub">{o.sub}</span>}
              </span>
              <span className="pe-row-tools">
                <button type="button" className="pe-icon" disabled={i === 0} onClick={() => onChange(moveItem(chosen, i, -1))} aria-label="Move up">
                  <ArrowUp size={12} />
                </button>
                <button type="button" className="pe-icon" disabled={i === chosen.length - 1} onClick={() => onChange(moveItem(chosen, i, 1))} aria-label="Move down">
                  <ArrowDown size={12} />
                </button>
                <button type="button" className="pe-icon" onClick={() => onChange(chosen.filter(k => k !== key))} aria-label="Remove">
                  <X size={12} />
                </button>
              </span>
            </li>
          );
        })}
      </ol>
      {full ? (
        <p className="pe-hint">That’s {limit}. Remove one to add another.</p>
      ) : (
        <div className="pe-add">
          <label className="pe-search">
            <Search size={12} aria-hidden="true" />
            <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={`Add to ${label.toLowerCase()}…`} aria-label={`Search to add to ${label}`} />
          </label>
          {matches.length > 0 ? (
            <ul className="pe-suggest">
              {matches.map(o => (
                <li key={o.key}>
                  <button type="button" className="pe-suggest-row" onClick={() => onChange([...chosen, o.key].slice(0, limit))}>
                    <CoverArt src={o.cover || null} alt="" size={22} type={o.type} seed={o.title} rounded={o.type === 'artist' ? 'full' : 3} />
                    <span className="po-row-text">
                      <span className="po-row-title">{o.title}</span>
                      {o.sub && <span className="po-row-sub">{o.sub}</span>}
                    </span>
                    <Plus size={12} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            q.trim() && <p className="pe-hint">Nothing in your library matches.</p>
          )}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------- folders kept off your profile

interface VisRow {
  node: LibraryNode;
  depth: number;
}

/** Folders and playlists at any depth, and whatever sits at the top of your library. */
function visibilityRows(nodes: LibraryNode[], depth = 0, out: VisRow[] = []): VisRow[] {
  for (const n of nodes) {
    if (isSystemNode(n.id)) continue;
    const container = n.type === 'Folder' || n.type === 'Playlist';
    if (depth === 0 || container) out.push({ node: n, depth });
    if (n.children?.length && (depth === 0 || container)) visibilityRows(n.children, depth + 1, out);
  }
  return out;
}

export const LibraryVisibilityEditor: React.FC<{
  library: LibraryNode[];
  hidden: string[];
  onChange: (ids: string[]) => void;
}> = ({ library, hidden, onChange }) => {
  const rows = useMemo(() => visibilityRows(library), [library]);
  const hiddenSet = new Set(hidden);
  // A folder inside a hidden one is hidden with it
  const isCovered = (row: VisRow, i: number): boolean => {
    for (let j = i - 1, d = row.depth; j >= 0 && d > 0; j--) {
      const up = rows[j];
      if (up && up.depth < d) {
        if (hiddenSet.has(up.node.id)) return true;
        d = up.depth;
      }
    }
    return false;
  };
  if (rows.length === 0) return <p className="po-empty">Your library is empty.</p>;
  return (
    <ul className="pe-vis" aria-label="Folders on your profile">
      {rows.map((row, i) => {
        const own = hiddenSet.has(row.node.id);
        const covered = !own && isCovered(row, i);
        const off = own || covered;
        return (
          <li key={row.node.id} className={`pe-vis-row${off ? ' is-off' : ''}`} style={{ paddingLeft: 6 + row.depth * 16 }}>
            <CoverArt src={row.node.cover_url || null} alt="" size={20} type={row.node.type === 'Folder' ? 'folder' : row.node.type.toLowerCase()} seed={row.node.name} rounded={3} />
            <span className="pe-vis-name">{row.node.name}</span>
            {covered ? (
              <span className="pe-hint">Hidden with its folder</span>
            ) : (
              <button
                type="button"
                className={`pe-vis-toggle${own ? ' is-off' : ''}`}
                aria-pressed={!own}
                onClick={() => onChange(own ? hidden.filter(id => id !== row.node.id) : [...hidden, row.node.id])}
                title={own ? 'Hidden from your profile. Show it' : 'On your profile. Hide it'}
              >
                {own ? <EyeOff size={12} aria-hidden="true" /> : <Eye size={12} aria-hidden="true" />}
                {own ? 'Hidden' : 'Shown'}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
};

// ---------------------------------------------------------------- save bar

export const SaveBar: React.FC<{
  dirty: boolean;
  saving: boolean;
  error: string;
  blocked?: string;
  onReset: () => void;
  onSave: () => void;
  onDone: () => void;
}> = ({ dirty, saving, error, blocked, onReset, onSave, onDone }) => (
  <div className={`pe-savebar${dirty ? ' is-dirty' : ''}`} role="region" aria-label="Profile editor">
    <span className="pe-savebar-text" role={error ? 'alert' : undefined}>
      {error || blocked || (dirty ? 'You have unsaved changes.' : 'Editing your profile. Changes show here as you make them.')}
    </span>
    {dirty ? (
      <>
        <button type="button" className="pe-btn" onClick={onReset} disabled={saving}>
          <RotateCcw size={12} aria-hidden="true" /> Reset
        </button>
        <button type="button" className="pe-btn is-primary" onClick={onSave} disabled={saving || Boolean(blocked)}>
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </>
    ) : (
      <button type="button" className="pe-btn is-primary" onClick={onDone}>
        Done
      </button>
    )}
  </div>
);
