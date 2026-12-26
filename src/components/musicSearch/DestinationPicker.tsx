/**
 * "Adding to ▾": the crate search results go into. A compact chip under the search field opens a popover
 * (in a portal, so it is never clipped) with a filter box, the crates you used last, then every crate with
 * its path and category. Categories appear here by design (CLAUDE.md rule 1).
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Folder, Search, X } from 'lucide-react';
import { filterDestinations, moveIndex, withRecentFirst, type Destination } from './logic';

interface Props {
  destinations: Destination[];
  value: string;
  valueName: string;
  recentIds: string[];
  /** A line above the list (a track waiting for a crate) */
  heading?: string | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (id: string) => void;
}

export const DestinationPicker: React.FC<Props> = ({ destinations, value, valueName, recentIds, heading, open, onOpenChange, onChange }) => {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [highlight, setHighlight] = useState(0);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxHeight: number }>({ top: 0, left: 0, width: 320, maxHeight: 320 });

  // With no filter, the last-used crates come first; a filter searches everything
  const { recent, rest } = useMemo(() => {
    const filtered = filterDestinations(destinations, text);
    return text.trim() ? { recent: [] as Destination[], rest: filtered } : withRecentFirst(filtered, recentIds.filter(id => id !== value));
  }, [destinations, text, recentIds, value]);
  const flat = useMemo(() => [...recent, ...rest], [recent, rest]);

  const place = useCallback(() => {
    const r = buttonRef.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.min(340, window.innerWidth - 24);
    const left = Math.max(12, Math.min(r.left, window.innerWidth - width - 12));
    const below = window.innerHeight - r.bottom - 16;
    setPos({ top: Math.round(r.bottom + 6), left: Math.round(left), width, maxHeight: Math.max(180, Math.min(380, below)) });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    setText('');
    const i = flat.findIndex(d => d.id === value);
    setHighlight(i >= 0 ? i : 0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(t);
    // Only when it opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => setHighlight(0), [text]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popRef.current?.contains(t) || buttonRef.current?.contains(t)) return;
      onOpenChange(false);
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open, place, onOpenChange]);

  const choose = (id: string) => {
    onChange(id);
    onOpenChange(false);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight(h => moveIndex(h, e.key === 'ArrowDown' ? 1 : -1, flat.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const d = flat[highlight];
      if (d) choose(d.id);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onOpenChange(false);
    }
  };

  const row = (d: Destination, idx: number) => (
    <button
      key={d.id}
      type="button"
      role="option"
      aria-selected={d.id === value}
      className={`ms-dest-row${idx === highlight ? ' is-hi' : ''}${d.id === value ? ' is-on' : ''}`}
      ref={el => {
        if (el && idx === highlight) el.scrollIntoView({ block: 'nearest' });
      }}
      onMouseEnter={() => setHighlight(idx)}
      onClick={() => choose(d.id)}
    >
      <Folder size={13} className="ms-dest-row-icon" />
      <span className="ms-dest-row-text">
        <span className="ms-dest-row-name">{d.name}</span>
        {d.path && <span className="ms-dest-row-path">{d.path}</span>}
      </span>
      {d.category && <span className="ms-chip">{d.category}</span>}
      <span className="ms-dest-row-type">{d.type}</span>
      {d.id === value && <Check size={12} className="ms-dest-row-check" />}
    </button>
  );

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`ms-dest-chip${open ? ' is-open' : ''}`}
        onClick={() => onOpenChange(!open)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Choose where results are added (Ctrl/⌘ D)"
      >
        <span className="ms-dest-chip-label">Adding to</span>
        <Folder size={12} />
        <span className="ms-dest-chip-name">{valueName}</span>
        <ChevronDown size={12} className="ms-dest-chip-caret" />
      </button>
      {open &&
        createPortal(
          <div
            ref={popRef}
            className="ms-dest-pop"
            style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
            onKeyDown={onKeyDown}
            role="dialog"
            aria-label="Choose a destination"
          >
            {heading && <div className="ms-dest-heading">{heading}</div>}
            <div className="ms-dest-search">
              <Search size={13} />
              <input ref={inputRef} value={text} onChange={e => setText(e.target.value)} placeholder="Find a crate or folder" aria-label="Find a crate or folder" />
              {text && (
                <button type="button" className="ms-icon-btn" onClick={() => setText('')} aria-label="Clear">
                  <X size={12} />
                </button>
              )}
            </div>
            <div className="ms-dest-list" role="listbox">
              {flat.length === 0 && <div className="ms-dest-empty">No crates match “{text}”</div>}
              {recent.length > 0 && <div className="ms-label">Recent</div>}
              {recent.map((d, i) => row(d, i))}
              {recent.length > 0 && rest.length > 0 && <div className="ms-label">All crates</div>}
              {rest.map((d, i) => row(d, recent.length + i))}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
