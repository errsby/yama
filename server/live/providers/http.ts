/** Every request to a listings source goes through here: spaced out, capped per hour, and never with anything about a user. */
import { take, type Budget } from '../../heal/limits';
import { ProviderBusy } from './types';

/** A plain client name. LIVE_USER_AGENT lets the operator add a contact address, which MusicBrainz asks for. */
const userAgent = () => process.env.LIVE_USER_AGENT || 'LiveListings/1.0';

export const LIVE_LIMITS: Record<string, Budget> = {
  // 5,000 a day and 5 a second on a default key
  ticketmaster: { perHour: 200, gapMs: 300 },
  // 1 a second for each address, shared with the catalogue's own lookups
  musicbrainz: { perHour: 300, gapMs: 2000 },
};

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
let fetcher: Fetcher = (url, init) => fetch(url, init);
export const setLiveFetchForTests = (f: Fetcher | null): void => {
  fetcher = f || ((url, init) => fetch(url, init));
};

export async function liveGet(provider: string, url: string): Promise<any> {
  await take(`source:live-${provider}`, LIVE_LIMITS[provider] ?? { perHour: 60, gapMs: 2000 });
  let res: Response;
  try {
    res = await fetcher(url, { headers: { Accept: 'application/json', 'User-Agent': userAgent() }, signal: AbortSignal.timeout(20_000) });
  } catch (err) {
    // The address can hold the key: never let it into an error or a log
    throw new ProviderBusy(`${provider} did not answer (${err instanceof Error ? err.name : 'error'})`);
  }
  if (res.status === 404) return null;
  if (res.status === 401 || res.status === 403) throw new ProviderBusy(`${provider} refused the key (${res.status})`, 6 * 3_600_000);
  if (res.status === 429) throw new ProviderBusy(`${provider} is out of requests`, 60 * 60_000);
  if (!res.ok) throw new ProviderBusy(`${provider} answered ${res.status}`);
  const json = (await res.json().catch(() => null)) as any;
  if (!json || (typeof json.error === 'string' && json.error)) throw new ProviderBusy(`${provider} is busy`);
  return json;
}
