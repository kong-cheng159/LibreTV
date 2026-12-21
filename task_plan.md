# Task Plan: TV, mobile, external libraries and BYTERANGE downloads

## Goal
Implement the four user-prioritized modules: TV layout/navigation, mobile layout/playback/storage, WebDAV/Jellyfin/Emby libraries, and BYTERANGE download support. Subtitles/danmaku remain deferred.

## Next Step
Run physical Android phone/TV acceptance for HLS offline, external-library browse/playback, source health, audio tracks, and remote focus. Release packaging remains intentionally out of scope.

## Current Phase
Phases 10–13 complete; physical acceptance pending

## Phases

### Phase 1: Requirements & Discovery
- [x] Understand user intent
- [x] Identify constraints
- [x] Document in findings.md
- **Status:** complete

### Phase 2: Planning & Structure
- [x] Define approach
- [x] Create project structure
- **Status:** complete

### Phase 3: Implementation
- [x] Execute the plan
- [x] Write to files before executing
- **Status:** complete

### Phase 4: Testing & Verification
- [x] Verify requirements met
- [x] Document test results
- **Status:** complete

### Phase 5: Delivery
- [x] Review outputs
- [x] Deliver to user
- **Status:** complete

## Decisions Made
| Decision | Rationale |
|----------|-----------|

## Errors Encountered
| Error | Resolution |
|-------|------------|
| Cargo asset protocol dependency missing in offline mode | Authorized dependency fetch; cargo check and tests passed |
| Next family CSRF check used internal localhost URL | Derive request origin from Host; actual Next pairing flow passes |
| Vite does not recognize node:sqlite | Load lazily through Node builtin accessor; Node 22 standalone verified |
| Browser daemon pipe EPERM / ENOENT | Browser interaction verification unavailable; route compilation and automated tests passed |

### Phase 6: Watchlist updates and roadmap status
- [x] Detect updates with bounded requests and source fallback
- [x] Show unread episodes, recent updates, and mark-read controls
- [x] Verify behavior and update roadmap
- **Status:** complete

### Phase 7: Local library and platform capabilities
- [x] Persistent desktop directory scanning and media index
- [x] Platform capabilities and custom external player
- **Status:** complete

### Phase 8: Family connectivity
- [x] SQLite persistence, incremental records, tombstones and conflict resolution
- [x] Confirmed PIN pairing, device list, rename and revoke
- [x] Optional LAN-only HTTP/WebSocket gateway
- [x] Client sync, remote page and playback integration
- [x] Integration/security tests and documentation
- **Status:** complete

### Phase 9: Remaining family roadmap
- [ ] DLNA casting
- [ ] Profiles and parental controls
- [ ] Connecting an independent Tauri client directly to a different household host
- **Status:** pending

### Phase 10: BYTERANGE download compatibility
- [x] Parse explicit/implicit ranges and initialization maps
- [x] Range requests, integrity checks, cache isolation and retries
- [x] TS/fMP4 output and regression tests

### Phase 14: Mobile persistence and recovery
- [x] Load and persist data sources through Room
- [x] Persist favorites, history, playback progress, settings, and download state
- [x] Restore state after process restart and add migration coverage
- **Status:** complete

### Phase 15: Mobile playback and offline downloads
- [x] Connect direct MP4/TS downloads with resumable partial files
- [x] Connect completed files to the Media3 player through a local file URI
- [x] Add persistent download URL/path metadata and Room migration coverage
- [x] Add retry/backoff and available-space checks for direct-file downloads
- [x] Add local media file playback and SRT/VTT subtitle loading
- [x] Add swipe seek and automatic next-episode playback
- [x] Connect WorkManager scheduling, foreground notifications, network constraints, and retry state
- [x] Add unencrypted HLS playlist/segment packaging into a local MPEG-TS file
- [ ] Add encrypted HLS/DASH offline packaging
- [ ] Add retry, resume, storage-space, permission, and network recovery flows
- **Status:** in_progress

### Phase 16: Mobile home, search, and playback UX
- [ ] Add recommendation/category data and poster grid
- [x] Add search history shared by phone and TV
- [x] Add result sorting and pagination
- [x] Add source health probe with status and latency UI
- [ ] Add playback gestures, auto-next, audio/subtitle tracks, and link refresh
- **Status:** pending

### Phase 17: Live, local media, and external libraries
- [x] Add reusable M3U/IPTV playlist parser with metadata/group extraction and tests
- [x] Wire M3U/IPTV playlists into source import, grouped live screen, and HLS playback
- [x] Add local media picker and SRT/VTT subtitle loading
- [x] Add WebDAV/Jellyfin/Emby configuration entry and shared settings UI
- [x] Add WebDAV/Jellyfin/Emby browse/search/playback APIs
- **Status:** pending

### Phase 18: Device and release acceptance
- [ ] Validate phone landscape and Android TV remote focus on physical/emulator devices
- [ ] Validate offline, process restart, storage failure, and network recovery
- [ ] Produce mobile feature matrix and known-limitations report
- **Status:** in_progress
- **Status:** complete

### Phase 11: TV experience
- [x] Explicit TV mode, dedicated home and navigation layout
- [x] Spatial focus, modal focus scopes, back handling and focus restoration
- [x] Low-performance settings and tests
- **Status:** complete

### Phase 12: Mobile experience
- [x] Safe-area bottom navigation and reachable actions
- [x] Landscape playback action and consistent back behavior
- [x] Mobile storage capability feedback and download handling
- **Status:** complete

### Phase 13: External media libraries
- [x] Encrypted credential storage and scoped upstream requests
- [x] WebDAV, Jellyfin and Emby browse/search/playback adapters
- [x] Progress/favorites, metadata cache and library UI
- [x] Integration tests, production build and updated docs
- **Status:** complete

## Current scope
Subtitles and danmaku deferred by user. The four selected modules and navigation separation are implemented. GitHub subscription configuration is now a separate system-settings module; mobile APK packaging is paused because the Next.js server API cannot be bundled as a standalone static WebView. DLNA, Profiles and standalone cross-host desktop mode remain pending.


## Acceptance limits
Physical TV remote, Android/iOS orientation/storage behavior, real Jellyfin/Emby transcoding and installed-app update acceptance remain pending. Automated fixtures are not physical-device acceptance. Unsupported download encodings and changing initialization maps are explicitly rejected; subtitles and danmaku remain deferred.

### Phase 14: Navigation and workspace separation
- [x] Separate source management and system preference modules/routes
- [x] Group media, personal and family navigation across desktop/mobile/TV
- [x] Preserve existing entry routes and user data; verify builds and regression
- **Status:** complete

### Phase 15: Subscription persistence and release delivery
- [x] Add independent GitHub sync configuration with user-provided Raw URL and optional local Token
- [x] Keep ordinary third-party subscriptions in Source Management → Subscriptions
- [x] Create example personal subscription repository and validate `subscriptions.json` format
- [x] Harden desktop updater workflow and remove build-time Google Fonts dependency
- [ ] Add startup pull policy for the user's saved personal configuration
- [ ] Complete signed desktop updater artifact acceptance on an installed client
- [ ] Android APK packaging (paused)
- **Status:** in progress
