/**
 * 7. Sending music to friends.
 *
 *   openSendDialog(subject)   "Send to…": opens the Share window (components/ShareModal) on "Send to friends"
 *   <SendToFriends />         that part: pick up to five people, add a short note, send
 *   <InboxPage />             Index › Social › Inbox: play, open, add to a crate, mark done
 *   <InboxAudienceRow />      Settings › Privacy: who can send you music
 *   <SocialFeaturesSection /> Settings › Privacy: people on pages (this device), offline account
 */
import React, { useEffect, useRef, useState } from 'react';
import { Check, Inbox as InboxIcon, Play, Plus, Send, Undo2, X } from 'lucide-react';
import {
  fetchInbox,
  fetchInboxAudience,
  fetchSendTargets,
  markInboxDone,
  saveInboxAudience,
  sendMusicTo,
  type InboxItem,
  type SendSubject,
  type SocialPerson,
} from '../../api';
import { INBOX_AUDIENCES, SEND_MAX_RECIPIENTS, SEND_NOTE_MAX, type InboxAudience } from '../../services/socialEverywhere';
import { onViewerChange } from '../../services/viewerCaches';
import { openShareModal, type ShareTarget } from '../../services/shareStore';
import { CoverArt } from '../CoverArt';
import { PageRow, PageSection, PageSwitch } from '../PageShell';
import { confirmDialog } from '../AppDialog';
import { LIVE_STATUS_TEXT, liveWhenText } from '../../services/live';
import { openLiveEvent } from '../live/liveStore';
import { addMusic, openMusic, openProfileAt, playMusic } from './profileNav';
import { setSocialOffline, setSocialOnPages, useSocialMode } from './socialMode';
import { SocialSignInHint } from './SocialPieces';
import './social.css';

const NOTIFICATIONS_CHANGED_EVENT = 'yama:notifications-changed';
const who = (p: SocialPerson) => p.displayName || `@${p.username}`;
const openSubject = (s: SendSubject) => (s.type === 'event' ? s.eventId && openLiveEvent(s.eventId) : openMusic(refOf(s)));
/** "Fri 12 Mar · 20:00 · The Hall, Leeds", and what happened to it since. */
const showLine = (s: SendSubject) => [s.date ? liveWhenText({ date: s.date, time: s.time ?? null, endDate: null }) : '', s.album, s.status ? LIVE_STATUS_TEXT[s.status] : ''].filter(Boolean).join(' · ');

// ------------------------------------------------------------------ Send to friends (inside the Share window)

/** A track, album or artist as the Share window knows it. */
export const shareTargetFor = (s: SendSubject): ShareTarget => ({
  type: s.type,
  ...(s.type === 'event' ? { eventId: s.eventId, when: s.date ? liveWhenText({ date: s.date, time: s.time ?? null, endDate: null }) : '' } : {}),
  title: s.name,
  artist: s.type === 'artist' ? s.name : s.artist || undefined,
  album: s.album || undefined,
  cover_url: s.cover || undefined,
  isrc: s.isrc,
  mb: s.mbid,
});

/** What gets sent for a Share window item. */
export const sendSubjectFor = (t: ShareTarget): SendSubject => ({
  type: t.type,
  name: t.title,
  artist: t.type === 'artist' ? t.title : t.artist || '',
  album: t.type === 'artist' ? '' : t.album || (t.type === 'album' ? t.title : ''),
  cover: t.cover_url || '',
  ...(t.isrc ? { isrc: t.isrc } : {}),
  ...(t.mb ? { mbid: t.mb } : {}),
  ...(t.eventId ? { eventId: t.eventId } : {}),
});

/** "Send to…": opens the Share window on its "Send to friends" part. */
export function openSendDialog(subject: SendSubject): void {
  openShareModal(shareTargetFor(subject), 'friends');
}


// Who you can send to, kept a minute (it's asked each time the window opens)
let targets: { at: number; people: SocialPerson[] } | null = null;
onViewerChange(() => {
  targets = null;
});

/**
 * Pick up to five friends, add a short note, send. The server decides who can receive (audience setting,
 * blocks, rate limits) and says who refused.
 */
export const SendToFriends: React.FC<{ subject: SendSubject; autoFocus?: boolean; onSent?: () => void }> = ({ subject, autoFocus, onSent }) => {
  const [people, setPeople] = useState<SocialPerson[] | null>(targets && Date.now() - targets.at < 60_000 ? targets.people : null);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ sent: string[]; refused: string[] } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let live = true;
    fetchSendTargets()
      .then(res => {
        targets = { at: Date.now(), people: res.people };
        if (live) setPeople(res.people);
      })
      .catch(err => live && setError(err instanceof Error ? err.message : 'Couldn’t load your friends'));
    return () => {
      live = false;
    };
  }, []);
  // Opened from "Send to…": start in the picker
  const focused = useRef(false);
  useEffect(() => {
    if (!autoFocus || focused.current || !people) return;
    focused.current = true;
    (searchRef.current || firstRef.current)?.focus();
  }, [autoFocus, people]);
  useEffect(() => {
    if (!done || done.refused.length || !onSent) return;
    const t = window.setTimeout(onSent, 1400);
    return () => window.clearTimeout(t);
  }, [done, onSent]);

  const q = query.trim().replace(/^@/, '').toLowerCase();
  const shown = (people || []).filter(p => !q || p.username.includes(q) || p.displayName.toLowerCase().includes(q));
  const full = chosen.length >= SEND_MAX_RECIPIENTS;
  const toggle = (u: string) => setChosen(prev => (prev.includes(u) ? prev.filter(x => x !== u) : prev.length >= SEND_MAX_RECIPIENTS ? prev : [...prev, u]));

  const send = async () => {
    if (!chosen.length || busy) return;
    setBusy(true);
    setError('');
    try {
      setDone(await sendMusicTo(chosen, subject, note.trim()));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Not sent');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="sd-done" role="status">
        <Check size={15} />
        <span>
          Sent to {done.sent.map(u => `@${u}`).join(', ')}.
          {done.refused.length > 0 && <span className="sd-refused"> Not to {done.refused.map(u => `@${u}`).join(', ')}: they aren’t taking music from you.</span>}
          <button
            type="button"
            className="sd-again"
            onClick={() => {
              setDone(null);
              setChosen([]);
              setNote('');
            }}
          >
            Send to someone else
          </button>
        </span>
      </div>
    );
  }

  return (
    <div className="sd">
      {people && people.length > 6 && (
        <input
          ref={searchRef}
          className="shm-input sd-search"
          placeholder="Find a friend"
          value={query}
          onChange={e => setQuery(e.target.value)}
          aria-label="Find a friend"
        />
      )}
      {!people ? (
        !error && <p className="sd-empty">Loading…</p>
      ) : people.length === 0 ? (
        <p className="sd-empty">No one to send to yet. Friends are people you follow who follow you back.</p>
      ) : (
        <ul className="sd-people" role="listbox" aria-multiselectable="true" aria-label="Send to">
          {shown.map((p, i) => {
            const on = chosen.includes(p.username);
            return (
              <li key={p.username}>
                <button
                  ref={i === 0 ? firstRef : undefined}
                  type="button"
                  role="option"
                  aria-selected={on}
                  className={`sd-person${on ? ' is-on' : ''}`}
                  disabled={!on && full}
                  onClick={() => toggle(p.username)}
                >
                  <CoverArt src={p.avatarUrl || null} alt="" size={22} type="artist" seed={p.username} rounded="full" />
                  <span className="sd-person-name">{who(p)}</span>
                  <span className="sd-person-handle">@{p.username}</span>
                  <span className="sd-check" aria-hidden="true">
                    {on && <Check size={11} />}
                  </span>
                </button>
              </li>
            );
          })}
          {shown.length === 0 && <li className="sd-empty">No one by that name.</li>}
        </ul>
      )}
      {people && people.length > 0 && (
        <div className="sd-compose">
          <label className="sd-note">
            <input
              className="shm-input"
              maxLength={SEND_NOTE_MAX}
              placeholder="Add a note (optional)"
              value={note}
              onChange={e => setNote(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void send();
                }
              }}
              aria-label="Note"
            />
            {note.length > SEND_NOTE_MAX - 40 && <span className={`sd-note-count mono${note.length > SEND_NOTE_MAX - 20 ? ' is-near' : ''}`}>{SEND_NOTE_MAX - note.length}</span>}
          </label>
          <button type="button" className="ix-settings-btn is-primary sd-send" disabled={!chosen.length || busy} onClick={() => void send()}>
            <Send size={12} /> {busy ? 'Sending…' : chosen.length > 1 ? `Send to ${chosen.length}` : 'Send'}
          </button>
        </div>
      )}
      {error && <p className="shm-error">{error}</p>}
    </div>
  );
};

// ------------------------------------------------------------------ Inbox

const ago = (raw: string) => {
  const d = new Date(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
  const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
  if (Number.isNaN(s)) return '';
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

const refOf = (s: SendSubject) => ({ type: s.type === 'event' ? ('artist' as const) : s.type, name: s.name, artist: s.artist, album: s.album, cover: s.cover, isrc: s.isrc, mbid: s.mbid });

/** Index › Social › Inbox: music people sent you. */
export const InboxPage: React.FC = () => {
  const mode = useSocialMode();
  const [show, setShow] = useState<'open' | 'all'>('open');
  const [data, setData] = useState<{ items: InboxItem[]; open: number; next: string | null } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (mode.signedIn !== true || mode.offline) return;
    let live = true;
    setError('');
    fetchInbox(show)
      .then(res => live && setData(res))
      .catch(err => live && setError(err instanceof Error ? err.message : 'Your Inbox didn’t load'));
    return () => {
      live = false;
    };
  }, [show, mode.signedIn, mode.offline]);

  if (mode.signedIn === null) return <p className="ix-intro">Loading…</p>;
  if (!mode.signedIn) return <SocialSignInHint what="get music from friends" />;
  if (mode.offline) return <p className="ix-intro">Your account is offline, so no one can send you music. Turn social features back on in Settings › Privacy.</p>;

  const mark = async (item: InboxItem, done: boolean) => {
    setData(prev =>
      prev
        ? {
            ...prev,
            open: Math.max(0, prev.open + (done ? -1 : 1)),
            items: show === 'open' && done ? prev.items.filter(i => i.id !== item.id) : prev.items.map(i => (i.id === item.id ? { ...i, done } : i)),
          }
        : prev
    );
    try {
      await markInboxDone(item.id, done);
      window.dispatchEvent(new CustomEvent(NOTIFICATIONS_CHANGED_EVENT));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Not saved');
      fetchInbox(show).then(setData).catch(() => {});
    }
  };

  return (
    <div className="ix-subpage sx-inbox">
      <div className="sx-inbox-head">
        <span className="sx-inbox-count">{data ? (data.open ? `${data.open} to check out` : 'All caught up') : ''}</span>
        <div className="pg-seg" role="tablist" aria-label="Show">
          {(['open', 'all'] as const).map(s => (
            <button key={s} type="button" role="tab" aria-selected={show === s} className={show === s ? 'is-on' : ''} onClick={() => setShow(s)}>
              {s === 'open' ? 'New' : 'All'}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="ss-error">{error}</p>}
      {!data ? (
        !error && <p className="ix-intro">Loading…</p>
      ) : data.items.length === 0 ? (
        <div className="sx-inbox-empty">
          <InboxIcon size={22} />
          <p>{show === 'open' ? 'Nothing new. When a friend sends you music or a show, it lands here.' : 'Nothing sent to you yet.'}</p>
        </div>
      ) : (
        <ul className="sx-inbox-list">
          {data.items.map(item => {
            const s = item.subject;
            return (
              <li key={item.id} className={`sx-inbox-item${item.done ? ' is-done' : ''}`}>
                <button type="button" className="sx-inbox-art" title={`Open ${s.name}`} onClick={() => openSubject(s)}>
                  <CoverArt src={s.cover || null} alt="" size={56} type={s.type === 'artist' || s.type === 'event' ? 'artist' : 'album'} seed={s.album || s.name} rounded={s.type === 'artist' ? 'full' : 6} />
                </button>
                <div className="sx-inbox-body">
                  <button type="button" className="sx-inbox-from" onClick={() => openProfileAt(item.from.username)}>
                    <CoverArt src={item.from.avatarUrl || null} alt="" size={16} type="artist" seed={item.from.username} rounded="full" />
                    <b>{who(item.from)}</b> sent you {s.type === 'event' ? 'a show' : s.type === 'artist' ? 'an artist' : `a${s.type === 'album' ? 'n album' : ' track'}`}
                    <span className="sx-inbox-time mono">{ago(item.createdAt)}</span>
                  </button>
                  <button type="button" className="sx-inbox-name" onClick={() => openSubject(s)}>
                    {s.name}
                    {s.type !== 'artist' && s.artist && <span className="sx-inbox-artist"> · {s.artist}</span>}
                  </button>
                  {s.type === 'event' && <span className="sx-inbox-artist">{showLine(s)}</span>}
                  {item.note && <p className="sx-inbox-note">“{item.note}”</p>}
                <div className="sx-inbox-actions">
                  {s.type === 'track' && (
                    <button type="button" className="sx-act" title="Play" aria-label={`Play ${s.name}`} onClick={() => playMusic(refOf(s))}>
                      <Play size={13} fill="currentColor" />
                    </button>
                  )}
                  {s.type === 'track' ? (
                    <button type="button" className="sx-act" title="Add to a crate" aria-label="Add to a crate" onClick={() => addMusic(refOf(s))}>
                      <Plus size={14} />
                    </button>
                  ) : (
                    <button type="button" className="sx-act is-text" onClick={() => openSubject(s)}>
                      Open
                    </button>
                  )}
                  <button
                    type="button"
                    className={`sx-act${item.done ? '' : ' is-done-btn'}`}
                    title={item.done ? 'Back to new' : 'Mark done'}
                    aria-label={item.done ? 'Back to new' : 'Mark done'}
                    onClick={() => void mark(item, !item.done)}
                  >
                    {item.done ? <Undo2 size={13} /> : <Check size={14} />}
                  </button>
                </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

// ------------------------------------------------------------------ settings

const InboxAudienceRow: React.FC = () => {
  const [value, setValue] = useState<InboxAudience | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    fetchInboxAudience()
      .then(r => setValue(r.audience))
      .catch(() => setValue('friends'));
  }, []);
  const change = (next: InboxAudience) => {
    const before = value;
    setValue(next);
    setError('');
    saveInboxAudience(next)
      .then(r => setValue(r.audience))
      .catch(err => {
        setValue(before);
        setError(err instanceof Error ? err.message : 'Not saved');
      });
  };
  const hint = INBOX_AUDIENCES.find(a => a.key === value)?.hint;
  return (
    <PageRow title="Who can send you music" description={error || hint || 'Tracks, albums and artists land in your Inbox'}>
      <div className="ss-aud" role="radiogroup" aria-label="Who can send you music">
        {INBOX_AUDIENCES.map(a => (
          <button key={a.key} type="button" role="radio" aria-checked={value === a.key} disabled={!value} className={`ss-aud-btn${value === a.key ? ' is-on' : ''}`} onClick={() => value !== a.key && change(a.key)}>
            {a.label}
          </button>
        ))}
      </div>
    </PageRow>
  );
};

/**
 * Settings › Privacy › Social features. Two switches:
 *   People on pages (this device): hide faces, flames and rows of people from pages, nothing else changes.
 *   Social features (the account, all or nothing): off makes it an offline account.
 */
export const SocialFeaturesSection: React.FC = () => {
  const mode = useSocialMode();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (mode.signedIn !== true) return null;
  const online = !mode.offline;
  const toggleOnline = async (next: boolean) => {
    if (!next) {
      const ok = await confirmDialog({
        title: 'Take your account offline?',
        message:
          'No one will be able to find you, see your profile, follow you, react to your ratings or send you music, and you won’t see anyone else’s. Your library, ratings and the people you follow are kept, and everything comes back if you turn it on again.',
        confirmLabel: 'Go offline',
        danger: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    setError('');
    try {
      await setSocialOffline(!next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Not saved');
    } finally {
      setBusy(false);
    }
  };
  return (
    <PageSection
      title="Social features"
      description="Turn the social side off on this device, or take your whole account offline."
      status={online ? (mode.onPages ? 'On' : 'Pages quiet') : 'Offline'}
      statusTone={online ? 'on' : 'off'}
    >
      {error && <p className="ss-error">{error}</p>}
      <PageRow title="People on pages" description="Faces, Standout flames and “people you follow” sections on albums, artists, tracks and crates. This device only.">
        <PageSwitch label="People on pages" checked={online && mode.onPages} disabled={!online} onChange={setSocialOnPages} />
      </PageRow>
      <PageRow
        title="Social features"
        description={
          online
            ? 'Off makes this an offline account: no profile, no followers, no Activity, no Inbox. All or nothing.'
            : 'Your account is offline. No one can find or see you, and you see no one.'
        }
      >
        <PageSwitch label="Social features" checked={online} disabled={busy} onChange={next => void toggleOnline(next)} />
      </PageRow>
      {online && <InboxAudienceRow />}
    </PageSection>
  );
};
