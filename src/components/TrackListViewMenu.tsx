import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Columns3, ListFilter, RotateCcw, Search, X } from 'lucide-react';
import type { ColumnKey, RateFilter } from '../types';
import {
  EMPTY_TRACK_FILTERS,
  MISSING_FIELD_LABELS,
  activeFilterCount,
  type FilterFacets,
  type MissingField,
  type TrackFilters,
} from '../services/trackListLayout';
import './TrackListViewMenu.css';

export type ViewMenuTab = 'filter' | 'sort' | 'columns';

export interface ViewMenuColumn {
  key: ColumnKey;
  label: string;
}

interface Props {
  query: string;
  onQueryChange: (q: string) => void;
  filters: TrackFilters;
  onFiltersChange: (f: TrackFilters) => void;
  facets: FilterFacets;
  /** Rate Mode's All / Unrated / Rated / Standouts, when Rate Mode is on. */
  rateFilter: RateFilter | null;
  onRateFilterChange: (f: RateFilter) => void;
  sort: { key: ColumnKey; direction: 'asc' | 'desc' } | null;
  onSortChange: (s: { key: ColumnKey; direction: 'asc' | 'desc' } | null) => void;
  sortable: ViewMenuColumn[];
  columns: ViewMenuColumn[];
  visible: Record<ColumnKey, boolean>;
  onToggleColumn: (key: ColumnKey, on: boolean) => void;
  /** Chosen columns that don't fit the current width. */
  hiddenByWidth: ColumnKey[];
}

const RATE_FILTERS: { id: RateFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'unrated', label: 'Unrated' },
  { id: 'rated', label: 'Rated' },
  { id: 'standouts', label: 'Standouts' },
];

const MISSING_FIELDS = Object.keys(MISSING_FIELD_LABELS) as MissingField[];
/** Below this viewport width the menu opens as a sheet from the bottom. */
const SHEET_BELOW = 600;

const parseYear = (v: string): number | null => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** The track list's Filter / Sort / Columns menu, opened from the table's corner button. */
export function TrackListViewMenu(props: Props) {
  const { query, filters, rateFilter, sort, hiddenByWidth } = props;
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<ViewMenuTab>('filter');
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const [isSheet, setIsSheet] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const filterCount =
    activeFilterCount(filters) + (query.trim() ? 1 : 0) + (rateFilter && rateFilter !== 'all' ? 1 : 0);

  const place = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const sheet = window.innerWidth < SHEET_BELOW;
    setIsSheet(sheet);
    const r = btn.getBoundingClientRect();
    setPos({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const setFilters = (patch: Partial<TrackFilters>) => props.onFiltersChange({ ...filters, ...patch });
  const toggleIn = <T,>(list: T[], v: T): T[] => (list.includes(v) ? list.filter(x => x !== v) : [...list, v]);

  const clearAll = () => {
    props.onFiltersChange(EMPTY_TRACK_FILTERS);
    props.onQueryChange('');
    if (rateFilter) props.onRateFilterChange('all');
  };

  const { minYear, maxYear } = props.facets;

  const panel = open && pos && (
    <div className={`tlv-layer ${isSheet ? 'is-sheet' : ''}`}>
      {isSheet && <div className="tlv-backdrop" onClick={() => setOpen(false)} />}
      <div
        ref={panelRef}
        className="tlv-panel"
        role="dialog"
        aria-label="List view"
        style={isSheet ? undefined : { top: pos.top, right: pos.right }}
        onClick={e => e.stopPropagation()}
        onDoubleClick={e => e.stopPropagation()}
      >
        <div className="tlv-head">
          <div className="tlv-tabs" role="tablist">
            {(['filter', 'sort', 'columns'] as const).map(id => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={`tlv-tab ${tab === id ? 'is-active' : ''}`}
                onClick={() => setTab(id)}
              >
                {id === 'filter' ? 'Filter' : id === 'sort' ? 'Sort' : 'Columns'}
                {id === 'filter' && filterCount > 0 && <span className="tlv-count">{filterCount}</span>}
                {id === 'columns' && hiddenByWidth.length > 0 && <span className="tlv-count is-muted">{hiddenByWidth.length}</span>}
              </button>
            ))}
          </div>
          <button type="button" className="tlv-close" aria-label="Close" onClick={() => setOpen(false)}>
            <X size={14} />
          </button>
        </div>

        <div className="tlv-body">
          {tab === 'filter' && (
            <>
              <label className="tlv-search">
                <Search size={13} />
                <input
                  type="search"
                  placeholder="Title, artist, album, ISRC…"
                  value={query}
                  onChange={e => props.onQueryChange(e.target.value)}
                  autoFocus={!isSheet}
                />
                {query && (
                  <button type="button" aria-label="Clear search" onClick={() => props.onQueryChange('')}>
                    <X size={12} />
                  </button>
                )}
              </label>

              {rateFilter && (
                <div className="tlv-section">
                  <div className="tlv-label">Rating</div>
                  <div className="tlv-chips">
                    {RATE_FILTERS.map(f => (
                      <button
                        key={f.id}
                        type="button"
                        className={`tlv-chip ${rateFilter === f.id ? 'is-on' : ''}`}
                        aria-pressed={rateFilter === f.id}
                        onClick={() => props.onRateFilterChange(f.id)}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {props.facets.formats.length > 0 && (
                <div className="tlv-section">
                  <div className="tlv-label">Format</div>
                  <div className="tlv-chips">
                    {props.facets.formats.map(f => {
                      const on = filters.formats.includes(f.value);
                      return (
                        <button
                          key={f.value}
                          type="button"
                          className={`tlv-chip ${on ? 'is-on' : ''}`}
                          aria-pressed={on}
                          onClick={() => setFilters({ formats: toggleIn(filters.formats, f.value) })}
                        >
                          {f.value}
                          <span className="tlv-chip-n">{f.count}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="tlv-section">
                <div className="tlv-label">Year</div>
                <div className="tlv-years">
                  <input
                    type="number"
                    inputMode="numeric"
                    placeholder={minYear ? String(minYear) : 'From'}
                    value={filters.yearFrom ?? ''}
                    onChange={e => setFilters({ yearFrom: parseYear(e.target.value) })}
                    aria-label="From year"
                  />
                  <span>–</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    placeholder={maxYear ? String(maxYear) : 'To'}
                    value={filters.yearTo ?? ''}
                    onChange={e => setFilters({ yearTo: parseYear(e.target.value) })}
                    aria-label="To year"
                  />
                </div>
              </div>

              <div className="tlv-section">
                <div className="tlv-label">Missing</div>
                <div className="tlv-chips">
                  {MISSING_FIELDS.map(field => {
                    const on = filters.missing.includes(field);
                    return (
                      <button
                        key={field}
                        type="button"
                        className={`tlv-chip ${on ? 'is-on' : ''}`}
                        aria-pressed={on}
                        onClick={() => setFilters({ missing: toggleIn(filters.missing, field) })}
                      >
                        {MISSING_FIELD_LABELS[field]}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {tab === 'sort' && (
            <div className="tlv-section">
              <div className="tlv-list">
                <button
                  type="button"
                  className={`tlv-row ${!sort ? 'is-on' : ''}`}
                  onClick={() => props.onSortChange(null)}
                >
                  <span>Page order</span>
                </button>
                {props.sortable.map(col => {
                  const on = sort?.key === col.key;
                  return (
                    <div
                      key={col.key}
                      className={`tlv-row tlv-sort-row ${on ? 'is-on' : ''}`}
                      onClick={() =>
                        props.onSortChange({ key: col.key, direction: on && sort?.direction === 'asc' ? 'desc' : 'asc' })
                      }
                    >
                      <span>{col.label}</span>
                      <div className="tlv-sort-dirs">
                        <button
                          type="button"
                          className={on && sort?.direction === 'asc' ? 'is-on' : ''}
                          aria-label={`${col.label} ascending`}
                          aria-pressed={on && sort?.direction === 'asc'}
                          onClick={e => { e.stopPropagation(); props.onSortChange({ key: col.key, direction: 'asc' }); }}
                        >
                          <ArrowUpNarrowWide size={13} />
                        </button>
                        <button
                          type="button"
                          className={on && sort?.direction === 'desc' ? 'is-on' : ''}
                          aria-label={`${col.label} descending`}
                          aria-pressed={on && sort?.direction === 'desc'}
                          onClick={e => { e.stopPropagation(); props.onSortChange({ key: col.key, direction: 'desc' }); }}
                        >
                          <ArrowDownWideNarrow size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'columns' && (
            <div className="tlv-section">
              <div className="tlv-list">
                {props.columns.map(col => {
                  const on = Boolean(props.visible[col.key]);
                  const squeezed = on && hiddenByWidth.includes(col.key);
                  return (
                    <label key={col.key} className={`tlv-row tlv-check ${on ? 'is-on' : ''}`}>
                      <input type="checkbox" checked={on} onChange={e => props.onToggleColumn(col.key, e.target.checked)} />
                      <span>{col.label}</span>
                      {squeezed && <span className="tlv-note">No room</span>}
                    </label>
                  );
                })}
              </div>
              {hiddenByWidth.length > 0 && (
                <p className="tlv-hint">Widen the window to show the rest.</p>
              )}
            </div>
          )}
        </div>

        {tab === 'filter' && filterCount > 0 && (
          <div className="tlv-foot">
            <button type="button" className="tlv-reset" onClick={clearAll}>
              <RotateCcw size={12} />
              Clear all
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`tlv-trigger ${open ? 'is-open' : ''} ${filterCount > 0 ? 'has-filters' : ''}`}
        title="Filter, sort and columns"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={e => {
          e.stopPropagation();
          setOpen(o => !o);
        }}
      >
        {filterCount > 0 ? <ListFilter size={12} /> : <Columns3 size={12} />}
        {filterCount > 0 && <span className="tlv-trigger-n">{filterCount}</span>}
      </button>
      {panel && createPortal(panel, document.body)}
    </>
  );
}

/** Chips for the filters in use, above the table, each removable. */
export function ActiveFilterStrip({
  filters,
  onFiltersChange,
  onClearAll,
}: {
  filters: TrackFilters;
  onFiltersChange: (f: TrackFilters) => void;
  onClearAll: () => void;
}) {
  if (activeFilterCount(filters) === 0) return null;
  const chips: { key: string; label: string; remove: () => void }[] = [];
  if (filters.formats.length > 0) {
    chips.push({ key: 'formats', label: filters.formats.join(', '), remove: () => onFiltersChange({ ...filters, formats: [] }) });
  }
  if (filters.yearFrom !== null || filters.yearTo !== null) {
    const label =
      filters.yearFrom !== null && filters.yearTo !== null
        ? `${filters.yearFrom}–${filters.yearTo}`
        : filters.yearFrom !== null
          ? `${filters.yearFrom}+`
          : `≤ ${filters.yearTo}`;
    chips.push({ key: 'year', label, remove: () => onFiltersChange({ ...filters, yearFrom: null, yearTo: null }) });
  }
  for (const field of filters.missing) {
    chips.push({
      key: `missing-${field}`,
      label: `No ${MISSING_FIELD_LABELS[field]}`,
      remove: () => onFiltersChange({ ...filters, missing: filters.missing.filter(f => f !== field) }),
    });
  }
  return (
    <div className="tlv-strip" role="status">
      {chips.map(c => (
        <button key={c.key} type="button" className="tlv-strip-chip" onClick={c.remove} title="Remove filter">
          {c.label}
          <X size={11} />
        </button>
      ))}
      <button type="button" className="tlv-strip-clear" onClick={onClearAll}>
        Clear
      </button>
    </div>
  );
}

