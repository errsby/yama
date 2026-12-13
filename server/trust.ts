/**
 * Trust capabilities: the one place future social features ask "may this account do X?".
 *
 * Trust (0–3, see src/services/levels.ts) is separate from service roles (server/authContext.ts) and from
 * level. Every capability below names the trust level it is meant to need, but nothing is enforced yet:
 * ENFORCE_TRUST is off, so canUse() is always true and no existing feature is gated. When a feature
 * (comments first) is built, call canUse() in its write route, then flip enforcement on deliberately.
 */
import type { Database } from 'bun:sqlite';
import { db as defaultDb } from './db';
import { trustLevelOf } from './levels';
import type { TrustLevel } from '../src/services/levels';

export type Capability =
  /** Comment on albums, artists, tracks and profiles (planned: comments). */
  | 'comment'
  /** Put links in comments, notes or bios that others see (planned). */
  | 'postLinks'
  /** Start a club / shared crate others can join (planned: community). */
  | 'createClub'
  /** Flag content for review with extra weight, or hide spam in clubs you run (planned). */
  | 'moderateClub'
  /** One-tap reactions on someone's rating or Standout (live, open to everyone). */
  | 'react'
  /** Send a track, album or artist to a friend's Inbox (live, open to everyone). */
  | 'sendMusic';

/** The trust each capability is intended to need. TODO: confirm with the owner before enforcing. */
export const CAPABILITY_TRUST: Record<Capability, TrustLevel> = {
  comment: 1,
  postLinks: 1,
  createClub: 2,
  moderateClub: 3,
  react: 0,
  sendMusic: 0,
};

/** Off until the first gated feature ships. TODO: turn on per capability, not globally, when comments land. */
export const ENFORCE_TRUST = false;

/** May this account use the capability? Always true while ENFORCE_TRUST is off. */
export function canUse(userId: string, capability: Capability, db: Database = defaultDb): boolean {
  if (!ENFORCE_TRUST) return true;
  if (!userId) return false;
  return trustLevelOf(userId, db) >= CAPABILITY_TRUST[capability];
}

/** What a capability would need, for "why can't I…" messages later. */
export function capabilityNeeds(capability: Capability): TrustLevel {
  return CAPABILITY_TRUST[capability];
}
