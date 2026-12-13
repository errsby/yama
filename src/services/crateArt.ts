/**
 * Crate art: the generated thumbnails folders/crates get.
 *
 * Every thumbnail is a pure function of an 8-digit hex id, and the id lives in the URL:
 *   /api/crate-art/v1/<id>.svg
 * That URL is what gets saved in the folder's `cover_url`, so a crate keeps its artwork across
 * renames, browsers, devices and backups. The server serves the SVG at that address and
 * the page loads it from there; the client can draw the same picture itself when offline.
 *
 * The id is a one-way hash of a string of info: the user's own browser/device details and salt
 * (`getUserThumbnailSalt`) plus the crate's. So artwork is personal to each user, while the slug
 * reads as random and none of that info can be read back from the URL.
 *
 * If the drawing ever changes, add a new version path instead of editing v1: saved URLs must keep
 * producing the same picture.
 */

const PALETTES: string[][] = [
  // 1. Synthwave Neon / Cyberpunk
  ['#0a0017', '#ff007f', '#00f0ff', '#ffe600', '#7928ca'],
  // 2. 80s Memphis Boogie / Disco
  ['#180b2a', '#ff0055', '#ff5400', '#ffbd00', '#00f5d4'],
  // 3. Acid House / Electric Rave
  ['#050505', '#39ff14', '#00f5d4', '#d000ff', '#ff007f'],
  // 4. Velvet Soul / Deep Funk
  ['#20002c', '#cbb4d4', '#e06b9f', '#ff7b54', '#ffd56b'],
  // 5. Tokyo Vaporwave / City Pop
  ['#09090e', '#f72585', '#7209b7', '#3a0ca3', '#4cc9f0'],
  // 6. Bauhaus Constructivist
  ['#141416', '#e63946', '#f1faee', '#a8dadc', '#e76f51'],
  // 7. Tropical Afrobeat / Sunshine
  ['#0c1b1a', '#ffb703', '#fb8500', '#02c39a', '#e71d36'],
  // 8. Detroit Techno / Minimal Gold
  ['#0d0e12', '#d4af37', '#64748b', '#06b6d4', '#f59e0b'],
  // 9. Cosmic Vinyl / Purple Haze
  ['#10002b', '#3c096c', '#7b2cbf', '#c77dff', '#e0aaff'],
  // 10. Dub Bass / Reggae Sound System
  ['#061d12', '#2a9d8f', '#e9c46a', '#f4a261', '#e76f51'],
  // 11. Glitch Hyperpop / Candy
  ['#0f051d', '#ff1493', '#00e5ff', '#fff01f', '#bf00ff'],
  // 12. French Touch / Filter Disco
  ['#190b28', '#ff3366', '#ff9933', '#33ccff', '#cc33ff'],
  // 13. Deep Ambient / Aurora Borealis
  ['#020b14', '#00c6ff', '#0072ff', '#38ef7d', '#11998e'],
  // 14. Berlin Underground / Raw Industrial
  ['#111113', '#ff3e3e', '#888888', '#ffffff', '#222222'],
  // 15. Warm Analog / 70s Crate Gold
  ['#241208', '#e29578', '#ffddd2', '#83c5be', '#006d77'],
  // 16. Psychedelic Trance / Ultraviolet
  ['#18002e', '#ff00a0', '#7b00ff', '#00fff0', '#ffea00'],
  // 17. Minimalist Nordic / Arctic Ice
  ['#0b1320', '#e0f2fe', '#7dd3fc', '#0284c7', '#0369a1'],
  // 18. Sunset Strip / California Warmth
  ['#1c0a00', '#f97316', '#fbbf24', '#f43f5e', '#a855f7'],
  // 19. UK Garage / Speed Bass
  ['#0a0f1d', '#3b82f6', '#10b981', '#f59e0b', '#ec4899'],
  // 20. Darkwave Goth / Crimson Velvet
  ['#0d0007', '#9f1239', '#e11d48', '#fb7185', '#fda4af'],
  // 21. Emerald Jungle / Modular Moss
  ['#03140a', '#10b981', '#34d399', '#6ee7b7', '#a7f3d0'],
  // 22. Electric Indigo / Deep Space
  ['#05081c', '#6366f1', '#818cf8', '#c7d2fe', '#e0e7ff'],
  // 23. Golden Hour / Soulful Amber
  ['#191000', '#d97706', '#f59e0b', '#fcd34d', '#fef3c7'],
  // 24. Cyber Matrix / CRT Phosphor
  ['#001100', '#00ff66', '#00cc44', '#88ff88', '#003300'],
  // 25. High-Tech Obsidian / Monolith
  ['#0a0a0a', '#fafafa', '#a1a1aa', '#52525b', '#27272a'],
  // 26. Coral Reef / Deep Ocean
  ['#041e2b', '#06b6d4', '#22d3ee', '#fb7185', '#f43f5e'],
  // 27. Lavender Haze / Dream Pop
  ['#13091e', '#a855f7', '#c084fc', '#e9d5ff', '#f3e8ff'],
  // 28. Copper & Rust / Industrial Bronze
  ['#1a0c02', '#c2410c', '#ea580c', '#fb923c', '#fed7aa'],
  // 29. Pastel Arcade / 90s Chillout
  ['#111827', '#f472b6', '#38bdf8', '#4ade80', '#facc15'],
  // 30. Supernova Flare / Radiant Orange
  ['#1c0404', '#ef4444', '#f97316', '#eab308', '#ffffff'],
  // 31. Midnight Jazz / Blue Note
  ['#030712', '#1d4ed8', '#2563eb', '#60a5fa', '#93c5fd'],
  // 32. Cherry Blossom / Neo Tokyo
  ['#16000a', '#db2777', '#f472b6', '#fbcfe8', '#ffffff'],
  // 33. Forest Rain / Lo-Fi Chill
  ['#06170d', '#15803d', '#22c55e', '#86efac', '#dcfce7'],
  // 34. Hot Fuchsia / Eurodance
  ['#1a0014', '#c026d3', '#e879f9', '#f0abfc', '#fae8ff'],
  // 35. Deep Cobalt / Minimalist Techno
  ['#020617', '#1e40af', '#3b82f6', '#93c5fd', '#bfdbfe'],
  // 36. Molten Lava / Magma Core
  ['#140200', '#b91c1c', '#dc2626', '#f97316', '#fef08a'],
];

/** FNV-1a, 32 bit. */
export function hashString(str: string): number {
  if (!str) return 0;
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const CRATE_ART_PATH = '/api/crate-art/v1/';
const CRATE_ART_PATTERN = /\/api\/crate-art\/v1\/([0-9a-f]{8})\.svg$/;

/** The persistent thumbnail URL for a seed (same seed, same picture, forever). */
export function crateArtUrl(seed: string): string {
  return `${CRATE_ART_PATH}${hashString(seed || 'Crate').toString(16).padStart(8, '0')}.svg`;
}

/**
 * The user's part of every thumbnail seed: browser details, time zone, screen and a random salt,
 * hashed once and kept in this browser. Never change how it is built or stored: folders without
 * a saved URL still get their existing look from it.
 */
export function getUserThumbnailSalt(): string {
  if (typeof window === 'undefined') return 'server_seed';
  try {
    let salt = localStorage.getItem('fmsort_user_thumbnail_salt');
    if (!salt) {
      const parts = [
        navigator.userAgent || '',
        navigator.language || '',
        Intl.DateTimeFormat().resolvedOptions().timeZone || '',
        window.screen?.width || 0,
        window.screen?.height || 0,
        window.screen?.colorDepth || 0,
        navigator.hardwareConcurrency || 0,
        Date.now().toString(36),
        Math.random().toString(36).slice(2, 12),
      ].join('::');
      const hash = hashString(parts).toString(36);
      salt = `usr_${hash}_${Date.now().toString(36).slice(-4)}`;
      localStorage.setItem('fmsort_user_thumbnail_salt', salt);
    }
    return salt;
  } catch {
    return 'fallback_user_salt';
  }
}

/** A URL for a brand new thumbnail: this user's info plus the crate's, different on every call. */
export function newCrateArtUrl(name: string): string {
  return crateArtUrl([name.trim() || 'Crate', getUserThumbnailSalt(), Date.now(), Math.random()].join(':::'));
}

/** The art id in a crate-art URL or path, or null when it is some other image. */
export function parseCrateArtId(url?: string | null): string | null {
  return url ? CRATE_ART_PATTERN.exec(url.trim())?.[1] ?? null : null;
}

export function isCrateArtUrl(url?: string | null): boolean {
  return parseCrateArtId(url) !== null;
}

/** The five colors of a seed's palette, for matching accents. */
export function getCratePalette(seed: string): string[] {
  return PALETTES[hashString(seed || 'Crate') % PALETTES.length]!;
}

/** Deterministic [0, 1) generator: no flicker, same picture every time. */
function createPRNG(seed: number): () => number {
  let s = seed || 123456789;
  return () => {
    s = Math.imul(s ^ (s >>> 16), 2246822507);
    s = Math.imul(s ^ (s >>> 13), 3266489909);
    s = (s ^ (s >>> 16)) >>> 0;
    return s / 4294967296;
  };
}

const SCREEN = 'style="mix-blend-mode:screen"';

/** One of five compositions. The order of prng() calls is part of the v1 format. */
function renderShapes(prng: () => number): string {
  switch (Math.floor(prng() * 5)) {
    // Geometric facets and rotated prisms
    case 0: {
      const rot1 = Math.round(prng() * 60 - 30);
      const rot2 = Math.round(prng() * 90 + 20);
      const p1 = Math.round(prng() * 20 + 35);
      const p2 = Math.round(prng() * 25 + 40);
      const rx = prng() > 0.5 ? 8 : 2;
      const cx = Math.round(prng() * 40 + 30);
      const cy = Math.round(prng() * 40 + 30);
      const r = Math.round(prng() * 12 + 8);
      return (
        `<polygon points="50,${50 - p1} ${50 + p1},50 50,${50 + p1} ${50 - p1},50" fill="url(#g1)" transform="rotate(${rot1} 50 50)" opacity="0.85"/>` +
        `<rect x="${50 - p2 / 2}" y="${50 - p2 / 2}" width="${p2}" height="${p2}" rx="${rx}" fill="url(#g2)" transform="rotate(${rot2} 50 50)" opacity="0.75" ${SCREEN}/>` +
        `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#orb)" opacity="0.9"/>`
      );
    }
    // Concentric audio discs and rings
    case 1: {
      const cx = Math.round(prng() * 20 + 40);
      const cy = Math.round(prng() * 20 + 40);
      const r1 = Math.round(prng() * 10 + 38);
      const r2 = Math.round(prng() * 8 + 24);
      const r3 = Math.round(prng() * 6 + 12);
      const w1 = Math.round(prng() * 6 + 6);
      const r4 = Math.round(prng() * 14 + 16);
      const w4 = (prng() * 4 + 3).toFixed(2);
      const dash = `${Math.round(prng() * 40 + 40)} ${Math.round(prng() * 20 + 20)}`;
      return (
        `<circle cx="${cx}" cy="${cy}" r="${r1}" fill="none" stroke="url(#g1)" stroke-width="${w1}" opacity="0.85"/>` +
        `<circle cx="${cx}" cy="${cy}" r="${r2}" fill="url(#orb)" opacity="0.85"/>` +
        `<circle cx="${cx}" cy="${cy}" r="${r3}" fill="url(#g2)" opacity="0.95"/>` +
        `<circle cx="${100 - cx}" cy="${100 - cy}" r="${r4}" fill="none" stroke="url(#g2)" stroke-width="${w4}" stroke-dasharray="${dash}" opacity="0.75"/>`
      );
    }
    // Diagonal bands and ribbons
    case 2: {
      const angle = Math.round(prng() * 50 + 20);
      const w1 = Math.round(prng() * 16 + 16);
      const w2 = Math.round(prng() * 20 + 22);
      const yOff = Math.round(prng() * 20 - 10);
      const cx = Math.round(prng() * 30 + 35);
      const r = Math.round(prng() * 14 + 10);
      return (
        `<g transform="rotate(${angle} 50 50)">` +
        `<rect x="-30" y="${20 + yOff}" width="160" height="${w1}" rx="${(w1 / 3).toFixed(2)}" fill="url(#g1)" opacity="0.85"/>` +
        `<rect x="-30" y="${46 + yOff}" width="160" height="${w2}" rx="${(w2 / 3).toFixed(2)}" fill="url(#g2)" opacity="0.8" ${SCREEN}/>` +
        `<circle cx="${cx}" cy="${yOff + 35}" r="${r}" fill="url(#orb)" opacity="0.9"/>` +
        `</g>`
      );
    }
    // Bauhaus orbs and wedges
    case 3: {
      const isLeft = prng() > 0.5;
      const cornerY = prng() > 0.5 ? 10 : 90;
      const radius = Math.round(prng() * 20 + 38);
      const rx = Math.round(prng() * 16 + 6);
      const rot = Math.round(prng() * 45 + 15);
      const r = Math.round(prng() * 12 + 14);
      return (
        `<circle cx="${isLeft ? 10 : 90}" cy="${cornerY}" r="${radius}" fill="url(#orb)" opacity="0.85"/>` +
        `<rect x="${isLeft ? 25 : 15}" y="25" width="50" height="50" rx="${rx}" fill="url(#g1)" transform="rotate(${rot} 50 50)" opacity="0.8" ${SCREEN}/>` +
        `<circle cx="50" cy="50" r="${r}" fill="url(#g2)" opacity="0.9"/>`
      );
    }
    // Waves
    default: {
      const cp1 = Math.round(prng() * 30 + 10);
      const cp2 = Math.round(prng() * 40 + 40);
      const cp3 = Math.round(prng() * 30 + 60);
      const cx = Math.round(prng() * 40 + 30);
      const cy = Math.round(prng() * 20 + 20);
      const r = Math.round(prng() * 14 + 14);
      return (
        `<path d="M -10,35 Q ${cp1},${cp2} 50,50 T 110,${cp3} L 110,110 L -10,110 Z" fill="url(#g1)" opacity="0.85"/>` +
        `<path d="M -10,55 Q ${100 - cp1},${100 - cp2} 50,70 T 110,${100 - cp3} L 110,110 L -10,110 Z" fill="url(#g2)" opacity="0.75" ${SCREEN}/>` +
        `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#orb)" opacity="0.9"/>`
      );
    }
  }
}

/** The SVG document for an art id. */
export function renderCrateArtSvg(id: string): string {
  const hash = parseInt(id, 16) >>> 0;
  const prng = createPRNG(hash);
  const [c0, c1, c2, c3, c4] = PALETTES[hash % PALETTES.length]!;

  const angle = (Math.floor(prng() * 360) * Math.PI) / 180;
  const dx = Math.cos(angle) * 50;
  const dy = Math.sin(angle) * 50;
  const pct = (n: number) => `${Math.round(n)}%`;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="512" height="512">` +
    `<defs>` +
    `<linearGradient id="bg" x1="${pct(50 - dx)}" y1="${pct(50 - dy)}" x2="${pct(50 + dx)}" y2="${pct(50 + dy)}"><stop offset="0%" stop-color="${c0}"/><stop offset="50%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient>` +
    `<linearGradient id="g1" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="${c2}"/><stop offset="100%" stop-color="${c3}"/></linearGradient>` +
    `<linearGradient id="g2" x1="100%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${c4}"/><stop offset="100%" stop-color="${c1}"/></linearGradient>` +
    `<radialGradient id="orb" cx="35%" cy="35%" r="65%"><stop offset="0%" stop-color="${c4}" stop-opacity="0.95"/><stop offset="60%" stop-color="${c3}" stop-opacity="0.8"/><stop offset="100%" stop-color="${c1}" stop-opacity="0"/></radialGradient>` +
    `<radialGradient id="sheen" cx="20%" cy="15%" r="75%"><stop offset="0%" stop-color="#fff" stop-opacity="0.25"/><stop offset="45%" stop-color="#fff" stop-opacity="0.06"/><stop offset="100%" stop-color="#000" stop-opacity="0.28"/></radialGradient>` +
    `</defs>` +
    `<rect width="100" height="100" fill="url(#bg)"/>` +
    renderShapes(prng) +
    `<rect width="100" height="100" fill="url(#sheen)" style="mix-blend-mode:overlay"/>` +
    `</svg>`
  );
}

const dataUris = new Map<string, string>();

/** Full address of a thumbnail, as shown in the page (copy it, open it, share it). */
export function crateArtAddress(id: string): string {
  return `${window.location.origin}${CRATE_ART_PATH}${id}.svg`;
}

/** The same picture drawn locally: the fallback when the address can't be loaded. */
export function crateArtDataUri(id: string): string {
  let uri = dataUris.get(id);
  if (!uri) {
    uri = `data:image/svg+xml,${encodeURIComponent(renderCrateArtSvg(id))}`;
    dataUris.set(id, uri);
  }
  return uri;
}
