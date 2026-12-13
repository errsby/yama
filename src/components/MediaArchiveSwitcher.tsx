import React, { useState, useEffect, useMemo, useRef } from 'react';
import type { MediaArchiveSummary } from '../types';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';

interface MediaArchiveSwitcherProps {
  selectedDate: string | null;
  archives: MediaArchiveSummary[];
  onSelectDate: (dateKey: string | null) => void;
}

const WEEKDAY_HEADERS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

function formatShortArchiveDate(dateKey: string): string {
  const parts = dateKey.split('-').map(Number);
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (!y || !m || !d) return dateKey;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export const MediaArchiveSwitcher: React.FC<MediaArchiveSwitcherProps> = ({
  selectedDate,
  archives,
  onSelectDate,
}) => {
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getUTCFullYear(), month: now.getUTCMonth() };
  });

  const containerRef = useRef<HTMLDivElement>(null);
  const lastWheelStepAtRef = useRef<number>(0);

  const todayDateKey = useMemo(() => new Date().toISOString().slice(0, 10), []);

  useEffect(() => {
    if (!calendarOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setCalendarOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCalendarOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [calendarOpen]);

  const archiveMap = useMemo(() => {
    const map = new Map<string, MediaArchiveSummary>();
    for (const item of archives) {
      map.set(item.dateKey, item);
    }
    return map;
  }, [archives]);

  const timelineKeys = useMemo<Array<string | null>>(() => {
    const olderKeys = archives
      .map(a => a.dateKey)
      .filter(k => k !== todayDateKey);
    return [null, ...olderKeys];
  }, [archives, todayDateKey]);

  const currentIdx = useMemo(() => {
    const idx = timelineKeys.indexOf(selectedDate);
    return idx >= 0 ? idx : 0;
  }, [timelineKeys, selectedDate]);

  const canStepOlder = currentIdx < timelineKeys.length - 1;
  const canStepNewer = currentIdx > 0;

  const stepOlderDay = () => {
    if (!canStepOlder) return;
    onSelectDate(timelineKeys[currentIdx + 1] ?? null);
  };

  const stepNewerDay = () => {
    if (!canStepNewer) return;
    onSelectDate(timelineKeys[currentIdx - 1] ?? null);
  };

  const handleWheelShuffle = (e: React.WheelEvent) => {
    if (timelineKeys.length <= 1) return;
    const now = Date.now();
    if (now - lastWheelStepAtRef.current < 160) return;
    if (Math.abs(e.deltaY) < 4 && Math.abs(e.deltaX) < 4) return;
    e.preventDefault();
    lastWheelStepAtRef.current = now;
    const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (delta > 0) stepOlderDay();
    else stepNewerDay();
  };

  const calendarCells = useMemo(() => {
    const { year, month } = calendarMonth;
    const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const cells: Array<{ day: number; dateKey: string } | null> = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push(null);
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const mm = String(month + 1).padStart(2, '0');
      const dd = String(d).padStart(2, '0');
      cells.push({ day: d, dateKey: `${year}-${mm}-${dd}` });
    }
    return cells;
  }, [calendarMonth]);

  const calendarMonthLabel = useMemo(() => {
    return new Date(Date.UTC(calendarMonth.year, calendarMonth.month, 1)).toLocaleDateString(
      'en-US',
      { month: 'long', year: 'numeric', timeZone: 'UTC' }
    );
  }, [calendarMonth]);

  const activeDateBadgeLabel = selectedDate
    ? formatShortArchiveDate(selectedDate)
    : `Live · ${formatShortArchiveDate(todayDateKey)}`;

  return (
    <div
      className="media-archive-switcher"
      ref={containerRef}
      onWheel={handleWheelShuffle}
      title="Click arrows or scroll wheel to step through daily archived wires"
    >
      <button
        type="button"
        className="media-archive-arrow-btn"
        onClick={stepOlderDay}
        disabled={!canStepOlder}
        title="Older archived wire day"
        aria-label="Older archived wire day"
      >
        <ChevronLeft size={13} />
      </button>

      <button
        type="button"
        className={`media-archive-date-btn ${selectedDate ? 'is-archive' : ''}`}
        onClick={() => {
          if (!calendarOpen) {
            const refKey = selectedDate || todayDateKey;
            const [yy, mm] = refKey.split('-').map(Number);
            if (yy && mm) {
              setCalendarMonth({ year: yy, month: mm - 1 });
            }
          }
          setCalendarOpen(prev => !prev);
        }}
        aria-expanded={calendarOpen}
        aria-label="Open wire archive calendar"
      >
        <Calendar size={13} />
        <span>{activeDateBadgeLabel}</span>
      </button>

      <button
        type="button"
        className="media-archive-arrow-btn"
        onClick={stepNewerDay}
        disabled={!canStepNewer}
        title="Newer wire day"
        aria-label="Newer wire day"
      >
        <ChevronRight size={13} />
      </button>

      {calendarOpen && (
        <div
          className="media-calendar-popover"
          role="dialog"
          aria-label="Music Wire Daily Archive Calendar"
        >
          <div className="media-calendar-head">
            <button
              type="button"
              className="media-calendar-nav-btn"
              onClick={() =>
                setCalendarMonth(prev =>
                  prev.month === 0
                    ? { year: prev.year - 1, month: 11 }
                    : { year: prev.year, month: prev.month - 1 }
                )
              }
              aria-label="Previous month"
            >
              <ChevronLeft size={13} />
            </button>
            <span className="media-calendar-month-label">{calendarMonthLabel}</span>
            <button
              type="button"
              className="media-calendar-nav-btn"
              onClick={() =>
                setCalendarMonth(prev =>
                  prev.month === 11
                    ? { year: prev.year + 1, month: 0 }
                    : { year: prev.year, month: prev.month + 1 }
                )
              }
              aria-label="Next month"
            >
              <ChevronRight size={13} />
            </button>
          </div>

          <div className="media-calendar-weekdays">
            {WEEKDAY_HEADERS.map(dayName => (
              <span key={dayName}>{dayName}</span>
            ))}
          </div>

          <div className="media-calendar-grid">
            {calendarCells.map((cell, idx) => {
              if (!cell) {
                return <span key={`empty-${idx}`} className="media-calendar-empty" />;
              }
              const archiveEntry = archiveMap.get(cell.dateKey);
              const isToday = cell.dateKey === todayDateKey;
              const isSelected = selectedDate
                ? cell.dateKey === selectedDate
                : isToday;
              const isSelectable = isToday || Boolean(archiveEntry);

              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  disabled={!isSelectable}
                  className={`media-calendar-day ${isSelectable ? 'has-edition' : ''} ${
                    isSelected ? 'is-selected' : ''
                  } ${isToday ? 'is-today' : ''}`}
                  onClick={() => {
                    onSelectDate(isToday ? null : cell.dateKey);
                    setCalendarOpen(false);
                  }}
                  title={
                    archiveEntry
                      ? `${archiveEntry.editionDate} · ${archiveEntry.leadTitle}`
                      : isToday
                        ? 'Live Music Wire (Today)'
                        : 'No archived edition for this day'
                  }
                >
                  <span>{cell.day}</span>
                  {archiveEntry && <span className="media-calendar-dot" />}
                </button>
              );
            })}
          </div>

          <div className="media-calendar-foot">
            <span className="media-calendar-note">
              {archives.length} archived {archives.length === 1 ? 'edition' : 'editions'} (≥40% new)
            </span>
            {selectedDate && (
              <button
                type="button"
                className="media-calendar-live-btn"
                onClick={() => {
                  onSelectDate(null);
                  setCalendarOpen(false);
                }}
              >
                Jump to Live
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
