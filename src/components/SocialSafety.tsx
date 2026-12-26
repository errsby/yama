import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Ban, Bell, CalendarClock, Check, Eye, Flag, Lock, MapPin, MoreHorizontal, Send, SmilePlus, Sparkles, Ticket, UserPlus, Users, Wrench } from 'lucide-react';
import { liveDateText } from '../services/live';
import { openLiveEvent } from './live/liveStore';
import { reactionLabel } from '../services/socialEverywhere';
import { SocialFeaturesSection } from './social/SendAndInbox';
import type { PublicProfile, SocialNotification, SocialRelation } from '../types';
import {
  fetchAuthMe,
  fetchBlocked,
  fetchMyReports,
  fetchNotifications,
  fetchPrivacy,
  fetchPublicProfile,
  fetchUnreadNotifications,
  isLibraryOnServer,
  markNotificationsRead,
  reportProfile,
  savePrivacy,
  setBlocked,
  setFollowing,
  type SentReport,
} from '../api';
import { onViewerChange } from '../services/viewerCaches';
import {
  AUDIENCE_LABELS,
  PRIVACY_ITEMS,
  REPORT_REASONS,
  type Audience,
  type PrivacyItem,
  type PrivacySettings,
  type ReportReason,
} from '../services/privacy';
import { CoverArt } from './CoverArt';
import { PageRow, PageSection } from './PageShell';
import { alertDialog, confirmDialog } from './AppDialog';
import './SocialSafety.css';

/**
 * Privacy, notifications and safety (block, report): small self-contained pieces the Index, Settings and
 * profile pages host. Everything here is your own account's and lives on the server only; signed out,
 * each piece just asks you to sign in.
 */

// Kept local (not imported from Social.tsx) so this module never forms an import cycle with it
const SIGN_IN_EVENT = 'yama:sign-in';
const OPEN_PROFILE_EVENT = 'yama:open-profile';
const askSignIn = () => window.dispatchEvent(new CustomEvent(SIGN_IN_EVENT));
const openProfile = (username: string) => window.dispatchEvent(new CustomEvent(OPEN_PROFILE_EVENT, { detail: username }));
const OPEN_PROFILE_TAB_EVENT = 'yama:open-profile-tab';
const openProfileInTab = (username: string, switchTo: boolean) =>
  window.dispatchEvent(new CustomEvent(OPEN_PROFILE_TAB_EVENT, { detail: { username, switchTo } }));

/** Fired after something that may change the unread count (a follow, a block); the badge refetches. */
export const NOTIFICATIONS_CHANGED_EVENT = 'yama:notifications-changed';

// ------------------------------------------------------------------ signed-in state

function useSignedIn(): boolean | null {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    fetchAuthMe()
      .then(res => live && setSignedIn(Boolean(res?.authenticated)))
      .catch(() => live && setSignedIn(false));
    return () => {
      live = false;
    };
  }, []);
  return signedIn;
}

const SignInPrompt: React.FC<{ what: string }> = ({ what }) => (
  <div className="ss-signin">
    <p className="ix-intro">Sign in to {what}.</p>
    <button type="button" className="ix-settings-btn is-primary" onClick={askSignIn}>
      Sign in
    </button>
  </div>
);

// ------------------------------------------------------------------ unread count (one shared poller)

let unread = 0;
const unreadListeners = new Set<() => void>();
let pollTimer: number | null = null;
const setUnread = (n: number) => {
  if (n === unread) return;
  unread = n;
  unreadListeners.forEach(l => l());
};
const refreshUnread = async () => {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  // Notifications belong to accounts: signed out there is nothing to ask the server for
  if (!(await isLibraryOnServer().catch(() => false))) {
    setUnread(0);
    return;
  }
  fetchUnreadNotifications()
    .then(res => setUnread(res.unread))
    .catch(() => setUnread(0));
};
// A new viewer sees their own count at once, not the last account's until the next poll
onViewerChange(() => {
  setUnread(0);
  if (unreadListeners.size > 0) void refreshUnread();
});
const subscribeUnread = (listener: () => void) => {
  unreadListeners.add(listener);
  if (unreadListeners.size === 1) {
    refreshUnread();
    pollTimer = window.setInterval(refreshUnread, 60_000);
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, refreshUnread);
    document.addEventListener('visibilitychange', refreshUnread);
  }
  return () => {
    unreadListeners.delete(listener);
    if (unreadListeners.size === 0) {
      if (pollTimer !== null) window.clearInterval(pollTimer);
      pollTimer = null;
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, refreshUnread);
      document.removeEventListener('visibilitychange', refreshUnread);
    }
  };
};

/** Unread notifications for the signed-in account (0 signed out). Refreshes every minute while the page is visible. */
export function useUnreadNotifications(): number {
  return useSyncExternalStore(subscribeUnread, () => unread, () => 0);
}

/** A small count bubble for the Index button and the Notifications row; nothing when there's nothing new. */
export const UnreadBadge: React.FC<{ className?: string }> = ({ className = '' }) => {
  const count = useUnreadNotifications();
  if (count <= 0) return null;
  return (
    <span className={`ss-unread ${className}`} aria-label={`${count} unread notification${count === 1 ? '' : 's'}`}>
      {count > 99 ? '99+' : count}
    </span>
  );
};

// ------------------------------------------------------------------ Notifications page

const timeAgo = (raw: string) => {
  const d = new Date(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
  const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
  if (Number.isNaN(s)) return '';
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

/** What each kind says. New kinds only need an entry here (and fall back to a plain line until then). */
const NOTIFICATION_TEXT: Record<string, { text: string; icon: React.ReactNode }> = {
  follow: { text: 'followed you', icon: <UserPlus size={11} /> },
  follow_back: { text: 'followed you back. You’re friends', icon: <Users size={11} /> },
  level_up: { text: 'Keep digging.', icon: <Sparkles size={11} /> },
  // "Report a problem" (smart healing, server/heal/reports.ts)
  heal_queued: { text: 'is queued: a fix is being looked for.', icon: <Wrench size={11} /> },
  heal_fixed: { text: 'is fixed. Thanks for reporting it.', icon: <Check size={11} /> },
  heal_none: { text: 'was looked into: nothing needed changing that could be found.', icon: <Flag size={11} /> },
  heal_review: { text: 'was sent for review: a person will decide.', icon: <Flag size={11} /> },
  heal_noted: { text: 'was received and is kept for review.', icon: <Flag size={11} /> },
  reaction: { text: 'reacted to your rating', icon: <SmilePlus size={11} /> },
  send: { text: 'sent you music', icon: <Send size={11} /> },
  show_friend: { text: 'is going to a show you marked', icon: <Ticket size={11} /> },
  show_near: { text: 'has a show near you', icon: <MapPin size={11} /> },
  show_changed: { text: 'has changed', icon: <CalendarClock size={11} /> },
  show_reminder: { text: 'is tomorrow', icon: <Ticket size={11} /> },
};

/** A report's ending says what was found when the server could tell ("these are different artists"). */
const healText = (n: SocialNotification): string | null => {
  const said = n.kind.startsWith('heal_') ? (n.data as { said?: string } | undefined)?.said : undefined;
  return said ? `— ${said}` : null;
};

/** Live: the show in the notification, if it is about one. */
const showOf = (n: SocialNotification): string => {
  const d = (n.data || {}) as { eventId?: string; type?: string };
  return n.kind.startsWith('show_') || (n.kind === 'reaction' && d.type === 'event') ? String(d.eventId || n.subjectId || '') : '';
};
const showText = (n: SocialNotification): string => {
  const d = (n.data || {}) as { name?: string; date?: string; venue?: string; city?: string; change?: string; previousDate?: string | null; more?: number };
  const at = [d.date ? liveDateText(d.date) : '', d.venue].filter(Boolean).join(' at ');
  if (n.kind === 'show_friend') return `is going to ${d.name || 'a show you marked'}, ${at}`;
  if (n.kind === 'show_near') return `has a show near you: ${[at, d.city].filter(Boolean).join(', ')}${d.more ? `, and ${d.more} more` : ''}`;
  if (n.kind === 'show_reminder') return `is tomorrow${d.venue ? ` at ${d.venue}` : ''}`;
  return d.change === 'cancelled' ? 'was cancelled' : d.change === 'postponed' ? 'was postponed' : `moved to ${d.date ? liveDateText(d.date) : 'a new date'}`;
};

/** Reactions and sends say what they were about: "reacted Chills to Kid A", "sent you Airbag". */
const socialText = (n: SocialNotification): string | null => {
  const d = (n.data || {}) as { reaction?: string; name?: string; artist?: string; type?: string };
  const what = d.name ? `${d.name}${d.artist && d.type !== 'artist' ? ` by ${d.artist}` : ''}` : '';
  if (n.kind === 'reaction' && d.type === 'event') return `reacted “${reactionLabel(d.reaction || '')}” to your plans for ${d.name || 'a show'}`;
  if (n.kind.startsWith('show_')) return showText(n);
  if (n.kind === 'reaction') return `reacted “${reactionLabel(d.reaction || '')}” to your ${d.type === 'track' ? 'take on' : 'rating of'} ${what || 'something you rated'}`;
  if (n.kind === 'send') return `sent you ${what || 'music'}. It’s in your Inbox`;
  return null;
};

/** Follow back from a "followed you" notification. Turns into "Friends" once it goes through. */
const FollowBackButton: React.FC<{ username: string; relation: SocialRelation; onChange: (r: SocialRelation) => void }> = ({
  username,
  relation,
  onChange,
}) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (relation.self) return null;
  if (relation.following) {
    return (
      <span className="ss-note-friends" title={relation.friends ? `You and @${username} are friends` : `You follow @${username}`}>
        <Users size={11} /> {relation.friends ? 'Friends' : 'Following'}
      </span>
    );
  }
  const follow = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await setFollowing(username, true);
      onChange(res.relation);
      window.dispatchEvent(new CustomEvent(NOTIFICATIONS_CHANGED_EVENT));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work. Try again.');
      window.setTimeout(() => setError(''), 4000);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="ss-note-follow-wrap">
      <button type="button" className="ss-note-follow" disabled={busy} onClick={() => void follow()} title={`Follow @${username} back`}>
        <UserPlus size={11} /> {busy ? 'Following…' : 'Follow back'}
      </button>
      {error && (
        <span className="ss-note-err" role="alert">
          {error}
        </span>
      )}
    </span>
  );
};

export const NotificationsPage: React.FC = () => {
  const signedIn = useSignedIn();
  const [items, setItems] = useState<SocialNotification[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  // Whether you follow each person who followed you, so their row can offer Follow back
  const [relations, setRelations] = useState<Record<string, SocialRelation>>({});
  const asked = useRef(new Set<string>());

  useEffect(() => {
    for (const n of items || []) {
      const u = n.actor?.username;
      if (n.kind !== 'follow' || !u || asked.current.has(u)) continue;
      asked.current.add(u);
      fetchPublicProfile(u)
        .then(res => setRelations(prev => ({ ...prev, [u]: res.profile.relation })))
        .catch(() => {});
    }
  }, [items]);

  const load = useCallback(async (before = '') => {
    try {
      const res = await fetchNotifications(before);
      setItems(prev => (before && prev ? [...prev, ...res.notifications] : res.notifications));
      setMore(res.more);
      setUnread(res.unread);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Notifications didn’t load');
    }
  }, []);

  useEffect(() => {
    if (signedIn) void load();
  }, [signedIn, load]);

  const markRead = (ids: string[]) => {
    setItems(prev => prev?.map(n => (ids.length === 0 || ids.includes(n.id) ? { ...n, read: true } : n)) ?? prev);
    markNotificationsRead(ids)
      .then(res => setUnread(res.unread))
      .catch(() => {});
  };

  if (signedIn === null) return <p className="ix-intro">Loading…</p>;
  if (!signedIn) return <SignInPrompt what="see who followed you" />;
  if (error) return <p className="ix-intro">{error}</p>;
  if (!items) return <p className="ix-intro">Loading…</p>;

  const anyUnread = items.some(n => !n.read);
  return (
    <div className="ix-subpage ss-notes">
      <div className="ss-notes-head">
        <span className="ss-notes-count">{anyUnread ? `${items.filter(n => !n.read).length} new` : 'All caught up'}</span>
        <button type="button" className="ix-settings-btn" disabled={!anyUnread} onClick={() => markRead([])}>
          Mark all read
        </button>
      </div>
      {items.length === 0 ? (
        <p className="ix-empty">Nothing yet. When someone follows you, it shows here.</p>
      ) : (
        <ul className="ss-notes-list">
          {items.map(n => {
            const say = NOTIFICATION_TEXT[n.kind];
            const lv = n.kind === 'level_up' ? (n.data as { level?: number; title?: string } | undefined) : undefined;
            const report = n.kind.startsWith('heal_') ? (n.data as { label?: string; said?: string } | undefined) : undefined;
            const name = lv
              ? `You hit Lv ${lv.level ?? '?'}${lv.title ? ` · ${lv.title}` : ''}.`
              : report
                ? `Your report on ${report.label || 'a page'}`
                : n.kind.startsWith('show_') && !n.actor
                ? String((n.data as { artist?: string; name?: string } | undefined)?.artist || (n.data as { name?: string } | undefined)?.name || 'A show')
                : n.actor?.displayName || (n.actor ? `@${n.actor.username}` : 'Someone');
            return (
              <li key={n.id} className={`ix-row ss-note${n.read ? '' : ' is-unread'}`}>
                {n.actor ? (
                  <a
                    className="ss-note-who"
                    href={`/${n.actor.username}`}
                    title={`Open @${n.actor.username} · ${'⌘/Ctrl'}-click for a background tab`}
                    onClick={e => {
                      if (!n.actor) return;
                      if (!n.read) markRead([n.id]);
                      if (e.metaKey || e.ctrlKey) {
                        e.preventDefault();
                        openProfileInTab(n.actor.username, e.shiftKey);
                        return;
                      }
                      if (e.shiftKey || e.button !== 0) return;
                      e.preventDefault();
                      // Music sent to you opens the Inbox, where you can play it
                      if (n.kind === 'send') window.dispatchEvent(new CustomEvent('yama:open-index', { detail: 'inbox' }));
                      else if (showOf(n)) openLiveEvent(showOf(n));
                      else openProfile(n.actor.username);
                    }}
                    onAuxClick={e => {
                      if (e.button !== 1 || !n.actor) return;
                      e.preventDefault();
                      if (!n.read) markRead([n.id]);
                      openProfileInTab(n.actor.username, false);
                    }}
                  >
                    <CoverArt src={n.actor.avatarUrl || null} alt="" size={22} type="artist" seed={n.actor.username} rounded="full" />
                    <span className="ss-note-text">
                      <b>{name}</b> {socialText(n) ?? healText(n) ?? say?.text ?? n.kind.replace(/_/g, ' ')}
                    </span>
                  </a>
                ) : showOf(n) ? (
                  <button
                    type="button"
                    className="ss-note-who ss-note-btn"
                    onClick={() => {
                      if (!n.read) markRead([n.id]);
                      openLiveEvent(showOf(n));
                    }}
                  >
                    <CoverArt src={null} alt="" size={22} type="artist" seed={name} rounded={5} />
                    <span className="ss-note-text">
                      <b>{name}</b> {socialText(n) ?? say?.text}
                    </span>
                  </button>
                ) : (
                  <span className="ss-note-who">
                    <CoverArt src={null} alt="" size={22} type="artist" seed={n.kind} rounded="full" />
                    <span className="ss-note-text">
                      <b>{name}</b> {socialText(n) ?? healText(n) ?? say?.text ?? n.kind.replace(/_/g, ' ')}
                    </span>
                  </span>
                )}
                {n.kind === 'follow' && n.actor && relations[n.actor.username] && (
                  <FollowBackButton
                    username={n.actor.username}
                    relation={relations[n.actor.username]!}
                    onChange={r => {
                      if (!n.read) markRead([n.id]);
                      setRelations(prev => (n.actor ? { ...prev, [n.actor.username]: r } : prev));
                    }}
                  />
                )}
                <span className="ss-note-kind" aria-hidden="true">
                  {say?.icon ?? <Bell size={11} />}
                </span>
                <span className="ss-note-time mono">{timeAgo(n.createdAt)}</span>
              </li>
            );
          })}
        </ul>
      )}
      {more && (
        <button type="button" className="ix-settings-btn ss-more" onClick={() => void load(items[items.length - 1]?.createdAt || '')}>
          Older
        </button>
      )}
    </div>
  );
};

// ------------------------------------------------------------------ privacy controls

const AUDIENCES: Audience[] = ['public', 'friends', 'self'];

const AudiencePicker: React.FC<{ label: string; value: Audience; disabled?: boolean; onChange: (a: Audience) => void }> = ({
  label,
  value,
  disabled,
  onChange,
}) => (
  <div className="ss-aud" role="radiogroup" aria-label={label}>
    {AUDIENCES.map(a => (
      <button
        key={a}
        type="button"
        role="radio"
        aria-checked={value === a}
        disabled={disabled}
        className={`ss-aud-btn${value === a ? ' is-on' : ''}`}
        onClick={() => value !== a && onChange(a)}
      >
        {AUDIENCE_LABELS[a]}
      </button>
    ))}
  </div>
);

/** Loads and saves your privacy settings; saving is optimistic and rolls back if the server refuses. */
function usePrivacy(initial?: PrivacySettings) {
  const [privacy, setPrivacy] = useState<PrivacySettings | null>(initial ?? null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    fetchPrivacy()
      .then(res => live && setPrivacy(res.privacy))
      .catch(err => live && setError(err instanceof Error ? err.message : 'Couldn’t load your privacy settings'));
    return () => {
      live = false;
    };
  }, []);
  const update = (key: PrivacyItem, value: Audience) => {
    const before = privacy;
    if (!before) return;
    setPrivacy({ ...before, [key]: value });
    setError('');
    savePrivacy({ [key]: value })
      .then(res => setPrivacy(res.privacy))
      .catch(err => {
        setPrivacy(before);
        setError(err instanceof Error ? err.message : 'Not saved');
      });
  };
  return { privacy, error, update };
}

const PrivacyRows: React.FC<{ privacy: PrivacySettings; onChange: (k: PrivacyItem, v: Audience) => void }> = ({ privacy, onChange }) => (
  <>
    {PRIVACY_ITEMS.map(({ key, label, hint }) => {
      const hiddenByProfile = key !== 'profile' && privacy.profile !== 'public' && privacy[key] === 'public';
      return (
        <PageRow key={key} title={label} description={hiddenByProfile ? `${hint}. Limited by your profile setting.` : hint}>
          <AudiencePicker label={`Who can see your ${label.toLowerCase()}`} value={privacy[key]} onChange={v => onChange(key, v)} />
        </PageRow>
      );
    })}
  </>
);

/** Settings › Privacy: who can see each part of your profile, then the people you blocked. */
export const PrivacySettingsSections: React.FC = () => {
  const signedIn = useSignedIn();
  if (signedIn === null) return <p className="ix-intro">Loading…</p>;
  if (!signedIn)
    return (
      <PageSection title="Privacy">
        <SignInPrompt what="choose who sees your profile" />
      </PageSection>
    );
  return (
    <>
      <PrivacySection />
      <SocialFeaturesSection />
      <BlockedSection />
      <ReportsSection />
    </>
  );
};

const PrivacySection: React.FC = () => {
  const { privacy, error, update } = usePrivacy();
  return (
    <PageSection
      title="Who can see this"
      description="Friends are people you follow who follow you back. Signed-out visitors count as the public."
      status={privacy ? summary(privacy) : undefined}
      statusTone="on"
    >
      {error && <p className="ss-error">{error}</p>}
      {privacy ? <PrivacyRows privacy={privacy} onChange={update} /> : !error && <p className="ix-intro">Loading…</p>}
    </PageSection>
  );
};

const summary = (p: PrivacySettings) =>
  p.profile === 'self' ? 'Private' : p.profile === 'friends' ? 'Friends only' : PRIVACY_ITEMS.every(i => p[i.key] === 'public') ? 'All public' : 'Public profile';

const BlockedSection: React.FC = () => {
  const [blocked, setBlockedList] = useState<{ username: string; displayName: string; avatarUrl: string }[] | null>(null);
  const load = useCallback(() => {
    fetchBlocked()
      .then(res => setBlockedList(res.blocked))
      .catch(() => setBlockedList([]));
  }, []);
  useEffect(load, [load]);
  return (
    <PageSection title="Blocked" status={blocked && blocked.length ? String(blocked.length) : undefined}>
      {!blocked ? (
        <p className="ix-intro">Loading…</p>
      ) : blocked.length === 0 ? (
        <p className="ix-intro">No one. Block someone from the ⋯ menu on their profile.</p>
      ) : (
        blocked.map(p => (
          <PageRow key={p.username} title={p.displayName || `@${p.username}`} description={`@${p.username}`}>
            <button
              type="button"
              className="ix-settings-btn"
              onClick={async () => {
                if (!(await confirmDialog({ title: `Unblock @${p.username}?`, message: 'You’ll see each other again. Follows don’t come back.', confirmLabel: 'Unblock' })))
                  return;
                await setBlocked(p.username, false).catch(() => {});
                load();
              }}
            >
              Unblock
            </button>
          </PageRow>
        ))
      )}
    </PageSection>
  );
};

/**
 * "Who can see this" for your own profile overview: one line saying how visible you are, opening the
 * same settings inline. Hosts can drop it anywhere; it loads its own data.
 */
export const WhoCanSeeThis: React.FC<{ className?: string }> = ({ className = '' }) => {
  const [open, setOpen] = useState(false);
  const { privacy, error, update } = usePrivacy();
  if (!privacy && !error) return null;
  return (
    <div className={`ss-who ${open ? 'is-open' : ''} ${className}`}>
      <button type="button" className="ss-who-head" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <Eye size={12} />
        <span className="ss-who-title">Who can see this</span>
        <span className="ss-who-sum">{privacy ? summary(privacy) : ''}</span>
        <span className="ss-who-edit">{open ? 'Done' : 'Change'}</span>
      </button>
      {error && <p className="ss-error">{error}</p>}
      {open && privacy && (
        <div className="ss-who-body ix-settings">
          <PrivacyRows privacy={privacy} onChange={update} />
        </div>
      )}
    </div>
  );
};

// ------------------------------------------------------------------ someone else's profile

/** The profile page for someone who hid theirs from you. */
export const PrivateProfileNotice: React.FC<{ profile: PublicProfile; signedIn: boolean; follow?: React.ReactNode }> = ({ profile, signedIn, follow }) => (
  <div className="ss-private">
    <CoverArt src={profile.avatarUrl || null} alt="" size={72} type="artist" seed={profile.username} rounded="full" />
    <h2>{profile.displayName || `@${profile.username}`}</h2>
    <p className="ss-private-handle">@{profile.username}</p>
    <p className="ss-private-lock">
      <Lock size={13} /> This profile is private
    </p>
    <p className="soc-muted">
      {profile.canFollow
        ? signedIn
          ? 'Only their friends can see it. Follow them, and if they follow you back you’ll see their profile.'
          : 'Only their friends can see it. Sign in to follow them.'
        : 'They’ve chosen not to share it.'}
    </p>
    {profile.canFollow && follow}
  </div>
);

// ------------------------------------------------------------------ report (a page in Settings › Privacy)

/** Who is being reported. The Index's Report page shows it; the profile ⋯ menu sets it. */
export interface ReportTarget {
  username: string;
  displayName?: string;
  avatarUrl?: string;
}
let reportTarget: ReportTarget | null = null;
const reportListeners = new Set<() => void>();
const subscribeReport = (fn: () => void) => {
  reportListeners.add(fn);
  return () => reportListeners.delete(fn);
};
/** Asks the app to open Index › Settings › Privacy › Report for this person. */
export const OPEN_REPORT_EVENT = 'yama:open-report';
export const requestReport = (target: ReportTarget) => {
  reportTarget = target;
  reportListeners.forEach(fn => fn());
  window.dispatchEvent(new CustomEvent(OPEN_REPORT_EVENT, { detail: target }));
};
const useReportTarget = () => useSyncExternalStore(subscribeReport, () => reportTarget);
/** The person on the Report page now, for its title. */
export const getReportTarget = () => reportTarget;

const reasonLabel = (key: string) => REPORT_REASONS.find(r => r.key === key)?.label ?? key;

/** The Report page: the form itself, then a short confirmation that offers Block. */
export const ReportPage: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const target = useReportTarget();
  const signedIn = useSignedIn();
  const [reason, setReason] = useState<ReportReason | ''>('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [blocked, setBlockedState] = useState(false);
  useEffect(() => {
    setReason('');
    setDetails('');
    setError('');
    setSent(false);
    setBlockedState(false);
  }, [target?.username]);

  if (!target) return <p className="ix-intro">Report someone from the ⋯ menu on their profile.</p>;
  if (signedIn === null) return <p className="ix-intro">Loading…</p>;
  const name = target.displayName || `@${target.username}`;
  const who = (
    <div className="ss-report-who">
      <CoverArt src={target.avatarUrl || null} alt={name} size={28} rounded="full" type="artist" seed={target.username} />
      <span className="ss-report-name">{name}</span>
      <span className="ss-report-handle">@{target.username}</span>
    </div>
  );
  if (!signedIn)
    return (
      <PageSection title="Report">
        {who}
        <SignInPrompt what="report a profile" />
      </PageSection>
    );

  if (sent)
    return (
      <PageSection title="Report sent">
        {who}
        <p className="ix-intro">Thanks. We’ve got it.</p>
        <div className="ss-report-actions">
          {blocked ? (
            <span className="ss-report-note">Blocked.</span>
          ) : (
            <button
              type="button"
              className="ix-settings-btn is-danger"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await setBlocked(target.username, true);
                  setBlockedState(true);
                  window.dispatchEvent(new CustomEvent(NOTIFICATIONS_CHANGED_EVENT));
                  window.dispatchEvent(new CustomEvent(REPORT_BLOCKED_EVENT, { detail: target.username }));
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Try again.');
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Ban size={12} /> Block @{target.username}
            </button>
          )}
          <button type="button" className="ix-settings-btn" onClick={onDone}>
            Done
          </button>
        </div>
        {error && <p className="ss-error">{error}</p>}
      </PageSection>
    );

  const send = async () => {
    if (!reason) {
      setError('Choose a reason.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await reportProfile(target.username, reason, details);
      setSent(true);
      window.dispatchEvent(new CustomEvent(REPORTS_CHANGED_EVENT));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageSection title="Report">
      {who}
      <h4 className="ss-report-label">Why</h4>
      <div className="ss-reasons" role="radiogroup" aria-label="Reason">
        {REPORT_REASONS.map(r => (
          <label key={r.key} className={`ss-reason${reason === r.key ? ' is-on' : ''}`}>
            <input
              type="radio"
              name="ss-report-reason"
              value={r.key}
              checked={reason === r.key}
              onChange={() => {
                setReason(r.key);
                setError('');
              }}
            />
            {r.label}
          </label>
        ))}
      </div>
      <h4 className="ss-report-label">Details</h4>
      <textarea
        className="ss-report-details"
        value={details}
        maxLength={1000}
        rows={3}
        placeholder="Optional"
        aria-label="Details (optional)"
        onChange={e => setDetails(e.target.value)}
      />
      {error && <p className="ss-error">{error}</p>}
      <div className="ss-report-actions">
        <button type="button" className="ix-settings-btn" onClick={onDone} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="ix-settings-btn is-primary" onClick={() => void send()} disabled={busy || !reason}>
          {busy ? 'Sending…' : 'Send'}
        </button>
      </div>
    </PageSection>
  );
};

/** Fired after a report is sent, so the Privacy page's list refreshes. */
export const REPORTS_CHANGED_EVENT = 'yama:reports-changed';
/** Fired when someone is blocked from the report page, so an open profile can leave. */
export const REPORT_BLOCKED_EVENT = 'yama:report-blocked';

const ReportsSection: React.FC = () => {
  const [reports, setReports] = useState<SentReport[] | null>(null);
  const load = useCallback(() => {
    fetchMyReports()
      .then(res => setReports(res.reports))
      .catch(() => setReports([]));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener(REPORTS_CHANGED_EVENT, load);
    return () => window.removeEventListener(REPORTS_CHANGED_EVENT, load);
  }, [load]);
  return (
    <PageSection title="Your reports" status={reports && reports.length ? String(reports.length) : undefined}>
      {!reports ? (
        <p className="ix-intro">Loading…</p>
      ) : reports.length === 0 ? (
        <p className="ix-intro">None. Report someone from the ⋯ menu on their profile.</p>
      ) : (
        <ul className="ss-reports">
          {reports.map(r => (
            <li key={r.id} className="ss-report-row">
              <CoverArt src={r.avatarUrl || null} alt={r.displayName || r.username} size={18} rounded="full" type="artist" seed={r.username} />
              <span className="ss-report-row-name">@{r.username}</span>
              <span className="ss-report-row-reason">{reasonLabel(r.reason)}</span>
              <span className="ss-report-row-when">{timeAgo(r.createdAt)}</span>
              <span className="ss-report-row-status">Received</span>
            </li>
          ))}
        </ul>
      )}
    </PageSection>
  );
};

/** The ⋯ menu on someone else's profile: block and report. Calls `onBlocked` after a block so the host can leave. */
export const ProfileMoreMenu: React.FC<{
  username: string;
  displayName?: string;
  avatarUrl?: string;
  signedIn: boolean;
  onBlocked?: () => void;
}> = ({ username, displayName, avatarUrl, signedIn, onBlocked }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  // The menu sits on <body> (the profile header's tab bar would otherwise cover it), under its button
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = ref.current?.getBoundingClientRect();
      if (r) setPos({ top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === 'Escape') setOpen(false);
        return;
      }
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', close, true);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('keydown', close, true);
    };
  }, [open]);

  const block = async () => {
    setOpen(false);
    if (!signedIn) return askSignIn();
    const ok = await confirmDialog({
      title: `Block @${username}?`,
      message: 'You won’t see each other’s profiles or find each other in search, and follows both ways are removed. They aren’t told.',
      confirmLabel: 'Block',
      danger: true,
    });
    if (!ok) return;
    try {
      await setBlocked(username, true);
      window.dispatchEvent(new CustomEvent(NOTIFICATIONS_CHANGED_EVENT));
      onBlocked?.();
    } catch (err) {
      await alertDialog({ title: 'Not blocked', message: err instanceof Error ? err.message : 'Try again.' });
    }
  };

  const report = () => {
    setOpen(false);
    if (!signedIn) return askSignIn();
    requestReport({ username, displayName, avatarUrl });
  };

  return (
    <div className="ss-more-wrap" ref={ref}>
      <button type="button" className="ss-more-btn" aria-label="More" aria-haspopup="menu" aria-expanded={open} title="More" onClick={() => setOpen(o => !o)}>
        <MoreHorizontal size={17} />
      </button>
      {open &&
        pos &&
        createPortal(
        <div ref={menuRef} className="ss-menu" role="menu" style={{ top: pos.top, right: pos.right }}>
          <button type="button" role="menuitem" onClick={() => void block()}>
            <Ban size={12} /> Block @{username}
          </button>
          <button type="button" role="menuitem" onClick={report}>
            <Flag size={12} /> Report profile
          </button>
        </div>,
          document.body
        )}
    </div>
  );
};

