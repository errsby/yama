/**
 * Live: concerts and festivals, a full page of its own (/live). The front page shows what is near the chosen
 * place, what is picked for you, and what friends are going to; any filter turns it into a results list.
 * A show opens its own page (/live/<id>, LiveEventPage).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, MapPin, Ticket } from 'lucide-react';
import { fetchLiveHome, fetchMyShows, searchLive, type LiveSearchParams, type MarkedShow } from '../../api';
import { distanceText, liveTitle, whenRange, type LiveCoverage, type LiveEvent } from '../../services/live';
import { PageShell } from '../PageShell';
import { useSocialOn } from '../social/socialMode';
import { LiveBar } from './LiveBar';
import { Sec, ShowCard, ShowRow, askSignIn } from './LivePieces';
import { UPDATE_WAITS, activePlace, isSearching, loadPrefs, locate, mark, openLiveEvent, setLive, useLive, useMarked, whereOf, type LiveState } from './liveStore';
import './live.css';

const ago = (ms: number) => {
  const h = (Date.now() - ms) / 3_600_000;
  return h < 1 ? 'less than an hour ago' : h < 24 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`;
};

/** Where the listings come from and how fresh they are; honest when only the open source is set up. */
const CoverageNote: React.FC<{ c: LiveCoverage }> = ({ c }) => (
  <p className="lve-coverage">
    {c.state === 'updating' && (
      <>
        <Loader2 size={11} className="spin" aria-hidden="true" /> Looking for more shows.{' '}
      </>
    )}
    {!c.listings && 'Full ticket listings aren’t set up on this server, so this only has shows people have added to MusicBrainz. Many will be missing. '}
    {c.sources.length > 0 && `From ${c.sources.join(' and ')}`}
    {c.updatedAt ? `, checked ${ago(c.updatedAt)}.` : '.'}
  </p>
);

/** Sideways row of cards. */
const Shelf: React.FC<{ events: LiveEvent[] }> = ({ events }) => (
  <ul className="lve-shelf">
    {events.map((e, i) => (
      <ShowCard key={e.id} e={e} index={i} />
    ))}
  </ul>
);
const Rows: React.FC<{ events: LiveEvent[]; art?: boolean; showMark?: boolean }> = ({ events, art, showMark }) => (
  <ul className="lve-rows">
    {events.map((e, i) => (
      <ShowRow key={e.id} e={e} index={i} art={art} showMark={showMark} />
    ))}
  </ul>
);

const searchParams = (s: LiveState): LiveSearchParams => {
  const f = s.filters;
  const place = activePlace(s);
  // Looking for one artist or venue by name looks everywhere, nearest or soonest first
  const named = Boolean(f.artist || f.venue);
  return {
    q: f.q.trim(),
    artist: f.artist,
    mbid: f.mbid,
    venue: f.venue,
    ...(place && !named && !f.q.trim() ? { place: place.id, radius: s.prefs.radiusKm } : place ? { place: place.id, radius: 500 } : {}),
    when: f.when === 'custom' ? '' : f.when,
    from: f.when === 'custom' ? f.from : '',
    to: f.when === 'custom' ? f.to : '',
    kind: f.kind,
    genre: f.genre,
    library: f.library,
    friends: f.friends,
    onsale: f.onsale,
    free: f.free,
    sort: f.sort === 'distance' && !place ? 'date' : f.sort,
  };
};

/** Asks again a few times while the server is fetching, then stops. */
function useFollowUps(state: LiveCoverage['state'] | undefined, again: () => void, key: string) {
  const step = useRef({ key: '', n: 0 });
  useEffect(() => {
    if (step.current.key !== key) step.current = { key, n: 0 };
    if (state !== 'updating') return;
    const wait = UPDATE_WAITS[step.current.n];
    if (!wait) return;
    const t = window.setTimeout(() => {
      step.current.n++;
      again();
    }, wait);
    return () => window.clearTimeout(t);
  });
}

const Results: React.FC = () => {
  const s = useLive();
  const base = searchParams(s);
  const [wide, setWide] = useState(false);
  const named = Boolean(base.artist || base.venue || base.q);
  // By name: anywhere, unless "near only" is asked for
  const params: LiveSearchParams = named && !wide ? { ...base, place: undefined, radius: undefined, sort: base.sort === 'distance' ? 'date' : base.sort } : named ? { ...base, radius: s.prefs.radiusKm } : base;
  const key = JSON.stringify(params);
  const shown = s.results?.key === key ? s.results : null;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(
    (offset = 0) => {
      setLoading(true);
      setError('');
      return searchLive({ ...(JSON.parse(key) as LiveSearchParams), offset })
        .then(r => {
          const prev = s.results?.key === key ? s.results.events : [];
          const seen = new Set(prev.map(e => e.id));
          setLive({ results: { ...r, key, events: offset ? [...prev, ...r.events.filter(e => !seen.has(e.id))] : r.events } });
        })
        .catch(err => setError(err instanceof Error ? err.message : 'That search didn’t work. Try again.'))
        .finally(() => setLoading(false));
    },
    [key, s.results]
  );
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    if (shown && shown.coverage.state !== 'updating') return;
    const t = window.setTimeout(() => void loadRef.current(0), 60);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useFollowUps(shown?.coverage.state, () => void loadRef.current(0), key);

  const place = activePlace(s);
  const events = shown?.events ?? [];
  const range = s.filters.when !== 'any' && s.filters.when !== 'custom' ? whenRange(s.filters.when, new Date().toISOString().slice(0, 10)) : null;
  // By date, a heading for each month (not inside one weekend)
  const groups: { label: string; events: LiveEvent[] }[] = [];
  for (const e of events) {
    const label = params.sort === 'date' && !(range && range.to && range.to.slice(0, 7) === range.from.slice(0, 7)) ? new Date(`${e.date}T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.events.push(e);
    else groups.push({ label, events: [e] });
  }
  return (
    <div className="lve-results">
      <div className="lve-results-head">
        <span aria-live="polite">{shown ? `${shown.total.toLocaleString()} show${shown.total === 1 ? '' : 's'}` : error ? '' : 'Looking…'}</span>
        <span className="lve-h-note">{named && !wide ? 'Anywhere' : place ? `Within ${distanceText(params.radius ?? null, s.prefs.units)} of ${place.name}` : 'Anywhere'}</span>
        {named && place && (
          <button type="button" className="lve-h-action" onClick={() => setWide(w => !w)}>
            {wide ? 'Look anywhere' : `Only near ${place.name}`}
          </button>
        )}
      </div>
      {error && <p className="lve-error">{error}</p>}
      {groups.map(g => (g.label ? <Sec key={g.label} title={g.label}><Rows events={g.events} /></Sec> : <Rows key="all" events={g.events} />))}
      {shown && events.length === 0 && (
        <div className="lve-empty">
          <Ticket size={22} aria-hidden="true" />
          <p>{shown.coverage.state === 'updating' ? 'Nothing yet. Still looking.' : 'No shows found. Try more dates, a wider area, or fewer filters.'}</p>
        </div>
      )}
      {shown?.next !== null && shown?.next !== undefined && (
        <button type="button" className="lve-btn lve-more" disabled={loading} onClick={() => void load(shown.next ?? 0)}>
          {loading ? 'Loading…' : 'More shows'}
        </button>
      )}
      {shown && <CoverageNote c={shown.coverage} />}
    </div>
  );
};

/** "Were you there?" for shows you said you'd go to that have been. */
const Ask: React.FC<{ events: LiveEvent[] }> = ({ events }) => {
  const [error, setError] = useState('');
  const answer = (e: LiveEvent, went: boolean) =>
    mark(e.id, { status: went ? 'went' : null })
      .then(() => went && openLiveEvent(e.id))
      .catch(err => setError(err instanceof Error ? err.message : 'Not saved'));
  return (
    <Sec title="Were you there?">
      <ul className="lve-ask">
        {events.map(e => (
          <li key={e.id}>
            <span className="lve-ask-name">
              {liveTitle(e)}
              {e.venue && <span className="lve-row-where"> · {e.venue.name}</span>}
            </span>
            <button type="button" className="lve-btn is-main" onClick={() => void answer(e, true)}>
              I was there
            </button>
            <button type="button" className="lve-btn" onClick={() => void answer(e, false)}>
              Missed it
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="lve-error">{error}</p>}
    </Sec>
  );
};

const YourShows: React.FC<{ upcoming: LiveEvent[] }> = ({ upcoming }) => {
  const [past, setPast] = useState<MarkedShow[] | null>(null);
  const [error, setError] = useState('');
  const pastEvents = useMemo(() => (past ? past.map(p => p.event) : null), [past]);
  const history = useMarked(pastEvents);
  return (
    <Sec
      title="Your shows"
      action={{
        label: past ? 'Hide past' : 'Past shows',
        onClick: () =>
          past
            ? setPast(null)
            : void fetchMyShows()
                .then(r => setPast(r.past))
                .catch(err => setError(err instanceof Error ? err.message : 'Couldn’t load')),
      }}
    >
      {upcoming.length ? <Rows events={upcoming} art={false} showMark={false} /> : <p className="lve-quiet">Star a show and it lands here.</p>}
      {error && <p className="lve-error">{error}</p>}
      {history && (history.length ? <Rows events={history} art={false} showMark={false} /> : <p className="lve-quiet">No past shows yet.</p>)}
    </Sec>
  );
};

const Front: React.FC = () => {
  const s = useLive();
  const place = activePlace(s);
  const social = useSocialOn();
  const key = `${place?.id ?? 'any'}|${s.prefs.radiusKm}`;
  const [loadedKey, setLoadedKey] = useState(s.home ? key : '');
  const [error, setError] = useState('');
  const [finding, setFinding] = useState(false);
  const load = useCallback(() => {
    if (!s.prefsReady) return;
    fetchLiveHome(whereOf(place) , s.prefs.radiusKm)
      .then(home => {
        setLive({ home });
        setLoadedKey(key);
        setError('');
      })
      .catch(err => setError(err instanceof Error ? err.message : 'Live didn’t load. Try again.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, s.prefsReady]);
  useEffect(load, [load]);
  const h = s.home;
  useFollowUps(h?.coverage.state, load, key);

  if (!h) return error ? <p className="lve-error lve-pad">{error}</p> : <p className="lve-quiet lve-pad">Loading…</p>;
  if (!h.available) return <p className="lve-quiet lve-pad">Live isn’t available on this server yet.</p>;
  const stale = loadedKey !== key;
  const near = async () => {
    setFinding(true);
    setError('');
    try {
      setLive({ place: await locate() });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t find where you are');
    } finally {
      setFinding(false);
    }
  };
  const rail = s.signedIn;
  return (
    <div className={`lve-front${rail ? '' : ' is-single'}${stale ? ' is-stale' : ''}`}>
      <div className="lve-main">
        {error && <p className="lve-error">{error}</p>}
        {!place && (
          <div className="lve-start">
            <div>
              <h2>Shows near you</h2>
              <p>Choose a town, or use where you are now. It’s only used to look, unless you save it.</p>
            </div>
            <button type="button" className="lve-btn is-main" disabled={finding} onClick={() => void near()}>
              <MapPin size={13} /> {finding ? 'Finding you…' : 'Near me'}
            </button>
          </div>
        )}
        {h.forYou.length > 0 && (
          <Sec title="For you" note={place ? `Near ${place.name}` : undefined}>
            <Shelf events={h.forYou} />
          </Sec>
        )}
        {place && h.nearby && (
          <Sec
            title={`Near ${place.name}`}
            note={`Within ${distanceText(s.prefs.radiusKm, s.prefs.units)}`}
            action={h.nearby.total > h.nearby.events.length ? { label: `See all ${h.nearby.total.toLocaleString()}`, onClick: () => setLive({ filters: { ...s.filters, all: true } }) } : undefined}
          >
            {h.nearby.events.length ? <Rows events={h.nearby.events} /> : <p className="lve-quiet">{h.coverage.state === 'updating' ? 'Looking for shows here…' : 'Nothing listed here right now. Try a wider area.'}</p>}
          </Sec>
        )}
        {h.elsewhere.length > 0 && (
          <Sec title={place ? 'Worth the trip' : 'By artists you love'} note={place ? 'Your artists, further away' : undefined}>
            <Rows events={h.elsewhere} />
          </Sec>
        )}
        {s.signedIn && !h.forYou.length && !h.elsewhere.length && <p className="lve-quiet">No shows listed by artists in your library right now. They’ll appear here when there are.</p>}
        {!s.signedIn && (
          <p className="lve-quiet">
            <button type="button" className="lve-link" onClick={askSignIn}>
              Sign in
            </button>{' '}
            for shows by artists in your library, and to see who’s going.
          </p>
        )}
        {!place && (
          <Sec title="Browse">
            <button type="button" className="lve-btn" onClick={() => setLive({ filters: { ...s.filters, all: true } })}>
              All upcoming shows
            </button>
          </Sec>
        )}
        <CoverageNote c={h.coverage} />
      </div>
      {rail && (
        <aside className="lve-rail">
          {h.ask.length > 0 && <Ask events={h.ask} />}
          <YourShows upcoming={h.mine} />
          {social && (
            <Sec title="Friends are going">
              {h.friends.length ? <Rows events={h.friends} art={false} showMark={false} /> : <p className="lve-quiet">When friends mark shows, they show up here.</p>}
            </Sec>
          )}
        </aside>
      )}
    </div>
  );
};

export const LivePage: React.FC<{ barSlot?: React.ReactNode }> = ({ barSlot }) => {
  const s = useLive();
  useEffect(() => void loadPrefs(), [s.prefsReady]);
  const place = activePlace(s);
  const searching = isSearching(s.filters);
  return (
    <PageShell className="lve-page" title="Live" meta={place ? `${place.name}, ${place.country}` : 'Concerts and festivals'}>
      {barSlot}
      <LiveBar genres={searching ? s.results?.genres ?? [] : s.home?.nearby?.genres ?? []} />
      {!s.prefsReady ? <p className="lve-quiet lve-pad">Loading…</p> : searching ? <Results /> : <Front />}
    </PageShell>
  );
};
