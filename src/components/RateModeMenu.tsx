import React, { useRef, useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Star,
  ChevronDown,
  ChevronUp,
  FileText,
  BarChart3,
} from 'lucide-react';
import type { RateScale } from '../types';

export interface RateModeSettingsValues {
  rateModeEnabled: boolean;
  rateScale: RateScale;
  rateShowCriteria: boolean;
  rateAutoShowColumns: boolean;
}

const RATE_SCALES: { id: RateScale; label: string }[] = [
  { id: '5stars', label: '5-Star ★' },
  { id: '10pt', label: '0–10' },
  { id: '100pt', label: '0–100' },
];

const SCALE_COLLAPSED_KEY = 'fmsort_rate_scale_collapsed';

interface Props {
  settings: RateModeSettingsValues;
  isOpen: boolean;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onToggleEnabled: () => void;
  onUpdateSetting: <K extends keyof RateModeSettingsValues>(
    key: K,
    val: RateModeSettingsValues[K]
  ) => void;
}

export const RateModeMenu: React.FC<Props> = ({
  settings,
  isOpen,
  onToggleMenu,
  onCloseMenu,
  onToggleEnabled,
  onUpdateSetting,
}) => {
  const splitRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [scaleCollapsed, setScaleCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SCALE_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const toggleScaleCollapsed = () => {
    const next = !scaleCollapsed;
    setScaleCollapsed(next);
    try {
      localStorage.setItem(SCALE_COLLAPSED_KEY, String(next));
    } catch {}
  };
  const [openBelow, setOpenBelow] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  useLayoutEffect(() => {
    if (!isOpen || !splitRef.current) return;

    const updatePosition = () => {
      if (!splitRef.current) return;
      const rect = splitRef.current.getBoundingClientRect();
      const popRect = popoverRef.current?.getBoundingClientRect();
      const popW = popRect?.width || 296;
      const popH = popRect?.height || 280;
      const pad = 10;

      // Avoid colliding with the attached selection action bar if it is open
      const dockWrapper = splitRef.current.closest('.floating-workspaces-dock-wrapper');
      const selBar = dockWrapper?.querySelector<HTMLElement>('.selection-popup-bar');
      const selRect = selBar ? selBar.getBoundingClientRect() : null;

      const topAnchor =
        selRect && selRect.top < rect.top ? Math.min(rect.top, selRect.top) : rect.top;
      const bottomAnchor =
        selRect && selRect.bottom > rect.bottom ? Math.max(rect.bottom, selRect.bottom) : rect.bottom;

      const canOpenAbove = topAnchor - popH - 8 >= pad;
      const shouldOpenBelow = !canOpenAbove && bottomAnchor + popH + 8 <= window.innerHeight - pad;
      setOpenBelow(shouldOpenBelow);

      const top = shouldOpenBelow
        ? Math.min(window.innerHeight - popH - pad, bottomAnchor + 8)
        : Math.max(pad, topAnchor - popH - 8);

      const left = Math.max(
        pad,
        Math.min(window.innerWidth - popW - pad, rect.left)
      );

      setCoords({ top: Math.round(top), left: Math.round(left) });
    };

    updatePosition();
    const raf = requestAnimationFrame(updatePosition);
    window.addEventListener('resize', updatePosition);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePosition);
    };
  }, [isOpen, scaleCollapsed]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (splitRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      onCloseMenu();
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseMenu();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc, true);
    };
  }, [isOpen, onCloseMenu]);

  return (
    <>
      <div
        ref={splitRef}
        className={`drawer-rate-split ${settings.rateModeEnabled ? 'is-enabled' : ''} ${isOpen ? 'is-menu-open' : ''}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="drawer-rate-toggle-btn"
          onClick={onToggleEnabled}
          title={
            settings.rateModeEnabled
              ? 'Rate Mode Active · Click to turn off'
              : 'Rate Mode Off · Click to enable'
          }
          aria-pressed={settings.rateModeEnabled}
        >
          <Star
            size={12}
            strokeWidth={2.2}
            fill={settings.rateModeEnabled ? 'currentColor' : 'none'}
          />
        </button>

        <button
          type="button"
          className={`drawer-rate-menu-btn ${isOpen ? 'is-open' : ''}`}
          onClick={onToggleMenu}
          title="Rate Mode settings"
          aria-label="Rate Mode settings"
          aria-expanded={isOpen}
        >
          <ChevronUp
            size={11}
            className={`drawer-rate-chevron ${openBelow ? 'is-below' : ''} ${isOpen ? 'is-open' : ''}`}
          />
        </button>
      </div>

      {isOpen &&
        createPortal(
          <div
            ref={popoverRef}
            className={`rate-mode-popover studio-glass-picker ${openBelow ? 'open-below' : 'open-above'}`}
            role="dialog"
            aria-label="Rate Mode Configuration"
            style={{
              position: 'fixed',
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              zIndex: 1250,
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Rating Scale Selector */}
            <div className="rate-pop-section">
              <button
                type="button"
                className="rate-pop-collapse-btn"
                onClick={toggleScaleCollapsed}
                aria-expanded={!scaleCollapsed}
                aria-controls="rate-scale-options"
              >
                <span className="rate-pop-section-label">Rating Scale</span>
                {scaleCollapsed && (
                  <span className="rate-pop-collapse-value">
                    {RATE_SCALES.find((s) => s.id === settings.rateScale)?.label}
                  </span>
                )}
                <ChevronDown
                  size={12}
                  className={`rate-pop-collapse-chevron ${scaleCollapsed ? 'is-collapsed' : ''}`}
                />
              </button>
              {!scaleCollapsed && (
                <div
                  id="rate-scale-options"
                  className="rate-scale-segmented"
                  role="group"
                  aria-label="Rating scale"
                >
                  {RATE_SCALES.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`rate-scale-seg-btn ${settings.rateScale === opt.id ? 'is-active' : ''}`}
                      onClick={() => onUpdateSetting('rateScale', opt.id)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Display Options */}
            <div className="rate-pop-section">
              <div className="rate-pop-section-label">Display Options</div>
              <div className="rate-pop-toggles">
                <label className="rate-pop-check">
                  <input
                    type="checkbox"
                    checked={settings.rateAutoShowColumns}
                    onChange={(e) => onUpdateSetting('rateAutoShowColumns', e.target.checked)}
                  />
                  <FileText size={12} style={{ color: '#a1a1aa' }} />
                  <span>Rating column</span>
                </label>

                <label className="rate-pop-check">
                  <input
                    type="checkbox"
                    checked={settings.rateShowCriteria}
                    onChange={(e) => onUpdateSetting('rateShowCriteria', e.target.checked)}
                  />
                  <BarChart3 size={12} style={{ color: '#a1a1aa' }} />
                  <span>Album criteria breakdown</span>
                </label>
              </div>
            </div>

            {/* Compact Shortcut Footer */}
            <div className="rate-pop-footer">
              <span>
                <kbd className="rate-pop-kbd">1–5</kbd> Rate
              </span>
              <span>
                <kbd className="rate-pop-kbd">0</kbd> Clear
              </span>
              <span>
                <kbd className="rate-pop-kbd">F</kbd> Standout
              </span>
              <span>
                <kbd className="rate-pop-kbd">V</kbd> Review
              </span>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
