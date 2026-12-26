/** Shows on other pages: an artist's upcoming shows, someone's shows on their profile, and Live's settings. */
import React, { useEffect, useState } from 'react';
import { fetchArtistShows, type ArtistShowsData } from '../../api';
import { RADIUS_STEPS, fromUnit, toUnit, placeText, type LiveAlerts, type LiveEvent } from '../../services/live';
import { onViewerChange } from '../../services/viewerCaches';
import { PageRow, PageSection, PageSwitch } from '../PageShell';
import { PlaceSearch } from './LiveBar';
import { Sec, ShowRow } from './LivePieces';
import { UPDATE_WAITS, activePlace, changePrefs, loadPrefs, openLive, useLive, useMarked, whereOf } from './liveStore';
import './live.css';

const artistCache = new Map<string, { at: number; data: ArtistShowsData }>();
onViewerChange(() => artistCache.clear());

/**
 * An artist page's shows, nearest first. Loads after the page is up and never holds it back; with nothing
 * listed it is one quiet line.
 */
export const ArtistShows: React.FC<{ name: string; mbid?: string }> = ({ name, mbid = '' }) => {
  const s = useLive();
  const place = activePlace(s);
  const key = `${name}|${mbid}|${place?.id ?? ''}`;
  const [data, setData] = useState<{ key: string; d: ArtistShowsData } | null>(() => {
    const hit = artistCache.get(key);
    return hit ? { key, d: hit.data } : null;
  });
  useEffect(() => {
    let live = true;
    let timer = 0;
    let n = 0;
    const load = () =>
      fetchArtistShows(name, mbid, whereOf(place))
        .then(d => {
          artistCache.set(key, { at: Date.now(), data: d });
          if (!live) return;
          setData({ key, d });
          const wait = d.coverage.state === 'updating' ? UPDATE_WAITS[n++] : undefined;
          if (wait) timer = window.setTimeout(load, wait);
        })
        .catch(() => {});
    const hit = artistCache.get(key);
    if (hit) setData({ key, d: hit.data });
    if (!hit || Date.now() - hit.at > 300_000 || hit.data.coverage.state === 'updating') timer = window.setTimeout(() => void loadPrefs().then(() => (live ? load() : undefined)), hit ? 0 : 150);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const shown = data?.key === key ? data.d : null;
  const events = useMarked(shown?.events ?? null);
  if (!shown || !events) return null;
  if (!events.length) return <p className="lve-quiet lve-artist-none">No upcoming shows listed.</p>;
  return (
    <Sec title="Upcoming shows" note={place ? `Nearest to ${place.name} first` : undefined} action={shown.total > events.length ? { label: `All ${shown.total}`, onClick: () => openLive({ artist: name, mbid }) } : undefined}>
      <ul className="lve-rows">
        {events.map((e, i) => (
          <ShowRow key={e.id} e={e} index={i} art={false} />
        ))}
      </ul>
    </Sec>
  );
};

export const PersonShows: React.FC<{ shows: { upcoming: LiveEvent[]; past: LiveEvent[] } }> = ({ shows }) => {
  const [all, setAll] = useState(false);
  const upcoming = all ? shows.upcoming : shows.upcoming.slice(0, 4);
  const past = all ? shows.past : shows.past.slice(0, Math.max(0, 4 - upcoming.length));
  return (
    <>
      {upcoming.length > 0 && <ul className="lve-rows">{upcoming.map((e, i) => <ShowRow key={e.id} e={e} index={i} art={false} showMark={false} />)}</ul>}
      {past.length > 0 && (
        <>
          <p className="lve-pop-label">Was there</p>
          <ul className="lve-rows">{past.map((e, i) => <ShowRow key={e.id} e={e} index={i} art={false} showMark={false} />)}</ul>
        </>
      )}
      {!all && shows.upcoming.length + shows.past.length > upcoming.length + past.length && (
        <button type="button" className="lve-h-action" onClick={() => setAll(true)}>
          All shows
        </button>
      )}
    </>
  );
};

const ALERTS: { key: keyof LiveAlerts; title: string; hint: string }[] = [
  { key: 'friends', title: 'Friends going', hint: 'A friend is going to a show you marked' },
  { key: 'nearby', title: 'New shows near your place', hint: 'By artists in your library, three a day at most' },
  { key: 'changes', title: 'Changes', hint: 'A show you marked moved or was cancelled' },
  { key: 'reminders', title: 'Reminders', hint: 'The day before a show you’re going to' },
];

/** Settings › Privacy › Live: the saved place, radius, units and alerts. */
export const LiveSettingsSection: React.FC = () => {
  const s = useLive();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => void loadPrefs(), [s.prefsReady]);
  if (!s.prefsReady) return null;
  const { prefs } = s;
  const save = (patch: Parameters<typeof changePrefs>[0]) => {
    setError('');
    changePrefs(patch).catch(err => setError(err instanceof Error ? err.message : 'Not saved'));
  };
  const now = Math.round(toUnit(prefs.radiusKm, prefs.units));
  return (
    <PageSection title="Live" description={s.signedIn ? 'Your place is a town, only you see it, and your device’s position is never saved.' : 'Kept in this browser. Your device’s position is never saved.'}>
      {error && <p className="ss-error">{error}</p>}
      <PageRow title="Your place" description={prefs.home ? placeText(prefs.home) : 'None saved'}>
        <button type="button" className="ix-settings-btn" onClick={() => setEditing(v => !v)}>
          {editing ? 'Cancel' : prefs.home ? 'Change' : 'Choose'}
        </button>
        {prefs.home && !editing && (
          <button type="button" className="ix-settings-btn" onClick={() => save({ home: null })}>
            Clear
          </button>
        )}
      </PageRow>
      {editing && (
        <div className="lve-settings-place">
          <PlaceSearch
            autoFocus
            onPick={home => {
              setEditing(false);
              save({ home });
            }}
          />
        </div>
      )}
      <PageRow title="How far to look">
        <label className="lve-select">
          <select aria-label="How far to look" value={now} onChange={e => save({ radiusKm: Math.round(fromUnit(Number(e.target.value), prefs.units)) })}>
            {[...new Set([...RADIUS_STEPS, now])].sort((a, b) => a - b).map(n => (
              <option key={n} value={n}>
                {n} {prefs.units}
              </option>
            ))}
          </select>
        </label>
        <div className="page-seg" role="group" aria-label="Units">
          {(['km', 'mi'] as const).map(u => (
            <button key={u} type="button" className={prefs.units === u ? 'is-on' : ''} aria-pressed={prefs.units === u} onClick={() => save({ units: u })}>
              {u}
            </button>
          ))}
        </div>
      </PageRow>
      {s.signedIn &&
        ALERTS.map(a => (
          <PageRow key={a.key} title={a.title} description={a.hint}>
            <PageSwitch label={a.title} checked={prefs.alerts[a.key]} onChange={on => save({ alerts: { [a.key]: on } })} />
          </PageRow>
        ))}
    </PageSection>
  );
};
