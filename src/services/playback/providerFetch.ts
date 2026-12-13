/**
 * Calls to Spotify's and Apple's APIs, made gently: one at a time per provider with a short gap, a
 * pause for as long as a 429's Retry-After asks (or growing waits without one), and a couple of
 * retries on server errors. Nothing here logs tokens, headers or URLs with tokens in them.
 */
import type { ExternalSourceId } from './logic';

const MIN_GAP_MS = 120;
const MAX_RETRIES = 2;
const lanes: Record<ExternalSourceId, { chain: Promise<unknown>; last: number; pausedUntil: number; strikes: number }> = {
  spotify: { chain: Promise.resolve(), last: 0, pausedUntil: 0, strikes: 0 },
  apple: { chain: Promise.resolve(), last: 0, pausedUntil: 0, strikes: 0 },
};

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

export class ProviderBusyError extends Error {
  constructor(provider: ExternalSourceId) {
    super(provider === 'spotify' ? 'Spotify is busy. Try again in a moment.' : 'Apple Music is busy. Try again in a moment.');
  }
}

/** Seconds a provider has asked us to wait, from now (0 when it hasn't). */
export const pausedFor = (p: ExternalSourceId) => Math.max(0, Math.ceil((lanes[p].pausedUntil - Date.now()) / 1000));

/**
 * Runs `call` in the provider's lane. `call` returns a Response (Spotify, fetch) or throws an error
 * carrying `status` (Apple, MusicKit). A wait over 30 s is not sat through: it throws ProviderBusyError.
 */
export function inLane<T>(provider: ExternalSourceId, call: () => Promise<T>, statusOf: (r: T | unknown) => { status: number; retryAfter?: number } | null): Promise<T> {
  const lane = lanes[provider];
  const run = async (): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      const pause = lane.pausedUntil - Date.now();
      if (pause > 30_000) throw new ProviderBusyError(provider);
      if (pause > 0) await wait(pause);
      const gap = lane.last + MIN_GAP_MS - Date.now();
      if (gap > 0) await wait(gap);
      lane.last = Date.now();

      let result: T | undefined;
      let thrown: unknown;
      try {
        result = await call();
      } catch (err) {
        thrown = err;
      }
      const info = statusOf(thrown ?? result);
      const status = info?.status ?? 0;
      if (status === 429) {
        lane.strikes = Math.min(lane.strikes + 1, 6);
        const seconds = info?.retryAfter && info.retryAfter > 0 ? info.retryAfter : 2 ** lane.strikes;
        lane.pausedUntil = Date.now() + seconds * 1000;
        if (attempt < MAX_RETRIES) continue;
        throw new ProviderBusyError(provider);
      }
      if (status >= 500 && attempt < MAX_RETRIES) {
        await wait(400 * 2 ** attempt);
        continue;
      }
      if (status && status < 400) lane.strikes = 0;
      if (thrown !== undefined) throw thrown;
      return result as T;
    }
  };
  const next = lane.chain.then(run, run);
  lane.chain = next.catch(() => undefined);
  return next;
}

/** A fetch to a provider's Web API, in its lane. */
export function providerFetch(provider: ExternalSourceId, url: string, init?: RequestInit): Promise<Response> {
  return inLane(provider, () => fetch(url, init), r => {
    if (!(r instanceof Response)) return null;
    const ra = Number(r.headers.get('Retry-After'));
    return { status: r.status, retryAfter: Number.isFinite(ra) ? ra : undefined };
  });
}
