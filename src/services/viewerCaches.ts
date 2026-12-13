/**
 * Caches whose answers depend on who is looking (privacy, follows, picks) register here, and are
 * dropped when the viewer changes: signing in, signing out or switching accounts. Otherwise the next
 * person in this browser would briefly see, or save over, the last one's view.
 */
const resets = new Set<() => void>();

/** Registers a cache to drop whenever the viewer changes. Returns an unregister function. */
export function onViewerChange(reset: () => void): () => void {
  resets.add(reset);
  return () => {
    resets.delete(reset);
  };
}

/** Drops every viewer-dependent cache. Call when the signed-in account changes. */
export function viewerChanged(): void {
  resets.forEach(reset => {
    try {
      reset();
    } catch (err) {
      console.warn('Could not reset a cache:', err);
    }
  });
}
