/**
 * Rate limits for smart healing: one global budget for jobs, and one per online source for requests.
 * Everything is spaced out and capped per hour; a source that pushes back (429/403, Deezer error 4) cools
 * down, and nothing is concluded from a refused request.
 */
import { getSetting, setSetting } from '../db';
import { getDeezerCooldownRemainingMs, noteDeezerRateLimit } from '../deezer';

export interface Budget {
  perHour: number;
  gapMs: number;
}

export const LIMITS = {
  jobs: { perHour: 600, gapMs: 1000 } as Budget,
  sources: {
    deezer: { perHour: 400, gapMs: 1100 } as Budget,
  } as Record<string, Budget>,
};

export class BudgetExhausted extends Error {
  constructor(public readonly what: string, public readonly retryInMs: number) {
    super(`${what} budget used up`);
  }
}

interface Counter {
  hourStart: number;
  used: number;
  last: number;
}
const counters = new Map<string, Counter>();
let now = () => Date.now();
let sleep = (ms: number) => Bun.sleep(ms);

/** Tests: a fake clock and no real waiting. */
export function setClockForTests(clock: (() => number) | null, fakeSleep?: (ms: number) => Promise<void>): void {
  now = clock || (() => Date.now());
  sleep = fakeSleep || ((ms: number) => Bun.sleep(ms));
}
export function resetLimitsForTests(): void {
  counters.clear();
}
let spacing = true;
/** Tests: no waiting between jobs and requests (budgets still count). */
export function setSpacingForTests(on: boolean): void {
  spacing = on;
}

function counter(name: string): Counter {
  let c = counters.get(name);
  if (!c) counters.set(name, (c = { hourStart: now(), used: 0, last: 0 }));
  if (now() - c.hourStart >= 3_600_000) {
    c.hourStart = now();
    c.used = 0;
  }
  return c;
}

/** Whether one more use fits this hour (does not use it). */
export function hasBudget(name: string, budget: Budget): boolean {
  return counter(name).used < budget.perHour;
}

/** Takes one use: waits out the spacing, throws BudgetExhausted when the hour's budget is spent. */
export async function take(name: string, budget: Budget): Promise<void> {
  const c = counter(name);
  if (c.used >= budget.perHour) throw new BudgetExhausted(name, c.hourStart + 3_600_000 - now());
  const wait = c.last + budget.gapMs - now();
  if (wait > 0 && spacing) await sleep(wait);
  c.used++;
  c.last = now();
  saveUsage();
}

// The counters live in the server process; `bun run heal status` runs in another one, so the server keeps a
// copy in the settings table (at most every few seconds) for it to read.
let savedAt = 0;
function saveUsage(): void {
  if (now() - savedAt < 3000) return;
  savedAt = now();
  try {
    setSetting('heal_usage', JSON.stringify({ at: now(), counters: Object.fromEntries([...counters].map(([k, c]) => [k, { hourStart: c.hourStart, used: c.used }])) }));
  } catch {
    // Only a display aid: never fail a job over it
  }
}

/** The server's counters as last saved, for a process that runs no jobs itself (the CLI). */
function savedUsage(name: string): number | null {
  try {
    const raw = getSetting('heal_usage');
    if (!raw) return null;
    const c = (JSON.parse(raw) as { counters?: Record<string, { hourStart: number; used: number }> }).counters?.[name];
    return c && now() - c.hourStart < 3_600_000 ? c.used : 0;
  } catch {
    return null;
  }
}

export function usage(): Record<string, { used: number; perHour: number }> {
  const out: Record<string, { used: number; perHour: number }> = {};
  const used = (name: string) => (counters.size === 0 ? (savedUsage(name) ?? 0) : counter(name).used);
  out.jobs = { used: used('jobs'), perHour: LIMITS.jobs.perHour };
  for (const [name, b] of Object.entries(LIMITS.sources)) out[name] = { used: used(`source:${name}`), perHour: b.perHour };
  return out;
}

/** Deezer's public API, spaced and capped, cooling down when it says so. */
export async function deezerGet(path: string): Promise<any> {
  const cooldown = getDeezerCooldownRemainingMs();
  if (cooldown > 0) throw new BudgetExhausted('deezer', cooldown);
  await take('source:deezer', LIMITS.sources.deezer!);
  const url = `https://api.deezer.com${path.startsWith('/') ? '' : '/'}${path}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (res.status === 403 || res.status === 429) {
    noteDeezerRateLimit(60_000);
    throw new BudgetExhausted('deezer', 60_000);
  }
  if (!res.ok) throw new Error(`Deezer ${res.status}`);
  const json = await res.json();
  if (json?.error) {
    if (json.error.code === 4) {
      noteDeezerRateLimit(30_000);
      throw new BudgetExhausted('deezer', 30_000);
    }
    // 800 "no data": a real answer that the thing does not exist
    if (json.error.code === 800) return null;
    throw new Error(`Deezer error ${json.error.code ?? ''}`.trim());
  }
  return json;
}
