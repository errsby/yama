/**
 * Smart healing: the shapes every heal kind shares. See server/heal/README.md for the whole system.
 *
 * A kind is one entry in the registry (kinds/index.ts) with four parts:
 *   detect   does the gap still exist? (local data only, cheap; asked before any job is queued)
 *   resolve  find the missing content: local catalogue cross-reference first, then online sources
 *   validate sanity checks and a confidence score; a weak or contradictory answer is rejected
 *   plan     the exact changes (from -> to) to write; the pipeline applies them and logs each one
 */
import type { Database } from 'bun:sqlite';

export type Trigger = 'report' | 'render' | 'scan';
export const PRIORITY: Record<Trigger, number> = { report: 0, render: 1, scan: 2 };

/** Where a change lands. 'catalog' is the shared catalogue; 'app' holds healed values, artwork and flags. */
export type TargetDb = 'app' | 'catalog';

/**
 * One change. `from` is what the target held when the change was planned: a 'set' is only applied while
 * the target still holds it (no clobbering of data that changed or was filled meanwhile).
 */
export type Change =
  | { op: 'set'; db: 'catalog'; table: 'artists' | 'albums' | 'recordings'; id: number; field: string; from: unknown; to: unknown }
  | { op: 'insert-album'; db: 'catalog'; input: Record<string, unknown> }
  | { op: 'add-track'; db: 'catalog'; albumId: number; input: Record<string, unknown> }
  | { op: 'art'; db: 'app'; key: string; kind: 'artist' | 'album'; artist: string; album: string; url: string; source: string }
  | { op: 'value'; db: 'app'; key: string; kind: string; value: unknown; source: string; confidence: number }
  | { op: 'flag'; db: 'app'; key: string; kind: string; target: string; detail: string }
  /** Two catalogue rows that are one artist: `from` becomes a redirect to `to` (catalogWrite.mergeArtist). */
  | { op: 'merge-artist'; db: 'catalog'; from: number; to: number; flagKey: string; evidence: string };

export interface Resolution {
  /** Where it came from: 'catalog' (local cross-reference) or an online source such as 'deezer'. */
  source: string;
  /** 0..1, how sure the resolver is that this is the same thing. */
  confidence: number;
  data: any;
}

export interface Verdict {
  ok: boolean;
  confidence: number;
  reason?: string;
  /** What the reporter is told when this is the outcome ("These are different artists"). */
  said?: string;
}

/** What a client is told about one need. `value` is kind-specific (an image URL for art, fields for details). */
export interface HealAnswer {
  status: 'pending' | 'fixed' | 'none' | 'held';
  value?: unknown;
  /** A report about something the local check finds nothing missing or wrong with (no job was queued). */
  checked?: boolean;
}

export interface HealContext {
  app: Database;
  /** The shared catalogue, or null where there is none (tests, the curator-less dev server). */
  catalog: Database | null;
  /** Rate-limited online lookups. Throws on rate limits and network errors, never concludes "not found" from one. */
  online: OnlineSources;
}

export interface OnlineSources {
  deezer(path: string): Promise<any>;
}

export interface HealKind<N = any> {
  id: string;
  /** Turns a client's (untrusted) need into a clean one, or null when it makes no sense. */
  normalize(raw: unknown, ctx: HealContext): N | null;
  /** Dedupe key, without the kind prefix; '' when the need cannot be keyed. */
  key(need: N): string;
  /** Answer from stored data without queueing (found art, a gap already filled). null: not known. */
  answer?(need: N, ctx: HealContext): HealAnswer | null;
  /** Does the gap still exist? false answers "fixed" at once. Absent: always worth a job. */
  detect?(need: N, ctx: HealContext): boolean;
  resolve(need: N, ctx: HealContext): Promise<Resolution | null>;
  validate(need: N, res: Resolution, ctx: HealContext): Verdict;
  plan(need: N, res: Resolution, ctx: HealContext): Change[];
  /** A stored fix that the client says is wrong again (art: the picture that just failed to load). */
  isStale?(need: N, value: unknown, ctx?: HealContext): boolean;
  /** What the reporter is told about a finished job, when the kind can say more than fixed / not fixed. */
  said?(need: N, res: Resolution, status: 'fixed' | 'review' | 'held'): string;
  /** The value clients get once fixed (art: the URL). */
  valueOf?(need: N, res: Resolution): unknown;
  /** Days before a fixed or unfixable item is looked at again. */
  cooldownDays: { fixed: number; none: number };
  /** The same for one need, when it differs between needs of a kind (e.g. one schedule per feed). */
  cooldownFor?(need: N): { fixed: number; none: number };
  maxTries?: number;
  /** Background scan: needs to queue, lowest priority. */
  scan?(ctx: HealContext, limit: number): N[];
}
