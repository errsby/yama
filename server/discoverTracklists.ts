import { getCatalogAlbumDetails } from './catalogDb';
import { applyReleaseDetailOverride } from './curatorOverrides';
import { healOnView } from './heal/onView';

/** Tracks one artist response carries at most; releases past it load on their own (GET /api/deezer/album/:id). */
const TRACK_BUDGET = 2500;

/**
 * GET /api/discover/artist/:id?tracks=1: each release comes with its tracklist from Yama's catalogue, exactly as
 * GET /api/deezer/album/:id would return it (`tracks`, after curator overrides), so a Discover artist page opens
 * complete in one round trip instead of fetching every release after it renders. `tracks: []` means the
 * catalogue holds none (smart healing is asked, as the album route does); a release without the key was left
 * out by the budget and is fetched by the client as before.
 */
export function attachDiscoverTracklists<T extends { albums?: any[] }>(details: T): T {
  if (!Array.isArray(details.albums)) return details;
  let budget = TRACK_BUDGET;
  const albums = details.albums.map(alb => {
    if (budget <= 0 || alb?.id == null) return alb;
    const detail = getCatalogAlbumDetails(String(alb.id));
    if (!detail) return alb;
    healOnView('album', detail);
    const tracks = applyReleaseDetailOverride(detail).tracks || [];
    budget -= tracks.length;
    return { ...alb, tracks };
  });
  return { ...details, albums };
}
