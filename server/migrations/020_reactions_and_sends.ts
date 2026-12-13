import type { Migration } from './types';

/**
 * Social everywhere: reactions on someone's rating or Standout, and music sent to a friend (the Inbox).
 *
 * reactions: one per reactor per item (changing it replaces it; taking it back deletes it). The item is
 * the owner's own album, artist or track row (subject_id), so a reaction follows that rating.
 * sends: append-only, except done_at, which the recipient sets when they're finished with it. The thing
 * sent is a snapshot (title, artist, cover link, ids) in data, so it still shows if the sender deletes it.
 */
export const migration020: Migration = {
  id: '020_reactions_and_sends',
  description: 'Reactions on ratings and Standouts; music sent between friends',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS reactions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        subject_type TEXT NOT NULL,
        subject_id TEXT NOT NULL,
        reaction TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        UNIQUE (user_id, owner_id, subject_type, subject_id)
      );
      CREATE INDEX IF NOT EXISTS idx_reactions_subject ON reactions(owner_id, subject_type, subject_id);

      CREATE TABLE IF NOT EXISTS sends (
        id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        subject_type TEXT NOT NULL,
        data TEXT NOT NULL DEFAULT '{}',
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        done_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_sends_recipient ON sends(recipient_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sends_sender ON sends(sender_id, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_tracks_user_created ON tracks(user_id, created_at) WHERE deleted_at IS NULL;
    `);
  },
};
