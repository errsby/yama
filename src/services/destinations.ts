/**
 * Where something added to the library goes. Folders, albums and artists may sit at the library root; tracks
 * may not: a track always goes into a crate, on every platform. Shared by the server, the web app and tests.
 */
export const ROOT_DEST_ID = 'uncategorized';

/** What a track add aimed at the library root is refused with. */
export const TRACK_NEEDS_CRATE = 'Choose a crate first. Tracks can’t be added straight to the library root.';

/** The library root, by any of its names (none, 'root', 'uncategorized'). */
export const isRootDestination = (id: string | null | undefined): boolean => !id || id === ROOT_DEST_ID || id === 'root';

/** The crate's id, or null for the library root. */
export const crateIdOf = (id: string | null | undefined): string | null => (isRootDestination(id) ? null : (id as string));
