import { musicbrainz } from './musicbrainz';
import { ticketmaster } from './ticketmaster';
import type { LiveProvider } from './types';

let providers: LiveProvider[] = [ticketmaster, musicbrainz];
export const setProvidersForTests = (list: LiveProvider[] | null): void => {
  providers = list ?? [ticketmaster, musicbrainz];
};
export const allProviders = (): LiveProvider[] => providers;
export const activeProviders = (): LiveProvider[] => providers.filter(p => p.configured());
export const providerById = (id: string): LiveProvider | undefined => providers.find(p => p.id === id);
/** A source that can be searched by area is what makes "near me" complete. */
export const hasAreaListings = (): boolean => activeProviders().some(p => p.area);
