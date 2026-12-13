import type { LibraryNode, LocalProfileData, RateScale } from '../types';
import { flattenTracks } from '../utils';
import { formatRatingShort, isRated } from '../ratingUtils';

/*
 * Profile helpers. The profile itself is edited in place on its overview tab (ProfileOverview + ProfileEditor);
 * the old header box and edit window are gone.
 */

export const PROFILE_ACCENT_PRESETS = [
  { id: '#38bdf8', label: 'Sky' },
  { id: '#818cf8', label: 'Indigo' },
  { id: '#a855f7', label: 'Violet' },
  { id: '#34d399', label: 'Emerald' },
  { id: '#fbbf24', label: 'Amber' },
  { id: '#fb7185', label: 'Rose' },
] as const;

export interface LocalProfileStats {
  rootCrateCount: number;
  crateCount: number;
  albumCount: number;
  trackCount: number;
  runtime: string;
  ratedCount: number;
  standoutsCount: number;
}

export function generateProfileMarkdown(
  profile: LocalProfileData,
  stats: LocalProfileStats,
  libraryNodes: LibraryNode[],
  rateScale: RateScale
): string {
  const lines: string[] = [];
  lines.push(`# ${profile.displayName} (@${profile.handle})`);
  if (profile.location) lines.push(profile.location);
  if (profile.bio) lines.push('', profile.bio);
  lines.push(
    '',
    `- **Crates:** ${stats.crateCount} (${stats.albumCount} albums)`,
    `- **Tracks:** ${stats.trackCount}${stats.runtime ? ` (${stats.runtime})` : ''}`
  );
  if (stats.ratedCount > 0) {
    lines.push(`- **Rated:** ${stats.ratedCount} tracks · ${stats.standoutsCount} standouts`);
  }

  const allTracks = libraryNodes.flatMap(n => flattenTracks(n));
  const standouts = allTracks.filter(t => Boolean(t.is_pick)).slice(0, 8);
  if (standouts.length > 0) {
    lines.push('', '## Standouts');
    for (const t of standouts) {
      const ratingStr = isRated(t.rating) ? ` [${formatRatingShort(t.rating, rateScale)}]` : '';
      lines.push(`- ${t.a} — **${t.t}**${ratingStr}`);
    }
  }

  if (libraryNodes.length > 0) {
    lines.push('', '## Crates');
    for (const n of libraryNodes.slice(0, 12)) {
      const count = flattenTracks(n).length;
      lines.push(`- [${n.type}] **${n.name}** (${count} tracks)`);
    }
  }

  return lines.join('\n');
}
