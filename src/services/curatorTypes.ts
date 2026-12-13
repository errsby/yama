import type { ArtistMemberRelation } from './artistProfileShared';

export type CuratorEntityType = 'artist' | 'album' | 'track';

export interface CuratorExternalIds {
  deezerId?: number;
  mbid?: string;
  discogsId?: number | string;
  isrc?: string;
}

export interface CuratorArtistOverrides {
  name?: string;
  picture?: string;
  backdropUrl?: string;
  bio?: string;
  description?: string;
  artistType?: string;
  disambiguation?: string;
  origin?: string;
  country?: string;
  yearsActive?: string;
  formed?: string;
  disbanded?: string;
  realName?: string;
  aliases?: string[];
  genres?: string[];
  styles?: string[];
  instruments?: string[];
  labels?: string[];
  influences?: string[];
  members?: ArtistMemberRelation[];
  memberOf?: ArtistMemberRelation[];
  relatedArtists?: string[];
  rymUrl?: string;
  wikipediaUrl?: string;
  musicbrainzUrl?: string;
  discogsUrl?: string;
  spotifyUrl?: string;
  bandcampUrl?: string;
  soundcloudUrl?: string;
  deezerUrl?: string;
  officialUrl?: string;
}

export interface CuratorAlbumOverrides {
  title?: string;
  artist?: string;
  cover_url?: string;
  year?: number;
  release_date?: string;
  record_type?: string;
  format?: string;
  label?: string;
  catalog_no?: string;
  barcode?: string;
  genres?: string[];
  notes?: string;
}

export interface CuratorTrackOverrides {
  title?: string;
  artist?: string;
  album?: string;
  cover_url?: string;
  year?: number;
  len?: number;
  bpm?: number;
  key?: string;
  format?: string;
  isrc?: string;
  mbid?: string;
  catalog_no?: string;
  barcode?: string;
}

export type CuratorOverridesPayload =
  | CuratorArtistOverrides
  | CuratorAlbumOverrides
  | CuratorTrackOverrides;

export interface CuratorOverrideRecord {
  id: number;
  entity_type: CuratorEntityType;
  entity_key: string;
  man_code: string;
  display_name: string;
  artist_name: string;
  album_name: string;
  external_ids: CuratorExternalIds;
  overrides: Record<string, any>;
  priority_fields: string[];
  is_locked: boolean;
  curator_note: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export interface CuratorHistoryEntry {
  id: number;
  override_id: number | null;
  entity_type: CuratorEntityType;
  entity_key: string;
  display_name: string;
  action: 'update' | 'reset_field' | 'reset_all' | 'revert';
  previous_overrides: Record<string, any>;
  new_overrides: Record<string, any>;
  curator_note: string;
  actor: string;
  created_at: string;
}

function cleanPart(value?: string | null): string {
  return (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Generates canonical platform-wide lookup keys so overrides apply uniformly across
 * Deezer, MusicBrainz, Discogs, Discover views, and local Library crates/tracks.
 */
export function normalizeCuratorKey(
  entityType: CuratorEntityType,
  params: {
    name?: string;
    title?: string;
    artist?: string;
    album?: string;
  }
): string {
  if (entityType === 'artist') {
    return cleanPart(params.name || params.artist || params.title);
  }
  if (entityType === 'album') {
    const artist = cleanPart(params.artist);
    const title = cleanPart(params.title || params.album || params.name);
    return artist ? `${artist}:::${title}` : title;
  }
  const artist = cleanPart(params.artist);
  const title = cleanPart(params.title || params.name);
  return artist ? `${artist}:::${title}` : title;
}

/**
 * Deterministic 8-hex digest for a canonical item key -> unique public MAN code:
 *  - Artist: MAN-A-XXXXXXXX
 *  - Album:  MAN-L-XXXXXXXX
 *  - Track:  MAN-T-XXXXXXXX
 */
export function computeManCode(
  entityType: CuratorEntityType,
  paramsOrKey:
    | string
    | {
        name?: string;
        title?: string;
        artist?: string;
        album?: string;
      }
): string {
  const key =
    typeof paramsOrKey === 'string'
      ? paramsOrKey.trim().toLowerCase()
      : normalizeCuratorKey(entityType, paramsOrKey);

  const input = `${entityType}:${key}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + ((i + 1) * 31);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const combined = ((h1 >>> 0) ^ (h2 >>> 0)) >>> 0;
  const hex = combined.toString(16).toUpperCase().padStart(8, '0');
  const prefix = entityType === 'artist' ? 'A' : entityType === 'album' ? 'L' : 'T';
  return `MAN-${prefix}-${hex}`;
}

export function normalizeManInput(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toUpperCase().replace(/\s+/g, '');
  const match = trimmed.match(/^MAN-([ALT])-([0-9A-F]{8})$/);
  if (!match?.[1] || !match?.[2]) return null;
  return `MAN-${match[1]}-${match[2]}`;
}
