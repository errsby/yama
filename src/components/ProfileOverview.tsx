import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { AtSign, Award, CalendarDays, ChevronRight, ExternalLink, Eye, EyeOff, Globe, Heart, MapPin, Sparkles } from 'lucide-react';
import { matchKey } from '../services/matchKeys';
import './social/social.css';
import { usePersonShows } from './live/liveStore';
import type { LibraryNode, LocalProfileData, PublicProfile, RateScale, Track } from '../types';
import { getSystemItems, isReviewableNode, isSystemNode } from '../types';
import { fetchPublicProfile } from '../api';
import { CoverArt } from './CoverArt';
import { isOwnLevel, LevelCardBody, LevelChip } from './Levels';
import type { LocalProfileStats } from './LocalProfileHeader';
import { flattenTracks } from '../utils';
import { formatRatingShort, isRated } from '../ratingUtils';
import {
  CRATE_PICK_LIMIT,
  EMPTY_LAYOUT,
  PICK_LIMIT,
  normalizeLayout,
  sameLayout,
  withoutHidden,
  type ProfileLayout,
  type ProfileSectionId,
  type RatedPick,
} from '../services/profileLayout';
import { artNeedKey, nodeArtNeed, useHealedArt, type ArtNeed } from '../services/artHeal';
import { IdentityEditor, LibraryVisibilityEditor, PickEditor, SaveBar, useUsernameProblem, type PickOption } from './ProfileEditor';
import { clearProfileDraft, readProfileDraft, registerUnsavedGuard, writeProfileDraft } from '../services/unsavedGuard';
import { confirmDialog } from './AppDialog';
import './ProfileOverview.css';
import './ProfileEditor.css';

/**
 * The profile's first tab, named after its owner: everything about the person in one place. Laid out like an
 * app profile (a side rail about the person, a wide column of what they play and keep), with open sections
 * and no boxed cards.
 *
 * Built to grow: each section is one entry in `sections` below (an id, a title, a place and a render). Add a
 * section by adding an entry; one that has nothing to show returns null and drops out.
 */

/** What the overview needs to know about the person (your own profile has no relation or followers count from the server until it loads). */
export interface OverviewPerson {
  username: string;
  displayName: string;
  bio: string;
  location: string;
  website: string;
  avatarUrl: string;
  accentColor?: string;
  joinedAt?: string;
  counts?: PublicProfile['counts'];
  self?: boolean;
  /** What this viewer may see (from the owner's privacy settings); absent on your own profile. */
  visibility?: PublicProfile['visibility'];
  /** Level from the server; on your own profile it includes the breakdown and trust. */
  level?: PublicProfile['level'];
  /** How the owner arranged the profile. */
  layout?: ProfileLayout;
}

/** The tabs a card can send you to. */
export type OverviewTarget = 'library' | 'splats' | 'history' | 'friends';

/** Editing your own profile in place: the overview becomes the editor while `active`. */
export interface OverviewEditor {
  active: boolean;
  /** Your saved profile fields, which the editor starts from. */
  profile: LocalProfileData;
  isAccount: boolean;
  fallbackAvatar?: string;
  /** Saves both; throws with a message to show when it is refused. Returns the layout as saved. */
  onSave: (profile: LocalProfileData, layout: ProfileLayout) => Promise<ProfileLayout>;
  onClose: () => void;
}

interface ProfileOverviewProps {
  person: OverviewPerson;
  library: LibraryNode[];
  /** The whole tree, for the Recently Played log (Splats). */
  tree: LibraryNode[];
  stats: LocalProfileStats;
  rateScale: RateScale;
  onOpen: (target: OverviewTarget) => void;
  editor?: OverviewEditor;
  /** Someone else's profile: what you both rated highly (`kind|matchKey(name)`), marked on their lists. */
  bothLove?: Set<string>;
}

const PersonShows = lazy(() => import('./live/LiveSections').then(m => ({ default: m.PersonShows })));

interface OverviewSection {
  id: ProfileSectionId | 'identity' | 'level' | 'folders';
  /** Small heading; empty for a section that speaks for itself (the stats strip). */
  title: string;
  /** 'rail': the side column about the person. 'main': the wide column. 'half': main, paired side by side with a neighbouring 'half'. */
  place: 'rail' | 'main' | 'half';
  action?: { label: string; target: OverviewTarget };
  /** Shown only while editing. */
  editOnly?: boolean;
  /** A list worked out from amounts that you can replace with your own picks. */
  pickable?: 'topArtists' | 'topRated' | 'featuredCrates';
  render: () => React.ReactNode | null;
}

const joinedLabel = (raw?: string) => {
  if (!raw) return '';
  const d = new Date(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
};

const siteOf = (raw: string): URL | null => {
  const v = raw.trim();
  if (!v) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : null;
  } catch {
    return null;
  }
};

const ago = (sec: number): string => {
  const diff = Math.max(0, Date.now() / 1000 - sec);
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(sec * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

const fmtNum = (n: number) => n.toLocaleString();
const artistKey = (name: string) => name.trim().toLowerCase();

/** Something rated: a track, or an album or artist page. */
interface RatedItem {
  pick: RatedPick;
  key: string;
  title: string;
  sub: string;
  rating: number;
  isPick: boolean;
  type: 'track' | 'album' | 'artist';
  cover: string;
  /** For looking up a missing picture. */
  need?: ArtNeed;
}

const pickKey = (p: RatedPick) => `${p.kind}:${p.id}`;

/** Counting helpers over the library, done once per library. */
function useLibraryFacts(library: LibraryNode[]) {
  return useMemo(() => {
    // Most tracks keep no cover of their own: they show their album's
    const trackCover = new Map<string, string>();
    const artistCover = new Map<string, string>();
    const tracks: Track[] = [];
    const ratedNodes: RatedItem[] = [];
    const containers: Array<{ node: LibraryNode; count: number; root: boolean }> = [];
    const walk = (nodes: LibraryNode[], albumCover: string, artistName: string, depth: number) => {
      for (const n of nodes) {
        const cover = (n.cover_url || '').trim();
        const here = n.type === 'Album' ? cover || albumCover : albumCover;
        const artist = n.type === 'Artist' ? n.name : artistName;
        if (n.type === 'Artist' && cover && !artistCover.has(artistKey(n.name))) artistCover.set(artistKey(n.name), cover);
        for (const t of n.tracks || []) {
          tracks.push(t);
          trackCover.set(String(t.id), (t.cover_url || '').trim() || here);
        }
        if (n.children?.length) walk(n.children, here, artist, depth + 1);
        const count = flattenTracks(n).length;
        if (depth === 0 || n.type === 'Folder' || n.type === 'Playlist') containers.push({ node: n, count, root: depth === 0 });
        if (isReviewableNode(n) && isRated(n.rating)) {
          const albumArtist = n.type === 'Album' ? artist || n.tracks?.[0]?.a || '' : '';
          const nodeCover = cover || (n.type === 'Album' ? (n.tracks?.[0]?.cover_url || '').trim() : '');
          ratedNodes.push({
            pick: { kind: 'node', id: n.id },
            key: pickKey({ kind: 'node', id: n.id }),
            title: n.name,
            sub: n.type === 'Album' ? (albumArtist ? `Album · ${albumArtist}` : 'Album') : 'Artist',
            rating: n.rating as number,
            isPick: false,
            type: n.type === 'Artist' ? 'artist' : 'album',
            cover: nodeCover,
            need: nodeCover ? undefined : n.type === 'Artist' ? { kind: 'artist', artist: n.name } : albumArtist ? { kind: 'album', artist: albumArtist, album: n.name } : undefined,
          });
        }
      }
    };
    walk(library, '', '', 0);

    const artistCounts = new Map<string, { name: string; count: number; albumCover: string; sampleAlbum: string }>();
    const decadeCounts = new Map<number, number>();
    const formatCounts = new Map<string, number>();
    for (const t of tracks) {
      const a = (t.a || '').trim();
      if (a) {
        const k = artistKey(a);
        const cur = artistCounts.get(k);
        const c = trackCover.get(String(t.id)) || '';
        if (cur) {
          cur.count++;
          if (!cur.albumCover && c) cur.albumCover = c;
        } else artistCounts.set(k, { name: a, count: 1, albumCover: c, sampleAlbum: t.al || '' });
      }
      if (t.y && t.y > 1900) decadeCounts.set(Math.floor(t.y / 10) * 10, (decadeCounts.get(Math.floor(t.y / 10) * 10) || 0) + 1);
      const f = (t.f || '').trim();
      if (f) formatCounts.set(f, (formatCounts.get(f) || 0) + 1);
    }
    const artistsByCount = [...artistCounts.values()].sort((a, b) => b.count - a.count);
    const decades = [...decadeCounts.entries()].sort((a, b) => a[0] - b[0]);
    const topFormat = [...formatCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    const ratedTracks = tracks.filter(t => isRated(t.rating));
    const avg = ratedTracks.length ? ratedTracks.reduce((s, t) => s + (t.rating as number), 0) / ratedTracks.length : null;
    const rated: RatedItem[] = [
      ...ratedTracks.map((t): RatedItem => {
        const cover = trackCover.get(String(t.id)) || '';
        return {
          pick: { kind: 'track', id: String(t.id) },
          key: pickKey({ kind: 'track', id: String(t.id) }),
          title: t.t,
          sub: t.a,
          rating: t.rating as number,
          isPick: Boolean(t.is_pick),
          type: 'track',
          cover,
          need: !cover && t.a && t.al ? { kind: 'album', artist: t.a, album: t.al } : undefined,
        };
      }),
      ...ratedNodes,
    ].sort((a, b) => b.rating - a.rating || Number(b.isPick) - Number(a.isPick) || a.title.localeCompare(b.title));
    return { tracks, trackCover, artistCover, artistsByCount, decades, topFormat, avg, rated, containers };
  }, [library]);
}

const Row: React.FC<{
  rank?: number;
  cover?: string | null;
  seed: string;
  title: string;
  sub?: string;
  end?: React.ReactNode;
  type?: 'track' | 'artist' | 'album';
  /** What the picture is of, so a missing or broken one is healed */
  heal?: ArtNeed | null;
}> = ({ rank, cover, seed, title, sub, end, type = 'track', heal }) => (
  <li className="po-row">
    {rank != null && <span className="pf-rank">{rank}</span>}
    <CoverArt src={cover || null} alt={title} size={30} rounded={type === 'artist' ? 'full' : 4} type={type} seed={seed} heal={heal} />
    <span className="po-row-text">
      <span className="po-row-title">{title}</span>
      {sub && <span className="po-row-sub">{sub}</span>}
    </span>
    {end != null && <span className="po-row-end">{end}</span>}
  </li>
);

/** A sideways row of covers. Marks itself while it runs past its edge (for the fade), until scrolled to the end. */
const Shelf: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      el.classList.toggle('is-overflowing', el.scrollWidth > el.clientWidth + 2);
      el.classList.toggle('at-end', el.scrollLeft + el.clientWidth >= el.scrollWidth - 2);
    };
    update();
    const shelfObserver = new ResizeObserver(update);
    shelfObserver.observe(el);
    el.addEventListener('scroll', update, { passive: true });
    return () => {
      shelfObserver.disconnect();
      el.removeEventListener('scroll', update);
    };
  }, []);
  return (
    <ul ref={ref} className="pf-shelf">
      {children}
    </ul>
  );
};

const sameProfile = (a: LocalProfileData, b: LocalProfileData) =>
  a.displayName === b.displayName &&
  a.handle === b.handle &&
  a.bio === b.bio &&
  a.location === b.location &&
  a.website === b.website &&
  a.avatarUrl === b.avatarUrl &&
  (a.accentColor || '#38bdf8') === (b.accentColor || '#38bdf8');

export const ProfileOverview: React.FC<ProfileOverviewProps> = ({ person: shownPerson, library: fullLibrary, tree, stats, rateScale, onOpen, editor, bothLove }) => {
  const both = (kind: string, name: string) => Boolean(bothLove?.has(`${kind}|${matchKey(name)}`));
  // Your own profile: follow counts, the join date and your layout come from the server once
  const [server, setServer] = useState<PublicProfile | null>(null);
  useEffect(() => {
    if (shownPerson.counts || !shownPerson.username) return;
    let live = true;
    fetchPublicProfile(shownPerson.username)
      .then(res => live && setServer(res.profile))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [shownPerson.username, shownPerson.counts]);

  // ---- editing in place
  const editing = Boolean(editor?.active);
  const [savedLayout, setSavedLayout] = useState<ProfileLayout | null>(null);
  const baseLayout = savedLayout || shownPerson.layout || server?.layout || EMPTY_LAYOUT;
  const layoutReady = !shownPerson.self || Boolean(savedLayout || shownPerson.layout || server);
  const [draftLayout, setDraftLayout] = useState<ProfileLayout>(baseLayout);
  const [draftProfile, setDraftProfile] = useState<LocalProfileData | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  useEffect(() => {
    if (editing) {
      setDraftLayout(normalizeLayout(baseLayout));
      setDraftProfile(editor ? { ...editor.profile } : null);
      setSaveError('');
    } else setDraftProfile(null);
    // Start over each time editing opens, and once your saved layout arrives
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, layoutReady]);
  const layout = editing ? draftLayout : baseLayout;
  const profileDraft = editing ? draftProfile : null;
  const person: OverviewPerson = profileDraft
    ? { ...shownPerson, displayName: profileDraft.displayName, bio: profileDraft.bio, location: profileDraft.location, website: profileDraft.website, avatarUrl: profileDraft.avatarUrl, accentColor: profileDraft.accentColor, username: profileDraft.handle }
    : shownPerson;
  const usernameProblem = useUsernameProblem(profileDraft?.handle || '', editor?.profile.handle || '', Boolean(editing && editor?.isAccount));
  const dirty = editing && Boolean(editor && profileDraft) && (!sameProfile(profileDraft!, editor!.profile) || !sameLayout(draftLayout, baseLayout));
  const patchProfile = (patch: Partial<LocalProfileData>) => setDraftProfile(p => (p ? { ...p, ...patch } : p));
  const patchLayout = (patch: Partial<ProfileLayout>) => setDraftLayout(l => ({ ...l, ...patch }));
  const save = async () => {
    if (!editor || !profileDraft || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const saved = await editor.onSave(profileDraft, normalizeLayout(draftLayout));
      setSavedLayout(saved);
      setDraftLayout(saved);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Your profile was not saved. Try again.');
    } finally {
      setSaving(false);
    }
  };
  const reset = () => {
    setDraftLayout(normalizeLayout(baseLayout));
    if (editor) setDraftProfile({ ...editor.profile });
    setSaveError('');
  };

  // ---- safeguards: nothing unsaved is lost by accident
  const draftOwner = editor ? (editor.isAccount ? `u:${editor.profile.handle || 'me'}` : 'local') : '';
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const resetRef = useRef(reset);
  resetRef.current = reset;
  // Leaving the page, the tab or your account asks first (see services/unsavedGuard)
  useEffect(() => {
    if (!editing) return;
    return registerUnsavedGuard({
      isDirty: () => dirtyRef.current,
      discard: () => {
        dirtyRef.current = false;
        resetRef.current();
        if (draftOwner) clearProfileDraft(draftOwner);
      },
    });
  }, [editing, draftOwner]);
  // Closing or reloading the browser
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);
  // A local copy of unsaved edits, offered back the next time you edit
  const restoreAskedRef = useRef(false);
  const restorePendingRef = useRef(false);
  useEffect(() => {
    if (!editing) {
      restoreAskedRef.current = false;
      return;
    }
    if (!editor || !draftOwner || !layoutReady || restoreAskedRef.current || !profileDraft) return;
    restoreAskedRef.current = true;
    const stored = readProfileDraft<LocalProfileData, ProfileLayout>(draftOwner);
    if (!stored) return;
    const storedLayout = normalizeLayout(stored.layout);
    const storedProfile = { ...editor.profile, ...stored.profile };
    if (sameProfile(storedProfile, editor.profile) && sameLayout(storedLayout, baseLayout)) {
      clearProfileDraft(draftOwner);
      return;
    }
    restorePendingRef.current = true;
    const when = new Date(stored.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    void confirmDialog({
      title: 'Restore unsaved edits?',
      message: `You have profile edits from ${when} that were not saved.`,
      confirmLabel: 'Restore',
      cancelLabel: 'Start fresh',
    }).then(ok => {
      restorePendingRef.current = false;
      if (ok) {
        setDraftProfile(storedProfile);
        setDraftLayout(storedLayout);
      } else clearProfileDraft(draftOwner);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, layoutReady, draftOwner, Boolean(profileDraft)]);
  useEffect(() => {
    if (!editing || !draftOwner || !restoreAskedRef.current || restorePendingRef.current) return;
    if (!dirty || !profileDraft) {
      // Saved, reset or untouched: no copy to keep
      if (!dirty) clearProfileDraft(draftOwner);
      return;
    }
    const timer = window.setTimeout(() => writeProfileDraft(draftOwner, profileDraft, normalizeLayout(draftLayout)), 400);
    return () => window.clearTimeout(timer);
  }, [editing, dirty, draftOwner, profileDraft, draftLayout]);

  // What others see: folders you keep off your profile are left out of everything here
  const library = useMemo(() => withoutHidden(fullLibrary, layout.hiddenNodeIds), [fullLibrary, layout.hiddenNodeIds]);
  const facts = useLibraryFacts(library);
  const accent = person.accentColor || '#38bdf8';
  const counts = person.counts || server?.counts;
  const joined = joinedLabel(person.joinedAt || server?.joinedAt);
  const site = siteOf(person.website);
  const hiddenSections = new Set(layout.hiddenSections);
  // Live: the shows they let you see (their Shows privacy setting, on the server)
  const shows = usePersonShows(person.username);

  const splats = useMemo(() => {
    const log = getSystemItems(tree)[0]?.tracks || [];
    return [...log].sort((a, b) => (b.played_at || 0) - (a.played_at || 0));
  }, [tree]);

  // ---- the top lists: your own picks when you made some, else worked out from your library
  const topArtists = useMemo(() => {
    const byKey = new Map(facts.artistsByCount.map(a => [artistKey(a.name), a]));
    // Picks are from what the profile shows: an artist only in a hidden folder drops out
    const list = layout.topArtists.length
      ? layout.topArtists.map(name => byKey.get(artistKey(name))).filter((a): a is NonNullable<typeof a> => Boolean(a))
      : facts.artistsByCount.slice(0, PICK_LIMIT);
    return list.map(a => ({ ...a, own: facts.artistCover.get(artistKey(a.name)) || '' }));
  }, [facts, layout.topArtists]);
  const topRated = useMemo(() => {
    if (!layout.topRated.length) return facts.rated.slice(0, PICK_LIMIT);
    const byKey = new Map(facts.rated.map(r => [r.key, r]));
    return layout.topRated.map(p => byKey.get(pickKey(p))).filter((r): r is RatedItem => Boolean(r));
  }, [facts, layout.topRated]);
  const crates = useMemo(() => {
    if (!layout.featuredCrates.length) return facts.containers.filter(c => c.root && c.count > 0).sort((a, b) => b.count - a.count).slice(0, CRATE_PICK_LIMIT);
    const byId = new Map(facts.containers.map(c => [c.node.id, c]));
    return layout.featuredCrates.map(id => byId.get(id)).filter((c): c is (typeof facts.containers)[number] => Boolean(c));
  }, [facts, layout.featuredCrates]);

  // ---- pictures that are missing (or stopped loading) are looked up, a few at a time, for everyone
  const needs = useMemo(() => {
    const out: ArtNeed[] = [];
    for (const a of topArtists) if (!a.own) out.push({ kind: 'artist', artist: a.name });
    for (const r of topRated) if (r.need) out.push(r.need);
    for (const t of splats.slice(0, 12)) if (!t.cover_url && t.a && t.al) out.push({ kind: 'album', artist: t.a, album: t.al });
    return out;
  }, [topArtists, topRated, splats]);
  const healed = useHealedArt(needs);
  const artistPicture = (a: (typeof topArtists)[number]) => a.own || healed.get(artNeedKey({ kind: 'artist', artist: a.name })) || a.albumCover;
  const ratedCover = (r: RatedItem) => r.cover || (r.need ? healed.get(artNeedKey(r.need)) : '') || '';

  const ratedShare = stats.trackCount ? (stats.ratedCount / stats.trackCount) * 100 : 0;
  const ratedPct = ratedShare > 0 && ratedShare < 1 ? '<1%' : `${Math.round(ratedShare)}%`;
  const runtime = (stats.runtime || '0m').replace(/\s*hr\s*/g, 'h ').replace(/\s*min\b/g, 'm').trim();

  const tiles: Array<{ label: string; value: string; target?: OverviewTarget; hint?: string }> = [
    { label: 'Tracks', value: fmtNum(stats.trackCount), target: 'library' },
    { label: 'Crates', value: fmtNum(stats.crateCount), target: 'library' },
    { label: 'Albums', value: fmtNum(stats.albumCount), target: 'library' },
    { label: 'Runtime', value: runtime },
    { label: 'Rated', value: ratedPct, hint: `${fmtNum(stats.ratedCount)} of ${fmtNum(stats.trackCount)}` },
    { label: 'Standouts', value: fmtNum(stats.standoutsCount) },
    { label: 'Splats', value: fmtNum(splats.length), target: 'splats' },
    ...(counts ? [{ label: 'Friends', value: fmtNum(counts.friends), target: 'friends' as const }] : []),
    ...(counts ? [{ label: 'Following', value: fmtNum(counts.following), target: 'friends' as const }] : []),
    ...(counts && typeof counts.followers === 'number' ? [{ label: 'Followers', value: fmtNum(counts.followers), target: 'friends' as const }] : []),
  ];

  const maxDecade = Math.max(1, ...facts.decades.map(d => d[1]));

  // ---- options for your own picks (from the whole library you show)
  const artistOptions = useMemo<PickOption[]>(
    () =>
      facts.artistsByCount.map(a => ({
        key: a.name,
        title: a.name,
        sub: `${a.count} track${a.count === 1 ? '' : 's'}`,
        cover: facts.artistCover.get(artistKey(a.name)) || a.albumCover,
        type: 'artist',
      })),
    [facts]
  );
  const ratedOptions = useMemo<PickOption[]>(
    () => facts.rated.map(r => ({ key: r.key, title: r.title, sub: `${r.sub ? `${r.sub} · ` : ''}${formatRatingShort(r.rating, rateScale)}`, cover: r.cover, type: r.type })),
    [facts, rateScale]
  );
  const crateOptions = useMemo<PickOption[]>(
    () =>
      facts.containers
        .filter(c => !isSystemNode(c.node.id))
        .map(c => ({ key: c.node.id, title: c.node.name, sub: `${c.count} track${c.count === 1 ? '' : 's'}`, cover: c.node.cover_url || null, type: c.node.type === 'Folder' ? 'folder' : 'album' })),
    [facts]
  );
  const startPicks = (field: 'topArtists' | 'topRated' | 'featuredCrates') => {
    if (field === 'topArtists') patchLayout({ topArtists: topArtists.map(a => a.name) });
    else if (field === 'topRated') patchLayout({ topRated: topRated.map(r => r.pick) });
    else patchLayout({ featuredCrates: crates.map(c => c.node.id) });
  };

  const sections: OverviewSection[] = [
    // ---- Side rail: who the person is ----
    {
      id: 'identity',
      title: 'Profile',
      place: 'rail',
      editOnly: true,
      render: () =>
        profileDraft ? <IdentityEditor draft={profileDraft} onChange={patchProfile} usernameProblem={usernameProblem} fallbackAvatar={editor?.fallbackAvatar} /> : null,
    },
    {
      id: 'about',
      title: 'About me',
      place: 'rail',
      render: () =>
        profileDraft ? (
          <textarea
            className="pe-textarea"
            rows={5}
            maxLength={1000}
            value={profileDraft.bio}
            onChange={e => patchProfile({ bio: e.target.value })}
            placeholder="A few words about you and what you listen to"
            aria-label="About me"
          />
        ) : person.bio ? (
          <p className="pf-bio">{person.bio}</p>
        ) : person.self ? (
          <p className="po-empty">No bio yet. Edit your profile to add one.</p>
        ) : null,
    },
    {
      id: 'details',
      title: 'Details',
      place: 'rail',
      render: () =>
        profileDraft ? (
          <div className="pe-details">
            <label className="pe-field pe-field-icon">
              <MapPin size={13} aria-hidden="true" />
              <input type="text" value={profileDraft.location} maxLength={80} onChange={e => patchProfile({ location: e.target.value })} placeholder="Location" aria-label="Location" />
            </label>
            <label className="pe-field pe-field-icon">
              <Globe size={13} aria-hidden="true" />
              <input type="text" value={profileDraft.website} maxLength={200} onChange={e => patchProfile({ website: e.target.value })} placeholder="Website" aria-label="Website" />
            </label>
          </div>
        ) : (
          <ul className="pf-facts">
            <li>
              <AtSign size={13} aria-hidden="true" />
              <span>{person.username || '—'}</span>
            </li>
            {!person.self && person.level && !isOwnLevel(person.level) && (
              <li>
                <Sparkles size={13} aria-hidden="true" />
                <LevelChip level={person.level} />
              </li>
            )}
            {joined && (
              <li>
                <CalendarDays size={13} aria-hidden="true" />
                <span>Joined {joined}</span>
              </li>
            )}
            {person.location && (
              <li>
                <MapPin size={13} aria-hidden="true" />
                <span>{person.location}</span>
              </li>
            )}
            {site && (
              <li>
                <Globe size={13} aria-hidden="true" />
                <a href={site.toString()} target="_blank" rel="noopener noreferrer nofollow">
                  {site.host}
                  <ExternalLink size={10} aria-hidden="true" />
                </a>
              </li>
            )}
          </ul>
        ),
    },
    {
      id: 'taste',
      title: 'Taste',
      place: 'rail',
      render: () => {
        if (facts.tracks.length === 0) return null;
        const topDecade = [...facts.decades].sort((a, b) => b[1] - a[1])[0];
        const chips = [
          topDecade ? { label: `${topDecade[0]}s`, hint: 'Favourite decade' } : null,
          facts.avg != null ? { label: `${formatRatingShort(facts.avg, rateScale)} avg`, hint: 'Average rating' } : null,
          facts.topFormat ? { label: facts.topFormat[0], hint: 'Most kept format' } : null,
        ].filter((c): c is { label: string; hint: string } => c !== null);
        return (
          <div className="pf-taste">
            {chips.length > 0 && (
              <ul className="pf-chips">
                {chips.map(c => (
                  <li key={c.hint} className="pf-chip" title={c.hint}>
                    <span className="pf-chip-dot" aria-hidden="true" />
                    {c.label}
                  </li>
                ))}
              </ul>
            )}
            {facts.decades.length > 1 && (
              <div className="pf-decades" aria-label="Tracks by decade">
                {facts.decades.map(([d, n]) => (
                  <div key={d} className="pf-decade" title={`${d}s · ${n} track${n === 1 ? '' : 's'}`}>
                    <span className="pf-decade-bar" style={{ height: `${Math.max(6, (n / maxDecade) * 100)}%` }} />
                    <span className="pf-decade-label">{String(d).slice(2)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      },
    },

    // ---- Main column: what they listen to and keep ----
    {
      id: 'stats',
      title: editing ? 'Stats' : '',
      place: 'main',
      render: () => (
        <div className="pf-stats">
          {tiles.map(t => {
            const inner = (
              <>
                <span className="pf-stat-value">{t.value}</span>
                <span className="pf-stat-label">{t.label}</span>
              </>
            );
            return t.target ? (
              <button key={t.label} type="button" className="pf-stat is-link" onClick={() => onOpen(t.target!)} title={t.hint}>
                {inner}
              </button>
            ) : (
              <div key={t.label} className="pf-stat" title={t.hint}>
                {inner}
              </div>
            );
          })}
        </div>
      ),
    },
    {
      id: 'recent',
      title: 'Recently played',
      place: 'main',
      action: { label: 'All splats', target: 'splats' },
      render: () =>
        splats.length === 0 ? (
          person.self || editing ? <p className="po-empty">Nothing played yet.</p> : null
        ) : (
          <Shelf>
            {splats.slice(0, 12).map((t, i) => {
              const need: ArtNeed | undefined = t.a && t.al ? { kind: 'album', artist: t.a, album: t.al } : undefined;
              const cover = t.cover_url || (need ? healed.get(artNeedKey(need)) : '') || null;
              return (
                <li key={`${t.id}-${i}`} className="pf-tile" title={`${t.t} · ${t.a}`}>
                  <CoverArt src={cover} alt={t.t} size={112} rounded={8} type="track" seed={t.al || t.t} heal={need} />
                  <span className="pf-tile-title">{t.t}</span>
                  <span className="pf-tile-sub">{t.played_at ? ago(t.played_at) : t.a}</span>
                </li>
              );
            })}
          </Shelf>
        ),
    },
    {
      id: 'artists',
      title: 'Top artists',
      place: 'half',
      pickable: 'topArtists',
      action: { label: 'Library', target: 'library' },
      render: () =>
        editing && layout.topArtists.length ? (
          <PickEditor label="Top artists" options={artistOptions} chosen={layout.topArtists} limit={PICK_LIMIT} onChange={v => patchLayout({ topArtists: v })} />
        ) : topArtists.length === 0 ? null : (
          <ul className="po-list">
            {topArtists.map((a, i) => (
              <Row
                key={a.name}
                rank={i + 1}
                cover={artistPicture(a)}
                seed={a.name}
                type="artist"
                title={a.name}
                end={
                  both('artist', a.name) ? (
                    <span className="sx-both" title="You both rated this artist highly">
                      <Heart size={9} fill="currentColor" /> You both
                    </span>
                  ) : a.count ? (
                    `${a.count} track${a.count === 1 ? '' : 's'}`
                  ) : undefined
                }
                heal={{ kind: 'artist', artist: a.name }}
              />
            ))}
          </ul>
        ),
    },
    {
      id: 'rated',
      title: 'Highest rated',
      place: 'half',
      pickable: 'topRated',
      render: () =>
        editing && layout.topRated.length ? (
          <PickEditor
            label="Highest rated"
            options={ratedOptions}
            chosen={layout.topRated.map(pickKey)}
            limit={PICK_LIMIT}
            onChange={keys =>
              patchLayout({
                topRated: keys.map(k => {
                  const i = k.indexOf(':');
                  return { kind: k.slice(0, i) === 'node' ? 'node' : 'track', id: k.slice(i + 1) } as RatedPick;
                }),
              })
            }
          />
        ) : topRated.length === 0 ? null : (
          <ul className="po-list">
            {topRated.map((r, i) => (
              <Row
                key={r.key}
                rank={i + 1}
                cover={ratedCover(r)}
                seed={r.type === 'track' ? r.sub || r.title : r.title}
                type={r.type}
                title={r.title}
                sub={r.sub}
                heal={r.need || (r.type === 'artist' ? { kind: 'artist', artist: r.title } : null)}
                end={
                  <span className="po-score">
                    {both(r.type, r.title) && (
                      <span className="sx-both" title="You both rated this highly">
                        <Heart size={9} fill="currentColor" /> You both
                      </span>
                    )}
                    {r.isPick && <Award size={11} aria-label="Standout" />}
                    {formatRatingShort(r.rating, rateScale)}
                  </span>
                }
              />
            ))}
          </ul>
        ),
    },
    {
      id: 'level',
      title: 'Level',
      place: 'main',
      // Only on your own profile: it shows your trust level, which no one else sees
      render: () => {
        const own = person.level ?? server?.level;
        return person.self && isOwnLevel(own) ? <LevelCardBody level={own} /> : null;
      },
    },
    {
      id: 'crates',
      title: layout.featuredCrates.length ? 'Crates' : 'Biggest crates',
      place: 'main',
      pickable: 'featuredCrates',
      action: { label: 'Library', target: 'library' },
      render: () =>
        editing && layout.featuredCrates.length ? (
          <PickEditor label="Crates" options={crateOptions} chosen={layout.featuredCrates} limit={CRATE_PICK_LIMIT} onChange={v => patchLayout({ featuredCrates: v })} />
        ) : crates.length === 0 ? null : (
          <Shelf>
            {crates.map(({ node, count }) => (
              <li key={node.id}>
                <button type="button" className="pf-tile is-link" onClick={() => onOpen('library')} title={`Open ${node.name} in the Library tab`}>
                  <CoverArt src={node.cover_url || null} alt={node.name} size={136} rounded={10} type={node.type === 'Folder' ? 'folder' : 'album'} seed={node.name} heal={nodeArtNeed(node)} />
                  <span className="pf-tile-title">{node.name}</span>
                  <span className="pf-tile-sub">
                    {count} track{count === 1 ? '' : 's'}
                  </span>
                </button>
              </li>
            ))}
          </Shelf>
        ),
    },
    {
      id: 'shows',
      title: 'Shows',
      place: 'main',
      render: () =>
        shows ? (
          <Suspense fallback={null}>
            <PersonShows shows={shows} />
          </Suspense>
        ) : null,
    },
    {
      id: 'folders',
      title: 'Folders on your profile',
      place: 'main',
      editOnly: true,
      render: () => (
        <>
          <p className="pe-hint pe-lead">Hidden folders, and everything in them, are left off your profile for everyone else. They stay in your library.</p>
          <LibraryVisibilityEditor library={fullLibrary} hidden={layout.hiddenNodeIds} onChange={ids => patchLayout({ hiddenNodeIds: ids })} />
        </>
      ),
    },
  ];

  const shown = sections
    .filter(s => (s.editOnly ? editing : true))
    .filter(s => editing || !hiddenSections.has(s.id as ProfileSectionId))
    .map(s => {
      const body = s.render();
      // While editing, an empty section still shows, so it can be hidden or filled
      return { s, body: body ?? (editing && s.id !== 'level' ? <p className="po-empty">Nothing to show here yet.</p> : null) };
    })
    .filter(x => x.body != null);
  let delay = 0;
  const renderSection = ({ s, body }: { s: OverviewSection; body: React.ReactNode }) => {
    const hideable = editing && !s.editOnly && s.id !== 'level';
    const off = hideable && hiddenSections.has(s.id as ProfileSectionId);
    const picking = s.pickable ? layout[s.pickable].length > 0 : false;
    return (
      <section
        key={s.id}
        className={`pf-sec pf-sec-${s.id}${editing ? ' is-editing' : ''}${off ? ' is-hidden' : ''}`}
        style={{ animationDelay: `${Math.min(delay++, 8) * 35}ms` }}
        aria-label={s.title || undefined}
      >
        {(s.title || editing) && (
          <header className="pf-h">
            <h3>{s.title}</h3>
            {editing ? (
              <span className="pe-tools">
                {s.pickable && !off && (
                  <span className="pe-seg" role="group" aria-label={`What fills ${s.title}`}>
                    <button type="button" className={!picking ? 'is-on' : ''} aria-pressed={!picking} onClick={() => patchLayout({ [s.pickable!]: [] } as Partial<ProfileLayout>)}>
                      Auto
                    </button>
                    <button type="button" className={picking ? 'is-on' : ''} aria-pressed={picking} onClick={() => !picking && startPicks(s.pickable!)}>
                      Your picks
                    </button>
                  </span>
                )}
                {hideable && (
                  <button
                    type="button"
                    className={`pe-eye${off ? ' is-off' : ''}`}
                    aria-pressed={!off}
                    title={off ? 'Hidden from your profile. Show it' : 'Hide from your profile'}
                    onClick={() =>
                      patchLayout({
                        hiddenSections: off ? layout.hiddenSections.filter(id => id !== s.id) : [...layout.hiddenSections, s.id as ProfileSectionId],
                      })
                    }
                  >
                    {off ? <EyeOff size={12} aria-hidden="true" /> : <Eye size={12} aria-hidden="true" />}
                    {off ? 'Hidden' : 'Shown'}
                  </button>
                )}
              </span>
            ) : (
              s.action && (
                <button type="button" className="pf-h-action" onClick={() => onOpen(s.action!.target)}>
                  {s.action.label}
                  <ChevronRight size={12} aria-hidden="true" />
                </button>
              )
            )}
          </header>
        )}
        {body}
      </section>
    );
  };
  const rail = shown.filter(x => x.s.place === 'rail');
  const main = shown.filter(x => x.s.place !== 'rail');

  // Main column in order; neighbouring 'half' sections sit side by side (one alone takes the full width)
  const mainBlocks: React.ReactNode[] = [];
  for (let i = 0; i < main.length; i++) {
    const cur = main[i]!;
    const next = main[i + 1];
    if (cur.s.place === 'half' && next?.s.place === 'half') {
      mainBlocks.push(
        <div key={`${cur.s.id}+${next.s.id}`} className="pf-pair">
          {renderSection(cur)}
          {renderSection(next)}
        </div>
      );
      i++;
    } else mainBlocks.push(renderSection(cur));
  }

  return (
    <div className={`pf page-enter${editing ? ' is-editing' : ''}`} style={{ ['--po-accent' as string]: accent }}>
      <aside className="pf-rail">{rail.map(renderSection)}</aside>
      <div className="pf-main">{mainBlocks}</div>
      {editing && editor && (
        <SaveBar
          dirty={dirty}
          saving={saving}
          error={saveError}
          blocked={!layoutReady ? 'Loading your profile…' : usernameProblem || undefined}
          onReset={reset}
          onSave={() => void save()}
          onDone={editor.onClose}
        />
      )}
    </div>
  );
};
