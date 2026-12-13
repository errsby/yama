/**
 * Levels and trust: the shared, pure part (no database). The server computes XP from what people did
 * (server/levels.ts) and the client shows it; both read the tables here, so the "How XP is earned" list
 * on the Level card can never drift from what the server counts.
 *
 * Two separate ideas, kept apart on purpose:
 *  - Level / XP is a reward: public (subject to privacy), music-flavoured, only ever goes up.
 *  - Trust (0–3) is a safety signal: shown only to its owner, can go down (reports), and is what future
 *    social features (comments, clubs, links) will ask about through server/trust.ts. XP feeds trust, but
 *    trust also needs account age and good standing, so grinding XP alone never unlocks anything.
 *
 * Nothing here knows about service roles (administrator, curator, …): those are a separate system.
 */

// ---------------------------------------------------------------------------
// XP sources
// ---------------------------------------------------------------------------

/** Things that earn XP. Activity kinds match activity_events.kind; the rest are derived. */
export type XpSource =
  | 'rated'
  | 'standout'
  | 'note'
  | 'crate'
  | 'follow'
  | 'friend'
  | 'activeDay'
  | 'baseline';

export interface XpRule {
  /** XP per counted action. */
  points: number;
  /** Most XP this source can earn in one UTC day (null: no daily cap). */
  dailyCap: number | null;
  /** Most XP this source can earn in total (null: no cap). */
  totalCap: number | null;
  /** For the "How XP is earned" list. */
  label: string;
}

/**
 * The points table. Every activity counts once per thing (re-rating the same album earns nothing new),
 * then the daily cap applies, so a burst of edits can't farm XP. Change a number here and the next
 * rebuild applies it to everyone, since levels are always recomputed from the event log.
 */
export const XP_RULES: Record<XpSource, XpRule> = {
  rated: { points: 2, dailyCap: 40, totalCap: null, label: 'Rate an album, artist or track' },
  standout: { points: 3, dailyCap: 30, totalCap: null, label: 'Mark a Standout' },
  note: { points: 5, dailyCap: 40, totalCap: null, label: 'Write a note or review' },
  crate: { points: 5, dailyCap: 25, totalCap: null, label: 'Make a crate' },
  follow: { points: 1, dailyCap: 5, totalCap: 100, label: 'Follow someone' },
  friend: { points: 10, dailyCap: null, totalCap: 250, label: 'Make a friend (a mutual follow)' },
  activeDay: { points: 5, dailyCap: 5, totalCap: null, label: 'Each day you rate, note or dig' },
  baseline: { points: 0, dailyCap: null, totalCap: null, label: 'Your library before levels' },
};

/** The order the Level card lists sources in. */
export const XP_SOURCE_ORDER: XpSource[] = ['note', 'crate', 'standout', 'rated', 'friend', 'activeDay', 'follow'];

/**
 * The one-time head start for libraries that existed before levels: counts at the moment levels were
 * first computed, each capped so a huge import can't jump straight to the top. Frozen once taken.
 */
export const BASELINE_RULES = {
  ratings: { points: 1, cap: 400 },
  standouts: { points: 2, cap: 150 },
  notes: { points: 3, cap: 150 },
  crates: { points: 4, cap: 100 },
} as const;
export type BaselineCounts = Record<keyof typeof BASELINE_RULES, number>;

export function baselineXp(counts: Partial<BaselineCounts>): number {
  let xp = 0;
  for (const key of Object.keys(BASELINE_RULES) as Array<keyof typeof BASELINE_RULES>) {
    const n = Math.max(0, Math.floor(Number(counts[key]) || 0));
    xp += Math.min(BASELINE_RULES[key].cap, n * BASELINE_RULES[key].points);
  }
  return xp;
}

// ---------------------------------------------------------------------------
// Daily caps
// ---------------------------------------------------------------------------

/** One counted action: its source and when (ISO or anything Date.parse reads). */
export interface XpAction {
  source: XpSource;
  at: string;
}

const utcDay = (at: string) => {
  const t = Date.parse(at);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : 'unknown';
};

/**
 * XP from a list of actions with the per-day and total caps applied, plus a breakdown per source.
 * Actions should already be de-duplicated (one per thing). Order does not matter.
 */
export function xpFromActions(actions: XpAction[], rules: Record<XpSource, XpRule> = XP_RULES): { xp: number; bySource: Partial<Record<XpSource, number>> } {
  const perDay = new Map<string, number>();
  const bySource: Partial<Record<XpSource, number>> = {};
  const sorted = [...actions].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  for (const a of sorted) {
    const rule = rules[a.source];
    if (!rule || rule.points <= 0) continue;
    let gain = rule.points;
    if (rule.dailyCap != null) {
      const key = `${a.source}|${utcDay(a.at)}`;
      const used = perDay.get(key) || 0;
      gain = Math.min(gain, Math.max(0, rule.dailyCap - used));
      perDay.set(key, used + gain);
    }
    if (rule.totalCap != null) gain = Math.min(gain, Math.max(0, rule.totalCap - (bySource[a.source] || 0)));
    if (gain > 0) bySource[a.source] = (bySource[a.source] || 0) + gain;
  }
  const xp = Object.values(bySource).reduce((s, n) => s + (n || 0), 0);
  return { xp, bySource };
}

// ---------------------------------------------------------------------------
// The curve
// ---------------------------------------------------------------------------

export const MAX_LEVEL = 99;

/** XP to go from `level` to the next one: 60, then 30 more each level (60, 90, 120, …). */
export const xpForNextLevel = (level: number) => 60 + 30 * (Math.max(1, Math.floor(level)) - 1);

/** Total XP needed to reach `level` (level 1 is 0 XP). */
export function totalXpForLevel(level: number): number {
  const l = Math.min(MAX_LEVEL, Math.max(1, Math.floor(level)));
  const n = l - 1;
  // Sum of 60 + 30k for k = 0..n-1
  return 60 * n + 15 * n * (n - 1);
}

/** Bands: a name for each stretch of levels. Ordered by `from`. */
export const LEVEL_BANDS: Array<{ from: number; name: string }> = [
  { from: 1, name: 'Listener' },
  { from: 3, name: 'Crate Digger' },
  { from: 6, name: 'Selector' },
  { from: 10, name: 'Record Keeper' },
  { from: 15, name: 'Tastemaker' },
  { from: 22, name: 'Archivist' },
  { from: 32, name: 'Connoisseur' },
  { from: 45, name: 'Legend' },
];

export function bandFor(level: number): string {
  let name = LEVEL_BANDS[0]?.name || 'Listener';
  for (const b of LEVEL_BANDS) if (level >= b.from) name = b.name;
  return name;
}

export interface LevelProgress {
  level: number;
  title: string;
  xp: number;
  /** Total XP where this level started, and where the next one starts (null at the top). */
  levelStartXp: number;
  nextLevelXp: number | null;
  /** XP still needed for the next level (0 at the top). */
  toNext: number;
  /** 0–1 through this level. */
  progress: number;
}

export function levelFromXp(rawXp: number): LevelProgress {
  const xp = Math.max(0, Math.floor(Number(rawXp) || 0));
  let level = 1;
  while (level < MAX_LEVEL && totalXpForLevel(level + 1) <= xp) level++;
  const levelStartXp = totalXpForLevel(level);
  const nextLevelXp = level >= MAX_LEVEL ? null : totalXpForLevel(level + 1);
  const span = nextLevelXp == null ? 1 : nextLevelXp - levelStartXp;
  return {
    level,
    title: bandFor(level),
    xp,
    levelStartXp,
    nextLevelXp,
    toNext: nextLevelXp == null ? 0 : nextLevelXp - xp,
    progress: nextLevelXp == null ? 1 : Math.min(1, Math.max(0, (xp - levelStartXp) / span)),
  };
}

/** Whole days since a date (SQLite datetime or ISO); 0 for anything unreadable. */
export function daysSince(raw: string | null | undefined, now: number = Date.now()): number {
  if (!raw) return 0;
  const t = Date.parse(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 86_400_000)) : 0;
}

// ---------------------------------------------------------------------------
// Trust
// ---------------------------------------------------------------------------

export type TrustLevel = 0 | 1 | 2 | 3;

export const TRUST_LEVELS: Record<TrustLevel, { name: string; sentence: string }> = {
  0: { name: 'New', sentence: 'New accounts start here while Yama gets to know you.' },
  1: { name: 'Member', sentence: 'You’re settled in. Most social features will be open to you.' },
  2: { name: 'Trusted', sentence: 'A steady, good-standing member. Some community tools will need this.' },
  3: { name: 'Pillar', sentence: 'Long-standing and well regarded. The top of the trust ladder.' },
};

/** What each trust level asks for. Standing problems lower the result (see trustFor). */
export const TRUST_RULES: Array<{ level: TrustLevel; minDays: number; minLevel: number }> = [
  { level: 1, minDays: 3, minLevel: 2 },
  { level: 2, minDays: 30, minLevel: 8 },
  { level: 3, minDays: 120, minLevel: 20 },
];

/** How someone stands. 'good' is the normal case; the others come from reports and account status. */
export type Standing = 'good' | 'under_review' | 'restricted';

export interface TrustInput {
  accountDays: number;
  level: number;
  standing: Standing;
}

/** Trust from account age, level and standing. Under review caps at 1; restricted is 0. */
export function trustFor({ accountDays, level, standing }: TrustInput): TrustLevel {
  if (standing === 'restricted') return 0;
  let trust: TrustLevel = 0;
  for (const r of TRUST_RULES) if (accountDays >= r.minDays && level >= r.minLevel) trust = r.level;
  if (standing === 'under_review' && trust > 1) trust = 1;
  return trust;
}

/** What the next trust level needs, for the owner's card (null at the top or when standing blocks it). */
export function nextTrustStep(input: TrustInput): { level: TrustLevel; minDays: number; minLevel: number } | null {
  if (input.standing !== 'good') return null;
  const now = trustFor(input);
  return TRUST_RULES.find(r => r.level > now) || null;
}

// ---------------------------------------------------------------------------
// What the API sends
// ---------------------------------------------------------------------------

/** On a profile, for anyone allowed to see it. */
export interface PublicLevel {
  level: number;
  title: string;
  xp: number;
  nextLevelXp: number | null;
  levelStartXp: number;
  toNext: number;
}

/** Your own level, with the breakdown and your trust (never sent to anyone else). */
export interface OwnLevel extends PublicLevel {
  bySource: Partial<Record<XpSource, number>>;
  trust: { level: TrustLevel; name: string; sentence: string; next: { level: TrustLevel; minDays: number; minLevel: number } | null };
}
