# Live

Concerts and festivals: search near a place or anywhere, suggestions from the library, who is going, alerts.
**Pages render from local tables only.** A view that finds thin or old coverage queues a fetch; the page asks
again a few times (`coverage.state: 'updating'`) and shows what landed.

## Why not a smart-healing kind

Healing finds one missing thing, writes a few values and can take them back (`heal_log`). Listings arrive
thousands at a time, go out of date by themselves and are pruned, so logging each as a revertible change would
bury the log. Live keeps the same ideas (keyed jobs, priorities, waits after failure, nothing online while
rendering) in its own queue, `live_refresh`, and uses heal's rate limiter (`server/heal/limits.ts`).

## Files

| file | what |
| --- | --- |
| `providers/` | one file per source behind `LiveProvider`; `index.ts` lists the ones switched on |
| `ingest.ts` | stores listings, merges the same show from several sources, reports what changed |
| `artists.ts` | which listed artist is which library artist: MusicBrainz ids first, namesakes kept apart |
| `refresh.ts` | the queue: areas (0.5 degree squares), artists, whole feeds, shows people marked |
| `query.ts` | search, an artist's shows, suggestions with reasons, friends' shows |
| `attendance.ts` | interested / going / went, and `canSeeShow`, the one rule for who sees a mark |
| `notify.ts` | alerts: friend going, near your place, changed, tomorrow |
| `places.ts` | 64,813 towns from GeoNames (CC BY 4.0), so typed places and positions stay on the server |
| `routes.ts` | `/api/live/*` |

## Sources

- **Ticketmaster Discovery** (`TICKETMASTER_API_KEY`, free, 5,000 calls a day, 5 a second). Its terms allow caching
  only as long as needed to provide the service, ask that its site isn't replicated, and don't allow earning from
  the API; they can change limits. Listings are dropped once past, or when not seen again in their refresh window.
- **MusicBrainz** events (no key, CC0, 1 call a second). Real but thin: about 1,400 upcoming shows worldwide.

Areas are asked for by the centre of their square, never by anyone's position. No name, account or project
detail is sent; `LIVE_USER_AGENT` sets a contact if you want one.

## Privacy rules (tests/live.test.ts)

- A position is rounded to about 5 km on the device and again here, used once to name the town, never stored.
- Marks default to friends (`shows` in privacy settings), each show can have its own audience, and blocks,
  private profiles and offline accounts always win. Counts are only of people the viewer may see.

## Working on it without a key

`LIVE_FIXTURES=true FMSORT_DB_PATH=<scratch.db> bun scripts/liveFixtures.ts <username>`, then run the server
with `LIVE_FIXTURES=true`. Rows are marked `fixture = 1`, labelled "Example", ignored in production (`store.ts`)
and deleted by any server started without the flag.
