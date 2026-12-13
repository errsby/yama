import type { LibraryNode, Track } from '../types';
import { isReviewableNode, isSystemNode } from '../types';
import { isCrateArtUrl } from './crateArt';
import { fetchArtistProfile, fetchArtistPulse, type ArtistPulseCard } from '../api';
import { flattenTracks, fmtDuration, fmtTotalRuntime } from '../utils';
import { formatRatingShort, isRated } from '../ratingUtils';

export type DidYouKnowCategory = 'taste' | 'artist' | 'album' | 'connection' | 'milestone' | 'news' | 'release' | 'person';

export interface DidYouKnowSource {
  label: string;
  url?: string;
  kind: 'library' | 'wikipedia' | 'musicbrainz' | 'deezer' | 'discogs' | 'news' | 'wikidata' | 'rym' | 'social' | 'web';
}

export interface DidYouKnowIndexedScope {
  tracks: number;
  artists: number;
  crates: number;
}

export interface DidYouKnowFact {
  id: string;
  key: string;
  category: DidYouKnowCategory;
  eyebrow: string;
  title: string;
  /** The fact itself, as a plain statement. */
  body: string;
  /** Why this was picked for you ("You've saved 42 tracks by …"). */
  reason?: string;
  publishedAt?: string;
  teaser: string;
  details: string;
  highlights: string[];
  imageUrl?: string;
  subjectName?: string;
  libraryNodeId?: string;
  artistName?: string;
  albumName?: string;
  previewTrack?: Track;
  sources: DidYouKnowSource[];
  indexedScope: DidYouKnowIndexedScope;
  createdAt: number;
}

interface AlbumWikiResult {
  title: string;
  extract: string;
  description?: string;
  url: string;
  thumbnail?: string;
}

const albumWikiCache = new Map<string, AlbumWikiResult | null>();

function pickRandom<T>(items: T[]): T | undefined {
  if (items.length === 0) return undefined;
  return items[Math.floor(Math.random() * items.length)];
}

function summarizeFormat(raw?: string): string {
  const clean = (raw || '').trim();
  if (!clean || clean === '—') return '';
  const parts = Array.from(new Set(clean.split(',').map(p => p.trim()).filter(Boolean)));
  const joined = parts.slice(0, 3).join(', ');
  return joined.length > 42 ? `${joined.slice(0, 39).trimEnd()}…` : joined;
}

function firstSentences(text: string, maxChars = 160): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const match = clean.match(/^(.+?[.!?])(?:\s|$)/);
  const first = match?.[1] || clean;
  if (first.length <= maxChars) return first;
  return `${first.slice(0, maxChars - 1).trimEnd()}…`;
}

function sanitizeHttpUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

async function fetchAlbumWikipediaFact(albumName: string, artistName?: string): Promise<AlbumWikiResult | null> {
  const cleanAlbum = albumName.trim();
  if (!cleanAlbum || cleanAlbum === '—') return null;

  const cacheKey = `${cleanAlbum.toLowerCase()}::${(artistName || '').toLowerCase()}`;
  if (albumWikiCache.has(cacheKey)) {
    return albumWikiCache.get(cacheKey) || null;
  }

  const candidates = [
    `${cleanAlbum} (album)`,
    artistName ? `${cleanAlbum} (${artistName} album)` : '',
    cleanAlbum,
  ].filter(Boolean);

  for (const title of candidates) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2400);
      const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`;
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json = await res.json();
      const extract = String(json?.extract || '');
      const desc = String(json?.description || '');
      const combined = `${desc} ${extract}`;
      const looksLikeRelease = /album|record|ep|single|soundtrack|studio|released|band|musician|track/i.test(combined);
      const mentionsArtist =
        !artistName ||
        combined.toLowerCase().includes(artistName.toLowerCase().split(' ')[0] || '');

      if (extract && looksLikeRelease && mentionsArtist) {
        const result: AlbumWikiResult = {
          title: String(json?.title || cleanAlbum),
          extract,
          description: desc || undefined,
          url: String(json?.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`),
          thumbnail: json?.originalimage?.source || json?.thumbnail?.source || undefined,
        };
        albumWikiCache.set(cacheKey, result);
        return result;
      }
    } catch {
      // try next candidate
    }
  }

  albumWikiCache.set(cacheKey, null);
  return null;
}

interface CollectedLibraryContext {
  userNodes: LibraryNode[];
  allContainers: LibraryNode[];
  allTracks: Track[];
  artistNodes: LibraryNode[];
  albumNodes: LibraryNode[];
  uniqueArtists: { name: string; tracks: Track[]; node?: LibraryNode; cover?: string }[];
  indexedScope: DidYouKnowIndexedScope;
}

function collectLibraryContext(tree: LibraryNode[]): CollectedLibraryContext {
  const userNodes = tree.filter(n => !isSystemNode(n.id));
  const allContainers: LibraryNode[] = [];
  const artistNodes: LibraryNode[] = [];
  const albumNodes: LibraryNode[] = [];

  const walk = (nodes: LibraryNode[]) => {
    for (const n of nodes) {
      allContainers.push(n);
      if (n.type === 'Artist') artistNodes.push(n);
      if (n.type === 'Album') albumNodes.push(n);
      if (n.children && n.children.length > 0) walk(n.children);
    }
  };
  walk(userNodes);

  // Deduplicate tracks by id when flattening overlapping container hierarchies
  const seenTrackIds = new Set<number>();
  const allTracks: Track[] = [];
  for (const n of userNodes) {
    for (const t of flattenTracks(n)) {
      if (!seenTrackIds.has(t.id)) {
        seenTrackIds.add(t.id);
        allTracks.push(t);
      }
    }
  }

  const artistMap = new Map<string, { name: string; tracks: Track[]; node?: LibraryNode; cover?: string }>();
  for (const aNode of artistNodes) {
    const k = aNode.name.trim().toLowerCase();
    if (!k) continue;
    const nodeTracks = flattenTracks(aNode);
    artistMap.set(k, {
      name: aNode.name.trim(),
      tracks: nodeTracks,
      node: aNode,
      cover: aNode.cover_url || nodeTracks[0]?.cover_url,
    });
  }
  for (const t of allTracks) {
    const name = t.a?.trim();
    if (!name || name === '—') continue;
    const k = name.toLowerCase();
    const existing = artistMap.get(k);
    if (existing) {
      if (!existing.tracks.some(x => x.id === t.id)) existing.tracks.push(t);
      if (!existing.cover && t.cover_url) existing.cover = t.cover_url;
    } else {
      artistMap.set(k, {
        name,
        tracks: [t],
        cover: t.cover_url,
      });
    }
  }

  const uniqueArtists = Array.from(artistMap.values());
  return {
    userNodes,
    allContainers,
    allTracks,
    artistNodes,
    albumNodes,
    uniqueArtists,
    indexedScope: {
      tracks: allTracks.length,
      artists: uniqueArtists.length,
      crates: allContainers.length,
    },
  };
}

function buildLocalTasteQuestions(ctx: CollectedLibraryContext): DidYouKnowFact[] {
  const facts: DidYouKnowFact[] = [];
  const now = Date.now();
  const scope = ctx.indexedScope;

  // 1. Era / Decade Concentration (top 3 decades indexed across entire library)
  const decadeBuckets = new Map<number, Track[]>();
  const yearBuckets = new Map<number, Track[]>();
  const formatBuckets = new Map<string, Track[]>();
  const keyBuckets = new Map<string, Track[]>();
  const tagCounts = new Map<string, { count: number; sampleTrack?: Track; sampleNode?: LibraryNode }>();

  for (const t of ctx.allTracks) {
    if (t.y && t.y >= 1900 && t.y <= 2100) {
      const dec = Math.floor(t.y / 10) * 10;
      const dList = decadeBuckets.get(dec) || [];
      dList.push(t);
      decadeBuckets.set(dec, dList);

      const yList = yearBuckets.get(t.y) || [];
      yList.push(t);
      yearBuckets.set(t.y, yList);
    }
    const fmt = summarizeFormat(t.f);
    if (fmt) {
      const fList = formatBuckets.get(fmt) || [];
      fList.push(t);
      formatBuckets.set(fmt, fList);
    }
    const k = t.key?.trim();
    if (k && k !== '—') {
      const kList = keyBuckets.get(k) || [];
      kList.push(t);
      keyBuckets.set(k, kList);
    }
    if (Array.isArray(t.review_tags)) {
      for (const rawTag of t.review_tags) {
        const tag = rawTag.trim();
        if (!tag) continue;
        const cur = tagCounts.get(tag) || { count: 0, sampleTrack: t };
        cur.count += 1;
        if (!cur.sampleTrack) cur.sampleTrack = t;
        tagCounts.set(tag, cur);
      }
    }
  }

  for (const c of ctx.allContainers) {
    if (Array.isArray(c.review_tags)) {
      for (const rawTag of c.review_tags) {
        const tag = rawTag.trim();
        if (!tag) continue;
        const cur = tagCounts.get(tag) || { count: 0, sampleNode: c };
        cur.count += 1;
        if (!cur.sampleNode) cur.sampleNode = c;
        tagCounts.set(tag, cur);
      }
    }
  }

  const sortedDecades = Array.from(decadeBuckets.entries()).sort((a, b) => b[1].length - a[1].length);
  for (const [dec, decTracks] of sortedDecades.slice(0, 3)) {
    if (ctx.allTracks.length < 3 || decTracks.length < 2) continue;
    const pct = Math.round((decTracks.length / ctx.allTracks.length) * 100);
    const sampleArtists = Array.from(new Set(decTracks.map(t => t.a).filter(a => a && a !== '—'))).slice(0, 4);
    const sampleTrack = pickRandom(decTracks);
    facts.push({
      id: `dyk-taste-decade-${dec}-${now}`,
      key: `taste:decade:${dec}`,
      category: 'taste',
      eyebrow: 'Taste Footprint',
      title: `${dec}s Era Concentration`,
      body: `${pct}% of your library (${decTracks.length} of ${ctx.allTracks.length} tracks) comes from the ${dec}s.`,
      teaser: `Your ${dec}s tracks span ${sampleArtists.length || 1} featured artists including ${sampleArtists.join(', ') || 'your crates'}.`,
      details: `Across your entire library, ${decTracks.length} tracks were released during the ${dec}s${sampleArtists.length > 0 ? `, anchored by ${sampleArtists.join(', ')}` : ''}.`,
      highlights: [
        `${pct}% of library`,
        `${decTracks.length} ${dec}s tracks`,
        ...sortedDecades.slice(0, 3).map(([d, list]) => `${d}s: ${list.length}`),
      ],
      imageUrl: sampleTrack?.cover_url,
      artistName: sampleTrack?.a,
      previewTrack: sampleTrack,
      sources: [{ label: 'Full Library Index', kind: 'library' }],
      indexedScope: scope,
      createdAt: now,
    });
  }

  // 2. ALL Crates / Playlists / Folders / Sections (no 6-item cap)
  const richContainers = ctx.allContainers.filter(c => {
    const tr = flattenTracks(c);
    return tr.length >= 2 && (c.type === 'Folder' || c.type === 'Playlist' || c.type === 'Section');
  });
  for (const crate of richContainers) {
    const tracks = flattenTracks(crate);
    const years = tracks.map(t => t.y).filter(y => y >= 1900 && y <= 2100);
    const bpms = tracks.map(t => t.bpm).filter(b => b > 0);
    const artists = Array.from(new Set(tracks.map(t => t.a).filter(a => a && a !== '—')));
    const minY = years.length > 0 ? Math.min(...years) : null;
    const maxY = years.length > 0 ? Math.max(...years) : null;
    const avgBpm = bpms.length > 0 ? Math.round(bpms.reduce((s, b) => s + b, 0) / bpms.length) : null;
    const runtime = fmtTotalRuntime(tracks);

    const spanText = minY && maxY ? (minY === maxY ? `from ${minY}` : `spanning ${minY}–${maxY}`) : '';
    const bpmText = avgBpm ? ` at ${avgBpm} avg BPM` : '';
    facts.push({
      id: `dyk-crate-${crate.id}-${now}`,
      key: `taste:crate:${crate.id}`,
      category: 'taste',
      eyebrow: `${crate.type} Spotlight`,
      title: crate.name,
      body: `"${crate.name}" runs ${runtime} across ${tracks.length} tracks${spanText ? ` (${spanText})` : ''}.`,
      teaser: `Your ${crate.type.toLowerCase()} brings together ${artists.length} ${artists.length === 1 ? 'artist' : 'artists'}${bpmText}.`,
      details: `"${crate.name}" includes ${tracks.length} tracks${artists.length > 0 ? ` featuring ${artists.slice(0, 4).join(', ')}` : ''}, totaling ${runtime}${spanText ? ` (${spanText})` : ''}.`,
      highlights: [
        `${tracks.length} tracks`,
        runtime,
        ...(minY && maxY ? [`${minY}–${maxY}`] : []),
        ...(avgBpm ? [`Avg ${avgBpm} BPM`] : []),
      ],
      imageUrl: isCrateArtUrl(crate.cover_url) ? tracks[0]?.cover_url : crate.cover_url || tracks[0]?.cover_url,
      subjectName: crate.name,
      libraryNodeId: crate.id,
      previewTrack: tracks[0],
      sources: [{ label: `${crate.type}: ${crate.name}`, kind: 'library' }],
      indexedScope: scope,
      createdAt: now,
    });
  }

  // Deepest Crate / Playlist overall
  if (richContainers.length >= 2) {
    const deepest = richContainers.reduce((best, c) =>
      flattenTracks(c).length > flattenTracks(best).length ? c : best
    , richContainers[0]!);
    const dTracks = flattenTracks(deepest);
    const runtime = fmtTotalRuntime(dTracks);
    facts.push({
      id: `dyk-deepest-${deepest.id}-${now}`,
      key: `milestone:deepest:${deepest.id}`,
      category: 'milestone',
      eyebrow: 'Collection Milestone',
      title: `Deepest ${deepest.type}: ${deepest.name}`,
      body: `"${deepest.name}" is your largest ${deepest.type.toLowerCase()} with ${dTracks.length} tracks.`,
      teaser: `Clocking in at ${runtime}, it holds more indexed cuts than any other ${deepest.type.toLowerCase()} in your library.`,
      details: `"${deepest.name}" leads your ${richContainers.length} multi-track containers at ${dTracks.length} tracks (${runtime}).`,
      highlights: [`${dTracks.length} tracks`, runtime, deepest.type],
      imageUrl: deepest.cover_url || dTracks[0]?.cover_url,
      subjectName: deepest.name,
      libraryNodeId: deepest.id,
      previewTrack: dTracks[0],
      sources: [{ label: 'Library Scale Analysis', kind: 'library' }],
      indexedScope: scope,
      createdAt: now,
    });
  }

  // 3. Album Pressing / Catalog / Runtime Questions across ALL Albums
  for (const al of ctx.albumNodes) {
    const tracks = flattenTracks(al);
    if (tracks.length === 0) continue;
    const artist = tracks[0]?.a && tracks[0].a !== '—' ? tracks[0].a : undefined;
    const year = tracks[0]?.y && tracks[0].y >= 1900 ? tracks[0].y : undefined;
    const format = summarizeFormat(tracks[0]?.f) || undefined;
    const cat = tracks[0]?.c && tracks[0].c !== '—' ? tracks[0].c : undefined;
    const runtime = fmtTotalRuntime(tracks);

    if (cat && format) {
      facts.push({
        id: `dyk-al-press-${al.id}-${now}`,
        key: `album:pressing:${al.id}`,
        category: 'album',
        eyebrow: 'Pressing & Catalog',
        title: artist ? `${artist} — ${al.name}` : al.name,
        body: `Your copy of "${al.name}"${artist ? ` by ${artist}` : ''} is cataloged as ${format} (${cat}).`,
        teaser: `${tracks.length} tracks (${runtime})${year ? ` · Released ${year}` : ''}.`,
        details: `"${al.name}" is stored in your library under format "${format}" with catalog identifier "${cat}", spanning ${tracks.length} tracks (${runtime}).`,
        highlights: [format, `Cat: ${cat}`, ...(year ? [String(year)] : []), runtime],
        imageUrl: al.cover_url || tracks[0]?.cover_url,
        subjectName: al.name,
        libraryNodeId: al.id,
        artistName: artist,
        albumName: al.name,
        previewTrack: tracks[0],
        sources: [{ label: `Album: ${al.name}`, kind: 'library' }],
        indexedScope: scope,
        createdAt: now,
      });
    }
  }

  // 4. Cross-Crate / Multi-Format Artist Connections
  for (const entry of ctx.uniqueArtists) {
    const crates = new Set(entry.tracks.map(t => t.node_id));
    const formats = Array.from(new Set(entry.tracks.map(t => summarizeFormat(t.f)).filter(Boolean)));
    const albums = Array.from(new Set(entry.tracks.map(t => t.al).filter(a => a && a !== '—')));
    if (crates.size >= 2 || formats.length >= 2) {
      const q =
        formats.length >= 2
          ? `You collect ${entry.name} across ${formats.length} formats (${formats.slice(0, 3).join(', ')}).`
          : `${entry.name} appears across ${crates.size} different containers in your library.`;
      facts.push({
        id: `dyk-conn-${entry.name}-${now}`,
        key: `connection:artist:${entry.name.toLowerCase()}`,
        category: 'connection',
        eyebrow: 'Collection Crossover',
        title: entry.name,
        body: q,
        teaser: `${entry.tracks.length} indexed tracks spanning ${albums.length || crates.size} releases.`,
        details: `${entry.name} appears in ${crates.size} separate containers in your library with ${entry.tracks.length} tracks${albums.length > 0 ? ` across ${albums.slice(0, 4).join(', ')}` : ''}.`,
        highlights: [
          `${entry.tracks.length} tracks`,
          `${crates.size} containers`,
          ...formats.slice(0, 3),
        ],
        imageUrl: entry.cover,
        subjectName: entry.name,
        libraryNodeId: entry.node?.id,
        artistName: entry.name,
        previewTrack: entry.tracks[0],
        sources: [{ label: 'Library Cross-Index', kind: 'library' }],
        indexedScope: scope,
        createdAt: now,
      });
    }
  }

  // 5. Same-Year "Release Twins" Connections across different artists
  const twinYears = Array.from(yearBuckets.entries()).filter(([, list]) => list.length >= 2);
  for (const [year, yTracks] of twinYears.slice(0, 8)) {
    const first = yTracks[0];
    const second = yTracks.find(
      t => first && t.a && first.a && t.a.toLowerCase() !== first.a.toLowerCase() && t.a !== '—' && first.a !== '—'
    );
    if (first && second) {
      facts.push({
        id: `dyk-twin-${year}-${first.id}-${second.id}`,
        key: `connection:year:${year}:${first.a.toLowerCase()}:${second.a.toLowerCase()}`,
        category: 'connection',
        eyebrow: `Release Twins · ${year}`,
        title: `${year} Connection`,
        body: `"${first.t}" (${first.a}) and "${second.t}" (${second.a}) were both released in ${year}.`,
        teaser: `${yTracks.length} tracks in your library share the ${year} release year.`,
        details: `Both "${first.t}" by ${first.a} and "${second.t}" by ${second.a} sit in your ${year} catalog alongside ${Math.max(0, yTracks.length - 2)} other tracks from that year.`,
        highlights: [String(year), first.a, second.a],
        imageUrl: first.cover_url || second.cover_url,
        artistName: first.a,
        previewTrack: first,
        sources: [{ label: `Year Index: ${year}`, kind: 'library' }],
        indexedScope: scope,
        createdAt: now,
      });
    }
  }

  // 6. Track Runtime & Total Listening Time
  const timedTracks = ctx.allTracks.filter(t => t.len && t.len > 0);
  if (timedTracks.length >= 3) {
    const longest = timedTracks.reduce((best, t) => (t.len > best.len ? t : best), timedTracks[0]!);
    const totalLibTime = fmtTotalRuntime(timedTracks);
    facts.push({
      id: `dyk-longest-track-${longest.id}-${now}`,
      key: `milestone:longest-track:${longest.id}`,
      category: 'milestone',
      eyebrow: 'Runtime Record',
      title: `${longest.a} — ${longest.t}`,
      body: `"${longest.t}" by ${longest.a} is the longest track in your library at ${fmtDuration(longest.len)}.`,
      teaser: `Your entire timed library runs ${totalLibTime} across ${timedTracks.length} tracks.`,
      details: `Out of ${timedTracks.length} timed tracks totaling ${totalLibTime}, "${longest.t}" by ${longest.a} holds the marathon record at ${fmtDuration(longest.len)}.`,
      highlights: [fmtDuration(longest.len), `${totalLibTime} total library`, longest.a],
      imageUrl: longest.cover_url,
      artistName: longest.a,
      albumName: longest.al !== '—' ? longest.al : undefined,
      previewTrack: longest,
      sources: [{ label: 'Library Runtime Index', kind: 'library' }],
      indexedScope: scope,
      createdAt: now,
    });
  }

  // 7. Tempo & Key Signature
  const bpmTracks = ctx.allTracks.filter(t => t.bpm && t.bpm > 0);
  if (bpmTracks.length >= 3) {
    const avgBpm = Math.round(bpmTracks.reduce((s, t) => s + t.bpm, 0) / bpmTracks.length);
    const fastest = bpmTracks.reduce((best, t) => (t.bpm > best.bpm ? t : best), bpmTracks[0]!);
    const slowest = bpmTracks.reduce((best, t) => (t.bpm < best.bpm ? t : best), bpmTracks[0]!);
    facts.push({
      id: `dyk-bpm-${now}`,
      key: `taste:bpm`,
      category: 'taste',
      eyebrow: 'Tempo Profile',
      title: `Average ${avgBpm} BPM`,
      body: `Your BPM-tagged tracks average ${avgBpm} BPM, spanning from ${slowest.bpm} to ${fastest.bpm} BPM.`,
      teaser: `"${slowest.t}" (${slowest.bpm} BPM) to "${fastest.t}" (${fastest.bpm} BPM).`,
      details: `Across ${bpmTracks.length} tempo-tagged tracks, "${slowest.t}" by ${slowest.a} anchors your slowest cut at ${slowest.bpm} BPM while "${fastest.t}" by ${fastest.a} peaks at ${fastest.bpm} BPM.`,
      highlights: [
        `Avg ${avgBpm} BPM`,
        `Slowest: ${slowest.bpm} BPM`,
        `Fastest: ${fastest.bpm} BPM`,
      ],
      imageUrl: fastest.cover_url || slowest.cover_url,
      artistName: fastest.a,
      previewTrack: fastest,
      sources: [{ label: 'Library Tempo Index', kind: 'library' }],
      indexedScope: scope,
      createdAt: now,
    });
  }

  const sortedKeys = Array.from(keyBuckets.entries()).sort((a, b) => b[1].length - a[1].length);
  const topKey = sortedKeys[0];
  if (topKey && ctx.allTracks.filter(t => t.key && t.key !== '—').length >= 3) {
    const [keyName, kTracks] = topKey;
    const sample = pickRandom(kTracks);
    facts.push({
      id: `dyk-key-${keyName}-${now}`,
      key: `taste:key:${keyName}`,
      category: 'taste',
      eyebrow: 'Harmonic Center',
      title: `Most Common Key: ${keyName}`,
      body: `${keyName} is the most common musical key in your library (${kTracks.length} tracks).`,
      teaser: `Featured in tracks like "${sample?.t || '—'}" by ${sample?.a || 'your crates'}.`,
      details: `${kTracks.length} key-tagged tracks in your library sit in ${keyName}, making it your most frequent harmonic signature.`,
      highlights: [keyName, `${kTracks.length} tracks`, ...sortedKeys.slice(1, 3).map(([k, l]) => `${k}: ${l.length}`)],
      imageUrl: sample?.cover_url,
      artistName: sample?.a,
      previewTrack: sample,
      sources: [{ label: 'Library Key Index', kind: 'library' }],
      indexedScope: scope,
      createdAt: now,
    });
  }

  // 8. Format Footprint
  const sortedFormats = Array.from(formatBuckets.entries()).sort((a, b) => b[1].length - a[1].length);
  const topFormat = sortedFormats[0];
  if (topFormat && sortedFormats.length >= 2 && ctx.allTracks.length >= 4) {
    const [fmtName, fTracks] = topFormat;
    const pct = Math.round((fTracks.length / ctx.allTracks.length) * 100);
    const sample = pickRandom(fTracks);
    facts.push({
      id: `dyk-format-${fmtName}-${now}`,
      key: `taste:format:${fmtName.toLowerCase()}`,
      category: 'taste',
      eyebrow: 'Format Breakdown',
      title: `${fmtName} Lead Format`,
      body: `${fmtName} accounts for ${pct}% of your collection across ${sortedFormats.length} different formats.`,
      teaser: `${fTracks.length} tracks cataloged as ${fmtName}.`,
      details: `Your library spans ${sortedFormats.length} formats (${sortedFormats.slice(0, 4).map(([f, l]) => `${f}: ${l.length}`).join(', ')}), led by ${fmtName}.`,
      highlights: [`${pct}% ${fmtName}`, `${sortedFormats.length} formats`],
      imageUrl: sample?.cover_url,
      artistName: sample?.a,
      previewTrack: sample,
      sources: [{ label: 'Library Format Index', kind: 'library' }],
      indexedScope: scope,
      createdAt: now,
    });
  }

  // 9. Release Milestones (oldest release)
  const datedTracks = ctx.allTracks.filter(t => t.y && t.y >= 1900 && t.y <= new Date().getFullYear());
  if (datedTracks.length >= 2) {
    const oldest = datedTracks.reduce((min, t) => (t.y < min.y ? t : min), datedTracks[0]!);
    const currentYear = new Date().getFullYear();
    const age = currentYear - oldest.y;
    if (age > 0) {
      facts.push({
        id: `dyk-milestone-oldest-${oldest.id}-${now}`,
        key: `milestone:oldest:${oldest.y}`,
        category: 'milestone',
        eyebrow: 'Library Milestone',
        title: `Oldest Cut: ${oldest.y}`,
        body: `"${oldest.t}" by ${oldest.a} (${oldest.y}) is the oldest recording in your crates.`,
        teaser: `Released ${age} years ago${oldest.al && oldest.al !== '—' ? ` on "${oldest.al}"` : ''}.`,
        details: `Dating back to ${oldest.y}${oldest.al && oldest.al !== '—' ? ` on "${oldest.al}"` : ''}, "${oldest.t}" by ${oldest.a} anchors the earliest era of your collection.`,
        highlights: [
          `Released ${oldest.y}`,
          `${age} years ago`,
          ...(oldest.f && oldest.f !== '—' ? [oldest.f] : []),
        ],
        imageUrl: oldest.cover_url,
        artistName: oldest.a,
        albumName: oldest.al !== '—' ? oldest.al : undefined,
        previewTrack: oldest,
        sources: [{ label: 'Library Timeline', kind: 'library' }],
        indexedScope: scope,
        createdAt: now,
      });
    }
  }

  // 10. Rate Mode Library Trivia (highest rated album/artist, standouts, top custom tag)
  const ratedNodes = ctx.allContainers.filter(c => isReviewableNode(c) && isRated(c.rating));
  if (ratedNodes.length > 0) {
    const topNode = ratedNodes.reduce((best, n) => ((n.rating ?? -1) > (best.rating ?? -1) ? n : best), ratedNodes[0]!);
    const score = formatRatingShort(topNode.rating, '100pt');
    const nTracks = flattenTracks(topNode);
    facts.push({
      id: `dyk-top-rated-node-${topNode.id}-${now}`,
      key: `rating:top-node:${topNode.id}`,
      category: 'milestone',
      eyebrow: 'Rate Mode Highlight',
      title: `Top-Rated: ${topNode.name}`,
      body: `"${topNode.name}" is your highest-rated ${topNode.type.toLowerCase()} at ${score}/100.`,
      teaser: `You have rated ${ratedNodes.length} ${ratedNodes.length === 1 ? 'release' : 'releases'} across your library.`,
      details: `Out of ${ratedNodes.length} rated containers, "${topNode.name}" sits at #1 with a canonical score of ${score}/100${topNode.review_notes ? ` — "${firstSentences(topNode.review_notes, 110)}"` : ''}.`,
      highlights: [`${score}/100`, `${ratedNodes.length} rated`, topNode.type],
      imageUrl: topNode.cover_url || nTracks[0]?.cover_url,
      subjectName: topNode.name,
      libraryNodeId: topNode.id,
      previewTrack: nTracks[0],
      sources: [{ label: 'Library Ratings', kind: 'library' }],
      indexedScope: scope,
      createdAt: now,
    });
  }

  const standoutTracks = ctx.allTracks.filter(t => t.is_pick);
  if (standoutTracks.length > 0) {
    const featured = pickRandom(standoutTracks) || standoutTracks[0]!;
    const standoutArtists = new Set(standoutTracks.map(t => t.a).filter(a => a && a !== '—')).size;
    facts.push({
      id: `dyk-standouts-${now}`,
      key: `rating:standouts:${standoutTracks.length}`,
      category: 'taste',
      eyebrow: 'Standouts',
      title: `${standoutTracks.length} ${standoutTracks.length === 1 ? 'Standout' : 'Standouts'}`,
      body: `You've flagged ${standoutTracks.length} ${standoutTracks.length === 1 ? 'Standout' : 'Standouts'} across ${standoutArtists} ${standoutArtists === 1 ? 'artist' : 'artists'}.`,
      teaser: `Featuring "${featured.t}" by ${featured.a}.`,
      details: `Your Standouts highlight ${standoutTracks.length} essential cuts from ${standoutArtists} artists, including "${featured.t}" by ${featured.a}.`,
      highlights: [`${standoutTracks.length} standouts`, `${standoutArtists} artists`, featured.a],
      imageUrl: featured.cover_url,
      artistName: featured.a,
      previewTrack: featured,
      sources: [{ label: 'Rate Mode Standouts', kind: 'library' }],
      indexedScope: scope,
      createdAt: now,
    });
  }

  const topTagEntry = Array.from(tagCounts.entries()).sort((a, b) => b[1].count - a[1].count)[0];
  if (topTagEntry && topTagEntry[1].count >= 1) {
    const [tagName, info] = topTagEntry;
    facts.push({
      id: `dyk-tag-${tagName}-${now}`,
      key: `rating:tag:${tagName.toLowerCase()}`,
      category: 'taste',
      eyebrow: 'Tag Footprint',
      title: `Top Tag: ${tagName}`,
      body: `"${tagName}" is your most-used custom tag (${info.count} ${info.count === 1 ? 'item' : 'items'}).`,
      teaser: `Used across ${tagCounts.size} custom ${tagCounts.size === 1 ? 'tag' : 'tags'} in your catalog.`,
      details: `You've applied "${tagName}" ${info.count} ${info.count === 1 ? 'time' : 'times'} while reviewing tracks and crates in your library.`,
      highlights: [tagName, `${info.count} tagged`, `${tagCounts.size} total tags`],
      imageUrl: info.sampleNode?.cover_url || info.sampleTrack?.cover_url,
      libraryNodeId: info.sampleNode?.id,
      previewTrack: info.sampleTrack,
      sources: [{ label: 'Library Tags', kind: 'library' }],
      indexedScope: scope,
      createdAt: now,
    });
  }

  return facts;
}

async function buildRemoteArtistFact(ctx: CollectedLibraryContext, seenKeys: Set<string>): Promise<DidYouKnowFact | null> {
  const candidates = ctx.uniqueArtists.filter(
    a => !seenKeys.has(`artist:${a.name.toLowerCase()}`)
  );
  const chosen = pickRandom(candidates.length > 0 ? candidates : ctx.uniqueArtists);
  if (!chosen) return null;

  const profile = await fetchArtistProfile(chosen.name).catch(() => null);
  if (!profile) return null;

  const summary = profile.bio ? firstSentences(profile.bio, 155) : '';
  const originBits = [profile.country, profile.yearsActive].filter(Boolean).join(' · ');
  const hasRealContent = Boolean(summary || originBits || (profile.genres && profile.genres.length > 0));
  if (!hasRealContent) return null;

  const sources: DidYouKnowSource[] = [{ label: 'In Your Library', kind: 'library' }];
  const wikiUrl = sanitizeHttpUrl(profile.wikipediaUrl);
  if (wikiUrl) sources.push({ label: 'Wikipedia', url: wikiUrl, kind: 'wikipedia' });
  const dzUrl = sanitizeHttpUrl(profile.deezerUrl);
  if (dzUrl) sources.push({ label: 'Deezer', url: dzUrl, kind: 'deezer' });
  const discogsSocial = profile.socials.find(s => s.platform === 'discogs');
  const discogsUrl = sanitizeHttpUrl(discogsSocial?.url);
  if (discogsUrl) sources.push({ label: 'Discogs', url: discogsUrl, kind: 'discogs' });
  if (profile.country || profile.yearsActive || profile.genres.length > 0) {
    sources.push({
      label: 'MusicBrainz',
      url: `https://musicbrainz.org/search?query=${encodeURIComponent(chosen.name)}&type=artist`,
      kind: 'musicbrainz',
    });
  }

  const teaser = summary
    || `${chosen.name}${originBits ? ` (${originBits})` : ''} has ${chosen.tracks.length} ${chosen.tracks.length === 1 ? 'track' : 'tracks'} in your library.`;

  const rawFactForQuestion = summary
    ? summary
    : profile.country && profile.yearsActive
      ? `${chosen.name} comes from ${profile.country} and has been active ${profile.yearsActive}`
      : profile.genres.length > 0
        ? `${chosen.name} is associated with ${profile.genres.slice(0, 2).join(' and ')}`
        : teaser;

  const highlights: string[] = [
    `${chosen.tracks.length} ${chosen.tracks.length === 1 ? 'track' : 'tracks'} in library`,
    ...(profile.country ? [profile.country] : []),
    ...(profile.yearsActive ? [profile.yearsActive] : []),
    ...(typeof profile.fanCount === 'number' && profile.fanCount > 0
      ? [`${profile.fanCount.toLocaleString()} Deezer fans`]
      : []),
    ...profile.genres.slice(0, 3),
  ];

  return {
    id: `dyk-artist-${chosen.name}-${Date.now()}`,
    key: `artist:${chosen.name.toLowerCase()}`,
    category: 'artist',
    eyebrow: 'Artist Trivia',
    title: chosen.name,
    body: rawFactForQuestion.endsWith('.') ? rawFactForQuestion : `${rawFactForQuestion}.`,
    teaser,
    details: profile.bio || teaser,
    highlights,
    imageUrl: profile.picture || chosen.cover,
    subjectName: chosen.name,
    libraryNodeId: chosen.node?.id,
    artistName: chosen.name,
    previewTrack: chosen.tracks[0],
    sources,
    indexedScope: ctx.indexedScope,
    createdAt: Date.now(),
  };
}

async function buildRemoteAlbumFact(ctx: CollectedLibraryContext, seenKeys: Set<string>): Promise<DidYouKnowFact | null> {
  const candidates = ctx.albumNodes.filter(
    al => !seenKeys.has(`album:${al.name.toLowerCase()}`)
  );
  const chosen = pickRandom(candidates.length > 0 ? candidates : ctx.albumNodes);
  if (!chosen) return null;

  const tracks = flattenTracks(chosen);
  const artistName = tracks[0]?.a && tracks[0].a !== '—' ? tracks[0].a : undefined;
  const wiki = await fetchAlbumWikipediaFact(chosen.name, artistName);
  if (!wiki) return null;

  const year = tracks[0]?.y;
  const format = tracks[0]?.f && tracks[0].f !== '—' ? tracks[0].f : undefined;
  const cat = tracks[0]?.c && tracks[0].c !== '—' ? tracks[0].c : undefined;
  const wikiUrl = sanitizeHttpUrl(wiki.url);

  const sources: DidYouKnowSource[] = [{ label: `Album: ${chosen.name}`, kind: 'library' }];
  if (wikiUrl) sources.push({ label: 'Wikipedia', url: wikiUrl, kind: 'wikipedia' });

  const lead = firstSentences(wiki.extract, 155);

  return {
    id: `dyk-album-${chosen.id}-${Date.now()}`,
    key: `album:${chosen.name.toLowerCase()}`,
    category: 'album',
    eyebrow: 'Release Trivia',
    title: artistName ? `${artistName} — ${chosen.name}` : chosen.name,
    body: lead,
    teaser: lead,
    details: wiki.extract,
    highlights: [
      ...(year ? [String(year)] : []),
      ...(format ? [format] : []),
      ...(cat ? [`Cat: ${cat}`] : []),
      `${tracks.length} ${tracks.length === 1 ? 'track' : 'tracks'}`,
    ],
    imageUrl: chosen.cover_url || tracks[0]?.cover_url || wiki.thumbnail,
    subjectName: chosen.name,
    libraryNodeId: chosen.id,
    artistName,
    albumName: chosen.name,
    previewTrack: tracks[0],
    sources,
    indexedScope: ctx.indexedScope,
    createdAt: Date.now(),
  };
}

// ---------------------------------------------------------------- Artist Pulse (news, personal facts, releases)

interface TasteSignal {
  name: string;
  tracks: Track[];
  node?: LibraryNode;
  cover?: string;
  recentPlays: number;
  standouts: number;
  highlyRated: number;
}

/** Artists weighted by how much they matter to you: plays, Standouts, high ratings, then sheer presence. */
function tasteSignals(tree: LibraryNode[], ctx: CollectedLibraryContext): TasteSignal[] {
  const recent = new Map<string, number>();
  for (const sys of tree.filter(n => isSystemNode(n.id))) {
    for (const t of flattenTracks(sys)) {
      const k = t.a?.trim().toLowerCase();
      if (k && k !== '—') recent.set(k, (recent.get(k) || 0) + 1);
    }
  }
  return ctx.uniqueArtists.map(a => ({
    ...a,
    recentPlays: recent.get(a.name.toLowerCase()) || 0,
    standouts: a.tracks.filter(t => t.is_pick).length,
    highlyRated: a.tracks.filter(t => isRated(t.rating) && Number(t.rating) >= 80).length,
  }));
}

const tasteWeight = (s: TasteSignal) =>
  1 + Math.log2(1 + s.tracks.length) * 2 + s.recentPlays * 2.5 + s.standouts * 3 + s.highlyRated * 1.5;

function weightedPick<T>(items: T[], weight: (item: T) => number): T | undefined {
  const total = items.reduce((sum, it) => sum + Math.max(0, weight(it)), 0);
  if (total <= 0) return pickRandom(items);
  let r = Math.random() * total;
  for (const it of items) {
    r -= Math.max(0, weight(it));
    if (r <= 0) return it;
  }
  return items[items.length - 1];
}

function tasteReason(s: TasteSignal): string {
  const tracks = (n: number) => `${n} ${n === 1 ? 'track' : 'tracks'}`;
  if (s.recentPlays >= 2) return `Because you've been playing ${s.name} lately (${tracks(s.recentPlays)} in Recently Played).`;
  if (s.standouts > 0) return `Because you've marked ${tracks(s.standouts)} by ${s.name} as Standouts.`;
  if (s.highlyRated > 0) return `Because you rate ${s.name} highly (${tracks(s.highlyRated)} at 80+).`;
  if (s.recentPlays === 1) return `Because you played ${s.name} recently.`;
  return `Because ${s.name} has ${tracks(s.tracks.length)} in your library.`;
}

const pulseCache = new Map<string, Promise<Awaited<ReturnType<typeof fetchArtistPulse>>>>();
const recentPulseArtists: string[] = [];

const PULSE_CATEGORY: Record<ArtistPulseCard['kind'], DidYouKnowCategory> = {
  news: 'news',
  release: 'release',
  fact: 'person',
  profile: 'artist',
  connection: 'connection',
};
const SOURCE_KINDS = new Set<DidYouKnowSource['kind']>(['wikipedia', 'musicbrainz', 'deezer', 'discogs', 'news', 'wikidata', 'rym', 'social']);

function pulseCardWeight(card: ArtistPulseCard): number {
  const ageDays = card.publishedAt ? (Date.now() - Date.parse(card.publishedAt)) / 86_400_000 : Infinity;
  switch (card.kind) {
    case 'news':
      return ageDays <= 14 ? 4 : 2.5;
    case 'release':
      return card.eyebrow.startsWith('Fresh') ? 4 : 1.5;
    case 'fact':
      return 2.5;
    case 'connection':
      return 1.5;
    default:
      return 1;
  }
}

async function buildPulseFact(tree: LibraryNode[], ctx: CollectedLibraryContext, seenKeys: Set<string>): Promise<DidYouKnowFact | null> {
  const signals = tasteSignals(tree, ctx).filter(s => !recentPulseArtists.includes(s.name.toLowerCase()));
  for (let attempt = 0; attempt < 3 && signals.length > 0; attempt++) {
    const chosen = weightedPick(signals, tasteWeight);
    if (!chosen) return null;
    signals.splice(signals.indexOf(chosen), 1);
    recentPulseArtists.unshift(chosen.name.toLowerCase());
    recentPulseArtists.length = Math.min(recentPulseArtists.length, 6);

    const key = chosen.name.toLowerCase();
    if (!pulseCache.has(key)) pulseCache.set(key, fetchArtistPulse(chosen.name).catch(() => null));
    const pulse = await pulseCache.get(key)!;
    if (!pulse) {
      pulseCache.delete(key);
      continue;
    }
    const card = weightedPick(pulse.cards.filter(c => !seenKeys.has(c.key)), pulseCardWeight);
    if (!card) continue;

    const sources: DidYouKnowSource[] = [
      { label: `${chosen.tracks.length} ${chosen.tracks.length === 1 ? 'track' : 'tracks'} in your library`, kind: 'library' },
      ...card.learnMore
        .map(l => ({ label: l.label, url: sanitizeHttpUrl(l.url), kind: (SOURCE_KINDS.has(l.kind as DidYouKnowSource['kind']) ? l.kind : 'web') as DidYouKnowSource['kind'] }))
        .filter(l => Boolean(l.url)),
    ];
    return {
      id: card.id,
      key: card.key,
      category: PULSE_CATEGORY[card.kind],
      eyebrow: card.eyebrow,
      title: card.title,
      body: card.body,
      reason: tasteReason(chosen),
      teaser: '',
      details: card.details || '',
      highlights: card.highlights,
      imageUrl: card.imageUrl || chosen.cover,
      subjectName: chosen.name,
      libraryNodeId: chosen.node?.id,
      artistName: chosen.name,
      previewTrack: chosen.tracks[0],
      publishedAt: card.publishedAt,
      sources,
      indexedScope: ctx.indexedScope,
      createdAt: Date.now(),
    };
  }
  return null;
}

export async function generateDidYouKnowFact(
  tree: LibraryNode[],
  seenKeys: Set<string>
): Promise<DidYouKnowFact | null> {
  const ctx = collectLibraryContext(tree);
  if (ctx.allTracks.length === 0 && ctx.allContainers.length === 0) {
    return null;
  }

  const localFacts = buildLocalTasteQuestions(ctx);
  const unseenLocal = localFacts.filter(f => !seenKeys.has(f.key));

  // Mostly news, personal facts and releases about artists you care about; library insights in between
  if (ctx.uniqueArtists.length > 0 && (Math.random() < 0.7 || unseenLocal.length === 0)) {
    const pulse = await buildPulseFact(tree, ctx, seenKeys);
    if (pulse) return pulse;
  }
  if (Math.random() < 0.25 && ctx.albumNodes.length > 0) {
    const album = await buildRemoteAlbumFact(ctx, seenKeys);
    if (album) return album;
  }
  if (unseenLocal.length > 0) return pickRandom(unseenLocal) || null;

  // Signed out or offline: the profile-based artist facts still work in the browser
  const fallback = (await buildRemoteArtistFact(ctx, seenKeys)) || (await buildRemoteAlbumFact(ctx, seenKeys));
  return fallback || pickRandom(localFacts) || null;
}

/** Badge shown on the toast and drawer for each kind of card. */
export function didYouKnowBadge(fact: DidYouKnowFact): string {
  switch (fact.category) {
    case 'news':
      return 'In the News';
    case 'release':
      return 'New Music';
    case 'person':
      return 'Behind the Music';
    case 'connection':
      return 'Go Deeper';
    case 'taste':
    case 'milestone':
      return 'Your Library';
    default:
      return 'Did You Know?';
  }
}

/** The first link worth opening ("Read on Pitchfork", "Listen on Deezer", Wikipedia …). */
export function primaryLearnMore(fact: DidYouKnowFact): DidYouKnowSource | undefined {
  return fact.sources.find(s => s.url);
}

export function formatShareText(fact: DidYouKnowFact): string {
  const link = primaryLearnMore(fact)?.url;
  return [fact.title, fact.body, link].filter(Boolean).join('\n');
}
