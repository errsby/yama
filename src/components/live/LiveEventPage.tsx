/** One show (/live/<id>): the bill, when and where, who is going, your mark, tickets, calendar and other dates. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarPlus, Check, ChevronRight, ExternalLink, MapPin, Send, Share2, Star, Ticket } from 'lucide-react';
import type { RateScale } from '../../types';
import { fetchLiveEvent, type AttendancePatch, type LiveEventPageData } from '../../api';
import {
  LIVE_NOTE_MAX, LIVE_STATUS_TEXT, distanceText, eventIcs, liveDateText, liveTitle, liveWhenText, priceText, venueCity, venueMapUrl, type LiveAudience, type LiveEvent,
} from '../../services/live';
import { formatRatingShort } from '../../ratingUtils';
import { onViewerChange } from '../../services/viewerCaches';
import { openShareModal, type ShareTarget } from '../../services/shareStore';
import { CoverArt } from '../CoverArt';
import { PageSwitch } from '../PageShell';
import { RatingControl } from '../RatingControl';
import { ReactionBar } from '../social/SocialPieces';
import { openMusic, openProfileAt } from '../social/profileNav';
import { useSocialOn } from '../social/socialMode';
import { Sec, ShowArt, ShowRow, StatusTag, askSignIn } from './LivePieces';
import { activePlace, loadPrefs, mark, openLive, useLive, useMarked, whereOf } from './liveStore';
import './live.css';

const cache = new Map<string, LiveEventPageData>();
onViewerChange(() => cache.clear());

export const showShareTarget = (e: LiveEvent): ShareTarget => ({
  type: 'event',
  title: liveTitle(e),
  artist: '',
  album: [e.venue?.name, e.venue?.city].filter(Boolean).join(', '),
  cover_url: e.image || e.artists[0]?.image || undefined,
  eventId: e.id,
  when: liveWhenText(e),
});

function saveIcs(e: LiveEvent): void {
  const url = URL.createObjectURL(new Blob([eventIcs(e, window.location.origin)], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${liveTitle(e).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'show'}.ics`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const AUDIENCES: { key: LiveAudience | null; label: string }[] = [
  { key: null, label: 'Your default' },
  { key: 'friends', label: 'Friends' },
  { key: 'public', label: 'Everyone' },
  { key: 'self', label: 'Only you' },
];

/** Interested / Going, then who sees it. After the show: "I was there", a rating and a note. */
const YourMark: React.FC<{ e: LiveEvent; scale: RateScale; social: boolean }> = ({ e, scale, social }) => {
  const { signedIn, prefsReady } = useLive();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(e.mine?.note ?? '');
  useEffect(() => setNote(e.mine?.note ?? ''), [e.mine?.note]);
  const save = async (patch: AttendancePatch) => {
    if (prefsReady && !signedIn) return askSignIn();
    setBusy(true);
    setError('');
    try {
      await mark(e.id, patch);
    } catch (err) {
      if ((err as { status?: number }).status === 401) askSignIn();
      else setError(err instanceof Error ? err.message : 'Not saved');
    } finally {
      setBusy(false);
    }
  };
  const m = e.mine;
  const off = e.status === 'cancelled';
  const pick = (status: 'interested' | 'going' | 'went') => void save({ status: m?.status === status ? null : status });
  return (
    <div className="lve-yours">
      <div className="lve-yours-line" role="group" aria-label="Your plans">
        {e.past ? (
          !off && (
            <button type="button" className={`lve-btn is-big${m?.status === 'went' ? ' is-chosen' : ''}`} disabled={busy} aria-pressed={m?.status === 'went'} onClick={() => pick('went')}>
              <Check size={14} /> I was there
            </button>
          )
        ) : (
          <>
            <button type="button" className={`lve-btn is-big${m?.status === 'interested' ? ' is-chosen' : ''}`} disabled={busy || (off && !m)} aria-pressed={m?.status === 'interested'} onClick={() => pick('interested')}>
              <Star size={14} fill={m?.status === 'interested' ? 'currentColor' : 'none'} /> Interested
            </button>
            <button type="button" className={`lve-btn is-big${m?.status === 'going' ? ' is-chosen' : ''}`} disabled={busy || (off && !m)} aria-pressed={m?.status === 'going'} onClick={() => pick('going')}>
              <Check size={14} /> Going
            </button>
          </>
        )}
        {e.ticketUrl && !e.past && (
          <a className="lve-btn is-big is-main" href={e.ticketUrl} target="_blank" rel="noopener noreferrer">
            <Ticket size={14} /> {e.sale === 'free' ? 'Free entry' : 'Tickets'} <ExternalLink size={11} />
          </a>
        )}
      </div>
      {error && <p className="lve-error">{error}</p>}
      {m && social && (
        <div className="lve-yours-more">
          <span className="lve-quiet">Who sees this</span>
          <div className="lve-chips" role="radiogroup" aria-label="Who sees this">
            {AUDIENCES.map(a => (
              <button key={a.label} type="button" role="radio" aria-checked={m.audience === a.key} disabled={busy} className={`lve-chip${m.audience === a.key ? ' is-on' : ''}`} onClick={() => void save({ audience: a.key })}>
                {a.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {m && social && !e.past && (
        <div className="lve-yours-more">
          <span>
            Looking for company
            <span className="lve-quiet"> · tells the people who see this that you’d like someone to go with</span>
          </span>
          <PageSwitch label="Looking for company" checked={m.company} disabled={busy} onChange={company => void save({ company })} />
        </div>
      )}
      {m?.status === 'went' && (
        <div className="lve-after">
          <span className="lve-after-rate">
            How was it? <RatingControl rating={m.rating} scale={scale} variant="pill" size="md" onChange={rating => void save({ rating })} />
          </span>
          <input
            className="lve-input"
            maxLength={LIVE_NOTE_MAX}
            placeholder="A line about the night (optional)"
            aria-label="Note about the show"
            value={note}
            onChange={ev => setNote(ev.target.value)}
            onKeyDown={ev => ev.key === 'Enter' && ev.currentTarget.blur()}
            onBlur={() => note.trim() !== m.note && void save({ note: note.trim() })}
          />
        </div>
      )}
    </div>
  );
};

const STATUS_WORD = { going: 'Going', interested: 'Interested', went: 'Was there' } as const;

const People: React.FC<{ e: LiveEvent; reactions: LiveEventPageData['reactions']; scale: RateScale }> = ({ e, reactions, scale }) => (
  <ul className="lve-people">
    {e.people.map(p => (
      <li key={p.username}>
        <button type="button" className="lve-person" onClick={() => openProfileAt(p.username)}>
          <CoverArt src={p.avatarUrl || null} alt="" size={30} type="artist" seed={p.username} rounded="full" />
          <span className="lve-row-text">
            <span className="lve-person-name">{p.displayName || `@${p.username}`}</span>
            <span className="lve-row-where">
              {STATUS_WORD[p.status]}
              {typeof p.rating === 'number' && ` · ${formatRatingShort(p.rating, scale)}`}
              {p.company && <span className="lve-company"> · wants company</span>}
            </span>
            {p.note && <span className="lve-person-note">“{p.note}”</span>}
          </span>
        </button>
        <ReactionBar owner={p.username} target={{ type: 'event', id: e.id }} summary={reactions[p.username]} />
      </li>
    ))}
  </ul>
);

export const LiveEventPage: React.FC<{ id: string; scale: RateScale; barSlot?: React.ReactNode; onLoaded?: (id: string, e: LiveEvent) => void }> = ({ id, scale, barSlot, onLoaded }) => {
  const s = useLive();
  const social = useSocialOn();
  const [data, setData] = useState<LiveEventPageData | null>(() => cache.get(id) ?? null);
  const [error, setError] = useState('');
  const place = activePlace(s);
  const load = useCallback(() => {
    setError('');
    fetchLiveEvent(id, whereOf(place))
      .then(d => {
        cache.set(id, d);
        setData(d);
        onLoaded?.(id, d.event);
      })
      .catch(err => setError(err instanceof Error ? err.message : 'This show didn’t load'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, place?.id, s.signedIn]);
  useEffect(() => void loadPrefs(), [s.prefsReady]);
  useEffect(() => {
    setData(cache.get(id) ?? null);
    if (s.prefsReady) load();
  }, [id, load, s.prefsReady]);
  const only = useMemo(() => (data ? [data.event] : null), [data]);
  const current = useMarked(only)?.[0];
  const more = useMarked(data?.more ?? null);
  const e = current && (current.id === id || data?.event.id === current.id) ? current : null;

  const crumbs = (
    <nav className="unified-crumbs lve-crumbs" aria-label="Breadcrumb">
      <button type="button" className="crumb-link root-crumb soc-crumb-button" onClick={() => openLive()}>
        <Ticket size={13} style={{ marginRight: 4 }} />
        <span>Live</span>
      </button>
      <span className="crumb-sep">/</span>
      <b className="crumb-current" aria-current="page">
        {e ? liveTitle(e) : 'Show'}
      </b>
    </nav>
  );
  if (!e)
    return (
      <div className="page-shell page-enter lve-page">
        {crumbs}
        {barSlot}
        {error ? (
          <div className="lve-empty">
            <Ticket size={22} aria-hidden="true" />
            <p>{error}</p>
            <button type="button" className="lve-btn" onClick={() => openLive()}>
              Open Live
            </button>
          </div>
        ) : (
          <p className="lve-quiet lve-pad">Loading…</p>
        )}
      </div>
    );
  const v = e.venue;
  const heads = e.artists.filter(a => a.headliner);
  const rest = e.artists.filter(a => !a.headliner);
  const price = priceText(e.price, e.sale);
  const saleText = e.sale === 'soon' ? `On sale ${e.onSaleAt ? new Date(e.onSaleAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'soon'}` : e.sale === 'offsale' ? 'Not on sale' : '';
  const facts: [string, React.ReactNode][] = [
    ['When', liveWhenText(e, { tba: true })],
    ...(e.previousDate && e.previousDate !== e.date ? [['Was', liveDateText(e.previousDate)] as [string, React.ReactNode]] : []),
    ...(v ? [['Where', [v.name, v.address, venueCity(v)].filter(Boolean).join(', ')] as [string, React.ReactNode]] : []),
    ...(e.distanceKm !== null && place ? [['Distance', `${distanceText(e.distanceKm, s.prefs.units)} from ${place.name}`] as [string, React.ReactNode]] : []),
    ...(price ? [['Price', e.sale === 'free' ? price : `${price} before fees`] as [string, React.ReactNode]] : []),
    ...(saleText ? [['Tickets', saleText] as [string, React.ReactNode]] : []),
    ...(e.genre ? [['Genre', e.genre] as [string, React.ReactNode]] : []),
  ];
  const share = showShareTarget(e);
  const artist = (a: LiveEvent['artists'][number]) => (
    <li key={a.name}>
      <button type="button" className={`lve-artist${a.headliner ? ' is-head' : ''}`} onClick={() => openMusic({ type: 'artist', name: a.name, artist: a.name })}>
        <CoverArt src={a.image || null} alt="" size={a.headliner ? 44 : 32} type="artist" seed={a.name} rounded="full" heal={{ kind: 'artist', artist: a.name }} />
        <span className="lve-row-text">
          <span className="lve-person-name">{a.name}</span>
          {a.inLibrary && <span className="lve-row-where">In your library</span>}
        </span>
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </li>
  );
  return (
    <div className="page-shell page-enter lve-page">
      {crumbs}
      {barSlot}
      <header className="lve-hero">
        <ShowArt e={e} size={132} rounded={12} />
        <div className="lve-hero-text">
          <h1>{liveTitle(e)}</h1>
          <p className="lve-hero-when">{liveWhenText(e, { tba: true })}</p>
          <p className="lve-hero-where">{v ? [v.name, venueCity(v)].filter(Boolean).join(', ') : 'Venue to be announced'}</p>
          <StatusTag e={e} />
        </div>
      </header>
      {e.example && <p className="lve-banner">This is an example for development, not a real show.</p>}
      {e.status !== 'scheduled' && (
        <p className={`lve-banner is-${e.status}`}>
          {e.status === 'rescheduled' && e.previousDate
            ? `Moved from ${liveDateText(e.previousDate)} to ${liveDateText(e.date)}.`
            : e.status === 'postponed'
              ? 'Postponed. A new date hasn’t been announced.'
              : `${LIVE_STATUS_TEXT[e.status]}.`}
        </p>
      )}
      <div className="lve-actions">
        <YourMark e={e} scale={scale} social={social} />
        <div className="lve-yours-line">
          {!e.past && e.status !== 'cancelled' && (
            <button type="button" className="lve-btn" onClick={() => saveIcs(e)}>
              <CalendarPlus size={13} /> Add to calendar
            </button>
          )}
          {social && (
            <button type="button" className="lve-btn" onClick={() => openShareModal(share, 'friends')}>
              <Send size={13} /> Send to friends
            </button>
          )}
          <button type="button" className="lve-btn" onClick={() => openShareModal(share)}>
            <Share2 size={13} /> Share
          </button>
        </div>
      </div>
      <div className="lve-front">
        <div className="lve-main">
          <Sec title="Line-up">
            {e.artists.length ? (
              <ul className="lve-bill">
                {heads.map(artist)}
                {rest.map(artist)}
              </ul>
            ) : (
              <p className="lve-quiet">Not announced yet.</p>
            )}
          </Sec>
          {social && (
            <Sec title={e.past ? 'Who was there' : 'Who’s going'}>
              {e.people.length ? <People e={e} reactions={data?.reactions ?? {}} scale={scale} /> : <p className="lve-quiet">{e.past ? 'No one you know has said so.' : 'No friends yet. Send it to one.'}</p>}
            </Sec>
          )}
          {data && data.more.length > 0 && (
            <Sec title={`More from ${heads[0]?.name ?? liveTitle(e)}`}>
              <ul className="lve-rows">
                {(more ?? data.more).map((x, i) => (
                  <ShowRow key={x.id} e={x} index={i} art={false} />
                ))}
              </ul>
            </Sec>
          )}
        </div>
        <aside className="lve-rail">
          <Sec title="Details">
            <dl className="lve-facts">
              {facts.map(([k, val]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{val}</dd>
                </div>
              ))}
            </dl>
            {v && (
              <div className="lve-yours-line">
                <a className="lve-btn" href={venueMapUrl(v)} target="_blank" rel="noopener noreferrer">
                  <MapPin size={13} /> Map
                </a>
                <button type="button" className="lve-btn" onClick={() => openLive({ venue: v.id, venueName: v.name })}>
                  More at this venue
                </button>
              </div>
            )}
          </Sec>
          {e.sources.length > 0 && (
            <p className="lve-coverage">
              Listed by{' '}
              {e.sources.map((x, i) => (
                <React.Fragment key={x.provider}>
                  {i > 0 && ' and '}
                  {x.url ? (
                    <a href={x.url} target="_blank" rel="noopener noreferrer">
                      {x.label}
                    </a>
                  ) : (
                    x.label
                  )}
                </React.Fragment>
              ))}
              . Check with the venue before you travel.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
};
