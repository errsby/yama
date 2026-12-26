/**
 * Who can see what of an account. Shared by the server (which enforces it) and the client (which
 * shows the settings). Stored per account in user_settings under PRIVACY_SETTING_KEY.
 *
 * Profiles and activity are public by default. Notes and reviews were always private before these
 * settings existed, so they start as "Only me": turning settings on must never expose old notes.
 * Shows say where someone will be on a given night, so they start as "Friends".
 */

export type Audience = 'public' | 'friends' | 'self';

export type PrivacyItem = 'profile' | 'ratings' | 'crates' | 'notes' | 'history' | 'activity' | 'shows';

export type PrivacySettings = Record<PrivacyItem, Audience>;

export const PRIVACY_SETTING_KEY = 'privacy';

export const DEFAULT_PRIVACY: PrivacySettings = {
  profile: 'public',
  ratings: 'public',
  crates: 'public',
  notes: 'self',
  history: 'public',
  activity: 'public',
  shows: 'friends',
};

export const PRIVACY_ITEMS: { key: PrivacyItem; label: string; hint: string }[] = [
  { key: 'profile', label: 'Profile', hint: 'Your page, bio and friends' },
  { key: 'crates', label: 'Crates', hint: 'Your library on your profile' },
  { key: 'ratings', label: 'Ratings & Standouts', hint: 'Scores and picks' },
  { key: 'notes', label: 'Notes & reviews', hint: 'What you wrote' },
  { key: 'history', label: 'Listening history', hint: 'Recently Played' },
  { key: 'activity', label: 'Activity', hint: 'Your updates in friends’ feeds' },
  { key: 'shows', label: 'Shows', hint: 'Shows you’re interested in or going to' },
];

export const AUDIENCE_LABELS: Record<Audience, string> = {
  public: 'Public',
  friends: 'Friends',
  self: 'Only me',
};

const AUDIENCES = new Set<Audience>(['public', 'friends', 'self']);

/** Fills gaps and drops anything unknown, so old or hand-edited values never break a check. */
export function normalizePrivacy(raw: unknown): PrivacySettings {
  const out: PrivacySettings = { ...DEFAULT_PRIVACY };
  if (raw && typeof raw === 'object') {
    for (const { key } of PRIVACY_ITEMS) {
      const v = (raw as Record<string, unknown>)[key];
      if (typeof v === 'string' && AUDIENCES.has(v as Audience)) out[key] = v as Audience;
    }
  }
  return out;
}

/** Whether a viewer may see something set to `audience`. `self`: the owner; `friends`: mutual follows. */
export function audienceAllows(audience: Audience, viewer: { self: boolean; friends: boolean }): boolean {
  if (viewer.self) return true;
  if (audience === 'public') return true;
  if (audience === 'friends') return viewer.friends;
  return false;
}

/** Reasons someone can report a profile. */
export const REPORT_REASONS = [
  { key: 'spam', label: 'Spam or scam' },
  { key: 'abuse', label: 'Harassment or hate' },
  { key: 'impersonation', label: 'Pretending to be someone' },
  { key: 'inappropriate', label: 'Inappropriate content' },
  { key: 'other', label: 'Something else' },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]['key'];
