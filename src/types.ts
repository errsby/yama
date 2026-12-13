import type { UserRole } from './services/roles';

export type RateScale = '5stars' | '10pt' | '100pt';

export type RateFilter = 'all' | 'unrated' | 'rated' | 'standouts';

export interface Track {
  id: number;
  node_id: string;
  t: string; // title
  a: string; // artist
  al: string; // album
  y: number; // year
  f: string; // format
  c: string; // catalog no
  bc: string; // barcode
  mb: string; // MBID
  isrc: string; // ISRC
  len: number; // length in seconds
  bpm: number; // BPM
  key: string; // musical key
  sort_order: number;
  cover_url?: string;
  rating?: number | null; // 0..100 canonical scale, null/undefined = unrated
  review_notes?: string;
  review_tags?: string[];
  is_pick?: boolean;
  rated_at?: string | null;
  /** When it was added to the library (server and browser storage). */
  created_at?: string;
  /** Recently Played rows: unix seconds of the play (0 = unknown). */
  played_at?: number | null;
}

export interface LibraryNode {
  id: string;
  parent_id: string | null;
  type: string; // 'Folder' | 'Label' | 'Artist' | 'Album' | 'Playlist' | 'Genre' | 'Section' | 'Era' | custom
  name: string;
  sort_order: number;
  cover_url?: string;
  category?: string;
  rating?: number | null; // 0..100 canonical scale
  review_notes?: string;
  review_tags?: string[];
  review_criteria?: Record<string, number>;
  rated_at?: string | null;
  system_key?: string | null;
  /** When it was created. */
  created_at?: string;
  children: LibraryNode[];
  tracks: Track[];
}

export type ColumnKey =
  | 'track_no'
  | 'title'
  | 'artist'
  | 'album'
  | 'year'
  | 'format'
  | 'cat'
  | 'bc'
  | 'mbid'
  | 'isrc'
  | 'len'
  | 'bpm'
  | 'key'
  | 'rating'
  | 'notes';

export interface ColumnDef {
  key: ColumnKey;
  label: string;
  isMono?: boolean;
  isOptional?: boolean;
}

export interface MbReleaseSummary {
  id: string;
  title: string;
  artist: string;
  year: number;
  format: string;
  catalog_no: string;
  barcode: string;
  country: string;
  track_count: number;
  label: string;
}

export interface DiscogsReleaseSummary {
  id: number;
  title: string;
  artist: string;
  year: number;
  format: string;
  catalog_no: string;
  barcode: string;
  country: string;
  label: string;
  thumb: string;
}

export interface DiscogsStatus {
  hasToken: boolean;
  tokenPreview?: string;
}

export type SearchProvider = 'hybrid' | 'discogs' | 'deezer' | 'musicbrainz';

export interface UnifiedArtistSummary {
  source: 'discogs' | 'deezer' | 'musicbrainz';
  id: string | number;
  name: string;
  thumb: string;
  nb_album?: number;
}

export interface UnifiedReleaseSummary {
  source: 'discogs' | 'deezer' | 'musicbrainz';
  id: string | number;
  title: string;
  artist: string;
  year: number;
  format: string;
  catalog_no: string;
  barcode: string;
  country: string;
  label: string;
  thumb: string;
  track_count?: number;
}

export interface ReleaseVersion {
  source: 'discogs' | 'deezer' | 'musicbrainz';
  id: string | number;
  title: string;
  artist: string;
  year: number;
  format: string;
  catalog_no: string;
  barcode: string;
  country: string;
  label: string;
  thumb: string;
  track_count?: number;
  badgeLabel: string;
}

export interface GroupedAlbum {
  id: string;
  title: string;
  artist: string;
  thumb: string;
  originalYear: number;
  primaryFormat: string;
  sources: ('discogs' | 'deezer' | 'musicbrainz')[];
  versions: ReleaseVersion[];
}

export interface UnifiedTrackSummary {
  id: number | string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover: string;
  preview: string;
  isrc?: string;
  source?: 'deezer' | 'discogs' | 'musicbrainz';
}

export interface HybridSearchResponse {
  artists: UnifiedArtistSummary[];
  albums?: GroupedAlbum[];
  tracks?: UnifiedTrackSummary[];
  releases: UnifiedReleaseSummary[];
  discogsConfigured: boolean;
  discogsLoading?: boolean;
  phase?: 'fast' | 'discogs' | 'done';
  counts?: {
    artists: number;
    albums?: number;
    tracks?: number;
    totalVersions?: number;
    deezerCount?: number;
    discogsCount?: number;
    discogsReleases?: number;
    deezerReleases?: number;
  };
}

export interface ClipboardState {
  operation: 'copy' | 'cut';
  type: 'tracks' | 'nodes';
  trackIds?: number[];
  nodeIds?: string[];
  count: number;
  label: string;
}

export interface DeezerUser {
  id: number;
  name: string;
  email?: string;
  isSubscriber: boolean;
  subscriptionType: string;
  picture?: string;
}

export interface DeezerSession {
  isLinked: boolean;
  arl?: string;
  user?: DeezerUser;
  linkedAt?: string;
  /** Deezer rejected the ARL (logged out or expired): it needs relinking. */
  expired?: boolean;
}

/**
 * Legacy id of the old "System" root folder. It no longer exists: system items are
 * rendered in a fixed strip above the category list (Discord-style). Kept only so
 * stale references (old DBs, backups) can be filtered out / cleaned up.
 */
export const SYSTEM_FOLDER_ID = 'system';
export const SYSTEM_FOLDER_NAME = 'System';

export const SYSTEM_RECENTLY_PLAYED_ID = 'system_deezer_recently_played';
export const SYSTEM_RECENTLY_PLAYED_NAME = 'Recently Played';

/**
 * Ordered list of system items shown in the fixed strip at the top of the Library
 * Drawer, above categories. Add new system items (smart crates, etc.) here.
 */
export const SYSTEM_ITEM_IDS: readonly string[] = [SYSTEM_RECENTLY_PLAYED_ID];

export function isRecentlyPlayedNodeId(id?: string | null): boolean {
  return !!id && (id === SYSTEM_RECENTLY_PLAYED_ID || id.startsWith('rp_'));
}

export function isSystemNode(id?: string | null): boolean {
  return !!id && (id === SYSTEM_FOLDER_ID || SYSTEM_ITEM_IDS.includes(id) || id.startsWith('rp_'));
}

/**
 * The system items in a library, in strip order. Accounts have their own copy with a per-user id
 * (`rp_<user>`), so never look them up by the fixed ids alone.
 */
export function getSystemItems<T extends Pick<LibraryNode, 'id'>>(tree: readonly T[]): T[] {
  const rank = (id: string): number => {
    const index = SYSTEM_ITEM_IDS.indexOf(isRecentlyPlayedNodeId(id) ? SYSTEM_RECENTLY_PLAYED_ID : id);
    return index === -1 ? SYSTEM_ITEM_IDS.length : index;
  };
  return tree
    .filter((n) => isSystemNode(n.id) && n.id !== SYSTEM_FOLDER_ID)
    .sort((a, b) => rank(a.id) - rank(b.id));
}

/** Only albums and artists carry their own rating/review; folders, crates and playlists never do. */
export function isReviewableNode(node?: Pick<LibraryNode, 'id' | 'type'> | null): boolean {
  return !!node && (node.type === 'Album' || node.type === 'Artist') && !isSystemNode(node.id);
}

export const LOCAL_PROFILE_NODE_ID = 'profile:local';

export function isProfileNode(id?: string | null): boolean {
  return !!id && id.startsWith('profile:');
}

export interface LocalProfileData {
  displayName: string;
  handle: string;
  bio: string;
  location: string;
  avatarUrl: string;
  website: string;
  accentColor?: string;
}

export type DidYouKnowAnswer = 'yes' | 'no';

export interface DidYouKnowStats {
  knewCount: number;
  learnedCount: number;
  streak: number;
  bestStreak: number;
  answers: Record<string, DidYouKnowAnswer>;
}

export interface AuthUserInfo {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  role: UserRole;
  /** The profile address, ymfm.pw/<username>. Empty for the signed-out Local Library user. */
  username?: string;
}

/** How the viewer stands with someone. Following each other makes two people friends. */
export interface SocialRelation {
  self: boolean;
  following: boolean;
  followedBy: boolean;
  friends: boolean;
}

export interface PersonSummary {
  username: string;
  displayName: string;
  avatarUrl: string;
  bio: string;
  relation: SocialRelation;
}

export interface PublicProfile {
  username: string;
  displayName: string;
  bio: string;
  location: string;
  website: string;
  avatarUrl: string;
  accentColor: string;
  joinedAt: string;
  /** followers is present only on your own profile. */
  counts: { followers?: number; following: number; friends: number };
  relation: SocialRelation;
  /** True when the owner hid their profile from this viewer: only name, avatar and relation are sent. */
  private?: boolean;
  /** "Friends" profiles hidden from you can still be followed (that's how you become friends). */
  canFollow?: boolean;
  /** What this viewer may see, item by item (from the owner's privacy settings). */
  visibility?: Partial<Record<'profile' | 'crates' | 'ratings' | 'notes' | 'history' | 'activity', boolean>>;
  /** Your own profile only: your privacy settings. */
  privacy?: import('./services/privacy').PrivacySettings;
  /** Level, when the owner's activity is visible to you. On your own profile it also has the breakdown and trust. */
  level?: import('./services/levels').PublicLevel | import('./services/levels').OwnLevel | null;
  /** How the owner arranged their profile. hiddenNodeIds is sent to the owner only. */
  layout?: import('./services/profileLayout').ProfileLayout;
}

/** An entry in the Notifications centre. `kind` is open-ended: 'follow', 'follow_back' today. */
export interface SocialNotification {
  id: string;
  kind: string;
  createdAt: string;
  read: boolean;
  actor: { username: string; displayName: string; avatarUrl: string } | null;
  subjectType: string | null;
  subjectId: string | null;
  data: Record<string, unknown>;
}

export type PeopleListKind = 'followers' | 'following' | 'friends';

export interface AuthMeResponse {
  authRequired: boolean;
  authenticated: boolean;
  registrationOpen?: boolean;
  user: AuthUserInfo | null;
  profile?: LocalProfileData;
}

export type MediaSubsectionKey =
  | 'headlines'
  | 'releases'
  | 'business'
  | 'live'
  | 'culture'
  | 'tech';

export interface MediaSourceRef {
  name: string;
  url: string;
  title: string;
  publishedAt: string;
}

export interface MediaNewsArticle {
  id: string;
  title: string;
  summary: string;
  url: string;
  sourceName: string;
  sourceDomain: string;
  sourceKind: 'google_news' | 'music_press';
  publishedAt: string;
  timestamp: number;
  imageUrl?: string;
  subsection: MediaSubsectionKey;
  subsectionLabel: string;
  importanceScore: number;
  importanceReason: string;
  clusterSize: number;
  relatedSources: MediaSourceRef[];
  matchedArtists: string[];
  inLibrary: boolean;
  detectedArtist?: string;
  previewTrack?: {
    id: number;
    title: string;
    artist: string;
    album: string;
    duration: number;
    coverUrl: string;
    previewUrl: string;
  };
}

export interface MediaChartTrack {
  id: number;
  position: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  coverUrl: string;
  previewUrl: string;
  rank: number;
}

export interface MediaChartAlbum {
  id: number;
  position: number;
  title: string;
  artist: string;
  coverUrl: string;
}

export interface MediaSubsectionFeed {
  key: MediaSubsectionKey;
  label: string;
  kicker: string;
  accentColor: string;
  articles: MediaNewsArticle[];
}

export interface MediaArchiveSummary {
  dateKey: string;
  editionDate: string;
  generatedAt: string;
  leadTitle: string;
  storyCount: number;
  sourcesCount: number;
  diffRatio: number;
}

export interface MediaNewsResponse {
  generatedAt: string;
  cached: boolean;
  stale: boolean;
  editionDate: string;
  isArchived?: boolean;
  archiveDateKey?: string | null;
  diffRatio?: number;
  availableArchives?: MediaArchiveSummary[];
  heroStory: MediaNewsArticle | null;
  secondaryStories: MediaNewsArticle[];
  rankedWire: MediaNewsArticle[];
  carouselSubsections: MediaSubsectionFeed[];
  charts: {
    tracks: MediaChartTrack[];
    albums: MediaChartAlbum[];
  };
  libraryMatchedCount: number;
  stats: {
    rawFetched: number;
    clusteredStories: number;
    sourcesCount: number;
    googleNewsFeeds: number;
    musicPressFeeds: number;
  };
}
