/**
 * Smart healing, client side: the one way a page says "this is missing" and hears back when it is fixed.
 *
 *   reportGap(need)            something on screen is missing (a cover, a track list, a track's length...)
 *   useHealed(needs, enabled)  the answers for what this component shows, re-rendering when they arrive
 *   onHealed(keys, fn)         run fn when any of these needs is fixed (e.g. reload a Discover page)
 *
 * Needs are batched and deduped, sent to /api/heal, and asked again while a job works on them. Pages
 * never fetch the missing piece themselves: the server's jobs find it and write it for everyone
 * (server/heal/). This browser keeps the answers for a while to skip repeat requests.
 */
import { useEffect, useState } from 'react';
import { requestHeal, type HealAnswer } from '../api';

export type HealNeed =
  | { kind: 'art'; target: 'artist' | 'album'; artist: string; album?: string; broken?: string }
  | { kind: 'tracklist'; album: string; artist?: string; title?: string }
  | { kind: 'releases'; artist: string; name?: string }
  | { kind: 'links'; entity: 'artist' | 'album' | 'recording'; id?: string; name?: string; artist?: string }
  | { kind: 'release-type'; album: string }
  | { kind: 'details'; artist: string; title: string; album?: string }
  | { kind: 'duplicate'; entity: 'artist' | 'album'; id: string };

export type { HealAnswer };

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();

/** One key per thing, whatever page asks for it. The picture that failed is not part of it. */
export function healKey(n: HealNeed): string {
  switch (n.kind) {
    case 'art':
      return `art:${n.target}:${norm(n.artist)}|${norm(n.album)}`;
    case 'tracklist':
      return `tracklist:${norm(n.album)}`;
    case 'releases':
      return `releases:${norm(n.artist)}`;
    case 'links':
      return `links:${n.entity}:${norm(n.id)}|${norm(n.artist)}|${norm(n.name)}`;
    case 'release-type':
      return `release-type:${norm(n.album)}`;
    case 'details':
      return `details:${norm(n.artist)}|${norm(n.title)}`;
    case 'duplicate':
      return `duplicate:${n.entity}:${norm(n.id)}`;
  }
}

const STORE = 'yama_heal_v1';
const OLD_ART_STORE = 'yama_art_v1';
const FIXED_DAYS = 14;
const NONE_HOURS = 24;
const HELD_MS = 10 * 60_000;
const MAX_STORED = 1500;
const BATCH = 24;
const RETRY_MS = [4000, 10000, 25000, 60000, 120000];

type Entry = { status: HealAnswer['status']; value?: unknown; at: number };
const known = new Map<string, Entry>();

const fresh = (e: Entry, now = Date.now()) =>
  e.status === 'fixed' ? now - e.at < FIXED_DAYS * 86_400_000 : e.status === 'none' ? now - e.at < NONE_HOURS * 3_600_000 : e.status === 'held' ? now - e.at < HELD_MS : false;

try {
  const raw = JSON.parse(localStorage.getItem(STORE) || '{}') as Record<string, Entry>;
  for (const [k, e] of Object.entries(raw)) if (e && typeof e.at === 'number' && fresh(e)) known.set(k, e);
  // Artwork the old art healer found in this browser: same things, new keys
  const old = JSON.parse(localStorage.getItem(OLD_ART_STORE) || '{}') as Record<string, { url: string; at: number }>;
  for (const [k, e] of Object.entries(old)) {
    const m = k.match(/^(artist|album):(.*)$/);
    if (!m || !e || typeof e.url !== 'string') continue;
    const key = `art:${m[1]}:${m[2]}`;
    const entry: Entry = e.url ? { status: 'fixed', value: e.url, at: e.at } : { status: 'none', at: e.at };
    if (!known.has(key) && fresh(entry)) known.set(key, entry);
  }
  localStorage.removeItem(OLD_ART_STORE);
} catch {}

let persistTimer: number | null = null;
const persist = () => {
  if (persistTimer !== null) return;
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    try {
      const keep = [...known.entries()].filter(([, e]) => e.status === 'fixed' || e.status === 'none').slice(-MAX_STORED);
      localStorage.setItem(STORE, JSON.stringify(Object.fromEntries(keep)));
    } catch {}
  }, 1000);
};

const listeners = new Set<() => void>();
const kindListeners = new Set<(kinds: Set<string>) => void>();
const fixedListeners = new Set<(key: string, value: unknown) => void>();
const notify = (kinds: Set<string>) => {
  listeners.forEach(l => l());
  kindListeners.forEach(l => l(kinds));
};

// Track rows can show thousands of gaps at once: a few are asked about each minute (the server's
// library scan finds the rest anyway); the rest are asked about when they are on screen again later
const PER_MINUTE: Partial<Record<HealNeed['kind'], number>> = { details: 60 };
const asked = new Map<string, { at: number; n: number }>();
function withinRate(kind: HealNeed['kind']): boolean {
  const cap = PER_MINUTE[kind];
  if (!cap) return true;
  const now = Date.now();
  const a = asked.get(kind);
  if (!a || now - a.at > 60_000) {
    asked.set(kind, { at: now, n: 1 });
    return true;
  }
  if (a.n >= cap) return false;
  a.n++;
  return true;
}

const waiting = new Map<string, { need: HealNeed; tries: number }>();
const inFlight = new Set<string>();
let flushTimer: number | null = null;

function remember(key: string, answer: HealAnswer) {
  const before = known.get(key);
  known.delete(key);
  known.set(key, { status: answer.status, value: answer.value, at: Date.now() });
  persist();
  if (answer.status === 'fixed' && before?.status !== 'fixed') {
    for (const l of fixedListeners) l(key, answer.value);
    try {
      window.dispatchEvent(new CustomEvent('yama:healed', { detail: { key, value: answer.value } }));
    } catch {}
  }
}

function schedule(ms = 60) {
  if (flushTimer === null) flushTimer = window.setTimeout(() => void flush(), ms);
}

async function flush() {
  flushTimer = null;
  const batch = [...waiting.entries()].slice(0, BATCH);
  for (const [key] of batch) {
    waiting.delete(key);
    inFlight.add(key);
  }
  if (waiting.size) schedule(50);
  if (!batch.length) return;
  try {
    const { results } = await requestHeal(batch.map(([, w]) => w.need as Record<string, unknown>));
    const changed = new Set<string>();
    batch.forEach(([key, w], i) => {
      const r = results[i];
      if (!r) return;
      if (r.status === 'pending') {
        if (w.tries < RETRY_MS.length) {
          // A job is on it: ask again in a while (the picture that failed is not sent again)
          const delay = RETRY_MS[w.tries] ?? 60000;
          const again = (w.need.kind === 'art' ? { ...w.need, broken: undefined } : w.need) as HealNeed;
          window.setTimeout(() => {
            const k = known.get(key);
            if (!k || k.status !== 'fixed') {
              waiting.set(key, { need: again, tries: w.tries + 1 });
              schedule(0);
            }
          }, delay);
        }
        return;
      }
      remember(key, r);
      changed.add(w.need.kind);
    });
    if (changed.size) notify(changed);
  } catch {
    // Rate limited or offline: the page keeps its placeholders, a later view asks again
  } finally {
    for (const [key] of batch) inFlight.delete(key);
  }
}

/** Something on screen is missing. Cheap to call on every render: known and in-flight needs are skipped. */
export function reportGap(need: HealNeed | null | undefined): void {
  if (!need) return;
  if (need.kind === 'art' && (!need.artist?.trim() || (need.target === 'album' && !need.album?.trim()))) return;
  if (need.kind === 'details' && (!need.artist?.trim() || !need.title?.trim())) return;
  const key = healKey(need);
  const have = known.get(key);
  if (have && fresh(have)) {
    // A fix already known is asked for again only when it is the very picture that just failed
    const broken = need.kind === 'art' ? need.broken : undefined;
    if (!(broken && have.status === 'fixed' && have.value === broken)) return;
    known.delete(key);
  }
  if (waiting.has(key) || inFlight.has(key)) return;
  if (!withinRate(need.kind)) return;
  waiting.set(key, { need, tries: 0 });
  schedule();
}

/** What is known about a need right now (no request). */
export function healedAnswer(need: HealNeed | null | undefined): HealAnswer | null {
  if (!need) return null;
  const e = known.get(healKey(need));
  return e && fresh(e) ? { status: e.status, value: e.value } : null;
}

export const healedValue = <T = unknown>(need: HealNeed | null | undefined): T | undefined => {
  const a = healedAnswer(need);
  return a?.status === 'fixed' ? (a.value as T) : undefined;
};

/**
 * Answers for the needs a component shows, asking for any not known yet. `enabled` false (off screen)
 * asks for nothing. Only components still waiting listen for answers, so thousands of rows cost nothing.
 */
export function useHealed(needs: Array<HealNeed | null | undefined>, enabled = true): Map<string, HealAnswer> {
  const [, setTick] = useState(0);
  const list = needs.filter(Boolean) as HealNeed[];
  const sig = list.map(healKey).join('\n');
  const waitingFor = list.some(n => {
    const e = known.get(healKey(n));
    return !e || !fresh(e) || e.status === 'held';
  });
  useEffect(() => {
    if (!enabled || !sig) return;
    list.forEach(reportGap);
    if (!waitingFor) return;
    const keys = sig.split('\n');
    const l = () => {
      if (keys.some(k => known.has(k))) setTick(t => t + 1);
    };
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, enabled, waitingFor]);
  const out = new Map<string, HealAnswer>();
  for (const n of list) {
    const a = healedAnswer(n);
    if (a) out.set(healKey(n), a);
  }
  return out;
}

/** Runs fn when one of these needs gets fixed (a Discover page reloads its data then). */
export function onHealed(keys: string[], fn: (key: string, value: unknown) => void): () => void {
  const set = new Set(keys);
  const l = (key: string, value: unknown) => {
    if (set.has(key)) fn(key, value);
  };
  fixedListeners.add(l);
  return () => {
    fixedListeners.delete(l);
  };
}

/** Re-renders when answers of this kind arrive (big tables re-render once per batch instead of per row). */
export function useHealVersion(kind: HealNeed['kind'], enabled = true): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const l = (kinds: Set<string>) => {
      if (kinds.has(kind)) setV(x => x + 1);
    };
    kindListeners.add(l);
    return () => {
      kindListeners.delete(l);
    };
  }, [kind, enabled]);
  return v;
}

// ---------------------------------------------------------------- needs for common things

/** A track's missing details (length, year, ISRC). null when it has them all. */
export function trackDetailsNeed(t: { a?: string; t?: string; al?: string; len?: number; y?: number; isrc?: string } | null | undefined): HealNeed | null {
  if (!t?.a?.trim() || !t.t?.trim()) return null;
  const missing = !t.len || !t.y || !t.isrc || t.isrc === '—';
  return missing ? { kind: 'details', artist: t.a, title: t.t, album: t.al || '' } : null;
}

/** A track with blanks filled from healed details (never written back to the library). */
export function withHealedDetails<T extends { a?: string; t?: string; len?: number; y?: number; isrc?: string }>(t: T): T {
  const need = trackDetailsNeed(t);
  if (!need) return t;
  const v = healedValue<{ len?: number; y?: number; isrc?: string }>(need);
  if (!v) return t;
  return { ...t, len: t.len || v.len || t.len, y: t.y || v.y || t.y, isrc: !t.isrc || t.isrc === '—' ? v.isrc || t.isrc : t.isrc };
}
