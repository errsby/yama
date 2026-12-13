import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Clock, Lock, Maximize2, X } from 'lucide-react';
import { CoverArt } from './CoverArt';
import { fmtDuration } from '../utils';
import { mod } from '../keyLabels';
import './NotePopover.css';

/** What the note is about, as shown in the popup header. */
export interface NoteSubject {
  /** Stable key for the unsaved draft, e.g. `track:12` or `node:n_ab12`. */
  key: string;
  kind: 'track' | 'album' | 'artist';
  title: string;
  subtitle?: string;
  coverUrl?: string | null;
  coverSeed?: string;
  ratingLabel?: string | null;
  note: string;
}

interface Props {
  subject: NoteSubject;
  /** The button the popup hangs from. */
  anchor: DOMRect;
  readOnly?: boolean;
  /** Seconds into this track when it is playing, for timestamps. */
  playbackSeconds?: number | null;
  onSave: (note: string) => Promise<void>;
  onClose: () => void;
  /** Opens the full review window for the same item. */
  onOpenFullReview?: () => void;
}

const DRAFT_PREFIX = 'yama_note_draft:';
const WIDTH = 360;
const GAP = 6;

const readDraft = (key: string) => {
  try {
    return localStorage.getItem(DRAFT_PREFIX + key);
  } catch {
    return null;
  }
};
const writeDraft = (key: string, text: string | null) => {
  try {
    if (text === null) localStorage.removeItem(DRAFT_PREFIX + key);
    else localStorage.setItem(DRAFT_PREFIX + key, text);
  } catch {}
};

const wordCount = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0);

/** A short note is a jot; past this it reads as a review, which is what profiles will show later. */
const REVIEW_WORDS = 60;

/**
 * Small note editor that opens from the note icon beside the Standout flame.
 * Changes are kept as a draft until saved, so closing it never loses text.
 */
export const NotePopover: React.FC<Props> = ({ subject, anchor, readOnly = false, playbackSeconds, onSave, onClose, onOpenFullReview }) => {
  const draft = readOnly ? null : readDraft(subject.key);
  const [text, setText] = useState(draft ?? subject.note);
  const [restored] = useState(draft !== null && draft !== subject.note);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [pos, setPos] = useState<{ top: number; left: number; sheet: boolean }>({ top: 0, left: 0, sheet: false });
  const boxRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const dirty = text !== subject.note;

  // Below the button when it fits, above otherwise; a bottom sheet on narrow screens
  useLayoutEffect(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (vw < 560) {
      setPos({ top: 0, left: 0, sheet: true });
      return;
    }
    const height = boxRef.current?.offsetHeight ?? 260;
    const below = anchor.bottom + GAP;
    const top = below + height <= vh - 8 ? below : Math.max(8, anchor.top - GAP - height);
    const left = Math.min(Math.max(8, anchor.left - 12), vw - WIDTH - 8);
    setPos({ top, left, sheet: false });
  }, [anchor]);

  useEffect(() => {
    if (readOnly) return;
    const area = areaRef.current;
    if (!area) return;
    area.focus({ preventScroll: true });
    area.setSelectionRange(area.value.length, area.value.length);
  }, [readOnly]);

  // Grow with the text up to a limit, then scroll
  useLayoutEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    area.style.height = 'auto';
    area.style.height = `${Math.min(area.scrollHeight, 280)}px`;
  }, [text]);

  useEffect(() => {
    if (!readOnly) writeDraft(subject.key, dirty ? text : null);
  }, [dirty, readOnly, subject.key, text]);

  const close = () => onClose();

  const save = async () => {
    if (readOnly || !dirty) {
      close();
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(text.trim() ? text.replace(/\s+$/, '') : '');
      writeDraft(subject.key, null);
      close();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'The note could not be saved. Your text is kept as a draft.');
      setSaving(false);
    }
  };

  const discard = () => {
    writeDraft(subject.key, null);
    close();
  };

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      // The icon toggles the popup itself; another row's icon opens that row's note instead
      if (target?.closest?.('[data-note-anchor]')) return;
      if (boxRef.current && !boxRef.current.contains(target)) close();
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  });

  const insertTimestamp = () => {
    const area = areaRef.current;
    if (!area || playbackSeconds == null) return;
    const stamp = `[${fmtDuration(Math.floor(playbackSeconds))}] `;
    const start = area.selectionStart ?? text.length;
    const end = area.selectionEnd ?? text.length;
    const lineStart = start === 0 || text[start - 1] === '\n';
    const insert = lineStart ? stamp : `\n${stamp}`;
    const next = text.slice(0, start) + insert + text.slice(end);
    setText(next);
    requestAnimationFrame(() => {
      area.focus();
      const at = start + insert.length;
      area.setSelectionRange(at, at);
    });
  };

  const words = wordCount(text);
  const kindLabel = subject.kind === 'track' ? 'Track note' : subject.kind === 'album' ? 'Album note' : 'Artist note';

  return createPortal(
    <div
      ref={boxRef}
      className={`note-pop${pos.sheet ? ' note-pop-sheet' : ''}`}
      style={pos.sheet ? undefined : { top: pos.top, left: pos.left, width: WIDTH }}
      role="dialog"
      aria-label={`${kindLabel}: ${subject.title}`}
      onKeyDown={e => {
        e.stopPropagation(); // keep the table's shortcuts quiet while typing
        if (e.key === 'Escape') {
          e.preventDefault();
          close();
        } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void save();
        }
      }}
      onClick={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
    >
      <div className="note-pop-head">
        <CoverArt
          id={subject.key}
          src={subject.coverUrl || null}
          alt={subject.title}
          size={34}
          type={subject.kind === 'artist' ? 'artist' : subject.kind === 'album' ? 'album' : 'track'}
          seed={subject.coverSeed || subject.title}
          rounded={subject.kind === 'artist' ? 17 : 4}
        />
        <div className="note-pop-who">
          <div className="note-pop-title" title={subject.title}>
            {subject.title}
          </div>
          <div className="note-pop-sub">
            {kindLabel}
            {subject.subtitle ? ` · ${subject.subtitle}` : ''}
          </div>
        </div>
        {subject.ratingLabel && <span className="note-pop-score">{subject.ratingLabel}</span>}
        <button type="button" className="note-pop-icon" onClick={close} aria-label="Close">
          <X size={14} />
        </button>
      </div>

      {readOnly ? (
        <div className="note-pop-read">{subject.note.trim() || 'No note yet.'}</div>
      ) : (
        <>
          <textarea
            ref={areaRef}
            className="note-pop-area"
            value={text}
            maxLength={10000}
            rows={3}
            placeholder={
              subject.kind === 'track'
                ? 'What stood out? A lyric, the production, a moment to come back to.'
                : 'Your take on it as a whole.'
            }
            onChange={e => {
              setText(e.target.value);
              setError('');
            }}
          />
          {restored && !error && <div className="note-pop-hint">Unsaved draft restored.</div>}
          {error && (
            <div className="note-pop-error" role="alert">
              {error}
            </div>
          )}
        </>
      )}

      <div className="note-pop-foot">
        <span className="note-pop-private" title="Notes are private: they never appear on your public profile.">
          <Lock size={11} /> Only you
        </span>
        {!readOnly && (
          <span className={`note-pop-count${words >= REVIEW_WORDS ? ' is-review' : ''}`}>
            {words === 0 ? '' : words >= REVIEW_WORDS ? `${words} words · review length` : `${words} word${words === 1 ? '' : 's'}`}
          </span>
        )}
        <span className="note-pop-spacer" />
        {!readOnly && subject.kind === 'track' && playbackSeconds != null && (
          <button type="button" className="note-pop-icon" onClick={insertTimestamp} title="Insert the current playback time">
            <Clock size={13} />
          </button>
        )}
        {onOpenFullReview && (
          <button type="button" className="note-pop-icon" onClick={onOpenFullReview} title="Open the full review">
            <Maximize2 size={13} />
          </button>
        )}
        {!readOnly && (dirty || restored) && (
          <button type="button" className="note-pop-text" onClick={discard}>
            Discard
          </button>
        )}
        {!readOnly && (
          <button type="button" className="note-pop-save" disabled={saving || !dirty} onClick={() => void save()} title={mod('⌘Enter')}>
            {saving ? 'Saving…' : subject.note && !text.trim() ? 'Remove note' : 'Save'}
          </button>
        )}
      </div>
    </div>,
    document.body
  );
};
