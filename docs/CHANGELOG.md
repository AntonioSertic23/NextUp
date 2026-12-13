# Changelog

All notable changes to this project are documented here.

---

## [2.12.0] — December 2026

### Added

- **Specials** — bonus episodes (Trakt season 0) are now imported for every show and listed at the bottom of the show page under *Specials*. They can be marked as watched and sync to Trakt like any episode
- **Count in stats** — each watched special has a toggle to include it in statistics (off by default). Specials never affect show progress, Next Up, Upcoming or Tonight

### Changed

- Shows imported before 2.12.0 fetch their specials once, the first time the show page is opened
- Database: `user_episodes.count_in_stats` and `shows.specials_synced` (run the v2.12.0 section of `db/migration.sql`)

---

## [2.11.0] — November 2026

### Added

- **Calendar** — new page with every episode from your collection by month (grid on desktop, agenda on phones)
- **Daylight theme** — light theme; with no saved choice the app follows the system light/dark setting
- **Offline support** — app shell and visited pages work offline, `offline.html` fallback, last watchlist shown instantly on start
- **Skeleton loaders** on Home, My Shows, Discover, Show and Statistics
- **Toasts** replace blocking `alert()` dialogs
- **Page transitions** via the View Transitions API (respects reduced motion)

### Changed

- **Optimistic marking** on the show page — buttons and season progress update immediately and roll back if saving fails
- **Theme variables** — hard-coded colours in `style.css` now use theme variables, so all themes apply consistently
- **Images** — shared `posterImg` helper: lazy loading, placeholder for missing posters, fallback when a URL fails

### Performance

- **Icons** resized (936 KB each → 1–40 KB), maskable icon and favicon added, logo served as WebP
- **Font** — 468 KB TTF → 98 KB WOFF2 subset with `font-display: swap` and preload
- **Cache headers** for images, font and app code; `nosniff` and `Referrer-Policy` headers

### Fixed

- Trakt titles, overviews and errors are HTML-escaped everywhere they are rendered (one shared `escapeHtml`)
- Show page no longer renders `https://null` or "null" text when Trakt omits fields

---

## [2.10.0] — August 2026

### Fixed

- **Last Watched order on Home** — After marking from the Episode Info modal, the watchlist re-sorts and re-renders so the show moves when sorted by last watched (no full network refetch)
- **Mark watched timestamp** — Upserts now set `watched_at` explicitly so re-marks bump `last_watched_at`
- **Daily episode sync schedule** — Split manual HTTP `syncNextEpisodes` from a Netlify **scheduled background** function (`syncNextEpisodes-background`, cron `0 6 * * *` in `netlify.toml`). A function with `schedule` cannot be URL-invoked; the old combined setup meant the cron often never registered while Profile sync still worked over HTTP

### Changed

- **Shared client utils** — `computeListShowProgress`, `hasEpisodeAired`, `compareShows` / `sortShowsCopy` (Home + My Shows)
- **Watchlist order toggle** — Re-sorts via `compareShows` instead of `reverse()` (correct after field updates)
- **Removed unused Netlify routes** — `getWatchlistData`, `getNextEpisodes`, `getEpisodeDetails` (client already uses Supabase / mark response)
- **Removed dead helpers** — `getListShowProgressForUser`, `updateListShows`, `updateShowLastWatchedAt`, `invalidateStatsOnly`

### Added

- **Unit tests** — `npm test` runs Node’s test runner over `test/core-utils.test.js` (progress, sort, aired, binge/tonight pickers, episode countable rules)
- **Tonight** — Home strip with 3 smart picks persisted in `tonight_picks`; dice shuffle regenerates; focus badge on matching watchlist cards
- **Binge** — Modal **+3** / **Season** and show-page **Next / +3 / +5** for marking multiple aired episodes
- **Air-time push** — `notifyAiredEpisodes-background` every 30 minutes sends Web Push when `episodes.first_aired` just passed (same countdown as My Shows → Upcoming); deduped via `episode_air_notifications`. Daily sync no longer sends push on Trakt count bumps.

---

## [2.9.1] — August 2026

### Fixed

- **Episode info mark button** — Disables and shows busy state while saving; dialog stays open until the next episode is ready, then closes and refreshes the card

### Performance

- **Faster show page** — Parallel Supabase queries, slimmer selects, lookup by slug or Trakt id (Discover no longer misses the DB cache)
- **Faster mark watched** — Returns refreshed list progress without waiting on Trakt; Trakt sync runs in the background
- **Lighter Discover / related / search** — Trakt `extended=images` instead of full payloads
- **Slimmer stats queries** — Only fields needed for calculations
- **Profile & My Shows** — Parallel profile fetches; collection grid paints before ratings load

---

## [2.9.0] — August 2026

### Added

- **PWA update banner** — Notifies users when a new version is deployed; **Refresh** applies the update without reinstalling the app

---

## [2.8.1] — May 2026

### Fixed

- **Last Watched sort** — Uses per-user `list_shows.last_watched_at` instead of global `shows.last_watched_at` (no cross-account bleed)
- **Home progress stale after marking** — Recomputes `watched_episodes` / `total_episodes` from `user_episodes` on every mark/unmark (all lists for that user)
- **Special / bonus episodes** — Progress counts exclude season 0 and specials (fixes Naruto-style 498/500 mismatches)
- **syncNextEpisodes** — Slug fallback for Trakt API; tolerates empty season payloads (Happy Tree Friends)

### Changed

- **Faster page loads** — Preload lists on app boot; parallel home toolbar + data fetch; lighter stats boot

---

## [2.8.0] — May 2026

### Added

- **Personal popcorn ratings** — 🍿 rating (1–5) beside the show title; inactive slots shown greyed on dark theme
- **My Shows rating filter** — Filter by popcorn count, top ratings (4–5), rated/unrated; sort by **My rating**
- **Popcorn badges** — Filled 🍿 on collection posters when rated
- **Statistics: Your take** — Rated shows, average score, tier breakdown, top-rated list
- **Multiple lists** — Create, rename, and delete lists on Profile; default **Collection** list on signup
- **List filter on Home** — Dropdown in the watchlist toolbar to view another list’s active shows (non-completed)
- **List filter on My Shows** — Selector next to sort controls for the full collection on any list
- **List picker on collection cards** — ⋮ menu to add/remove a show on other lists (with membership cache preload)
- **Multi-list statistics** — “Your lists” section at the bottom of Statistics with per-list insight cards
- **Statistics cache** — `user_stats_cache` table and client cache layer for faster repeat visits
- **Web Push (PWA)** — Episode notifications when the daily sync detects new episodes for shows on **any** of your lists
- **Push API** — `getVapidPublicKey`, `savePushSubscription`, `removePushSubscription`; Profile enable/disable controls
- **Show & profile notes** — `show_notes` and `user_notes` with UI on the show page and Profile
- **Follow users** — Follow by email on Profile; view followed users’ stats (`#user` route, `getPublicUserStats`)
- **Theme picker** — Midnight, Ocean, Ember, and Forest palettes on Profile (Daylight theme removed)
- **Back button** — In-app navigation in the navbar (PWA-friendly history)
- **Display name** — Optional `display_name` on `users` for social stats
- **Faster library loads** — Home and My Shows watchlist/collection queries go direct to Supabase where possible

### Changed

- **Home watchlist** — Shows **active** (in-progress) items from the selected list; falls back to all list items if none are active
- **Statistics deep dive** — Main dashboard uses the **default collection** only; per-list breakdown moved to “Your lists”
- **Service worker** — Push and notification-click handlers; version bump for cache refresh
- **`getWatchlistData`** — No longer filters `is_completed` server-side; Home applies `activeOnly` on the client
- **Trakt sync** — After sync, library page caches reset so Home/My Shows reflect imported shows immediately
- **Navbar** — Only the top `<header>` is sticky; stats/profile subheaders no longer compete with dropdown z-index

### Fixed

- **New users after Trakt sync** — Stale `active_list_id` in localStorage could hide synced shows; `resolveActiveListId()` validates against real lists
- **My Shows list menu** — Single delegated click handler; no duplicate handlers blocking the ⋮ menu
- **Statistics page stacking** — Navbar Actions dropdown appears above stats content
- **Duplicate imports** — Cleaned up `myShows.js` module imports

### Documentation

- README and all `docs/` guides updated for 2.8.0 (lists, stats cache, push, migration notes)

---

## [2.7.0] — 2025

### Added
- **Profile page** — New dedicated page accessible from Actions dropdown with Trakt status, sync actions, and account management
- **Genre filter on My Shows** — Filter collection by genre using chip buttons
- **Normalized genres** — New `genres` and `show_genres` tables for proper relational genre data
- **Enhanced statistics** — Completion rate, average rating, shows finished, watch activity by day/month, top networks
- **App logo** — New brand logo in navbar and login page, PWA icons updated
- **Documentation** — Full project documentation (API, database, architecture, deployment, developer guide, user guide, changelog)

### Fixed
- **Daily auto-sync** — Changed schedule from weekly (Monday 5 AM) to daily (6 AM UTC)
- **Episode marking from modal** — Fixed silent failures when marking episodes from home page Episode Info modal
- **Last watched sorting** — Shows now correctly re-sort after marking an episode (updates `last_watched_at` on mark)
- **Unaired episode protection** — Disabled mark-as-watched buttons for episodes/seasons that haven't aired yet

### Changed
- **Navbar Actions dropdown** — Simplified to only Profile + Logout (all sync actions moved to Profile page)
- **Stats page** — Top genres and top shows now show top 5 (was top 3)
- **Genre statistics** — Preferentially uses normalized `show_genres` table data

---

## [2.6.0] — 2025

### Added
- **Auto-hide navbar** — Navbar hides on scroll down and reappears on scroll up
- **Responsive design polish** — Comprehensive mobile/tablet layout improvements across all pages
- **Recent searches** — Last 5 Discover queries saved and accessible with one click
- **Sync New Episodes button** — Manual trigger for episode sync from Profile

### Fixed
- **Trakt OAuth** — Per-user redirect URI storage for reliable token refresh
- **Episode sync** — Properly populates `first_aired` dates for episodes

### Changed
- **Watchlist cards** — Polished design with overview text, progress pill, and "X left" badge
- **Statistics dashboard** — Hero card, tile grid, and ranked lists with gradient badges
- **Discover page** — Pill search bar, trending/popular/anticipated carousels with scroll-snap
- **My Shows** — 2-column upcoming grid, section titles, poster-based collection cards
- **Episode modal** — Centered dialog on desktop, slide-up bottom sheet on mobile

---

## [2.5.0] — 2025

### Added
- **PWA support** — Web App Manifest, service worker, home screen installation
- **App shortcuts** — Quick access to Discover and My Shows from installed PWA

---

## [2.4.0] — 2025

### Added
- **Related shows** — Trakt recommendations displayed below seasons on show page
- **Trending/Popular/Anticipated** — Trakt curated lists on Discover page
- **Watchlist sort controls** — Sort by title, year, rating, last added, last watched, episodes left
- **Persistent preferences** — Sort order saved in localStorage

### Fixed
- **Trakt OAuth** — Switched to authorization code flow with automatic token refresh
- **Mark episodes** — Resolved errors with episode marking and progress calculation
- **Boot sequence** — Fixed TDZ (Temporal Dead Zone) error in initialization

---

## [2.3.0] — 2025

### Added
- **Automatic episode sync** — Weekly scheduled function checks for new episodes
- **Trakt token refresh** — Automatic OAuth token refresh (no manual re-auth needed)

### Changed
- **Project architecture** — Reorganized into api/, ui/, pages/, stores/, services/, utils/
- **Token management** — Centralized server-side Trakt token handling

---

## [2.0.0] — 2024

### Added
- **Supabase Auth** — Email/password authentication with JWT
- **Database backend** — Full PostgreSQL schema with RLS
- **Trakt sync** — Import shows and watch history from Trakt.tv
- **Statistics page** — Total watch time, episode counts, top genres/shows
- **My Shows** — Upcoming episodes and full collection view
- **Discover** — Show search with pagination
- **Episode modal** — Mark/unmark episodes with details view
- **Actions dropdown** — Trakt connect, sync, and refresh

### Changed
- **Complete rewrite** — From static frontend to full SPA with Supabase + Netlify backend

---

## [1.0.0] — 2024

### Added
- Initial release
- Basic show tracking UI
- Trakt.tv API integration
