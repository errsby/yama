/** The Live page's controls: what (artist, venue, festival), where (place and radius), when, and the rest. */
import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Globe, Home, LocateFixed, MapPin, Search, SlidersHorizontal, X } from 'lucide-react';
import { suggestLive, type LiveSuggestions } from '../../api';
import { RADIUS_STEPS, WHEN_OPTIONS, fromUnit, liveDateText, placeText, toUnit, type LivePlace } from '../../services/live';
import { NO_FILTERS, activePlace, changePrefs, isSearching, locate, openLiveEvent, setLive, useLive, type LiveFilters } from './liveStore';

/** A small anchored popover that closes on Esc, a click outside, or its own choice. */
const usePop = () => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent) {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        setOpen(false);
      } else if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', close, true);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('keydown', close, true);
    };
  }, [open]);
  return { open, setOpen, ref };
};

export const setFilters = (patch: Partial<LiveFilters>, base: LiveFilters) => setLive({ filters: { ...base, ...patch } });

const useSuggestions = (text: string, on: boolean) => {
  const [data, setData] = useState<{ q: string; s: LiveSuggestions } | null>(null);
  useEffect(() => {
    const q = text.trim();
    if (!on || q.length < 2) return setData(null);
    let live = true;
    const t = window.setTimeout(() => {
      suggestLive(q)
        .then(s => live && setData({ q, s }))
        .catch(() => live && setData(null));
    }, 160);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [text, on]);
  return on && data ? data.s : null;
};

type Option = { key: string; group: string; title: string; sub: string; pick: () => void };

const SearchBox: React.FC = () => {
  const { filters } = useLive();
  const shown = filters.artist || filters.venueName || filters.q;
  const [text, setText] = useState(shown);
  const [at, setAt] = useState(-1);
  const pop = usePop();
  const typed = useRef(shown);
  // Cleared or changed from elsewhere (an artist page, Back)
  useEffect(() => {
    if (shown !== typed.current) setText((typed.current = shown));
  }, [shown]);
  const sug = useSuggestions(text, pop.open);
  const search = (patch: Partial<LiveFilters>, label: string) => {
    typed.current = label;
    setText(label);
    setAt(-1);
    pop.setOpen(false);
    setFilters({ q: '', artist: '', mbid: '', venue: '', venueName: '', all: false, ...patch }, filters);
  };
  const options: Option[] = sug
    ? [
        ...sug.artists.map(a => ({
          key: `a${a.name}${a.mbid}`,
          group: 'Artists',
          title: a.name,
          sub: a.shows ? `${a.shows} show${a.shows === 1 ? '' : 's'}` : 'In your library',
          pick: () => search({ artist: a.name, mbid: a.mbid }, a.name),
        })),
        ...sug.festivals.map(f => ({ key: f.id, group: 'Festivals', title: f.name, sub: liveDateText(f.date), pick: () => (pop.setOpen(false), openLiveEvent(f.id)) })),
        ...sug.venues.map(v => ({ key: v.id, group: 'Venues', title: v.name, sub: v.city, pick: () => search({ venue: v.id, venueName: v.name }, v.name) })),
        ...sug.places.slice(0, 4).map(p => ({
          key: `p${p.id}`,
          group: 'Places',
          title: p.name,
          sub: [p.region, p.country].filter(Boolean).join(', '),
          pick: () => {
            search({ all: true }, '');
            setLive({ place: p });
          },
        })),
      ]
    : [];
  const submit = () => {
    const o = options[at];
    if (o) o.pick();
    else search({ q: text.trim() }, text.trim());
  };
  return (
    <div className="lve-find" ref={pop.ref}>
      <Search size={14} aria-hidden="true" />
      <input
        type="search"
        value={text}
        placeholder="Artist, venue, festival or city"
        aria-label="Search live shows"
        role="combobox"
        aria-expanded={pop.open && options.length > 0}
        aria-controls="lve-suggest"
        onFocus={() => pop.setOpen(true)}
        onChange={e => {
          setText(e.target.value);
          setAt(-1);
          pop.setOpen(true);
          if (!e.target.value && shown) search({}, '');
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') submit();
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const n = options.length;
            if (n) setAt(i => (e.key === 'ArrowDown' ? (i + 1) % n : (i <= 0 ? n : i) - 1));
          }
        }}
      />
      {text && (
        <button type="button" className="lve-find-clear" aria-label="Clear search" onClick={() => search({}, '')}>
          <X size={13} />
        </button>
      )}
      {pop.open && options.length > 0 && (
        <ul className="lve-pop lve-suggest" id="lve-suggest" role="listbox">
          {options.map((o, i) => (
            <React.Fragment key={o.key}>
              {options[i - 1]?.group !== o.group && <li className="lve-pop-label">{o.group}</li>}
              <li role="option" aria-selected={i === at}>
                <button type="button" className={`lve-opt${i === at ? ' is-at' : ''}`} onClick={o.pick}>
                  <span className="lve-opt-title">{o.title}</span>
                  <span className="lve-opt-sub">{o.sub}</span>
                </button>
              </li>
            </React.Fragment>
          ))}
        </ul>
      )}
    </div>
  );
};

/** Picks a town by name. Used on the page and in Settings. */
export const PlaceSearch: React.FC<{ onPick: (p: LivePlace) => void; autoFocus?: boolean }> = ({ onPick, autoFocus }) => {
  const [text, setText] = useState('');
  const sug = useSuggestions(text, true);
  return (
    <>
      <input
        className="lve-input"
        type="search"
        autoFocus={autoFocus}
        placeholder="Town or city"
        aria-label="Town or city"
        value={text}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => {
          const first = sug?.places[0];
          if (e.key === 'Enter' && first) onPick(first);
        }}
      />
      {sug && (
        <ul className="lve-places">
          {sug.places.map(p => (
            <li key={p.id}>
              <button type="button" className="lve-opt" onClick={() => onPick(p)}>
                <span className="lve-opt-title">{p.name}</span>
                <span className="lve-opt-sub">{[p.region, p.country].filter(Boolean).join(', ')}</span>
              </button>
            </li>
          ))}
          {sug.places.length === 0 && <li className="lve-quiet">No town by that name.</li>}
        </ul>
      )}
    </>
  );
};

const PlaceButton: React.FC = () => {
  const s = useLive();
  const place = activePlace(s);
  const pop = usePop();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const choose = (p: LivePlace | null) => {
    setLive({ place: p });
    setError('');
    pop.setOpen(false);
  };
  const here = async () => {
    setBusy(true);
    setError('');
    try {
      choose(await locate());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t find where you are');
    } finally {
      setBusy(false);
    }
  };
  const save = async (p: LivePlace | null) => {
    setError('');
    try {
      await changePrefs({ home: p });
      if (p) choose(p);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Not saved');
    }
  };
  const home = s.prefs.home;
  return (
    <div className="lve-anchor" ref={pop.ref}>
      <button type="button" className={`lve-btn is-place${pop.open ? ' is-open' : ''}`} aria-expanded={pop.open} onClick={() => pop.setOpen(o => !o)}>
        {place ? <MapPin size={13} /> : <Globe size={13} />}
        <span>{place ? place.name : 'Anywhere'}</span>
        <ChevronDown size={12} />
      </button>
      {pop.open && (
        <div className="lve-pop lve-place-pop" role="dialog" aria-label="Where">
          <PlaceSearch onPick={choose} autoFocus />
          <button type="button" className="lve-opt" disabled={busy} onClick={() => void here()}>
            <LocateFixed size={13} />
            <span className="lve-opt-title">{busy ? 'Finding you…' : 'Near me'}</span>
          </button>
          {home && (
            <button type="button" className="lve-opt" onClick={() => choose(home)}>
              <Home size={13} />
              <span className="lve-opt-title">{home.name}</span>
              <span className="lve-opt-sub">Saved</span>
            </button>
          )}
          <button type="button" className="lve-opt" onClick={() => choose(null)}>
            <Globe size={13} />
            <span className="lve-opt-title">Anywhere</span>
          </button>
          {place && place.id !== home?.id && (
            <button type="button" className="lve-save-place" onClick={() => void save(place)}>
              Save {place.name} as your place
            </button>
          )}
          {error && <p className="lve-error">{error}</p>}
          <p className="lve-quiet">Your device’s position is rounded to about 5 km before it’s used, and never saved.</p>
        </div>
      )}
    </div>
  );
};

const Radius: React.FC = () => {
  const s = useLive();
  const [error, setError] = useState('');
  if (!activePlace(s)) return null;
  const { units, radiusKm } = s.prefs;
  const now = Math.round(toUnit(radiusKm, units));
  const steps = [...new Set([...RADIUS_STEPS, now])].sort((a, b) => a - b);
  const save = (patch: { radiusKm?: number; units?: 'km' | 'mi' }) => {
    setError('');
    changePrefs(patch).catch(err => setError(err instanceof Error ? err.message : 'Not saved'));
  };
  return (
    <>
      <label className="lve-select" title={error || 'How far to look'}>
        <span className="lve-sr">Within</span>
        <select value={now} onChange={e => save({ radiusKm: Math.round(fromUnit(Number(e.target.value), units)) })}>
          {steps.map(n => (
            <option key={n} value={n}>
              Within {n} {units}
            </option>
          ))}
        </select>
        <ChevronDown size={12} />
      </label>
      <button type="button" className="lve-units" title={units === 'km' ? 'Show miles' : 'Show kilometres'} onClick={() => save({ units: units === 'km' ? 'mi' : 'km' })}>
        {units === 'km' ? 'km' : 'mi'}
      </button>
      {error && <span className="lve-error">{error}</span>}
    </>
  );
};

const Toggle: React.FC<{ on: boolean; label: string; onClick: () => void }> = ({ on, label, onClick }) => (
  <button type="button" className={`lve-chip${on ? ' is-on' : ''}`} aria-pressed={on} onClick={onClick}>
    {label}
  </button>
);

const More: React.FC<{ genres: string[] }> = ({ genres }) => {
  const { filters: f } = useLive();
  const pop = usePop();
  const n = [f.onsale, f.free, f.kind, f.genre].filter(Boolean).length;
  return (
    <div className="lve-anchor" ref={pop.ref}>
      <button type="button" className={`lve-btn${pop.open ? ' is-open' : ''}`} aria-expanded={pop.open} onClick={() => pop.setOpen(o => !o)}>
        <SlidersHorizontal size={13} />
        <span>Filters{n ? ` · ${n}` : ''}</span>
      </button>
      {pop.open && (
        <div className="lve-pop lve-more-pop" role="dialog" aria-label="Filters">
          <p className="lve-pop-label">Type</p>
          <div className="lve-chips">
            <Toggle label="Concerts" on={f.kind === 'concert'} onClick={() => setFilters({ kind: f.kind === 'concert' ? '' : 'concert' }, f)} />
            <Toggle label="Festivals" on={f.kind === 'festival'} onClick={() => setFilters({ kind: f.kind === 'festival' ? '' : 'festival' }, f)} />
          </div>
          <p className="lve-pop-label">Tickets</p>
          <div className="lve-chips">
            <Toggle label="On sale" on={f.onsale} onClick={() => setFilters({ onsale: !f.onsale }, f)} />
            <Toggle label="Free" on={f.free} onClick={() => setFilters({ free: !f.free }, f)} />
          </div>
          {(genres.length > 0 || f.genre) && (
            <>
              <p className="lve-pop-label">Genre</p>
              <div className="lve-chips">
                {[...new Set([...(f.genre ? [f.genre] : []), ...genres])].slice(0, 16).map(g => (
                  <Toggle key={g} label={g} on={f.genre === g} onClick={() => setFilters({ genre: f.genre === g ? '' : g }, f)} />
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export const LiveBar: React.FC<{ genres: string[] }> = ({ genres }) => {
  const s = useLive();
  const f = s.filters;
  const near = Boolean(activePlace(s));
  const sort = f.sort === 'distance' && !near ? 'date' : f.sort;
  return (
    <div className="lve-bar">
      <div className="lve-bar-line">
        <SearchBox />
        <PlaceButton />
        <Radius />
      </div>
      <div className="lve-bar-line">
        <div className="lve-chips" role="group" aria-label="When">
          {WHEN_OPTIONS.map(w => (
            <Toggle key={w.key} label={w.label} on={f.when === w.key} onClick={() => setFilters({ when: w.key }, f)} />
          ))}
        </div>
        {f.when === 'custom' && (
          <span className="lve-dates">
            <input className="lve-input" type="date" aria-label="From" value={f.from} max={f.to || undefined} onChange={e => setFilters({ from: e.target.value }, f)} />
            <input className="lve-input" type="date" aria-label="To" value={f.to} min={f.from || undefined} onChange={e => setFilters({ to: e.target.value }, f)} />
          </span>
        )}
        <span className="lve-bar-gap" />
        {s.signedIn && (
          <div className="lve-chips">
            <Toggle label="From my library" on={f.library} onClick={() => setFilters({ library: !f.library }, f)} />
            <Toggle label="Friends interested" on={f.friends} onClick={() => setFilters({ friends: !f.friends }, f)} />
          </div>
        )}
        <More genres={genres} />
        {isSearching(f) && (
          <>
            <label className="lve-select">
              <span className="lve-sr">Sort by</span>
              <select value={sort} onChange={e => setFilters({ sort: e.target.value as LiveFilters['sort'] }, f)}>
                <option value="date">By date</option>
                {near && <option value="distance">Nearest first</option>}
                <option value="relevance">Best for you</option>
              </select>
              <ChevronDown size={12} />
            </label>
            <button type="button" className="lve-chip is-clear" onClick={() => setLive({ filters: NO_FILTERS })}>
              Clear
            </button>
          </>
        )}
      </div>
    </div>
  );
};

export const placeLine = (p: LivePlace) => placeText(p);
