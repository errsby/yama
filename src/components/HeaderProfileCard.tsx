/**
 * The header's profile button and its hover card (accounts only).
 *
 * The card opens after a short pause on hover (or on keyboard focus) and stays open while the pointer
 * is over the button, the card, or the gap between them: leaving starts a short close timer that
 * re-entering cancels, so you can move onto the card and use its links. Never opens on touch.
 * Social counts, join date and level come from your own profile on our server, fetched when the
 * card first opens and refreshed at most once a minute.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, Check, ChevronRight, Disc3, Link2, MapPin, PenLine, ShieldCheck, Users } from 'lucide-react';
import { CoverArt } from './CoverArt';
import { fetchPublicProfile } from '../api';
import { roleLabel, type UserRole } from '../services/roles';
import type { PublicLevel } from '../services/levels';
import { LOCAL_PROFILE_NODE_ID, type DeezerSession, type LocalProfileData, type PublicProfile } from '../types';
import type { LocalProfileStats } from './LocalProfileHeader';
import type { ProfileTab } from './ProfileActivity';

const OPEN_DELAY = 250;
const CLOSE_DELAY = 220;
const REFRESH_AFTER = 60_000;

const fmt = (n: number) => n.toLocaleString();

const joinedLabel = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `Joined ${d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}`;
};

export const HeaderProfileButton: React.FC<{
  profile: LocalProfileData;
  avatarSrc: string | null;
  accent: string;
  username: string;
  role: UserRole | undefined;
  stats: LocalProfileStats;
  deezerSession: DeezerSession | null;
  /** True while your own profile is the page: the button then goes back to the library. */
  onProfile: boolean;
  onToggle: () => void;
  onOpenTab: (tab: ProfileTab) => void;
  onEdit: () => void;
}> = ({ profile, avatarSrc, accent, username, role, stats, deezerSession, onProfile, onToggle, onOpenTab, onEdit }) => {
  const [open, setOpen] = useState(false);
  const [remote, setRemote] = useState<PublicProfile | null>(null);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  const fetchedAt = useRef(0);

  const clearTimer = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clearTimer, []);

  // A new account (sign out / switch) never shows the last one's numbers
  useEffect(() => {
    setRemote(null);
    fetchedAt.current = 0;
  }, [username]);

  const refresh = useCallback(() => {
    if (!username || Date.now() - fetchedAt.current < REFRESH_AFTER) return;
    fetchedAt.current = Date.now();
    fetchPublicProfile(username)
      .then(res => setRemote(res.profile))
      .catch(() => {
        fetchedAt.current = 0;
      });
  }, [username]);

  useEffect(() => {
    if (open) refresh();
  }, [open, refresh]);

  const schedule = (next: boolean, delay: number) => {
    clearTimer();
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setOpen(next);
    }, delay);
  };
  const onEnter = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    if (open) clearTimer();
    else schedule(true, OPEN_DELAY);
  };
  const onLeave = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    if (open) schedule(false, CLOSE_DELAY);
    else clearTimer();
  };
  const close = () => {
    clearTimer();
    setOpen(false);
  };
  const act = (fn: () => void) => () => {
    close();
    fn();
  };

  const copyLink = () => {
    const url = `${window.location.origin}/${username}`;
    void navigator.clipboard?.writeText(url).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  };

  const level: PublicLevel | null | undefined = remote?.level;
  const pct =
    level && level.nextLevelXp != null
      ? Math.round(((level.xp - level.levelStartXp) / Math.max(1, level.nextLevelXp - level.levelStartXp)) * 100)
      : 100;
  const counts = remote?.counts;
  const joined = remote?.joinedAt ? joinedLabel(remote.joinedAt) : '';
  const location = profile.location || remote?.location || '';
  const showRole = role && role !== 'user';

  const deezer = !deezerSession?.isLinked
    ? { cls: 'is-off', text: 'Deezer not linked' }
    : deezerSession.expired
      ? { cls: 'is-warn', text: 'Deezer link expired' }
      : {
          cls: 'is-on',
          text: `Deezer${deezerSession.user?.name ? ` · ${deezerSession.user.name}` : ''}${deezerSession.user?.isSubscriber ? ' · Premium' : ''}`,
        };

  return (
    <div
      className={`hpb-wrap ${open ? 'is-open' : ''}`}
      style={{ '--hpb-accent': accent } as React.CSSProperties}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      onKeyDown={e => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          close();
        }
      }}
    >
      <button
        type="button"
        className={`header-settings-btn header-profile-btn hpb ${onProfile ? 'active' : ''}`}
        onClick={act(onToggle)}
        title={onProfile ? 'Back to Library' : 'Profile (/profile)'}
        aria-label="Profile"
        aria-haspopup="true"
        aria-expanded={open}
      >
        <span className="hpb-ring">
          <CoverArt id={LOCAL_PROFILE_NODE_ID} src={avatarSrc} alt={profile.displayName} size={26} type="artist" seed={profile.handle || profile.displayName} rounded="full" />
        </span>
        <span className="hpb-name">{profile.displayName}</span>
      </button>

      <div className="hpb-preview" role="group" aria-label="Your profile">
        <div className="hpb-preview-banner" />
        <div className="hpb-preview-body">
          <div className="hpb-preview-top">
            <span className="hpb-ring is-big">
              <CoverArt id={LOCAL_PROFILE_NODE_ID} src={avatarSrc} alt="" size={52} type="artist" seed={profile.handle || profile.displayName} rounded="full" />
            </span>
            {level && (
              <span className="hpb-level-chip" title={`${fmt(level.xp)} XP`}>
                <b>Lv {level.level}</b> {level.title}
              </span>
            )}
          </div>
          <div className="hpb-preview-name">{profile.displayName}</div>
          <div className="hpb-preview-sub">
            {username && <span className="hpb-preview-handle">@{username}</span>}
            {showRole && (
              <span className="hpb-role" title="Your account role">
                <ShieldCheck size={10} aria-hidden="true" />
                {roleLabel(role)}
              </span>
            )}
          </div>

          {(location || joined) && (
            <div className="hpb-preview-meta">
              {location && (
                <span>
                  <MapPin size={11} aria-hidden="true" />
                  {location}
                </span>
              )}
              {joined && (
                <span>
                  <CalendarDays size={11} aria-hidden="true" />
                  {joined}
                </span>
              )}
            </div>
          )}

          {profile.bio && <div className="hpb-preview-bio">{profile.bio}</div>}

          {level && (
            <div className="hpb-xp" title={level.nextLevelXp == null ? 'Top level' : `${fmt(level.toNext)} XP to Lv ${level.level + 1}`}>
              <span className="hpb-xp-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Progress to the next level">
                <span style={{ width: `${pct}%` }} />
              </span>
              <span className="hpb-xp-text">
                {fmt(level.xp)} XP{level.nextLevelXp == null ? ' · top level' : ` · ${fmt(level.toNext)} to Lv ${level.level + 1}`}
              </span>
            </div>
          )}

          {counts && (
            <button type="button" className="hpb-social" onClick={act(() => onOpenTab('friends'))} title="Friends and followers">
              <Users size={12} aria-hidden="true" />
              <span>
                <b>{fmt(counts.friends)}</b> friends
              </span>
              {counts.followers != null && (
                <span>
                  <b>{fmt(counts.followers)}</b> followers
                </span>
              )}
              <span>
                <b>{fmt(counts.following)}</b> following
              </span>
            </button>
          )}

          <button type="button" className="hpb-stats" onClick={act(() => onOpenTab('library'))} title="Open your library on your profile">
            <span>
              <b>{fmt(stats.crateCount)}</b>
              crates
            </span>
            <span>
              <b>{fmt(stats.trackCount)}</b>
              tracks
            </span>
            <span>
              <b>{fmt(stats.ratedCount)}</b>
              rated
            </span>
            <span>
              <b>{fmt(stats.standoutsCount)}</b>
              standouts
            </span>
          </button>
          {stats.trackCount > 0 && (
            <div className="hpb-stats-foot">
              {stats.albumCount > 0 && <span>{fmt(stats.albumCount)} albums</span>}
              {stats.runtime && <span>{stats.runtime} of music</span>}
            </div>
          )}

          <div className={`hpb-deezer ${deezer.cls}`}>
            <Disc3 size={11} aria-hidden="true" />
            <span>{deezer.text}</span>
          </div>
        </div>

        <div className="hpb-actions">
          <button type="button" className="hpb-action is-primary" onClick={act(onToggle)}>
            <span>{onProfile ? 'Back to your library' : 'Open your profile'}</span>
            <ChevronRight size={12} aria-hidden="true" />
          </button>
          <div className="hpb-action-row">
            <button type="button" className="hpb-action" onClick={act(onEdit)}>
              <PenLine size={12} aria-hidden="true" />
              <span>Edit profile</span>
            </button>
            {username && (
              <button type="button" className="hpb-action" onClick={copyLink} title={`${window.location.host}/${username}`}>
                {copied ? <Check size={12} aria-hidden="true" /> : <Link2 size={12} aria-hidden="true" />}
                <span>{copied ? 'Copied' : 'Copy link'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
