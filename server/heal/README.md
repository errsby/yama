# Smart healing

Database-level fixes to missing content, for everyone. **Pages render from local data only** (the app
database and Yama's catalogue). When a page shows a gap, or someone reports one, a job finds the missing
piece, online if it has to, and writes it where every page will see it. Online sources are used here and
nowhere else to fill pages.

## Pipeline (`pipeline.ts`)

detect → dedupe → prioritise → resolve → validate → write + log → clients hear back

- **Ask**: `requestHeal(needs, trigger)` (from `GET /api/heal`, the Discover routes via `onView.ts`,
  reports, the background scan). Each need is normalized by its kind and keyed (`<kind>:<key>`), so one
  thing has one job whoever asks. Answers come from stored data at once: `fixed` (with a value),
  `none`, `held`, or `pending` (a job is on it).
- **Prioritise**: `report` (0) before `render` (1, on someone's screen) before `scan` (2). Asking again
  with a higher priority moves the job up.
- **Resolve**: the local catalogue first (another copy of the release, the same song elsewhere), then
  Deezer through `limits.ts` (`deezerGet`).
- **Validate**: each kind checks the answer (names match, plausible counts and ranges, confidence ≥ 0.75–0.8,
  not the broken value again). A wrong fix is worse than none.
- **Write** (`changes.ts`): blanks only, never over a value that changed meanwhile; catalogue writes go through
  `server/catalogWrite.ts` so the FTS index stays in step. Every change is a row in `heal_log`
  (from/to, source, confidence, trigger, dry run) and can be reverted (`revertChange`, `bun run heal revert <id>`).
- **Clients** poll `/api/heal` for what they wait on (`src/services/smartHeal.ts`, backing off 4 s … 2 min)
  and re-render or reload when it is fixed (`onHealed`, the `yama:healed` event).

Library and account rows are never edited: healed track details live in `heal_values`, artwork in
`art_assets` (image links only), and responses fill blanks on the way out (`fill.ts`).

## Kinds (`kinds/`): one file each, with normalize, key, detect, resolve, validate, plan

| kind | gap | writes |
| --- | --- | --- |
| `art` | artist / album with no picture, or a broken one | `art_assets` (+ `albums.cover` if blank) |
| `tracklist` | a release with no (or too few) tracks | `album_tracks`, `recordings` |
| `releases` | an artist's discography missing releases | `albums` (max 50 per run) |
| `new-releases` | Deezer charts (daily) and new releases (every 6 h) | `albums` |
| `links` | missing Deezer ids / ISRCs | `deezer_id`, `isrc`, `fan_count` (blank only) |
| `namesakes` | same-name artists: who is which on Deezer | `artists.deezer_id`, `fan_count` |
| `release-type` | album / single / EP / compilation disagreeing with Deezer | `albums.type` |
| `details` | library tracks without length / year / ISRC | `heal_values` |
| `duplicate` | same artist or release twice | artists: merged on evidence (catalogue `artist_merges` redirect, `catalogWrite.mergeArtist`), else the curator review list; releases: review list only |

Same-name artists are matched by shared release titles, never by fame alone (`common.ts` matchNamesakes);
lookups rank namesakes by `fan_count`.

## Operating it

- Switches (`config.ts`; `.env` wins over settings): `HEAL_DISABLED=true` kill switch, `HEAL_DRY_RUN=true`,
  `HEAL_CATALOG_WRITES=true|false`. Settings: `bun run heal on|off`, `dry-run on|off`, `catalog-writes on|off`,
  or the curator panel's Smart healing section (administrators).
- Limits (`limits.ts`): one job at a time, ≥ 1 s apart, 600 an hour; Deezer ≥ 1.1 s apart, 400 an hour;
  a 403/429 from Deezer pauses all Deezer use for a minute. A refusal reschedules a job without using a try;
  errors retry after 15 min × tries, up to the kind's cap; cooldowns per kind (art 14/30 days, etc.).
- `bun run heal status | queue | log | revert <id> | retry held|dry|none`.

## Outcomes and what reporters are told

A job ends `fixed` only when it changed something people see. `review`: it raised a flag for a person (the
curator panel's review list: Merge / Not the same, administrators only). `none`: looked and found nothing to
change, an empty plan included. A report whose local check finds nothing missing is `none`, never `fixed`.
A kind can add a sentence for the reporter (`said`; stored in the job's result and the notification's data).

Duplicate artists (kinds/duplicates.ts) are never merged on the name alone. Merge: same name, and two or more
shared release titles, or a shared ISRC, or the same Deezer id where one side has no MusicBrainz id. Different:
nothing shared, and different Deezer ids or MusicBrainz disambiguations. Anything else goes to review. The kept
row is the one Deezer's releases point at, then more releases, more fans, the older row. The merged row stays as a
redirect: search hides it, lookups by its id open the kept artist, and `heal revert <id>` splits them again.
- Tests: `tests/heal.test.ts` (pipeline, dedupe, priority, held/dry run, kill switch, revert, validators,
  namesakes, feeds, rate limits, reports), `tests/profileLayout.test.ts` (the art facade).
