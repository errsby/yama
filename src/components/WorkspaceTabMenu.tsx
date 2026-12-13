import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** One row of the workspace tab right-click menu. */
export type TabMenuEntry =
  | {
      kind: 'item';
      id: string;
      label: string;
      icon?: React.ReactNode;
      shortcut?: string;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    }
  | { kind: 'divider'; id: string };

export interface TabMenuHeader {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
}

/** Right-click menu for workspace tabs, in the app's context-menu style. */
export const WorkspaceTabMenu: React.FC<{
  x: number;
  y: number;
  header?: TabMenuHeader;
  entries: TabMenuEntry[];
  onClose: () => void;
}> = ({ x, y, header, entries, onClose }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const [focusIdx, setFocusIdx] = useState(-1);
  const items = entries.filter((e): e is Extract<TabMenuEntry, { kind: 'item' }> => e.kind === 'item' && !e.disabled);

  // Keep the menu on screen
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const left = Math.max(6, Math.min(x, window.innerWidth - r.width - 6));
    const top = y + r.height > window.innerHeight - 6 ? Math.max(6, y - r.height) : y;
    setPos({ left, top });
  }, [x, y]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setFocusIdx(prev => {
          const n = items.length;
          if (n === 0) return -1;
          return e.key === 'ArrowDown' ? (prev + 1) % n : (prev - 1 + n) % n;
        });
      } else if (e.key === 'Enter' && focusIdx >= 0) {
        e.preventDefault();
        e.stopPropagation();
        const item = items[focusIdx];
        if (item) {
          onClose();
          item.onSelect();
        }
      }
    };
    const onBlur = () => onClose();
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onBlur);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onBlur);
    };
  }, [onClose, items, focusIdx]);

  const focusedId = items[focusIdx]?.id;

  return createPortal(
    <div
      ref={ref}
      className="ctx-menu ws-tab-menu"
      role="menu"
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={e => e.preventDefault()}
    >
      {header && (
        <>
          <div className="ctx-header">
            {header.icon && <div className="ctx-header-icon">{header.icon}</div>}
            <div className="ctx-header-meta">
              <div className="ctx-header-title">{header.title}</div>
              {header.subtitle && <div className="ctx-header-sub">{header.subtitle}</div>}
            </div>
          </div>
          <div className="ctx-divider" />
        </>
      )}
      {entries.map(entry =>
        entry.kind === 'divider' ? (
          <div key={entry.id} className="ctx-divider" />
        ) : (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            className={`ctx-item ${entry.danger ? 'danger' : ''} ${entry.disabled ? 'is-disabled' : ''} ${focusedId === entry.id ? 'is-focused' : ''}`}
            disabled={entry.disabled}
            onClick={() => {
              onClose();
              entry.onSelect();
            }}
          >
            {entry.icon}
            <span className="ctx-item-label">{entry.label}</span>
            {entry.shortcut && <kbd className="ctx-item-shortcut">{entry.shortcut}</kbd>}
          </button>
        )
      )}
    </div>,
    document.body
  );
};
