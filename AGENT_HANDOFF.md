# FMSort - Agent & LLM Developer Handoff Guide

> **Welcome to FMSort!** This document contains everything an incoming AI agent or software engineer needs to know to take over work on this repository without missing a beat.

---

## 1. Project Overview & Philosophy

**FMSort** is a high-density, professional music library organizer, crate manager, and metadata inspector. It combines local SQLite database persistence, Discogs & MusicBrainz metadata scraping, Deezer audio streaming/decryption, and an offline-first IndexedDB client fallback.

- **Design Philosophy**: *"Studio Dark Glass"* — high information density, sleek obsidian surfaces, subtle borders, custom scrollbars, keyboard-driven shortcuts, and DJ/crate organization workflows.
- **Key Tenet**: Clean separation between **library navigation** (drawers, folders, crates, categories) and the **track workspace** (track table, columns, metadata inspection).

---

## 2. Tech Stack & Architecture

| Layer | Technologies | Notes |
| :--- | :--- | :--- |
| **Runtime & Backend** | [Bun](https://bun.sh/) (>= 1.1) | Fast TypeScript execution, native `bun:sqlite` WAL mode. |
| **Frontend Framework**| React 19, TypeScript 5.7, Vite 6 | Fast HMR, production build via `npm run build`. |
| **Icons & UI** | `lucide-react`, `boring-avatars`, Tailwind / Custom CSS | Custom studio dark glass UI classes in `src/index.css`. |
| **Storage (Primary)** | Local SQLite (`data/fmsort.db` or `fmsort.db`) | Sequential migrations in `server/migrations/`. |
| **Storage (Fallback)**| IndexedDB via `src/storage/clientStorage.ts` | Complete client-side parity when running without the Bun server. |
| **Audio & Streaming** | Deezer API + Blowfish CBC chunk decryption | Server-side stream proxy (`/api/stream/:id`) + web audio queue. |

---

## 3. Directory Layout & Key Files

```
fmsort/
├── server/
│   ├── index.ts                   # Bun HTTP server, REST endpoints, Deezer stream proxy
│   ├── db.ts                      # Bun SQLite connection, prepared statements, CRUD queries
│   ├── deezer.ts                  # Deezer API client & Blowfish CBC audio chunk decryption
│   ├── albumSync.ts               # Background album synchronization
│   └── migrations/
│       ├── runner.ts              # Migration registry and runner
│       ├── 001_initial_schema.ts
│       ├── 002_accounts_and_auth.ts
│       ├── 003_cloud_sync_metadata.ts
│       ├── 004_node_categories_and_system.ts # category column
│       └── 005_system_items_and_play_log.ts  # drop System folder, tracks.played_at
├── src/
│   ├── App.tsx                    # Main coordinator component (~5,000 lines)
│   ├── types.ts                   # Domain models (LibraryNode, Track, Category, System constants)
│   ├── api.ts                     # REST API client with automatic client-storage fallback
│   ├── index.css                  # Studio dark glass CSS, category styles, layout tokens
│   ├── services/
│   │   ├── crateArt.ts            # Crate thumbnail URL generator + SVG renderer (shared with server)
│   │   ├── recentSearches.ts      # Command palette recents, per Library/Discover tab
│   │   └── playerService.ts       # Audio queue, playback state, Deezer audio streamer
│   ├── storage/
│   │   ├── clientStorage.ts       # IndexedDB fallback engine (mirrors server/db.ts)
│   │   └── defaultSeed.ts         # Initial library seed data with categories and system node
│   └── components/
│       ├── PageShell.tsx          # Standard page + page modal building blocks
│       ├── AppDialog.tsx          # promptDialog / confirmDialog / alertDialog
│       ├── CrateInfoPopover.tsx   # Drawer info popup (details, edit, pin)
│       ├── CrateArtPicker.tsx     # Thumbnail shuffle/undo in crate modals
│       ├── ContextMenu.tsx        # Node & track context menu (includes Category submenus)
│       ├── CoverArt.tsx           # Procedural album art & metallic System folder icon
│       ├── FolderPickerDropdown.tsx # Move/destination dropdown with category sectioning
│       ├── FloatingMediaDrawer.tsx# Bottom audio player, waveform, Deezer streaming
│       ├── HybridSearchModal.tsx  # MusicBrainz + Discogs + Deezer unified search
│       ├── NewContainerModal.tsx  # Crate/Folder creation with category picker & chips
│       ├── NodeEditModal.tsx      # Crate/Folder editing with category picker & System lock
│       ├── MoveTracksModal.tsx    # Modal to batch move tracks across crates
│       ├── TrackEditDrawer.tsx    # Right-side inspector drawer for full track metadata
│       ├── CommandPaletteModal.tsx# ⌘K quick switcher for containers and actions
│       └── SettingsPanel.tsx      # Settings page of the Index drawer (accounts, interface, library, keys)
```

---

## Accounts & service roles

- **Roles** ([`src/services/roles.ts`](src/services/roles.ts)): `administrator`, `curator`, `elevated`, and `user` for no service role. One role per account. The only gates are account management (Administrator) and the curator panel when `CURATOR_AUTH_REQUIRED=true` (Curator, Administrator). What else each role may do is undecided.
- **Server**: [`server/accounts.ts`](server/accounts.ts) holds the logic (no HTTP), [`server/accountRoutes.ts`](server/accountRoutes.ts) the `/api/auth/{sessions,password,email}` and `/api/admin/*` routes, `server/authRoutes.ts` registration, sign-in and sign-out. There are no one-time password codes: an administrator sets a password (`POST /api/admin/accounts/:id/password`, or `bun run accounts password <email>`) and passes it on. Throw `AccountError` for anything the person should read.
- **Schema** (migration 012): `users.status/last_login_at/password_changed_at`, session device details, `account_codes` (unused since one-time codes were removed; kept so the migration history stays intact), `account_events` (activity log). Mirrored in the Postgres schema and export; not in IndexedDB, which has no accounts.
- **First administrator**: `bun run accounts role <email> administrator`. The last active administrator cannot be demoted or suspended.
- **Curator database console**: its SQL box refuses account tables, and exports over HTTP leave out password hashes (`bun run export:db` keeps them).
- **UI**: `AuthModal` when signed out, `AccountModal` (on `PageModal`) when signed in; People and Activity show for administrators only.

## 4. Domain Model Reference

### `LibraryNode` (Crate / Folder)
Located in [`src/types.ts`](file:///Users/err/Documents/fmsort/src/types.ts):
```typescript
export interface LibraryNode {
  id: string;
  parent_id: string | null;
  type: string;             // 'Folder' | 'Label' | 'Artist' | 'Album' | 'Playlist' | 'Genre' | 'Section' | 'Era'
  name: string;
  sort_order: number;
  cover_url?: string;
  category?: string;        // Optional category grouping (e.g., 'Genres', 'Playlists', 'Collections')
  children: LibraryNode[];
  tracks: Track[];
}
```

### `Track`
```typescript
export interface Track {
  id: number;
  node_id: string;
  t: string;                // title
  a: string;                // artist
  al: string;               // album
  y: number;                // year
  f: string;                // format
  c: string;                // catalog number
  bc: string;               // barcode
  mb: string;               // MusicBrainz ID (MBID)
  isrc: string;             // ISRC code
  len: number;              // duration in seconds
  bpm: number;              // BPM
  key: string;              // musical key (e.g., '8A', 'C minor')
  sort_order: number;
  cover_url?: string;
}
```

---

## 5. Recent Work & Active Features

### 5.1. Categories Feature
- **Purpose**: Allows users to partition, section, and organize folders and crates across their library navigation.
- **Strict Scope Boundary**:
  > **IMPORTANT**: Categories must **ONLY** be visible in the Library Drawer and selector components (`FolderPickerDropdown`, `HybridSearchModal` destination picker, and Workspace Crate Picker).
  > **DO NOT** add category columns or headers to the main track table view or workspace tables.
- **Capabilities Implemented**:
  1. **Category Grouping**: The Library Drawer is always sectioned by category (the old toggle was removed); uncategorized folders render bare above the sections.
  2. **Collapsible Sections**: Accordion sections per category with folder count pills and expand/collapse state.
  3. **Drag & Drop**: Dragging folders directly onto category headers assigns them to that category instantly.
  4. **Context Menu**: Right-clicking single or multi-selected folders exposes a "Category" submenu with existing categories and custom category creation.
  5. **Modals**: [`NewContainerModal`](file:///Users/err/Documents/fmsort/src/components/NewContainerModal.tsx) and [`NodeEditModal`](file:///Users/err/Documents/fmsort/src/components/NodeEditModal.tsx) feature category inputs with quick-pick chips (native datalists were removed).
  6. **Selectors**: [`FolderPickerDropdown`](file:///Users/err/Documents/fmsort/src/components/FolderPickerDropdown.tsx) and `HybridSearchModal` group eligible destination crates by category.

### 5.2. System Items Strip (replaces the old 'System' folder)
- The old pinned `system` root folder was removed (migration `005_system_items_and_play_log` deletes it, reparenting any children to root; `clientEnsureSystemItems()` does the same in IndexedDB).
- Accounts get their own copy with a per-user id (`rp_<user>`), so find system items with `getSystemItems(tree)`, never by the fixed id.
- System items are declared in `SYSTEM_ITEM_IDS` in [`src/types.ts`](src/types.ts) and rendered in a fixed strip at the very top of the Library Drawer and Workspace Crate Picker — above user-pinned folders, uncategorized folders, and categories (think Discord's top-of-sidebar links). Currently: Recently Played.
- The strip is set apart from user crates by spacing only; there is no divider line.
- Only top-level crates can be pinned; items inside a crate show no Pin button and saved pins on them are ignored (`pinnedCrateIds` in `App.tsx`).
- `isSystemNode(id)` is the guard for "cannot drag / pin / categorize / delete / move into".
- The server ensures system item nodes exist on boot and on `GET /api/tree` (`ensureSystemItems()` in `server/index.ts`).

### 5.3. Recently Played (append-only play log)
- `POST /api/deezer/sync-recently-played` fetches Deezer's current history window and merges it via `planRecentlyPlayedMerge()` ([`server/recentlyPlayed.ts`](server/recentlyPlayed.ts)). New plays are prepended (lower `sort_order` = newer); existing rows are never deleted or replaced; replays of the same track are separate rows.
- `tracks.played_at`: NULL = legacy row from the old delete-and-replace sync, 0 = Deezer gave no timestamp (alignment by sequence is used), >0 = unix seconds (merge by timestamp).
- Deezer only exposes a recent window of history, so FMSort's log grows from the first sync onward; enable periodic sync in Settings to avoid gaps.

### 5.4. Crate thumbnails (crate art URLs)
- [`src/services/crateArt.ts`](src/services/crateArt.ts) owns generated thumbnails. `newCrateArtUrl(name)` returns `/api/crate-art/v1/<8 hex>.svg`, which is stored in the folder's `cover_url`, so the art survives renames. The image is a pure function of the id. The id is a hash of the user's info string (`getUserThumbnailSalt()`: browser/device details + random salt, kept in localStorage) plus the crate's, so art is unique per user but the slug reveals nothing.
- The server serves these URLs (immutable cache) and `CoverArt` puts the full address in `<img src>`; it falls back to drawing the same SVG locally when the address can't be loaded (offline, static hosting). If the drawing ever changes, add a `v2` path and keep `v1` rendering as is.
- Folders with an empty `cover_url` get their current art persisted after the tree loads. Existing non-empty values are left alone.

### 5.5. Pages, modals and dialogs
- Build new full pages on `PageShell`, and multi-section modals on `PageModal` / `PageSection` / `PageRow` / `PageSwitch` ([`src/components/PageShell.tsx`](src/components/PageShell.tsx)). `.page-enter` is the shared transition.
- Never use `window.prompt/confirm/alert`: use [`AppDialog`](src/components/AppDialog.tsx).

### 5.6. Rate Mode
- Only albums, artists and tracks can be rated or reviewed. Guard with `isReviewableNode(node)`; folders and playlists can't be rated or reviewed themselves. The Rate Mode bar (All / Unrated / Rated / Standouts filters and stats) still shows on every page except system items.
- "Picks" are called **Standouts** in UI and code. The stored field is still `is_pick` (SQLite, IndexedDB, exports) so existing data and backups keep working.

### 5.7. Workspace dock
- The dock floats, or becomes a bar above the list when dragged to the top (`fmsort_ws_dock_mode`). As a bar it always sits above the Rate Mode bar.
- The selection action bar (`SELECTION_ACTIONS_Z`) must stay above the Library Drawer.

### 5.8. Drawer layout
- All floating drawer positions come from the pure functions in [`src/services/drawerLayout.ts`](src/services/drawerLayout.ts), fed with measured sizes (`src/hooks/useElementSize.ts`) and the area the sidebars leave free (`drawerArea` in `App.tsx`). Don't position drawers with guessed sizes or extra `window.innerWidth` math.
- Saved positions, widths and dock sides are fitted when drawn, never rewritten to fit. The library window's height follows its list unless the user resized it.
- The page keeps at least `MIN_PAGE_WIDTH`: a docked library steps aside while music search is open on smaller windows, and below `NARROW_WIDTH` nothing docks.
- Popups opened from the floating library render in `<body>`; add new ones to the `isClickInPopup` list or clicking them closes the library.

---

## 6. Critical Rules & Development Conventions

### Rule 1: Dual-Storage Parity (Always Keep in Sync)
FMSort operates both with a Bun SQLite backend and completely standalone in the browser via IndexedDB.
Whenever you add or modify a column/property on nodes or tracks:
1. Update [`src/types.ts`](file:///Users/err/Documents/fmsort/src/types.ts).
2. Create/update a migration in [`server/migrations/`](file:///Users/err/Documents/fmsort/server/migrations/) and update [`server/db.ts`](file:///Users/err/Documents/fmsort/server/db.ts).
3. Update [`src/storage/clientStorage.ts`](file:///Users/err/Documents/fmsort/src/storage/clientStorage.ts) and [`src/storage/defaultSeed.ts`](file:///Users/err/Documents/fmsort/src/storage/defaultSeed.ts).

### Rule 2: Strict TypeScript Settings
The project uses strict TypeScript compiler flags (`tsconfig.json`):
- `verbatimModuleSyntax: true`: Always use `import type { ... }` for types.
- `noUncheckedIndexedAccess: true`: Array indexing (`arr[0]`) yields `T | undefined`. Always guard with optional chaining or falsy checks before accessing properties.

### Rule 3: Verification with Vite Build
- **Preferred Build Command**: `npm run build` (`vite build`).
- *Note on Sandboxed Environments*: In certain macOS sandbox or agent CLI runners, direct execution of the `bun` binary can encounter filesystem sandbox restrictions (`CouldntReadCurrentDirectory`). `npm run build` runs smoothly via Node/Vite and guarantees compilation integrity.

---

## 7. Immediate Next Steps / Pending Work

1. **More System Items**: add new ids to `SYSTEM_ITEM_IDS` and ensure their nodes in `ensureSystemItems()` (server) and `clientEnsureSystemItems()` (client).
2. **Category Customization**:
   - Optional future enhancements: color badges for categories, custom category ordering, or category filtering in the command palette.

---

## 8. Common Commands Cheat Sheet

| Task | Command |
| :--- | :--- |
| **Verify / Build Client** | `npm run build` |
| **Run Dev Backend** | `bun run dev:server` |
| **Run Dev Frontend** | `bun run dev:client` |
| **Run Migrations** | `bun run migrate` |
| **Start Production Server** | `bun start` |

## Signed-out libraries stay local (2026-12-11)

- Signed out: library, settings and profile live in the browser only. Signed in: everything is saved to SQLite under the account. Recently Played sync needs an account.
- The old server-side Local Library (`usr_local_admin`) was moved into the owner's account. Its database row remains, holding 38 duplicate plays that were not merged.
- Catalog seeding and the curator panel read every account's library (`getLibraryOwnerIds`).
- `server/curatorSignIn.ts` is the panel's stand-alone sign-in page.
- `showToast` in `App.tsx` does nothing, so errors people must see use `alertDialog` or the sign-in window's `notice`.

## UX test pass (2026-12-11)

- Keyboard: back navigation (Backspace / Alt+Left / `[`) lives only in the selection-aware handler; Backspace with a selection deletes (with confirm). `Ctrl+\` toggles the workspace picker from the first handler. Letter shortcuts are ignored while any window is open (`isModalWindowOpen()` in `App.tsx`: `.dlg.on, .page-modal, .app-dialog, .media-cluster-modal`). Escape with a window open closes windows only and keeps the selection.
- Selection: one click on a track selects it; opening a crate (`selectNode`) clears the selection instead of selecting the crate you are on.
- Back: at top level / Discover pages, Back steps through browser history (`navDepthRef`, `depth` in history state); browser Back reopens Discover pages from `discoverPagesRef`.
- Dropping a crate onto a crate in the main table moves it inside; reordering siblings by drop happens only in the Library Drawer.
- "Filter this page" clears when you open another page. Shortcut labels use `mod()` / `MOD` from `src/keyLabels.ts` (⌘ on Apple, Ctrl+ elsewhere).
- `N` on Recently Played makes a top-level folder; the hidden mini player is `inert`.

## Catalog search service (:3003)

- `server/catalogSearchServer.ts` + `server/catalogSearchPage.html`, systemd user unit `fmsort-catalog.service`. Reads the compact catalog read-only (`CATALOG_COMPACT_PATH`, now `/home/err/fmsort-scratch/compact.db`). GET only: `/`, `/api/search?q=&limit=`, `/api/artist/:idOrName`, `/api/artist-profile/:name`, `/api/album/:id`, `/api/stats`; `/api/media/cover/:mbid` redirects to the Cover Art Archive. No sign-in.
- Catalog ids are MBID-first (`mb:<uuid>`): Deezer ids are not unique in the catalog (old name-matched rows such as "Paint It Black" carry the Rolling Stones' id 11). A numeric Deezer id lookup prefers the MusicBrainz-verified row.

## Catalog switch to the compact layout (2026-12-11)

`data/catalog.db` moves from the wide layout (`catalog_artists/albums/tracks`, text ids, triggers, 32.6 GB) to the
compact layout in `server/catalogCompactSchema.ts` (~7.3 GB). Rows the live catalog had and the compact build lacked
were carried over (`/home/err/fmsort-scratch/swap/carry.ts`, matched first, inserted only when unmatched).

- **Reads**: `server/catalogStore.ts` (search, Discover artist, album, artist profile). `setPublicIdStyle('deezer')`
  is the app default (numeric Deezer ids open full Deezer releases); the :3003 search service uses `'mbid'`.
- **Writes**: `server/catalogWrite.ts` only. No triggers: every write moves its FTS entry itself (`withFts`). Rule: on
  rows with an MBID other sources only fill blanks; rows without one take the newest non-blank value. Always find
  before insert. Recording MBIDs have no index (would cost ~1 GB); recordings are found by artist + title first.
- **Harvester**: `catalogReconcile.ts` takes a numeric artist id; `artists.enriched` (1 matched, 2 unmatched) replaces
  `catalog_enrichment`. Queue: MB artists with a wiki/Deezer link and `enriched IS NULL`, in row-id (popularity) order.
- **Old shapes**: read-only views `catalog_artists/albums/tracks` (created at startup) keep the exporters and old SQL
  working. Never write to them.
- **MusicBrainz dump import** is disabled (`MB_DUMP_IMPORT_UNAVAILABLE`); new dumps mean a rebuild with
  `/home/err/fmsort-scratch/build/build.ts`.
- `initCatalogDb` refuses to open an old wide catalog file.
- Shared Deezer ids: 672 name-keyed artists carrying a differently named MB artist's Deezer id were cleared.
- **Deezer ids everywhere (player)**: the player plays a track directly when its `mb` is `deezer-<id>`; anything
  else goes through `/api/deezer/resolve`. Catalog readers therefore return, on every track, `mbid: 'deezer-<id>'`
  (or the MusicBrainz id when no Deezer track is known), `deezerId`, and on search tracks `albumId`; albums and
  artists carry `deezerId` and Deezer-first ids. `album_tracks.deezer_id` keeps a release's own Deezer track where it
  differs from its recording's (another edition or upload): `COALESCE(p.deezer_id, r.deezer_id)` is what a release
  plays. A recording's Deezer id is never overwritten (fill-blank only); a differing one goes on the release entry
  (`setReleaseDeezerId`). The harvester does the same.
- **Swapped live 2026-12-12 01:25 UTC.** Old catalog kept at `data/catalog.wide-backup.db` (32.6 GB) until the user
  confirms; previous client in `/home/err/fmsort-scratch/backups/dist-before-catalog`, previous :3003 unit in
  `backups/fmsort-catalog.service.before`. :3003 now reads `data/catalog.db` (read-only). Harvester position moved to
  the `catalog_enricher_cursor_compact` setting (the old rowid position is ignored).

## Index drawer (Dec 2026)

- `src/components/IndexPages.tsx`: the **Index**, the home for miscellaneous tools and things to explore. `INDEX_ENTRIES` lists its entries (Standouts, Top Rated, Friends (coming soon), Credits); add new tools there.
- It is a drawer with its own page system, not a page in <main>: the library window shows either the tree or the Index (`libPanelView` in `App.tsx`). `indexPage`/`goIndexPage` pick the page; `IndexDrawerPages` keys each page so it slides in (forward from the right, back from the left). The header shows a back arrow on sub-pages.
- Opened by the button next to the library button in the workspace dock. The dock's library button shows the `Library` icon (same as the breadcrumb), not `../`. Closing the window resets the view to the library.
- There is no Yama logo button any more. Credits live in `src/components/Credits.tsx` and show as the Index › Credits page.

## Workspace dock default and Rate Mode bar (Dec 2026)

- The workspace dock's default home is the bar above the list (`wsDockMode` 'bar', stored under `fmsort_ws_dock_mode_v2`; the old `fmsort_ws_dock_mode` key is dropped). Clicking the dock 5 times snaps it back to the bar. Pages without a bar slot still show the floating dock.
- Rate Mode bar (`.rate-studio-bar`): underline tabs with counts (All / Unrated / Rated / Standouts), a rated-progress meter with the average, and for albums/artists their own rating plus a review icon button. "Copy Review as Markdown" moved to the hero ⋯ menu.
- Bar mode: on pages with a hero header (`hasHeroBanner` in `App.tsx`: Album, Artist, Playlist, Folder, Profile) the bar slot is the last child of `.active-hero-banner`, so the dock blends into the header artwork. Other pages keep the slot below the header.
- Floating mode: `.ws-dock-ambient` inside the dock wrapper is a blurred copy of the on-screen item's artwork (`heroBackdrop`, else `cover_url`), or its crate palette gradient when there is no art.
- Experiment (no toggle): an app-wide version of that backdrop. `ambientStyle` in `App.tsx` picks the art (shared with the floating dock); `.app-ambient` is a fixed layer behind everything, and `.has-app-ambient` on `.app-shell` turns the shell, main area and hero transparent and the table header, toolbar, footer and docked sidebar into tinted glass. To undo, remove the CSS block marked "Experiment: app-wide blurred backdrop" and the `.app-ambient` element.

## Public hosting: Cloudflare Tunnel (Dec 2026)

- Public at https://ymfm.pw (and www) → :3001, and https://manage.ymfm.pw → curator panel :3002 (sign-in required). Tunnel `yama`, config `~/.cloudflared/config.yml`, user unit `yama-tunnel.service`.
- All three servers bind to 127.0.0.1 (`HOST` in `.env`; `Environment=HOST=127.0.0.1` in `fmsort-catalog.service`), so the VPS IP no longer answers on 3001–3003.
- Curator panel on its own hostname: `getApiBase()` in `src/curator/CuratorApp.tsx` uses same-origin off localhost, and "Open Yama" maps `manage.<domain>` → `<domain>`. Its login cookie is host-only, so the panel has its own sign-in, separate from ymfm.pw.

## Workspace tabs (Dec 2026)

- The workspace dock is a browser-style tab strip. Pure helpers and the `Workspace` type live in `src/services/workspaceTabs.ts` (tested in `tests/workspaceTabs.test.ts`); the right-click menu is `src/components/WorkspaceTabMenu.tsx`.
- A tab holds a page id in `Workspace.nodeId`: a library node, a Discover page (`discover:...`), your own profile (`LOCAL_PROFILE_NODE_ID`), someone's profile (`page:profile:<username>`) or Media (`page:media`). Profiles and Discover pages carry `label`/`cover` so their tab has a name before the page loads.
- In `App.tsx`: `currentPageId` is the page on screen; an effect writes it into the active tab once `tabsReadyRef` is set (after the first library load). `showTabPage`/`activateTab` put a tab's page on screen; `openPageInNewTab` (dedupes), `openPageInCurrentTab`, `closeTabs` (keeps them in `closedTabs`, `fmsort_closed_workspaces`), `reopenClosedTab`, `duplicateTab`, `toggleTabPinned`, `moveTabBy`. `loadTree` leaves non-library tabs alone. Discover tabs are refetched after a reload (`restoreDiscoverTab`).
- Shortcuts: browsers keep ⌘T/⌘W/Ctrl+Tab, so every tab shortcut also has an Alt (⌥) form (`isTabShortcut`): Alt+T new tab (the picker), Alt+W close, Alt+⇧T reopen, Alt+1–8 / Alt+9 last, Alt+⇧]/[ cycle. ⌘↵, ⌘-click and middle-click open a background tab; ⌘⇧↵ opens and switches (library drawer, selected crate, breadcrumbs, search palette, people lists via `OPEN_PROFILE_TAB_EVENT`).
- Tabs: drag to reorder, pin (icon only, stay first, no close button), middle-click to close, double-click the empty strip for a new tab, Shift+←/→ on a focused tab moves it, the ContextMenu key or Shift+F10 opens its menu.
- New-tab picker (the + button): Open tabs, Pages (Media, your profile, Find people), Recently closed, then the library tree. ↑↓ move, ↵ new tab, ⌘↵ background (the picker stays open), ⇧↵ this tab, →/← fold folders.

## Index window and library window (separate drawers)
- The **Index** is its own window (`.index-window` in `App.tsx`, `indexMode`: `collapsed` | `peek` | `open`), always pinned off the workspace dock. Collapsed it folds into the dock's Index button; hovering the button peeks it until the pointer leaves; a click opens it until it is used up (navigation, Escape, a click elsewhere, or the button/header again). Its height is its own content's, capped at the room on its side. No pinned glow.
- The **library window** (`treeDropdownOpen`, the old drag/dock/resize/pin machinery, amber pinned glow) exists only while the library is detached (`fmsort_lib_detached`). Attached, the library is a page of the Index (`libPanelView === 'library'`, `renderLibraryTreePanel(false, 'index')`). Use `showLibrary('open' | 'toggle')` to show it either way.
- The header has no News, Account or Settings buttons: Index › News (a link to the News page), Index › Account (`AccountPanel` in `AccountModal.tsx`; signed out it offers sign-in), Index › Settings (⌘/Ctrl+,). Use `openIndexPage(page)` / `openSettings(section)`.

## Levels & Trust (design goals)

- **Two systems, kept apart.** Level/XP is a public reward that follows the owner's `activity` privacy setting. Trust (0–3) is a safety signal that only its owner sees. Neither is related to service roles (`server/authContext.ts`).
- **Pure tables in `src/services/levels.ts`.** This file holds the points table `XP_RULES` with per-day and total caps, the curve (60 XP for the first level, then +30 per level, up to Lv 99), band names, the baseline caps and the trust policy. The server counts with these tables and the Level card displays them.
- **`server/levels.ts` computes XP.** It always rebuilds from sources: `activity_events` (each kind counts once per thing and is then capped per UTC day, plus active days) and friends (mutual follows). There are no milestones or badges; the user removed them. `user_levels` is only a cache, refreshed on read after 60 s. `level_baselines` is a frozen one-time head start, read from library counts for accounts created before `LEVELS_START` (2026-12-13); newer accounts start at 0. `rebuildAllLevels()` recomputes everyone. A new best level sends one `level_up` notification.
- **Trust** is computed from account age, level and `standingFor()`. Suspended accounts or upheld reports are restricted (trust 0). Three or more distinct open reporters in 30 days puts an account under review, which caps trust at 1.
- **Capabilities go through `server/trust.ts`.** Future gated features (comments, links, clubs) call `canUse(userId, capability)`. `ENFORCE_TRUST` is off, so it always returns true and nothing is gated yet. Turn enforcement on per capability, with the owner, when comments land.
- **Adding an XP source:** add an activity kind in `server/activity.ts`, add an `XP_RULES` entry and put it in `XP_SOURCE_ORDER`. No leaderboards.

## Catalog search: main artist names in the index (2026-12-13)

- `fts_albums` and `fts_recordings` index each album's credit line plus its main artist's name when they differ (`ALBUM_FTS_ARTIST`, `RECORDING_FTS_ARTIST` in `server/catalogCompactSchema.ts`), so "RXKNephew Block List" finds the album credited to "RXK NEPHEW". A recording also gets its credit's artist, or for an unlinked credit spelled like its release's credit, that release's artist.
- `server/catalogWrite.ts` keeps dependents in step: renaming an artist, or changing an album's credit or artist, re-indexes the albums and recordings whose text includes it (`ftsDependents`, `moveFts`). Every write to those text columns must go through catalogWrite (see `setAlbumArtist`); a raw UPDATE desyncs the index. `tests/catalogFtsArtist.test.ts` checks this with FTS5's integrity-check.
- To change the indexed text on a live catalog again: `bun run server/rebuildCatalogFts.ts build` (side by side, short transactions, triggers note concurrent writes), then stop fmsort.service, run `swap`, start it, check, and run `drop-old`. The first rebuild took 13 minutes for 43.6M rows, with under a second of downtime.

## Smart healing: a core system (2026-12-13)

Pages render from local data only (the app database and Yama's catalogue); nothing fetches online to render.
Missing content is fixed at the database level by **smart healing** (`server/heal/`, see its README):
a gap shown on any page (`reportGap` / `useHealed` in `src/services/smartHeal.ts`, and the Discover routes
server-side) or reported ("Report a problem" on artist, album and track pages) becomes one deduped job.
Jobs run one at a time within rate limits, resolve locally first and then on Deezer, validate, and write
blanks only, through `server/catalogWrite.ts`, with an append-only `heal_log` (revert by id). Kinds: art,
tracklist, releases, new-releases (charts and new releases on a schedule), links, namesakes (same-name
artists, ranked by popularity), release-type, details, duplicates (flag only). Library and account rows are
never edited. The old art healer (`server/artHeal.ts`, `src/services/artHeal.ts`) is a thin layer on it.

- Switches: `HEAL_DISABLED`, `HEAL_DRY_RUN`, `HEAL_CATALOG_WRITES` (env wins), or `bun run heal …`, or the
  curator panel's Smart healing section (view: anyone on the panel; change: administrators).
- Routes: `GET /api/heal?items=` (anyone, IP-limited), `POST /api/heal/report` (accounts), `GET /api/heal/reports`,
  `GET /api/heal/status|log` (administrators), `/api/control/heal*` (panel). `/api/art` remains as an alias.
- Reporters get `heal_queued` / `heal_fixed` / `heal_none` / `heal_noted` notifications.
- `getCatalogProviderMode()` is always `local` unless `CATALOG_ONLINE_MODES=true`; the browser has no
  Deezer fallbacks for pages (explicit actions like importing, ISRC lookup, artwork refresh, previews and
  share links still go online).
- Catalogue FTS terms split exactly like the tokenizer (`server/ftsTokenChars.ts`, generated by
  `scripts/genFtsTokenChars.ts`), so no query becomes a phrase query.

## Live: concerts and festivals (2026-12-25)

- Server `server/live/` (read its README), migration 022, routes `/api/live/*`, shared rules in `src/services/live.ts`.
- **A full page, not an Index page** (the user asked for this, over CLAUDE.md rule 5): `/live` and `/live/<event id>`,
  page ids `page:live` and `page:live:<id>` in workspace tabs, `livePage` state in App.tsx. In from the dock's ticket
  button, the tab picker, `>live` in the palette, artist pages, profiles, activity, notifications, shares.
  `src/components/live/`: its code loads on first use. Live's settings are in Settings > Privacy.
- Marks are friends-only by default (`shows` in PrivacySettings). Any new place that shows who is going must go
  through `attendanceFor` / `canSeeShow`.
