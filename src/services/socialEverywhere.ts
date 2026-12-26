/**
 * Shared by the server (which enforces them) and the client (which draws them): the fixed set of
 * reactions, who can send you music, and the small helpers both sides use to describe social facts
 * on a page. Ratings here are always on the 0–100 scale stored in the database.
 */

/** One-tap reactions on someone's rating or Standout. A fixed set: no free text, no comments. */
export const REACTIONS = [
  { key: 'banger', label: 'Banger' },
  { key: 'love', label: 'Love it' },
  { key: 'repeat', label: 'On repeat' },
  { key: 'chills', label: 'Chills' },
  { key: 'classic', label: 'Classic' },
] as const;

export type ReactionKey = (typeof REACTIONS)[number]['key'];

const REACTION_KEYS = new Set<string>(REACTIONS.map(r => r.key));
export const isReactionKey = (v: unknown): v is ReactionKey => typeof v === 'string' && REACTION_KEYS.has(v);
export const reactionLabel = (k: string) => REACTIONS.find(r => r.key === k)?.label ?? k;

/** What a page shows for one rating's reactions. */
export interface ReactionSummary {
  counts: Partial<Record<ReactionKey, number>>;
  total: number;
  /** The viewer's own reaction on it, if any. */
  mine: ReactionKey | null;
}

export const EMPTY_REACTIONS: ReactionSummary = { counts: {}, total: 0, mine: null };

/** The item a reaction or a send points at: someone's own album, artist or track row, or a show (Live). */
export type SocialSubjectType = 'album' | 'artist' | 'track' | 'event';
export const isSocialSubjectType = (v: unknown): v is SocialSubjectType => v === 'album' || v === 'artist' || v === 'track' || v === 'event';

// ------------------------------------------------------------------ who can send you music

export type InboxAudience = 'friends' | 'following' | 'nobody';

export const INBOX_AUDIENCES: { key: InboxAudience; label: string; hint: string }[] = [
  { key: 'friends', label: 'Friends', hint: 'People you follow who follow you back' },
  { key: 'following', label: 'People I follow', hint: 'Anyone you follow' },
  { key: 'nobody', label: 'No one', hint: 'Turn the Inbox off' },
];

export const DEFAULT_INBOX_AUDIENCE: InboxAudience = 'friends';
export const INBOX_SETTING_KEY = 'inbox_audience';

export const normalizeInboxAudience = (v: unknown): InboxAudience =>
  v === 'friends' || v === 'following' || v === 'nobody' ? v : DEFAULT_INBOX_AUDIENCE;

/**
 * May a sender reach this recipient? `recipientFollowsSender` and `senderFollowsRecipient` describe the
 * follows between them; friends need both.
 */
export function inboxAllows(audience: InboxAudience, rel: { recipientFollowsSender: boolean; senderFollowsRecipient: boolean }): boolean {
  if (audience === 'nobody') return false;
  if (audience === 'following') return rel.recipientFollowsSender;
  return rel.recipientFollowsSender && rel.senderFollowsRecipient;
}

export const SEND_NOTE_MAX = 140;
export const SEND_MAX_RECIPIENTS = 5;

// ------------------------------------------------------------------ page facts

/** A rating at or above this counts as "highly" (rated it highly, both loved it). */
export const HIGH_RATING = 80;

/** Two ratings this far apart (0–100) or more get a "you differ by" chip. */
export const GAP_MIN = 20;

/** Past this many days, a follow's rating or add no longer counts as recent. */
export const RECENT_DAYS = 30;

/** How a gap between two ratings reads on the viewer's scale: "3★", "1.5", "20". */
export function gapOnScale(diff: number, scale: '5stars' | '10pt' | '100pt'): string {
  const d = Math.abs(diff);
  if (scale === '5stars') {
    const stars = Math.round((d / 20) * 2) / 2;
    return `${stars % 1 ? stars.toFixed(1) : stars}★`;
  }
  if (scale === '10pt') {
    const pts = Math.round(d) / 10;
    return pts % 1 ? pts.toFixed(1) : String(pts);
  }
  return String(Math.round(d));
}

/** The largest gaps first, only those wide enough to mention, at most `limit`. */
export function pickGaps<T extends { theirs: number; yours: number }>(rows: T[], limit = 3): Array<T & { diff: number }> {
  return rows
    .map(r => ({ ...r, diff: r.theirs - r.yours }))
    .filter(r => Math.abs(r.diff) >= GAP_MIN)
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
    .slice(0, limit);
}
