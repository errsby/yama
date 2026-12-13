# Reviews on profiles — plan

Status: planning only. Nothing here is built except the private note popup (see "Today").

The goal is reviews with the depth of Album of the Year (AOTY): a score plus written review per album,
artist or track, readable on profiles and on the item's own page, with aggregates and some social weight.

## Today

- Every track and every album/artist node has `rating`, `review_notes`, `review_tags`, `review_criteria`,
  `is_pick` (Standout) and `rated_at` (migration 006, mirrored in IndexedDB).
- Notes are **private**. `server/social.ts` blanks `review_notes` before anyone else sees a library, and the
  note popup says "Only you".
- In rate mode, the note icon beside the Standout flame opens `NotePopover`
  (`src/components/NotePopover.tsx`). It keeps unsaved drafts in localStorage per item (`yama_note_draft:*`),
  saves with Ctrl/⌘+Enter, inserts `[m:ss]` timestamps while the track plays, and links to the full review
  window. Past 60 words it labels the note "review length", the first hint of the note → review split below.
- The Notes column is gone; the note lives behind the icon.

## The core split: notes vs reviews

| | Note | Review |
|---|---|---|
| Who sees it | Only you | Public (or followers, per profile tab setting) |
| Where it lives | On the library row (`review_notes`) | Its own table, one per user per catalog item |
| Length | Any | Title optional, body ≥ 1 sentence, markdown-lite |
| Score | Uses the row's rating | Snapshots the score at publish time |
| Editing | Silent | Shows "edited", keeps first-published date |

A review is **published from a note**, never typed somewhere else: the popup (and the full review window)
gets a "Publish as review" step once the note is long enough or the person asks. Publishing copies the text,
so the private note can keep evolving. This keeps one writing place and makes publishing a deliberate act.

## Data model (server SQLite + IndexedDB mirror per CLAUDE.md; reviews need an account, so server-only is fine)

```
reviews (
  id            TEXT PRIMARY KEY,            -- r_<random>
  user_id       TEXT NOT NULL,
  subject_type  TEXT NOT NULL,               -- album | artist | track
  subject_key   TEXT NOT NULL,               -- catalog id: Deezer-first public id or mb:<uuid>, never a library row id
  subject_title TEXT NOT NULL, subject_artist TEXT, subject_cover TEXT,   -- snapshot for listing without joins
  score         REAL,                        -- 0–100 internal scale, shown in the reader's scale
  title         TEXT, body TEXT NOT NULL,
  tags          TEXT DEFAULT '[]',           -- from review_tags
  is_standout   INTEGER DEFAULT 0,           -- "Must hear" equivalent, from Standouts
  visibility    TEXT DEFAULT 'public',       -- public | followers | private
  status        TEXT DEFAULT 'published',    -- published | hidden (moderation) | removed
  published_at  TEXT NOT NULL, edited_at TEXT,
  like_count    INTEGER DEFAULT 0, comment_count INTEGER DEFAULT 0,
  UNIQUE (user_id, subject_type, subject_key)
)
review_likes    (review_id, user_id, created_at, PRIMARY KEY (review_id, user_id))
review_comments (id, review_id, user_id, body, created_at, status)
subject_scores  (subject_type, subject_key, user_count, user_avg, distribution_json, updated_at)  -- recomputed on write
```

Keying reviews by catalog item (not library row) means two people's reviews of the same album meet on one page,
and a review survives the album being moved, re-imported or deleted from a crate.

## Profile: Reviews tab

- Order: Library, Splats, History, **Reviews**, Friends.
- Visitors see it only when the person has at least one visible review (no empty tabs for visitors).
- Default view: newest first. Sorts: newest, highest score, most liked. Filters: Albums / Artists / Tracks.
- Each entry: cover, title, artist, score in the reader's scale, review title, first ~3 lines of body with
  "Read more", tags, Standout flame, like count, date, "edited" mark.
- Top of tab: count, average score given, a small score-distribution bar (how harsh or generous they are),
  and up to 3 pinned reviews the person chooses.
- Owner-only: drafts row ("2 notes are review length — publish?"), and hidden/removed status if moderated.

## Item pages (album / artist / track in Discover and the library)

- "Yama users" score: average + count + distribution, shown only from 3 reviews up so one person doesn't
  define an album.
- Reviews list: friends' reviews first, then most liked, then newest. Your own pinned at top with Edit.
- Track ratings from the album's track list roll up into a per-track average strip, like AOTY's track ratings.

## Rules worth deciding

1. Score required to publish? Proposal: yes for albums/tracks, optional for artists.
2. Minimum length: one sentence (≥ 20 characters) so a review is never just a number.
3. One review per user per item; re-reviewing edits it and keeps history (last 5 versions, owner-only).
4. Timestamps `[m:ss]` in a published track review become tappable and seek the player.
5. A review of something no longer in your library stays published (it's tied to the catalog item).
6. Likes need an account; you can't like your own review. Comments are friends-only at first to keep moderation small.
7. Moderation: administrators can hide a review or comment from the Control page (new admin tool), with the
   author told why; hidden reviews stay visible to the author.

## Build order

1. `reviews` table + publish/edit/unpublish API; "Publish as review" in the note popup and full review window.
2. Profile Reviews tab (read-only list, sorts, filters, distribution).
3. Item-page reviews list and `subject_scores` aggregates.
4. Likes; then friends-only comments; then moderation in the Control page.
5. Review history, pinned reviews, track-rating roll-ups.

Open questions: whether follower-only visibility ships with step 1 (needs the per-tab visibility setting from
the profile mockup), and whether reviews should be importable from AOTY/RYM exports.
