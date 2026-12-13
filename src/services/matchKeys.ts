/**
 * Loose keys for matching the same album, artist or track across two people's libraries, when no
 * shared id (ISRC, MBID, Deezer id) is there: lower case, accents and punctuation dropped, edition
 * tags like "(Deluxe Edition)" or "- Remastered 2011" removed. Shared by the server and the client.
 */

const EDITION = /\s*[([][^)\]]*(edition|deluxe|remaster|remastered|version|expanded|anniversary|bonus|explicit|clean|mono|stereo|live|edit|mix)[^)\]]*[)\]]/gi;
const DASH_EDITION = /\s+-\s+.*(remaster|remastered|edition|version|mono|stereo|edit|mix).*$/i;

export function matchKey(raw: string | null | undefined): string {
  let s = String(raw || '').normalize('NFKD').replace(/[̀-ͯ]/g, '');
  s = s.replace(EDITION, '').replace(DASH_EDITION, '');
  s = s.toLowerCase().replace(/&/g, ' and ').replace(/^the\s+/, '');
  return s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** The first artist of a credit like "A feat. B", "A & B" or "A, B". */
export function primaryArtistKey(raw: string | null | undefined): string {
  const first = String(raw || '').split(/\s+(?:feat\.?|ft\.?|featuring|with|x|vs\.?)\s+|,|;|\s&\s/i)[0] || '';
  return matchKey(first);
}

/** An id worth matching on: not empty or the "—" placeholder. */
export const usableId = (v: string | null | undefined): string => {
  const s = String(v || '').trim();
  return s && s !== '—' && s !== '-' ? s : '';
};
