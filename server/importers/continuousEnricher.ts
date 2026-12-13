/**
 * Continuous Background World Catalog Enricher (Concurrent + Restart-Persistent)
 *
 * Designed to run unattended after an initial MusicBrainz / library dump import:
 * walks queued artists using a small worker pool and persists cursor + stats checkpoints
 * across app restarts. What happens to each artist lives in catalogReconcile.ts.
 */
export interface EnricherStatus {
  running: boolean;
  concurrency: number;
  intervalMs: number;
  startedAt: number | null;
  currentArtist: string | null;
  artistsProcessed: number;
  /** Existing rows that had blanks filled */
  rowsFilled: number;
  albumsAdded: number;
  tracksAdded: number;
  relatedDiscovered: number;
  errorsCount: number;
  lastError: string | null;
  lastUpdatedAt: number | null;
}

export interface QueuedArtistCandidate {
  id: string;
  name: string;
}

export interface EnricherDependencies {
  pickNextArtist(excludeIds: Set<string>): QueuedArtistCandidate | null;
  /** Reconciles one artist. Throwing leaves it unfinished, to be picked up again on a later pass. */
  processArtist(
    candidate: QueuedArtistCandidate,
    options: { albumDetailsLimit: number; shouldStop: () => boolean }
  ): Promise<{ rowsFilled: number; albumsAdded: number; tracksAdded: number }>;
  shouldPauseMs?: () => number;
  onCheckpoint?: (status: EnricherStatus) => void;
  initialStats?: Partial<Pick<EnricherStatus, 'artistsProcessed' | 'rowsFilled' | 'albumsAdded' | 'tracksAdded' | 'relatedDiscovered' | 'errorsCount'>>;
}

export interface ContinuousEnricherController {
  start(options?: { intervalMs?: number; concurrency?: number; albumDetailsLimit?: number }): EnricherStatus;
  stop(): EnricherStatus;
  getStatus(): EnricherStatus;
  stepOnce(): Promise<boolean>;
}

export function createContinuousEnricher(deps: EnricherDependencies): ContinuousEnricherController {
  const status: EnricherStatus = {
    running: false,
    concurrency: 4,
    intervalMs: 250,
    startedAt: null,
    currentArtist: null,
    artistsProcessed: deps.initialStats?.artistsProcessed ?? 0,
    rowsFilled: deps.initialStats?.rowsFilled ?? 0,
    albumsAdded: deps.initialStats?.albumsAdded ?? 0,
    tracksAdded: deps.initialStats?.tracksAdded ?? 0,
    relatedDiscovered: deps.initialStats?.relatedDiscovered ?? 0,
    errorsCount: deps.initialStats?.errorsCount ?? 0,
    lastError: null,
    lastUpdatedAt: null,
  };

  let visitedThisPass = new Set<string>();
  const inFlightNames = new Set<string>();
  let loopTimer: ReturnType<typeof setTimeout> | null = null;
  let stepping = false;
  let albumDetailsLimit = 30;

  async function processCandidate(candidate: QueuedArtistCandidate): Promise<void> {
    inFlightNames.add(candidate.name);
    status.currentArtist = Array.from(inFlightNames).slice(0, 3).join(', ');
    status.lastUpdatedAt = Date.now();
    try {
      const res = await deps.processArtist(candidate, {
        albumDetailsLimit,
        shouldStop: () => !status.running && status.startedAt !== null,
      });
      status.rowsFilled += res.rowsFilled;
      status.albumsAdded += res.albumsAdded;
      status.tracksAdded += res.tracksAdded;
      status.artistsProcessed++;
      status.lastUpdatedAt = Date.now();
      if (status.artistsProcessed % 25 === 0) deps.onCheckpoint?.({ ...status });
    } catch (err: any) {
      status.errorsCount++;
      status.lastError = err?.message || 'Enrichment cycle failed';
    } finally {
      inFlightNames.delete(candidate.name);
      status.currentArtist = inFlightNames.size > 0 ? Array.from(inFlightNames).slice(0, 3).join(', ') : null;
    }
  }

  async function runBatch(batchLimit: number): Promise<boolean> {
    if (stepping) return false;
    stepping = true;
    try {
      const claimed: QueuedArtistCandidate[] = [];
      for (let i = 0; i < batchLimit; i++) {
        let candidate = deps.pickNextArtist(visitedThisPass);
        if (!candidate && visitedThisPass.size > 0 && claimed.length === 0) {
          visitedThisPass = new Set<string>();
          candidate = deps.pickNextArtist(visitedThisPass);
        }
        if (!candidate) break;
        visitedThisPass.add(candidate.id);
        claimed.push(candidate);
      }

      if (claimed.length === 0) return false;

      await Promise.all(claimed.map(c => processCandidate(c)));
      return true;
    } finally {
      stepping = false;
    }
  }

  function scheduleNext() {
    if (!status.running) return;
    const pauseMs = deps.shouldPauseMs ? deps.shouldPauseMs() : 0;
    if (pauseMs > 0) {
      status.currentArtist = `cooling down (${Math.ceil(pauseMs / 1000)}s)`;
      status.lastError = `Rate-limit cooldown (${Math.ceil(pauseMs / 1000)}s remaining)`;
      loopTimer = setTimeout(() => scheduleNext(), Math.min(pauseMs + 250, 15000));
      return;
    }
    loopTimer = setTimeout(async () => {
      if (!status.running) return;
      const hadWork = await runBatch(status.concurrency);
      if (!status.running) return;
      if (!hadWork) {
        loopTimer = setTimeout(() => scheduleNext(), Math.max(status.intervalMs, 5000));
        return;
      }
      scheduleNext();
    }, status.intervalMs);
  }

  return {
    start(options?: { intervalMs?: number; concurrency?: number; albumDetailsLimit?: number }) {
      const requestedInterval = options?.intervalMs;
      if (typeof requestedInterval === 'number' && Number.isFinite(requestedInterval)) {
        status.intervalMs = Math.max(20, Math.min(60000, Math.round(requestedInterval)));
      }
      const requestedConcurrency = options?.concurrency;
      if (typeof requestedConcurrency === 'number' && Number.isFinite(requestedConcurrency)) {
        status.concurrency = Math.max(1, Math.min(24, Math.round(requestedConcurrency)));
      }
      const requestedAlbumLimit = options?.albumDetailsLimit;
      if (typeof requestedAlbumLimit === 'number' && Number.isFinite(requestedAlbumLimit)) {
        albumDetailsLimit = Math.max(0, Math.min(50, Math.round(requestedAlbumLimit)));
      }
      if (status.running) return { ...status };

      status.running = true;
      status.startedAt = Date.now();
      status.lastError = null;
      status.lastUpdatedAt = Date.now();
      scheduleNext();
      return { ...status };
    },

    stop() {
      if (!status.running) return { ...status };
      status.running = false;
      status.currentArtist = null;
      status.lastUpdatedAt = Date.now();
      if (loopTimer) {
        clearTimeout(loopTimer);
        loopTimer = null;
      }
      deps.onCheckpoint?.({ ...status });
      return { ...status };
    },

    getStatus() {
      return { ...status };
    },

    stepOnce() {
      return runBatch(1);
    },
  };
}
