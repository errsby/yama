/**
 * The pieces shows are drawn with everywhere: on the Live page, artist pages, profiles.
 *
 *   <ShowRow>     one line: date, picture, who, where, who is going, your mark
 *   <ShowCard>    an upright card for a sideways shelf
 *   <Going>       faces and "Ada and Ben are going"
 *   <MarkButton>  Interested, one tap (and the full choice on the show's page)
 */
import React, { useState } from 'react';
import { Check, Star } from 'lucide-react';
import {
  LIVE_STATUS_TEXT, distanceText, liveDateText, liveDay, liveMonth, liveTitle, peopleText, priceText, venueCity, type LiveEvent, type LivePerson,
} from '../../services/live';
import { livePath } from '../../services/live';
import { CoverArt } from '../CoverArt';
import { mark, openLiveEvent, useLive } from './liveStore';
import './live.css';

const SIGN_IN_EVENT = 'yama:sign-in';
export const askSignIn = () => window.dispatchEvent(new CustomEvent(SIGN_IN_EVENT));

/** The headliner's own picture is looked for when the listing has none. */
export const ShowArt: React.FC<{ e: LiveEvent; size: number; rounded?: number }> = ({ e, size, rounded = 6 }) => {
  const lead = e.artists.find(a => a.headliner) ?? e.artists[0];
  return (
    <CoverArt
      src={e.image || lead?.image || null}
      alt=""
      size={size}
      type="artist"
      seed={lead?.name || e.name}
      rounded={rounded}
      heal={lead && e.kind !== 'festival' ? { kind: 'artist', artist: lead.name } : null}
    />
  );
};

export const DateBlock: React.FC<{ e: Pick<LiveEvent, 'date' | 'status'> }> = ({ e }) => (
  <span className={`lve-date${e.status === 'cancelled' ? ' is-off' : ''}`} aria-hidden="true">
    <span className="lve-date-month">{liveMonth(e.date)}</span>
    <span className="lve-date-day">{liveDay(e.date)}</span>
  </span>
);

export const Faces: React.FC<{ people: LivePerson[]; size?: number; max?: number }> = ({ people, size = 18, max = 4 }) => (
  <span className="lve-faces" aria-hidden="true">
    {people.slice(0, max).map(p => (
      <CoverArt key={p.username} src={p.avatarUrl || null} alt="" size={size} type="artist" seed={p.username} rounded="full" />
    ))}
  </span>
);

export const Going: React.FC<{ e: LiveEvent }> = ({ e }) => {
  const text = peopleText(e.people, e.past);
  if (!text) return null;
  const company = e.people.filter(p => p.company);
  return (
    <span className="lve-going">
      <Faces people={e.people} />
      <span className="lve-going-text">
        {text}
        {company.length > 0 && !e.past && <span className="lve-company"> · {company.length === 1 ? `${company[0]!.displayName} wants company` : 'some want company'}</span>}
      </span>
    </span>
  );
};

export const StatusTag: React.FC<{ e: LiveEvent }> = ({ e }) => {
  const text = LIVE_STATUS_TEXT[e.status];
  return (
    <>
      {text && <span className={`lve-tag is-${e.status}`}>{text}</span>}
      {e.example && <span className="lve-tag is-example">Example</span>}
    </>
  );
};

/** One tap: interested, or not. Going, and who sees it, are on the show's page. */
export const MarkButton: React.FC<{ e: LiveEvent }> = ({ e }) => {
  const { signedIn, prefsReady } = useLive();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (e.past && !e.mine) return null;
  const status = e.mine?.status;
  const label = status === 'going' ? 'Going' : status === 'went' ? 'I was there' : 'Interested';
  const tap = async (ev: React.MouseEvent) => {
    ev.stopPropagation();
    if (prefsReady && !signedIn) return askSignIn();
    // Going and "I was there" say more than one tap should undo
    if (status === 'going' || status === 'went') return openLiveEvent(e.id);
    setBusy(true);
    setError('');
    try {
      await mark(e.id, { status: status === 'interested' ? null : 'interested' });
    } catch (err) {
      if ((err as { status?: number }).status === 401) askSignIn();
      else {
        setError(err instanceof Error ? err.message : 'Not saved');
        window.setTimeout(() => setError(''), 4000);
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className={`lve-mark${status ? ` is-on is-${status}` : ''}`} disabled={busy} aria-pressed={Boolean(status)} title={error || label} aria-label={`${label}: ${liveTitle(e)}`} onClick={tap}>
      {status === 'going' || status === 'went' ? <Check size={13} strokeWidth={2.6} /> : <Star size={13} fill={status ? 'currentColor' : 'none'} />}
      <span className="lve-mark-text">{error ? 'Not saved' : label}</span>
    </button>
  );
};

const linkProps = (e: LiveEvent) => ({
  href: livePath(e.id),
  onClick: (ev: React.MouseEvent) => {
    if (ev.shiftKey || ev.altKey || ev.button !== 0) return;
    ev.preventDefault();
    openLiveEvent(e.id, ev.metaKey || ev.ctrlKey);
  },
});

export const ShowRow: React.FC<{ e: LiveEvent; art?: boolean; showMark?: boolean; index?: number }> = ({ e, art = true, showMark = true, index = 0 }) => {
  const { prefs } = useLive();
  const where = [e.venue?.name, venueCity(e.venue)].filter(Boolean).join(' · ');
  const support = e.kind === 'festival' ? e.artists.slice(0, 4).map(a => a.name) : e.artists.filter(a => !a.headliner).slice(0, 3).map(a => a.name);
  const facts = [e.time && !e.endDate ? e.time : '', distanceText(e.distanceKm, prefs.units), priceText(e.price, e.sale)].filter(Boolean);
  return (
    <li className={`lve-row${e.status === 'cancelled' ? ' is-off' : ''}`} style={{ animationDelay: `${Math.min(index, 12) * 18}ms` }}>
      <a className="lve-row-link" {...linkProps(e)} aria-label={`${liveTitle(e)}, ${liveDateText(e.date)}${where ? `, ${where}` : ''}`}>
        <DateBlock e={e} />
        {art && <ShowArt e={e} size={46} />}
        <span className="lve-row-text">
          <span className="lve-row-title">
            <span className="lve-row-name">{liveTitle(e)}</span>
            <StatusTag e={e} />
          </span>
          <span className="lve-row-where">{where || 'Venue to be announced'}</span>
          {(facts.length > 0 || support.length > 0) && <span className="lve-row-facts">{[...facts, support.length ? `${e.kind === 'festival' ? '' : 'with '}${support.join(', ')}` : ''].filter(Boolean).join(' · ')}</span>}
          {e.reason && <span className="lve-reason">{e.reason}</span>}
          <Going e={e} />
        </span>
      </a>
      {showMark && <MarkButton e={e} />}
    </li>
  );
};

export const ShowCard: React.FC<{ e: LiveEvent; index?: number }> = ({ e, index = 0 }) => {
  const { prefs } = useLive();
  return (
    <li className="lve-card" style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}>
      <a className="lve-card-link" {...linkProps(e)}>
        <span className="lve-card-art">
          <ShowArt e={e} size={176} rounded={10} />
          <DateBlock e={e} />
        </span>
        <span className="lve-card-title">{liveTitle(e)}</span>
        <span className="lve-card-sub">{[e.venue?.name, e.venue?.city].filter(Boolean).join(', ') || 'Venue to be announced'}</span>
        <span className="lve-card-sub">{[distanceText(e.distanceKm, prefs.units), LIVE_STATUS_TEXT[e.status], e.example ? 'Example' : ''].filter(Boolean).join(' · ')}</span>
        {e.reason && <span className="lve-reason">{e.reason}</span>}
        <Going e={e} />
      </a>
    </li>
  );
};

export const Sec: React.FC<{ title: string; note?: string; action?: { label: string; onClick: () => void }; children: React.ReactNode }> = ({ title, note, action, children }) => (
  <section className="lve-sec">
    <div className="lve-h">
      <h2>{title}</h2>
      {note && <span className="lve-h-note">{note}</span>}
      {action && (
        <button type="button" className="lve-h-action" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
    {children}
  </section>
);
