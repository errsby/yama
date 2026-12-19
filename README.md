# FMSort - MusicBrainz Music Organizer

A high-density, dark-themed music library organizer and metadata manager powered by **MusicBrainz**, **Bun**, **SQLite**, and **Vite + React + TypeScript**.

## Highlights

- **⚡ Hybrid Multi-Source Search Engine**:
  - **Discogs Integration**: Access to the world's largest physical discography (17.5M+ releases), including out-of-print albums, vinyl variants, catalog numbers, labels, and barcodes.
  - **Deezer Instant Search**: Zero-wait, key-less search (<80ms) for commercial and digital releases with exact tracklists, durations, UPC barcodes, and ISRCs.
  - **MusicBrainz**: Available as an encyclopedic cross-reference source.
- **Local SQLite Database**: Zero-dependency persistence powered by `bun:sqlite` with WAL mode enabled.
- **Maximum User Control**:
  - Create and manage hierarchical containers (`Folder`, `Label`, `Artist`, `Album`, `Playlist`, `Genre`, `Section`, `Era`, or custom types).
  - Add manual tracks or import complete tracklists directly from MusicBrainz.
  - Full metadata inspection and editing drawer for all track fields (Title, Artist, Album, Year, Format, Cat#, Barcode, MBID, ISRC, Length, BPM, Musical Key).
  - Batch operations: select multiple tracks to delete or move them to another container.
  - Real-time in-view filtering and multi-column sorting (ascending/descending).
  - Column visibility preferences (persisted locally).
  - Command palette (`⌘K` or `Ctrl+K`) for instant container navigation.
  - Backup & restore: export or import your entire library as JSON.

## Quick Start

### 1. Install Dependencies
```bash
bun install
```

### 2. Build Frontend
```bash
bun run build
```

### 3. Start the Server
```bash
bun start
```
Open **[http://localhost:3001](http://localhost:3001)** in your browser.

### Development Mode (with Hot Reloading)
In terminal 1 (Bun backend):
```bash
bun run dev:server
```
In terminal 2 (Vite client with HMR on port 5173):
```bash
bun run dev:client
```

## Branches and releases

Two branches: `dev` (beta) and `main` (release).

| Branch | Checkout                                  | Published at                               |
|--------|-------------------------------------------|--------------------------------------------|
| `dev`  | `/home/err/fmsort-dev` (work here)        | locally (API :3201, Vite :5173)            |
| `dev`  | `/home/err/fmsort-staging` (detached)     | beta, https://staging.ymfm.pw (:3101)      |
| `main` | `/home/err/fmsort`                        | release, https://ymfm.pw (:3001/:3002)     |

1. Work and commit on `dev` in `/home/err/fmsort-dev`. Its `.env` (not committed) puts the API on
   :3201 and the Vite proxy follows it, so `bun run dev:server` + `bun run dev:client` never touch live.
   It has its own copy of the library/accounts DB (`data/fmsort.db`); the catalogue and media are
   symlinks to live, so healing, enrichment and the media curator are off there.
2. `scripts/release.sh beta` moves the beta checkout to `dev`, runs the tests, builds into `dist.next`,
   backs up and swaps `dist`, restarts the beta service if server code changed, and pushes `dev`.
3. `scripts/release.sh live` fast-forwards `main` to `dev` (release only gets commits from dev), runs the
   same checks and swap, tags it `live-<timestamp>` and pushes `main` and the tag.

The beta shares the live database, so what people do there is real. Old builds are kept in
`/home/err/fmsort-scratch/backups/dist-<beta|live>-<timestamp>` (10 each). GitHub Actions only builds
and tests; it does not deploy.

## License

Public domain, under [the Unlicense](LICENSE).
