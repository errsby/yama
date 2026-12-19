# CLAUDE.md - AI Agent Reference for FMSort

Refer to [AGENT_HANDOFF.md](file:///Users/err/Documents/fmsort/AGENT_HANDOFF.md) for the exhaustive architecture guide, domain model definitions, and recent implementation history.

## Quick Summary

- **App**: FMSort — High-density, dark-themed music library organizer, crate workspace, and Deezer-powered player.
- **Stack**: React 19 + TypeScript 5.7 + Vite 6 + Tailwind/custom CSS (Studio Dark Glass) + Bun + SQLite.
- **Dual Storage**: Changes to schemas must be reflected in both Bun SQLite (`server/db.ts` + `server/migrations/`) AND IndexedDB (`src/storage/clientStorage.ts` + `src/storage/defaultSeed.ts`).

## Critical Rules

1. **Category Scope**: The `category` feature sections folders/crates in navigation. It must ONLY appear in the Library Drawer and selector components (`FolderPickerDropdown.tsx`, `HybridSearchModal.tsx` destination picker, Workspace Crate Picker). Never add category columns or headers to the main track table.
2. **System Items (no System folder)**: There is no 'System' folder anymore. System items (currently Recently Played, `SYSTEM_RECENTLY_PLAYED_ID`) are listed in `SYSTEM_ITEM_IDS` (`src/types.ts`) and rendered in a fixed strip at the top of the Library Drawer, above pinned folders, uncategorized folders, and categories (Discord-style). They cannot be dragged, pinned, categorized, renamed, or deleted. Use `isSystemNode(id)` for guards and `getSystemItems(tree)` to find them (accounts have per-user ids, `rp_<user>`). Recently Played only exists once a Deezer ARL is linked: the server creates it on link (`ensureRecentlyPlayedNode`) and the client hides it from the tree while unlinked. Accounts keep their ARL server-side (user setting `deezer_session`, `/api/deezer/session`); signed out, the browser keeps it in localStorage.
3. **Categories are user-created only**: no built-in defaults. Folders without a category render bare above the category sections. Categories can be renamed (double-click header / pencil) and deleted (trash; folders are kept and become uncategorized). Only root folders are sectioned; categorizing a nested folder lifts it to the root.
4. **Recently Played is an append-only log**: `server/recentlyPlayed.ts` merges each Deezer history window into the stored log. Never delete/replace rows on sync; replays are separate rows. `tracks.played_at` (migration 005): NULL = legacy pre-005 row, 0 = no Deezer timestamp, >0 = unix seconds.
5. **Shared UI**: new pages and former modals are **Index subpages** (`src/components/IndexPages.tsx`): wrap a window where the app mounts it in `<AsIndexSubpage id title parent onClose>` (`src/components/IndexSubpage.tsx`), with `parent` set to its natural page (Backup → Settings, Sign in → Account) or left out (Back goes to the Index home). Opening one opens the Index drawer on it; the target goes in the title (`Edit “Name”`). Share is `openShareModal()` → Index › Share. Subpages stack (a confirm from Edit folder returns to it). `confirmDialog`/`promptDialog`/`alertDialog`/`choiceDialog` (`AppDialog`) are Index subpages too, with the same promise API: use them for every question (never `window.prompt/confirm/alert`); the curator panel keeps them as centred dialogs. Kept as overlays: the Ctrl+K palette, the (A) music search slider, context menus, small anchored popovers (rate mode, crate info, notes, menus), side drawers (track inspector, review drawer), the Media story comparison window, the first-visit splash and the sign-in gate when an account is required. Crate thumbnails come from `src/services/crateArt.ts` URLs stored in `cover_url`.
6. **Ratings**: only albums, artists and tracks (`isReviewableNode`). "Standouts" is the name in UI/code; the stored field stays `is_pick`.
7. **Build & Verify**: Always test changes with `npm run build` (`vite build`).
8. **TypeScript Strictness**: `verbatimModuleSyntax: true` and `noUncheckedIndexedAccess: true` are enabled. Always use explicit type imports and verify array access before dereferencing.
9. **Accounts & roles**: every account has one role: `administrator`, `curator`, `elevated` (basic, low trust) or `user` (no service role), defined in `src/services/roles.ts`. Per-role permissions are undecided; don't invent any. Role checks live only in `server/authContext.ts` (`canManageAccounts`, `hasCuratorPrivilege`). With `AUTH_REQUIRED` off, anonymous visitors are the Local Library user with the administrator role, so sensitive gates must also require `user.authenticated`. Accounts are server-only (no IndexedDB mirror).
10. **Only accounts save to the server**: signed out, the library lives in IndexedDB and every server write is refused (`needsAccount` in `server/authContext.ts`; new write routes are covered by default). In `src/api.ts`, library calls go through `isLibraryOnServer()`/`fetchLibraryJson`/`libraryRequest`; when a signed-in save fails it must throw, never fall back to the browser. The curator panel (:3002) requires sign-in (`CURATOR_AUTH_REQUIRED=true`).

11. **Smart healing, never online rendering**: pages render from local data only. Missing content goes through smart healing (`server/heal/`, client `src/services/smartHeal.ts`: `reportGap`/`useHealed`); never fetch online to render a page. New kinds are one file in `server/heal/kinds/`; catalogue writes go through `server/catalogWrite.ts` and are logged in `heal_log`.

## Branches & Releases

Two branches: `dev` (beta) and `main` (release). Develop on `dev` in `/home/err/fmsort-dev` (API :3201, own DB copy); never edit `/home/err/fmsort` (live, `main`) or `/home/err/fmsort-staging` (beta checkout, detached at `dev`) directly. `scripts/release.sh beta` publishes `dev` to staging.ymfm.pw; `scripts/release.sh live` fast-forwards `main` to `dev` and ships ymfm.pw. Both test, build into `dist.next`, back up and swap `dist`, restart only on server changes, and push to GitHub (`origin`, public `yama`, Unlicense). A green push to `dev` releases beta automatically: CI's `deploy-beta` job runs `scripts/deploy-beta.sh` on the server over a pinned deploy key (README › Deploys from CI); live stays manual.

## Common Commands

```bash
npm run build         # Build production frontend (Vite)
bun run dev:server    # Backend server with hot reload
bun run dev:client    # Vite frontend dev server
bun run migrate       # Run database migrations
bun run accounts      # List accounts, set a role, set a password
bun run heal          # Smart healing: status, queue, log, revert <id>, on/off, dry-run, catalog-writes
```
