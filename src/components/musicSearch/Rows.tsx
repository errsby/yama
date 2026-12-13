/**
 * Result rows for the Music Search sidebar: tracks, albums (with versions and a tracklist) and artists.
 * Boxless rows on the sheet, a soft fill on hover and on the keyboard row. Drag payloads are the ones the
 * library drop targets read (text/fmsort-search-track, -album, -artist), unchanged.
 */
import React from 'react';
import { Check, ChevronDown, Layers, Loader2, Pause, Play, Plus, Undo2 } from 'lucide-react';
import type { GroupedAlbum, ReleaseVersion, UnifiedArtistSummary, UnifiedTrackSummary } from '../../types';
import { CoverArt } from '../CoverArt';
import { fmtDuration } from '../../utils';
import { formatTag, formatVersionLabel } from './logic';

export type AddState = 'idle' | 'busy' | 'done';

/** The round add button at the end of a row: + / spinner / ✓. */
export const AddButton: React.FC<{ state: AddState; label: string; onAdd: () => void; text?: string; disabled?: boolean }> = ({ state, label, onAdd, text, disabled }) => (
  <button
    type="button"
    className={`ms-add${state === 'done' ? ' is-done' : ''}${text ? ' has-text' : ''}`}
    disabled={disabled || state !== 'idle'}
    onClick={e => {
      e.stopPropagation();
      onAdd();
    }}
    title={label}
    aria-label={label}
  >
    {state === 'busy' ? <Loader2 size={13} className="spin" /> : state === 'done' ? <Check size={13} /> : <Plus size={13} />}
    {text && <span>{state === 'done' ? 'Added' : state === 'busy' ? 'Adding' : text}</span>}
  </button>
);

const setDrag = (e: React.DragEvent, type: string, payload: unknown, text: string) => {
  e.dataTransfer.setData(type, JSON.stringify(payload));
  e.dataTransfer.setData('text/plain', text);
  e.dataTransfer.effectAllowed = 'copy';
};

interface TrackRowProps {
  track: UnifiedTrackSummary;
  selected: boolean;
  playing: boolean;
  canPreview: boolean;
  addState: AddState;
  destName: string;
  onSelect: () => void;
  onPreview: () => void;
  onAdd: () => void;
  onSearchArtist: (name: string) => void;
}

export const TrackRow: React.FC<TrackRowProps> = ({ track, selected, playing, canPreview, addState, destName, onSelect, onPreview, onAdd, onSearchArtist }) => (
  <div
    className={`ms-row${selected ? ' is-sel' : ''}${playing ? ' is-playing' : ''}`}
    data-ms-selected={selected || undefined}
    draggable
    onDragStart={e =>
      setDrag(
        e,
        'text/fmsort-search-track',
        { trackId: track.id, title: track.title, artist: track.artist, album: track.album, duration: track.duration, coverUrl: track.cover, isrc: track.isrc },
        `${track.artist} - ${track.title}`
      )
    }
    onClick={onSelect}
    onDoubleClick={onAdd}
  >
    <button
      type="button"
      className={`ms-art${canPreview ? ' can-play' : ''}`}
      onClick={e => {
        e.stopPropagation();
        if (canPreview) onPreview();
      }}
      tabIndex={-1}
      title={canPreview ? (playing ? 'Pause preview' : 'Play 30s preview') : undefined}
      aria-label={canPreview ? (playing ? 'Pause preview' : 'Play preview') : undefined}
    >
      <CoverArt src={track.cover} alt="" size={40} type="album" seed={track.title || track.artist} rounded={6} heal={track.artist && track.album ? { kind: 'album', artist: track.artist, album: track.album } : null} />
      {canPreview && <span className="ms-art-play">{playing ? <Pause size={14} fill="currentColor" /> : <Play size={13} fill="currentColor" />}</span>}
    </button>
    <div className="ms-row-text">
      <div className="ms-row-title">
        <span className="ms-ellipsis" title={track.title}>
          {track.title}
        </span>
      </div>
      <div className="ms-row-sub">
        <button
          type="button"
          className="ms-link"
          tabIndex={-1}
          onClick={e => {
            e.stopPropagation();
            onSearchArtist(track.artist);
          }}
          title={`Search for ${track.artist}`}
        >
          {track.artist}
        </button>
        <span className="ms-dot">·</span>
        <span className="ms-ellipsis" title={track.album || 'Single'}>
          {track.album || 'Single'}
        </span>
      </div>
    </div>
    {track.duration > 0 && <span className="ms-meta">{fmtDuration(track.duration)}</span>}
    <AddButton state={addState} label={`Add “${track.title}” to ${destName}`} onAdd={onAdd} />
  </div>
);

interface AlbumRowProps {
  album: GroupedAlbum;
  versions: ReleaseVersion[];
  versionIndex: number;
  selected: boolean;
  expanded: boolean;
  importState: AddState;
  busy: boolean;
  destName: string;
  onSelect: () => void;
  onVersion: (idx: number) => void;
  onToggleTracks: () => void;
  onImport: () => void;
  children?: React.ReactNode;
}

export const AlbumRow: React.FC<AlbumRowProps> = ({ album, versions, versionIndex, selected, expanded, importState, busy, destName, onSelect, onVersion, onToggleTracks, onImport, children }) => {
  const v = versions[versionIndex] || versions[0]!;
  const year = v.year && v.year > 0 ? v.year : album.originalYear > 0 ? album.originalYear : 0;
  const label = v.label && v.label !== '—' ? v.label : '';
  const cat = v.catalog_no && v.catalog_no !== '—' ? v.catalog_no : '';
  return (
    <div className={`ms-album${expanded ? ' is-open' : ''}`}>
      <div
        className={`ms-row is-album${selected ? ' is-sel' : ''}`}
        data-ms-selected={selected || undefined}
        draggable
        onDragStart={e =>
          setDrag(
            e,
            'text/fmsort-search-album',
            {
              source: v.source,
              id: v.id,
              title: v.title || album.title,
              artist: v.artist || album.artist,
              year: v.year,
              format: v.format || album.primaryFormat,
              catalog_no: v.catalog_no,
              barcode: v.barcode,
              country: v.country,
              label: v.label,
              thumb: v.thumb || album.thumb,
            },
            `${album.artist} - ${album.title}`
          )
        }
        onClick={onSelect}
      >
        <span className="ms-art">
          <CoverArt src={v.thumb || album.thumb} alt="" size={44} type="album" seed={album.title || album.artist || 'Album'} rounded={6} heal={album.artist ? { kind: 'album', artist: album.artist, album: album.title } : null} />
        </span>
        <div className="ms-row-text">
          <div className="ms-row-title">
            <span className="ms-ellipsis" title={album.title || 'Untitled'}>
              {album.title || 'Untitled'}
            </span>
            <span className="ms-chip">{formatTag(v.format || album.primaryFormat)}</span>
          </div>
          <div className="ms-row-sub">
            <span className="ms-ellipsis">
              <span className="ms-strong">{album.artist || 'Unknown'}</span>
              {year ? ` · ${year}` : ''}
              {label ? ` · ${label}` : ''}
              {cat ? ` · #${cat}` : ''}
            </span>
          </div>
          {versions.length > 1 ? (
            <label className="ms-version" onClick={e => e.stopPropagation()} title="Choose a version">
              <Layers size={11} />
              <select value={versionIndex} onChange={e => onVersion(Number(e.target.value))} aria-label="Version">
                {versions.map((ver, i) => (
                  <option key={`${ver.source}-${ver.id}-${i}`} value={i}>
                    {formatVersionLabel(ver)}
                  </option>
                ))}
              </select>
              <ChevronDown size={11} />
            </label>
          ) : (
            <div className="ms-row-sub is-quiet ms-ellipsis">{formatVersionLabel(v)}</div>
          )}
        </div>
        <button
          type="button"
          className={`ms-ghost${expanded ? ' is-on' : ''}`}
          onClick={e => {
            e.stopPropagation();
            onToggleTracks();
          }}
          title={expanded ? 'Hide tracks (Shift+Enter)' : 'Show tracks (Shift+Enter)'}
          aria-expanded={expanded}
        >
          Tracks
          <ChevronDown size={12} className="ms-caret" />
        </button>
        <AddButton state={importState} label={`Import the whole release into ${destName}`} onAdd={onImport} text="Import" disabled={busy} />
      </div>
      {expanded && <div className="ms-tracklist">{children}</div>}
    </div>
  );
};

interface TracklistProps {
  loading: boolean;
  failed?: boolean;
  onRetry?: () => void;
  tracks: UnifiedTrackSummary[] | undefined;
  playingId: string | number | null;
  canPreview: (t: UnifiedTrackSummary) => boolean;
  addState: (t: UnifiedTrackSummary) => AddState;
  destName: string;
  dragFor: (t: UnifiedTrackSummary) => { payload: unknown; text: string };
  onPreview: (t: UnifiedTrackSummary) => void;
  onAdd: (t: UnifiedTrackSummary) => void;
}

export const Tracklist: React.FC<TracklistProps> = ({ loading, failed, onRetry, tracks, playingId, canPreview, addState, destName, dragFor, onPreview, onAdd }) => {
  if (loading)
    return (
      <div className="ms-tl-note">
        <Loader2 size={12} className="spin" /> Loading tracks…
      </div>
    );
  if (failed)
    return (
      <div className="ms-tl-note">
        Couldn't load the tracks right now.
        {onRetry && (
          <button type="button" className="ms-link" onClick={onRetry}>
            Retry
          </button>
        )}
      </div>
    );
  if (!tracks || tracks.length === 0) return <div className="ms-tl-note">No tracklist for this version.</div>;
  return (
    <ol className="ms-tl">
      {tracks.map((t, i) => {
        const playing = playingId === t.id;
        const drag = dragFor(t);
        return (
          <li key={`${t.id}-${i}`} className={`ms-tl-row${playing ? ' is-playing' : ''}`} draggable onDragStart={e => setDrag(e, 'text/fmsort-search-track', drag.payload, drag.text)}>
            <span className="ms-tl-num">{i + 1}</span>
            {canPreview(t) ? (
              <button type="button" className="ms-icon-btn" onClick={() => onPreview(t)} title={playing ? 'Pause preview' : 'Play preview'} aria-label={playing ? 'Pause preview' : 'Play preview'}>
                {playing ? <Pause size={12} /> : <Play size={12} />}
              </button>
            ) : (
              <span className="ms-tl-gap" />
            )}
            <span className="ms-tl-title ms-ellipsis" title={t.title}>
              {t.title}
            </span>
            {t.duration > 0 && <span className="ms-meta">{fmtDuration(t.duration)}</span>}
            <AddButton state={addState(t)} label={`Add “${t.title}” to ${destName}`} onAdd={() => onAdd(t)} />
          </li>
        );
      })}
    </ol>
  );
};

interface ArtistRowProps {
  artist: UnifiedArtistSummary;
  selected: boolean;
  addState: AddState;
  destName: string;
  onSelect: () => void;
  onReleases: () => void;
  onAdd: () => void;
}

export const ArtistRow: React.FC<ArtistRowProps> = ({ artist, selected, addState, destName, onSelect, onReleases, onAdd }) => {
  const name = artist.name || 'Unknown Artist';
  return (
    <div
      className={`ms-row${selected ? ' is-sel' : ''}`}
      data-ms-selected={selected || undefined}
      draggable
      onDragStart={e => setDrag(e, 'text/fmsort-search-artist', { name, thumb: artist.thumb }, name)}
      onClick={onSelect}
    >
      <span className="ms-art">
        <CoverArt src={artist.thumb} alt="" size={40} type="artist" seed={name} rounded="full" heal={artist.name ? { kind: 'artist', artist: artist.name } : null} />
      </span>
      <div className="ms-row-text">
        <div className="ms-row-title">
          <span className="ms-ellipsis" title={name}>
            {name}
          </span>
        </div>
        <div className="ms-row-sub">{artist.nb_album ? `${artist.nb_album} releases` : 'Artist'}</div>
      </div>
      <button
        type="button"
        className="ms-ghost"
        onClick={e => {
          e.stopPropagation();
          onReleases();
        }}
        title={`Search releases by ${name}`}
      >
        Releases
      </button>
      <AddButton state={addState} label={`Add an artist crate for ${name} to ${destName}`} onAdd={onAdd} text="Crate" />
    </div>
  );
};

/** Grey placeholder rows while the first results arrive. */
export const SkeletonRows: React.FC<{ count?: number }> = ({ count = 6 }) => (
  <div className="ms-skeletons" aria-hidden="true">
    {Array.from({ length: count }, (_, i) => (
      <div key={i} className="ms-row is-skeleton">
        <span className="ms-sk-art" />
        <span className="ms-row-text">
          <span className="ms-sk-line" style={{ width: `${55 + ((i * 17) % 30)}%` }} />
          <span className="ms-sk-line is-thin" style={{ width: `${35 + ((i * 23) % 25)}%` }} />
        </span>
      </div>
    ))}
  </div>
);

/** The bar at the bottom after an add: what happened, with Undo when it can be undone. */
export const AddedToast: React.FC<{ text: string; onUndo?: (() => void) | null; undoing?: boolean }> = ({ text, onUndo, undoing }) => (
  <div className="ms-toast" role="status">
    <Check size={13} className="ms-toast-icon" />
    <span className="ms-ellipsis">{text}</span>
    {onUndo && (
      <button type="button" className="ms-toast-undo" onClick={onUndo} disabled={undoing}>
        {undoing ? <Loader2 size={12} className="spin" /> : <Undo2 size={12} />}
        Undo
      </button>
    )}
  </div>
);
