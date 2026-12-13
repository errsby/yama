import type { LibraryNode, RateScale, Track } from './types';
import { flattenTracks } from './utils';

export function collectUsedReviewTags(nodes: LibraryNode[]): string[] {
  const counts = new Map<string, number>();
  const walk = (list: LibraryNode[]) => {
    for (const node of list) {
      if (Array.isArray(node.review_tags)) {
        for (const tag of node.review_tags) {
          const clean = tag.trim();
          if (clean) counts.set(clean, (counts.get(clean) || 0) + 1);
        }
      }
      if (Array.isArray(node.tracks)) {
        for (const tr of node.tracks) {
          if (Array.isArray(tr.review_tags)) {
            for (const tag of tr.review_tags) {
              const clean = tag.trim();
              if (clean) counts.set(clean, (counts.get(clean) || 0) + 1);
            }
          }
        }
      }
      if (Array.isArray(node.children) && node.children.length > 0) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag]) => tag);
}

export const REVIEW_CRITERIA_DEFS = [
  { key: 'production', label: 'Production & Mix' },
  { key: 'songwriting', label: 'Songwriting & Arrangement' },
  { key: 'cohesion', label: 'Sequencing & Cohesion' },
  { key: 'replay', label: 'Replay Value' },
] as const;

export function isRated(rating: number | null | undefined): rating is number {
  return typeof rating === 'number' && !isNaN(rating);
}

/**
 * Convert canonical 0..100 rating into display value for the active scale.
 */
export function toScaleValue(rating: number, scale: RateScale): number {
  const clamped = Math.max(0, Math.min(100, rating));
  if (scale === '5stars') {
    // Nearest 0.5 star
    return Math.round((clamped / 20) * 2) / 2;
  }
  if (scale === '10pt') {
    return Math.round((clamped / 10) * 10) / 10;
  }
  return Math.round(clamped);
}

/**
 * Convert user-entered scale value back into canonical 0..100 rating.
 */
export function fromScaleValue(val: number, scale: RateScale): number {
  if (isNaN(val)) return 0;
  if (scale === '5stars') {
    const clamped = Math.max(0.5, Math.min(5, val));
    return Math.round(clamped * 20);
  }
  if (scale === '10pt') {
    const clamped = Math.max(0, Math.min(10, val));
    return Math.round(clamped * 10);
  }
  const clamped = Math.max(0, Math.min(100, val));
  return Math.round(clamped);
}

export function formatRatingShort(rating: number | null | undefined, scale: RateScale): string {
  if (!isRated(rating)) return '—';
  const v = toScaleValue(rating, scale);
  if (scale === '5stars') {
    return Number.isInteger(v) ? `${v}.0★` : `${v}★`;
  }
  if (scale === '10pt') {
    return Number.isInteger(v) ? `${v}/10` : `${v.toFixed(1)}/10`;
  }
  return `${v}`;
}

export function formatRatingCompact(rating: number | null | undefined, scale: RateScale): string {
  if (!isRated(rating)) return '—';
  const v = toScaleValue(rating, scale);
  if (scale === '5stars') {
    return Number.isInteger(v) ? `${v}` : `${v.toFixed(1)}`;
  }
  if (scale === '10pt') {
    return Number.isInteger(v) ? `${v}` : `${v.toFixed(1)}`;
  }
  return `${v}`;
}

export function getRatingTier(rating: number | null | undefined): {
  color: string;
  bg: string;
  border: string;
  label: string;
} {
  if (!isRated(rating)) {
    return {
      color: '#71717a',
      bg: 'rgba(255, 255, 255, 0.04)',
      border: 'rgba(255, 255, 255, 0.1)',
      label: 'Unrated',
    };
  }
  if (rating >= 90) {
    return {
      color: '#fbbf24',
      bg: 'rgba(245, 158, 11, 0.16)',
      border: 'rgba(245, 158, 11, 0.42)',
      label: 'Essential',
    };
  }
  if (rating >= 75) {
    return {
      color: '#4ade80',
      bg: 'rgba(34, 197, 94, 0.14)',
      border: 'rgba(34, 197, 94, 0.36)',
      label: 'Great',
    };
  }
  if (rating >= 55) {
    return {
      color: '#38bdf8',
      bg: 'rgba(56, 189, 248, 0.14)',
      border: 'rgba(56, 189, 248, 0.36)',
      label: 'Solid',
    };
  }
  if (rating >= 35) {
    return {
      color: '#a1a1aa',
      bg: 'rgba(161, 161, 170, 0.12)',
      border: 'rgba(161, 161, 170, 0.28)',
      label: 'Mixed',
    };
  }
  return {
    color: '#f87171',
    bg: 'rgba(239, 68, 68, 0.14)',
    border: 'rgba(239, 68, 68, 0.35)',
    label: 'Weak',
  };
}

export interface ContainerReviewStats {
  avgRating: number | null;
  ratedCount: number;
  totalCount: number;
  standoutCount: number;
  notesCount: number;
  topStandouts: Track[];
  /** 5 buckets: [0-20, 21-40, 41-60, 61-80, 81-100] */
  distribution: [number, number, number, number, number];
}

export function computeContainerReviewStats(node: LibraryNode): ContainerReviewStats {
  const tracks = flattenTracks(node);
  const ratedTracks = tracks.filter((t) => isRated(t.rating));
  const avgRating =
    ratedTracks.length > 0
      ? Math.round(ratedTracks.reduce((sum, t) => sum + (t.rating as number), 0) / ratedTracks.length)
      : null;

  const distribution: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  for (const t of ratedTracks) {
    const r = t.rating as number;
    if (r <= 20) distribution[0]++;
    else if (r <= 40) distribution[1]++;
    else if (r <= 60) distribution[2]++;
    else if (r <= 80) distribution[3]++;
    else distribution[4]++;
  }

  const standoutTracks = tracks.filter((t) => Boolean(t.is_pick));
  const topStandouts =
    standoutTracks.length > 0
      ? standoutTracks.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1))
      : [...ratedTracks].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)).slice(0, 3);

  const notesCount = tracks.filter((t) => Boolean(t.review_notes && t.review_notes.trim())).length;

  return {
    avgRating,
    ratedCount: ratedTracks.length,
    totalCount: tracks.length,
    standoutCount: standoutTracks.length,
    notesCount,
    topStandouts,
    distribution,
  };
}

export function computeCriteriaAverage(criteria?: Record<string, number>): number | null {
  if (!criteria) return null;
  const vals = Object.values(criteria).filter((v) => typeof v === 'number' && !isNaN(v));
  if (vals.length === 0) return null;
  return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
}

export function generateReviewMarkdown(
  node: LibraryNode,
  scale: RateScale,
  parentArtist?: string
): string {
  const stats = computeContainerReviewStats(node);
  const tracks = flattenTracks(node);
  const artist =
    node.type === 'Artist'
      ? node.name
      : parentArtist || tracks[0]?.a || '';
  const year = tracks[0]?.y ? ` (${tracks[0].y})` : '';
  const effectiveScore = isRated(node.rating) ? node.rating : stats.avgRating;
  const scoreLabel = isRated(effectiveScore)
    ? formatRatingShort(effectiveScore, scale)
    : 'Unrated';

  const lines: string[] = [];
  lines.push(`# ${artist && node.type === 'Album' ? `${artist} — ${node.name}` : node.name}${year}`);
  lines.push(`**Rating:** ${scoreLabel}${!isRated(node.rating) && stats.avgRating !== null ? ' *(track avg)*' : ''}  `);
  if (node.review_tags && node.review_tags.length > 0) {
    lines.push(`**Tags:** ${node.review_tags.map((t) => `\`${t}\``).join(' ')}  `);
  }
  if (node.review_criteria && Object.keys(node.review_criteria).length > 0) {
    const critParts = REVIEW_CRITERIA_DEFS
      .filter((def) => typeof node.review_criteria?.[def.key] === 'number')
      .map((def) => `${def.label}: ${formatRatingShort(node.review_criteria?.[def.key], scale)}`);
    if (critParts.length > 0) {
      lines.push(`**Breakdown:** ${critParts.join(' · ')}  `);
    }
  }
  lines.push('');

  if (node.review_notes && node.review_notes.trim()) {
    lines.push('## Notes');
    lines.push(node.review_notes.trim());
    lines.push('');
  }

  const standouts = tracks.filter((t) => Boolean(t.is_pick));
  if (standouts.length > 0) {
    lines.push('## Standout Tracks');
    for (const p of standouts) {
      const pScore = isRated(p.rating) ? ` (${formatRatingShort(p.rating, scale)})` : '';
      const pNote = p.review_notes?.trim() ? ` — ${p.review_notes.trim()}` : '';
      lines.push(`- **${p.t}**${pScore}${pNote}`);
    }
    lines.push('');
  }

  const ratedTracks = tracks.filter((t) => isRated(t.rating) || (t.review_notes && t.review_notes.trim()));
  if (ratedTracks.length > 0) {
    lines.push('## Tracklist Ratings');
    ratedTracks.forEach((t, idx) => {
      const num = t.sort_order && t.sort_order > 0 ? t.sort_order : idx + 1;
      const star = t.is_pick ? ' ★' : '';
      const rText = isRated(t.rating) ? formatRatingShort(t.rating, scale) : '—';
      const nText = t.review_notes?.trim() ? ` — *${t.review_notes.trim()}*` : '';
      lines.push(`${num}. ${t.t}${star} — **${rText}**${nText}`);
    });
  }

  return lines.join('\n');
}
