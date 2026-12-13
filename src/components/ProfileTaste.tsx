import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, Award, Heart, Scale, Sparkles, Users } from 'lucide-react';
import type { RateScale } from '../types';
import { formatRatingShort } from '../ratingUtils';
import { fetchTasteMatch, fetchTastePeople, type TasteMatch, type TastePerson, type TasteRow } from '../api';
import type { ArtNeed } from '../services/artHeal';
import { CoverArt } from './CoverArt';
import { onViewerChange } from '../services/viewerCaches';
import './ProfileOverview.css';
import './ProfileTaste.css';

/**
 * Taste match on someone else's profile: the header badge ("82% match · 34 in common") and the Taste
 * tab (cards in the overview's style). Also the "People with your taste" Index page.
 * The server compares only ratings the person lets you see; signed out, both ask you to sign in.
 */

const SIGN_IN_EVENT = 'yama:sign-in';
const OPEN_PROFILE_EVENT = 'yama:open-profile';
const signIn = () => window.dispatchEvent(new CustomEvent(SIGN_IN_EVENT));

/** An item a Taste row opens: your own copy when you have one, else its page. */
export interface TasteOpenTarget {
  kind: TasteRow['kind'];
  name: string;
  artist: string;
  album: string;
}

export type TasteState = { status: 'signed-out' } | { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: TasteMatch };

const CACHE_MS = 60 * 1000;
const tasteCache = new Map<string, { at: number; data: TasteMatch }>();
onViewerChange(() => tasteCache.clear());

/** The taste match with this person, loaded when the profile opens (shared by the badge and the tab). */
export function useTasteMatch(username: string, signedIn: boolean, enabled: boolean): TasteState {
  const key = username.toLowerCase();
  const [state, setState] = useState<TasteState>(() => {
    const hit = tasteCache.get(key);
    return hit ? { status: 'ready', data: hit.data } : { status: 'loading' };
  });
  useEffect(() => {
    if (!enabled) {
      setState({ status: 'loading' });
      return;
    }
    if (!signedIn) {
      setState({ status: 'signed-out' });
      return;
    }
    const hit = tasteCache.get(key);
    if (hit) setState({ status: 'ready', data: hit.data });
    else setState({ status: 'loading' });
    if (hit && Date.now() - hit.at < CACHE_MS) return;
    let live = true;
    fetchTasteMatch(key)
      .then(data => {
        tasteCache.set(key, { at: Date.now(), data });
        if (live) setState({ status: 'ready', data });
      })
      .catch(err => {
        if (!live) return;
        if ((err as { status?: number }).status === 401) setState({ status: 'signed-out' });
        else if (!hit) setState({ status: 'error', message: err instanceof Error ? err.message : 'Could not compare.' });
      });
    return () => {
      live = false;
    };
  }, [key, signedIn, enabled]);
  return state;
}

/** The header badge. Nothing when there is nothing to say (ratings private, still loading). */
export const TasteBadge: React.FC<{ state: TasteState; onOpen: () => void }> = ({ state, onOpen }) => {
  if (state.status === 'signed-out')
    return (
      <button type="button" className="tm-badge is-muted" onClick={signIn} title="Sign in to see how your taste compares">
        <Sparkles size={11} /> Sign in for taste match
      </button>
    );
  if (state.status !== 'ready' || !state.data.available) return null;
  const { score, shared } = state.data;
  return (
    <button type="button" className={`tm-badge${score === null ? ' is-muted' : ''}`} onClick={onOpen} title="See what you have in common">
      <Sparkles size={11} />
      {score === null ? (
        <span>Not enough in common yet</span>
      ) : (
        <span>
          <b>{score}% match</b> · {shared} in common
        </span>
      )}
    </button>
  );
};

const Score: React.FC<{ who: string; rating: number | null; pick: boolean; scale: RateScale }> = ({ who, rating, pick, scale }) => (
  <span className="tm-score" title={`${who}: ${rating === null ? (pick ? 'Standout' : 'not rated') : formatRatingShort(rating, scale)}${pick && rating !== null ? ', Standout' : ''}`}>
    <span className="tm-who">{who}</span>
    {pick && <Award size={10} className="tm-pick" />}
    {rating !== null ? formatRatingShort(rating, scale) : pick ? '' : '—'}
  </span>
);

/** What a row's picture is of, for finding one when it has none. */
const tasteArtNeed = (row: TasteRow): ArtNeed | null =>
  row.kind === 'artist'
    ? { kind: 'artist', artist: row.name }
    : row.kind === 'album'
      ? row.artist ? { kind: 'album', artist: row.artist, album: row.name } : null
      : row.artist && row.album ? { kind: 'album', artist: row.artist, album: row.album } : null;

const KIND_LABEL: Record<TasteRow['kind'], string> = { album: 'Album', artist: 'Artist', track: 'Track' };

const RowItem: React.FC<{ row: TasteRow; scale: RateScale; them: string; show: 'both' | 'theirs' | 'yours'; onOpen?: (t: TasteOpenTarget) => void }> = ({
  row,
  scale,
  them,
  show,
  onOpen,
}) => {
  const sub = [KIND_LABEL[row.kind], row.kind === 'artist' ? '' : row.artist, row.kind === 'track' ? row.album : ''].filter(Boolean).join(' · ');
  const body = (
    <>
      <CoverArt src={row.cover || null} alt="" size={30} rounded={row.kind === 'artist' ? 'full' : 4} type={row.kind} seed={row.album || row.name} heal={tasteArtNeed(row)} />
      <span className="po-row-text">
        <span className="po-row-title">{row.name}</span>
        <span className="po-row-sub">{sub}</span>
      </span>
      <span className="po-row-end tm-scores">
        {show !== 'yours' && <Score who={them} rating={row.theirs} pick={row.theirPick} scale={scale} />}
        {show !== 'theirs' && <Score who="You" rating={row.yours} pick={row.yourPick} scale={scale} />}
      </span>
    </>
  );
  const canOpen = onOpen && (row.kind !== 'track' || row.album || row.artist);
  return (
    <li>
      {canOpen ? (
        <button
          type="button"
          className="po-row tm-row is-link"
          onClick={() => onOpen!({ kind: row.kind, name: row.name, artist: row.artist, album: row.album })}
          title={row.kind === 'track' ? `Open ${row.album || row.artist}` : `Open ${row.name}`}
        >
          {body}
        </button>
      ) : (
        <div className="po-row tm-row">{body}</div>
      )}
    </li>
  );
};

const List: React.FC<{ rows: TasteRow[]; empty: string } & Omit<React.ComponentProps<typeof RowItem>, 'row'>> = ({ rows, empty, ...rest }) =>
  rows.length === 0 ? (
    <p className="po-empty">{empty}</p>
  ) : (
    <ul className="po-list">
      {rows.map(r => (
        <RowItem key={`${r.kind}:${r.name}:${r.artist}`} row={r} {...rest} />
      ))}
    </ul>
  );

const Card: React.FC<{ title: string; icon: React.ReactNode; span?: 1 | 2 | 3; delay: number; children: React.ReactNode }> = ({ title, icon, span = 1, delay, children }) => (
  <section className={`po-card po-span-${span}`} style={{ animationDelay: `${delay * 40}ms` }} aria-label={title}>
    <header className="po-card-head">
      <span className="po-card-icon">{icon}</span>
      <h3>{title}</h3>
    </header>
    {children}
  </section>
);

const scoreWord = (s: number) => (s >= 85 ? 'Very close taste' : s >= 70 ? 'A lot in common' : s >= 50 ? 'Some overlap' : 'Different ears');

/** The Taste tab on someone else's profile. */
export const ProfileTaste: React.FC<{
  state: TasteState;
  name: string;
  accent: string;
  scale: RateScale;
  onOpenItem?: (t: TasteOpenTarget) => void;
}> = ({ state, name, accent, scale, onOpenItem }) => {
  const style = { ['--po-accent' as string]: accent };
  if (state.status === 'signed-out')
    return (
      <div className="po-wrap page-enter" style={style}>
        <div className="tm-message">
          <p>Sign in to see how your ratings compare with {name}’s.</p>
          <button type="button" className="ix-settings-btn is-primary" onClick={signIn}>
            Sign in
          </button>
        </div>
      </div>
    );
  if (state.status === 'loading')
    return (
      <div className="po-wrap page-enter" style={style}>
        <p className="po-empty">Comparing…</p>
      </div>
    );
  if (state.status === 'error')
    return (
      <div className="po-wrap page-enter" style={style}>
        <p className="po-empty">{state.message}</p>
      </div>
    );
  const data = state.data;
  if (!data.available)
    return (
      <div className="po-wrap page-enter" style={style}>
        <p className="po-empty">{data.reason === 'self' ? 'This is you.' : `${name} keeps their ratings private, so there is nothing to compare.`}</p>
      </div>
    );
  const them = name.split(/\s+/)[0] || name;
  return (
    <div className="po-wrap page-enter" style={style}>
      <div className="po-grid">
        <Card title="Taste match" icon={<Scale size={13} />} delay={0}>
          {data.score === null ? (
            <div className="tm-summary">
              <span className="tm-big is-muted">Not enough in common yet</span>
              <span className="po-small">
                {data.shared} of 10 shared ratings needed. Rate more albums, artists and tracks you both know.
              </span>
            </div>
          ) : (
            <div className="tm-summary">
              <span className="tm-big" style={{ color: accent }}>
                {data.score}%
              </span>
              <span className="tm-word">{scoreWord(data.score)}</span>
              <span className="po-small">
                From {data.shared} albums, artists and tracks you both rated. Standouts you share and artists you both love count for more.
              </span>
            </div>
          )}
        </Card>
        <Card title="Shared favourites" icon={<Heart size={13} />} span={2} delay={1}>
          <List rows={data.favourites} empty="No shared favourites yet." scale={scale} them={them} show="both" onOpen={onOpenItem} />
        </Card>
        <Card title="Biggest disagreements" icon={<ArrowLeftRight size={13} />} delay={2}>
          <List rows={data.disagreements} empty="You agree on everything you share." scale={scale} them={them} show="both" onOpen={onOpenItem} />
        </Card>
        <Card title={`${them} loves, you haven’t rated`} icon={<Sparkles size={13} />} delay={3}>
          <List rows={data.theyLove} empty="Nothing new to you." scale={scale} them={them} show="theirs" onOpen={onOpenItem} />
        </Card>
        <Card title={`You love, ${them} hasn’t rated`} icon={<Award size={13} />} delay={4}>
          <List rows={data.youLove} empty={`Nothing ${them} hasn’t rated.`} scale={scale} them={them} show="yours" onOpen={onOpenItem} />
        </Card>
      </div>
    </div>
  );
};

/** Index › People with your taste: people you don't follow yet, best match first. */
export const TastePeoplePage: React.FC<{ signedIn: boolean | null }> = ({ signedIn }) => {
  const [people, setPeople] = useState<TastePerson[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    fetchTastePeople(30)
      .then(res => live && setPeople(res.people))
      .catch(err => live && setError(err instanceof Error ? err.message : 'Could not load people.'));
    return () => {
      live = false;
    };
  }, [signedIn]);

  if (signedIn === null) return <p className="ix-intro">Loading…</p>;
  if (!signedIn)
    return (
      <div className="af-signin">
        <p className="ix-intro">Sign in to find people whose ratings match yours.</p>
        <button type="button" className="ix-settings-btn is-primary" onClick={signIn}>
          Sign in
        </button>
      </div>
    );
  if (error) return <p className="ss-error">{error}</p>;
  if (!people) return <p className="ix-intro">Comparing ratings…</p>;
  return (
    <div className="ix-subpage tm-people">
      <p className="ix-intro">People you don’t follow yet, ranked by how closely their ratings match yours. Only ratings they share count.</p>
      {people.length === 0 ? (
        <p className="ix-intro">No one yet. Matches need 10 albums, artists or tracks you have both rated.</p>
      ) : (
        <div className="ix-list">
          {people.map(p => (
            <button
              key={p.username}
              type="button"
              className="ix-row"
              onClick={() => window.dispatchEvent(new CustomEvent(OPEN_PROFILE_EVENT, { detail: p.username }))}
              title={`Open @${p.username}`}
            >
              <CoverArt src={p.avatarUrl || null} alt="" size={20} type="artist" seed={p.username} rounded="full" />
              <span className="ix-row-title">{p.displayName}</span>
              <span className="ix-row-sub">
                @{p.username} · {p.shared} in common
              </span>
              <span className="ix-score mono">{p.score}%</span>
            </button>
          ))}
        </div>
      )}
      <p className="tm-foot">
        <Users size={11} /> Scores refresh every few hours.
      </p>
    </div>
  );
};
