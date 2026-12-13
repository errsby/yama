/**
 * Detection when the server hands out a catalogue page: a release with no (or too few) tracks, an artist
 * or release with no Deezer link, an artist whose discography may be incomplete. Each gap becomes an
 * on-screen heal job (deduped and cooled down by the pipeline, so repeat views cost one lookup at most).
 * The client reports what it sees through the same pipeline (src/services/smartHeal.ts); both meet in one job.
 */
import { requestHeal } from './pipeline';

export function healOnView(type: 'artist' | 'album', data: any): void {
  try {
    if (!data || data.source !== 'local-catalog') return;
    const needs: unknown[] = [];
    if (type === 'album') {
      const id = String(data.id ?? '');
      if (!id) return;
      const have = Array.isArray(data.tracks) ? data.tracks.length : 0;
      if (have === 0 || (data.track_count && have < data.track_count)) needs.push({ kind: 'tracklist', album: id });
      if (!data.deezerId) needs.push({ kind: 'links', entity: 'album', id });
      else needs.push({ kind: 'release-type', album: id });
      if (!data.cover_url) needs.push({ kind: 'art', target: 'album', artist: data.artist || '', album: data.title || '' });
    } else {
      const id = String(data.id ?? '');
      if (!id) return;
      needs.push({ kind: 'releases', artist: id });
      // Namesakes: who is which on Deezer, and how popular each is (cheap check; a job only when shared)
      if (data.name) needs.push({ kind: 'namesakes', name: data.name });
      if (!data.deezerId) needs.push({ kind: 'links', entity: 'artist', id });
      if (!data.picture) needs.push({ kind: 'art', target: 'artist', artist: data.name || '' });
    }
    if (needs.length) requestHeal(needs, 'render');
  } catch (err) {
    console.warn('[heal] view detection failed:', err);
  }
}
