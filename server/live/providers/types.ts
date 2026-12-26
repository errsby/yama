/** One shape for every source of listings. Adding a source is one file here and a line in index.ts. */
import type { LiveKind, LiveStatus, SaleState } from '../../../src/services/live';

export interface ListingVenue {
  externalId: string;
  name: string;
  address: string;
  city: string;
  region: string;
  /** ISO 3166 two letters, or ''. */
  country: string;
  lat: number | null;
  lng: number | null;
  tz: string;
}

/** A show as one provider lists it, normalized. Dates and times are the venue's own. */
export interface Listing {
  provider: string;
  externalId: string;
  url: string;
  kind: LiveKind;
  name: string;
  status: LiveStatus;
  date: string;
  endDate: string | null;
  time: string | null;
  tz: string;
  venue: ListingVenue | null;
  genre: string;
  image: string;
  price: { min: number; max: number; currency: string } | null;
  onSaleAt: number | null;
  sale: SaleState;
  artists: { name: string; mbid: string; headliner: boolean; image: string }[];
}

export interface LiveProvider {
  id: string;
  label: string;
  /** Lower wins when two sources disagree on the date, time or name. */
  priority: number;
  /** False without its key: nothing is asked of it. */
  configured(): boolean;
  /** Every upcoming show within a radius of a (rounded) point, page by page. */
  area?(at: { lat: number; lng: number; radiusKm: number }, onPage: (l: Listing[]) => void): Promise<void>;
  artist?(who: { name: string; mbid: string }): Promise<Listing[]>;
  /** One show again. null: the source no longer has it. */
  show?(externalId: string): Promise<Listing | null>;
  /** The whole source, for small open ones. `from` resumes a run that stopped part way. */
  feed?(from: number, onPage: (l: Listing[], next: number) => void): Promise<void>;
}

/** A source answered with something that isn't an answer: busy, down, refused. Try again later. */
export class ProviderBusy extends Error {
  constructor(message: string, public readonly retryInMs = 10 * 60_000) {
    super(message);
  }
}
