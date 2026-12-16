# Zelix — Offline Local Music Player

A high-performance, zero-login, offline music player with a minimalist monochrome
liquid-glass UI. No accounts, no cloud, no tracking — Zelix opens straight into
your library and plays audio already on your device.

![Palette](https://img.shields.io/badge/palette-%23050505%20·%20%23121212%20·%20%23FFFFFF%20·%20%23A0A0A0-black)

## Automatic device tiers & screen-lock continuity

**Detection (`src/lib/performance.ts`)** — at boot Zelix samples
`hardwareConcurrency`, `deviceMemory` (Chromium-quantized, may be
absent), DPR × screen size, `prefers-reduced-motion`,
`connection.saveData`, and native-vs-web, scoring them into
**constrained / balanced / high** with hard caps (≤2 cores or ≤2GB RAM
can never classify above constrained; reduced-motion/data-saver demote).
Every signal is feature-checked with safe fallbacks, the profile is
stamped as `data-perf-tier` on `<html>`, and Settings → About shows the
detected profile. There is no user tuning.

**Auto-optimization (non-audio budgets only)** — visualizer frame rate
(30/45/60 via rAF frame-skip), bar count (18/24/30), canvas DPR cap
(1/1.25/1.5) and radial-halo toggle; glass blur (10px constrained /
17px balanced / 24px high) with ambient drift and art-pulse disabled
on constrained; scan batch size (8/15/20) and yield rhythm; App
position-state throttle (800/500/400ms); lock-screen position bridge
interval (2s/1.2s/0.9s). Audio decoding, gapless pre-buffering and
media-session actions are never degraded by tier.

**Screen-lock/close hitch — cause & fix.** At the lock/background
transition the renderer used to keep doing full UI work (position
state writes, visualizer frames, 0.9s bridge position calls) while
Android was simultaneously throttling the WebView and, on some OEMs,
suspending the Web Audio graph — the audio thread lost cycles exactly
at the transition, heard as a break-then-resume. Now, the instant
`visibilitychange: hidden` or Capacitor `appStateChange: inactive`
fires, `AudioEngine.setBackgroundMode(true)` stops all React position
callbacks and widens media-position sync ×4 (session itself untouched);
foreground return flushes one fresh position, resumes a
system-suspended `AudioContext` (also self-healing via its
`statechange` listener), and recovers playback only when the user
never paused. Verified headlessly: playback time advances straight
through a simulated lock/unlock cycle with no stall.

## Settings layout & performance isolation

- **Settings alignment** — the Appearance section uses dedicated flex
  rows: `.theme-save-row` (Save button `flex: none` at a stable min
  width, preview note `flex: 1; min-width: 0` that wraps beneath on
  narrow screens, divider + balanced top spacing) and
  `.setting-toggle-row` (`align-items: center; justify-content:
  space-between; gap: 16px`, text in `.setting-toggle-text`
  `flex: 1; min-width: 0`, toggle `flex: none`). At ≤560px swatches go
  two-per-row and Save goes full-width with the note centred below —
  verified geometrically at 320px wide with zero horizontal overflow
  and no toggle/text overlap.
- **Playback isolation** — audio position state is written at ~2.5Hz
  (seeks bypass instantly), so `timeupdate` never re-renders the app
  tree per tick; the library/sheets/settings are memoized behind stable
  props and only player chrome consumes position. The beat visualizer
  rAF loop is **torn down entirely when the Now Playing sheet is
  closed** (`active` prop — one static frame is painted, then zero
  animation CPU while the mini-player keeps playing), still rests when
  paused, skips painting while `document.hidden`, and never mounts
  when the visualizer is off in Settings. Media-session position sync
  stays on its own ~1s throttle, independent of UI state.

## Appearance themes, visualizer toggle & background resilience

- **Theme Colour (Settings → Appearance)** — six full-app
  themes: **White** (the default on first launch and after any
  reset — pure monochrome: white accent, obsidian surfaces),
  **Maroon, Olive, Orange, Neon, Baby Pink**. Any saved choice
  overrides the White default across restarts.
  Each theme is a complete token set in `src/lib/theme.ts` (accent +
  deep tinted background gradient, liquid-glass card/floating surfaces,
  full-screen sheet surfaces, borders, song-list surface, ambient glow)
  written to CSS variables on `<html>`. Every surface follows it —
  root background, header/nav/mini-player glass, library cards and list,
  Now Playing, Queue and Settings sheets — and the accent now also
  tints the **beat visualizer card itself** (accent bars/halo rising to
  white tips in `BeatVisualizer.tsx`, themed placeholder bars, and the
  per-accent cached lock-screen artwork in `visualizerArt.ts`), with
  white text/wordmark keeping contrast on all five. Picking a swatch
  previews instantly (one style recalculation, no layout work or extra
  blur); **Save Theme** persists to `localStorage` (`zelix:theme`) with
  "Saved ✓" feedback, closing Settings without saving reverts the
  preview, and `initThemeFromStorage()` applies the saved theme
  **before first paint** (`src/main.tsx`) so restarts never flash
  another theme. Saved IDs from the previous theme set sanitize to
  Maroon.
- **Visualizer toggle + lock-screen artwork** — Settings → Appearance →
  *Music Visualizer* (default on, persisted `zelix:visualizer`). On: the
  player shows the beat canvas and the MediaSession artwork is a cached
  256px JPEG frame of the visualizer (`src/lib/visualizerArt.ts`,
  generated once). Off: the canvas never mounts (static placeholder in
  the player, placeholder artwork on lock screen/notification, zero
  animation cost). The player header card reads **UP NEXT** with queue
  count / end / repeat status and one-tap Queue access.
- **Background & interruption resilience** — the media service is
  redeclared in the app manifest with `android:stopWithTask="false"`
  (verified in the merged APK) so swiping the task away doesn't stop
  foreground playback, and Capacitor config sets the media-session
  plugin's `foregroundService: 'always'`. **Audio focus is owned by
  Chromium's HTML5 audio stack — Zelix never requests it natively.**
  (An earlier build did, and Android delivered `AUDIOFOCUS_LOSS` to the
  WebView's internal focus client, pausing every track ~1s after play
  on all devices/formats; the unstable `enumerateDevices`/`devicechange`
  pause heuristic caused the same symptom and is also gone.)
  Interruptions now work by **intent**: explicit pauses (UI, lock
  screen, native `AUDIO_BECOMING_NOISY` broadcast via
  `ZelixDevicePlugin`) clear `desiredPlaying`, while system pauses
  don't — so `canplay`/foreground-return recovery
  (`AudioEngine.recoverIfDesired`) can resume after transient
  interruptions without ever overriding the user, and foreground
  returns re-assert full session state (`resyncMediaSession`).
  Playback state in the UI only ever comes from real deck events, and
  a native track whose converted file-server URL fails retries its
  original `content://` source once before any error is reported —
  which keeps WhatsApp `.ogg`/`.opus` and `.mp3` files playing across
  Android versions and OEM WebViews.

## Player experience (visualizer, queue, lyrics, gestures, back)

- **Visualizer-only artwork** — Zelix never extracts, stores or renders
  album cover art. Scanners skip APIC (ID3), PICTURE (FLAC/Ogg) and `covr`
  (MP4) data entirely (no picture bytes sliced, no blobs in IndexedDB,
  no image decode or object URLs anywhere; legacy persisted art is
  dropped by a one-time boot migration in `normalizeTrack`). The Now
  Playing art frame **always** shows the monochrome beat visualizer
  (`BeatVisualizer.tsx`): smoothed frequency bars + bass halo from an
  `AnalyserNode` tapped into the EQ chain
  (`master → analyser → compressor`). Paused or analyser unavailable,
  values decay to a gentle breathing wave and the rAF loop rests.
  Compact slots that used to show cover thumbnails (song rows, queue,
  What's Coming Next, mini-player, playlists) now render a static,
  zero-cost monochrome identity tile (`ArtTile.tsx` — letter + EQ bars,
  no `<img>` at all). Lock-screen/notification metadata likewise carries
  no cover image.
- **What's Coming Next + Queue** — Now Playing shows the next track
  (respecting Shuffle order and Repeat One/All/Off end states) with a
  Queue button opening `QueueSheet`: current track pinned, upcoming list
  with tap-to-jump (queue order preserved) and per-track remove.
- **Lyrics** — embedded USLT/SYLT (ID3), Vorbis `LYRICS` (FLAC/Ogg/Opus),
  MP4 `©lyr`, sidecar `.lrc`/`.txt` files matched by basename during
  folder scans, and manual paste/edit saved per song into IndexedDB.
  Timed LRC lines highlight and auto-scroll with playback. Empty state
  offers Add Lyrics; rescans never overwrite manual lyrics.
- **Slide down to close** — dragging from the drag pill, header, artwork
  or title (or anywhere when the sheet is at scroll top) pulls the player
  with resistance (`translate3d`), dismisses past 120px or on a fast
  flick, and springs back otherwise. Horizontal swipes still switch
  tracks; lyrics/queue lists and sliders own their own touches.
- **Android Back** (`@capacitor/app` `backButton`): closes, in order —
  playlist picker → permission prompt → queue → lyrics → EQ → settings →
  player → previous tab (history stack) → clears folder/search — and at
  the root **minimizes** the app so background playback is never killed.
- **Performance** — full-screen sheets use solid (non-blurred) surfaces
  (blur stays on compact floating glass only), `will-change` is scoped
  to open/active elements, Settings/EQ/Queue are lazy chunks mounted on
  first open, the hero banner section is gone, and memo/stable-callback
  isolation keeps position ticks out of the library list.
- **Credit** — Settings → About: “Made by **SMRZ Ltd.**”, © SMRZ Ltd.,
  mirrored in the settings footer.

## Android (Capacitor) — native layer

Zelix is a Capacitor 9 app (`@capgo/capacitor-media-session@9.0.1`).
Note: Capacitor 9's CLI requires Node ≥ 24 (the web build itself runs on
Node 18+). One-time setup:

```bash
npm install
npm run build
npx cap sync android        # or: npm run cap:sync
npx cap open android        # Android Studio — or build headlessly:
cd android && ./gradlew assembleDebug
```

### Native device scan & permissions (issue 1)

Real runtime permissions, requested like a native music app by the
app-local plugin `android/.../ZelixDevicePlugin.java`
(`READ_MEDIA_AUDIO` on API 33+, `READ_EXTERNAL_STORAGE` below — chosen at
runtime by SDK level, declared in `AndroidManifest.xml` with
`maxSdkVersion="32"`). On grant, the plugin queries MediaStore across
**all external volumes** (internal + SD) on a background executor and
returns title/artist/album, duration (ms), `DATE_ADDED`, content URI and
album-art URI; the web layer (`src/lib/deviceScan.ts`) persists everything
into IndexedDB. Manual folder/file pickers and demo tracks remain as
fallbacks (`src/lib/zxNative.ts` is the typed bridge).

### Lock screen & background playback (issues 2, 5)

`@capgo/capacitor-media-session` runs a foreground `MediaSessionService`
(`foregroundServiceType="mediaPlayback"` — verified in the merged APK
manifest) with a media notification. `src/lib/mediaSession.ts` syncs it
from the AudioEngine on **every** track change, play, pause, seek and
(throttled ~1s) position tick: metadata + real cover artwork, playback
state, position state, and play/pause/next/prev/seek±10s handlers. The
manifest declares `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`,
`WAKE_LOCK` and `POST_NOTIFICATIONS` (the plugin merges its own service
declarations). Screen off or app switched away: the foreground service
keeps the session, notification and audio decks alive.

### Cover art (issue 3)

Embedded art is extracted on scan: ID3v2 APIC (encoding-aware — UTF-16
descriptions handled, v2.4 syncsafe sizes) and FLAC `PICTURE` +
Vorbis-comment tags (`src/lib/metadata.ts`). Artwork is downscaled once to
a 112px **data URL** and cached (bounded, LRU-evicted) — decoded via
`createImageBitmap` with a temporary-object-URL `<img>` fallback that is
always revoked; no object URL ever outlives its decode. Native MediaStore
`artworkUri` ranks between embedded art and the generated monochrome
fallback (`src/components/TrackArt.tsx`, precedence documented inline).

### Swipe gestures (issue 4)

Now Playing (on the artwork) and the Mini-Player (on its meta surface):
left = next, right = previous. A swipe needs ≥56px, <700ms, and ≥1.7×
horizontal-over-vertical dominance, so vertical scrolling, slider drags,
button taps and the mini-player's expand tap are unaffected; drag feedback
is a direct DOM `transform` (zero re-renders).

### Performance (issue 6)

Gapless dual-deck pre-buffering, virtualized list, and now:
`React.memo` on SongList/Settings/EqualizerSheet/player surfaces plus
stable `useCallback` props from `App`, so the ~4Hz position state updates
re-render only the player chrome — never the library. Scans merge in
batches with main-thread yields; MediaStore work runs off the UI thread
natively; EQ is a lazy, gesture-created Web Audio graph.

### Support & contact (SMRZ Ltd.)

The in-app update checker has been **removed** (Settings UI, `updater.ts`,
the native `ZelixUpdater` plugin, and the `REQUEST_INSTALL_PACKAGES`
permission are all gone — updates are distributed via GitHub Releases
directly). In its place, Settings → **Support & Contact** connects users
to SMRZ Ltd.:

- **Telegram:** [@smrzltdbd](https://t.me/smrzltdbd) — primary button,
  opens in the Telegram app or browser. (Telegram is the only support
  channel shown in the app; no phone number is published in Settings.)

Releasing (manual distribution): configure repo secrets
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
`ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` (optional — without them CI
builds a debug APK), then tag `vX.Y.Z`; `.github/workflows/android-release.yml`
builds, signs (or debug-signs) and uploads the APK to the GitHub Release.

### Verify on a device

1. **Permissions/scan** — fresh install → Settings → Full Device Scan:
   system audio-permission dialog (READ_MEDIA_AUDIO on Android 13+);
   deny → in-app Grant Permission prompt; grant → progress counts up and
   the library fills sorted A–Z; force-stop/relaunch → library persists.
2. **Lock screen** — play, lock the phone: notification shows cover art,
   title/artist; pause/next/prev/seek from the notification and lock
   screen stay in sync with the app when reopened.
3. **Cover art** — songs with embedded covers show them in list, player
   and notification; songs without show generated monochrome art.
4. **Swipe** — swipe on artwork (next/prev); vertical scroll still works;
   swipe the mini-player without it expanding.
5. **Background** — start a playlist, screen off / switch apps for
   several minutes: gapless playback continues, no process kill.
6. **Support** — Settings → Support & Contact: the Telegram button
   opens @smrzltdbd (app or browser). No phone number, `tel:` link or
   copy-number control appears anywhere in Settings, and Settings
   contains no update-check UI.

## Brand assets (logo)

The glossy monochrome liquid-glass "Z + soundwave" mark lives in
`public/brand/zelix-logo.png` — byte-identical to the supplied artwork
(transparent PNG, never redrawn, recoloured or reshaped). Derived launcher
assets are generated from it with ImageMagick padding/compositing only:

| Asset | Use |
|---|---|
| `public/icons/icon-192.png` / `icon-512.png` | PWA `manifest.webmanifest` icons (`purpose: any`, artwork at ~78% on `#050505`) |
| `public/icons/maskable-512.png` | PWA maskable icon (artwork inside the safe zone, full-bleed obsidian) |
| `public/icons/apple-touch-icon.png` | iOS home screen (180×180) |
| `public/icons/favicon-32.png` / `favicon-64.png` | Browser favicon |
| `public/icons/adaptive-foreground-512.png` | Android adaptive-icon foreground (transparent, safe-zone); see `public/brand/adaptive-icon.xml` for the `res/mipmap-anydpi-v26` wiring with `#050505` background |
| `public/brand/zelix-logo.png` | Boot/splash screen (`index.html`), top app header, Settings header, empty state, error screen |

## Settings panel & smarter scan placement

All configuration is centralized in a dedicated **Settings** drawer
(`src/components/SettingsPanel.tsx`; gear in the header and bottom nav):
**Full Device Scan / Rescan**, **Sort Order** (A–Z / Z–A / Date Added),
**Song Duration Filter** (presets + custom thresholds) and the
**5-band equalizer + presets** (the same `EqualizerPanel` that Now Playing
opens as a quick-access sheet — one implementation, two entry points).
The library view keeps only search, the song list, and small summary chips
showing the active sort/filter that jump straight into Settings.

Scan placement follows library state: with **no music**, the empty state shows
one prominent centered **Scan Device Music** button (plus Load Demo Tracks);
once **music exists**, that prompt disappears and a compact **Quick Scan**
pill sits in the header corner (icon-only on narrow phones), with just a slim
progress banner while a scan runs — browsing and playback are never crowded.

## Deeper iOS liquid glass (60fps guardrail)

Floating surfaces (mini-player, Now Playing, Settings drawer, EQ sheets,
header/nav chrome, Quick Scan pill, toasts) use the deep treatment:
`backdrop-filter: blur(24px) saturate(160%)`, 1px `rgba(255,255,255,0.16)`
specular borders, layered inner highlights over `#050505`/`#101010`, and
translucent silver `rgba(255,255,255,0.62)` secondary type. Everything inside
scrolling content — song rows, cards, search — uses lightweight
`rgba(255,255,255,0.04)` fills with **no backdrop-filter**, and all animation
stays on `transform`/`opacity`, keeping budget devices at a locked 60fps.

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # production build → dist/
```

Installable as a PWA (manifest + offline service-worker shell included).
The build uses **relative asset paths** (`base: './'` in `vite.config.ts`), so the
same `dist/` works from a web root, a sub-path, `file://`, and inside Android
WebView / APK wrappers (`./assets/...`, `./sw.js`, `./manifest.webmanifest`).

## Boot-crash root cause (fixed)

A returning user with tracks in IndexedDB hit the ErrorBoundary on boot:
`generatedArt()` in `src/lib/metadata.ts` used **signed** bit-shifts, so
`8 + ((hash >> n) % 34)` could produce a **negative `ctx.arc()` radius** →
`IndexSizeError` thrown inside `TrackArt`'s render initializer. Fresh profiles
(no tracks → no cover art rendered) booted fine, which masked it. The hash math
now uses unsigned shifts with a guaranteed radius range of [8, 41],
`generatedArt` is fully `try/catch`-guarded with an inline-SVG fallback (it can
never throw during render), embedded-art downscaling guards
`createImageBitmap`/canvas availability, and IndexedDB rows are normalized
field-by-field on boot (`normalizeTrack`) so stale/corrupt rows degrade to
defaults instead of crashing. The Web Audio graph (`AudioContext` + 10
BiquadFilters) is built **only** inside gesture-driven play paths
(`ensureGraph`, called from `load`/`play`/`toggle`) — never on load, render or
mount — and any Web Audio failure falls back to plain `<audio>` playback.
Verified headlessly (Chromium): fresh boot, demo-library load, playback,
Now Playing/EQ open, returning-user reload, corrupted-`localStorage` reload
and corrupted-IndexedDB reload all render the library with zero console errors.

## Never a blank screen

- **Inlined boot splash** in `index.html` paints the Zelix mark instantly — before
  any JS, CSS or storage resolves. `<noscript>` and a mount-failure fallback in
  `src/main.tsx` cover JS-disabled and WebView failure cases.
- **Root Error Boundary** (`src/components/ErrorBoundary.tsx`) turns any render
  crash into a recoverable screen (Reload / Reset settings) instead of a black page.
- **Non-blocking boot** (`src/App.tsx`): first paint is synchronous. IndexedDB is
  read in the background with a hard 2.5s timeout (+ `onblocked`/unavailable
  guards in `src/lib/db.ts`); every persisted pref (EQ, filter, playlists,
  volume, repeat) is shape-sanitized before use, so corrupt storage can't crash
  the initial render.
- **Empty-library state**: with no songs (or permissions pending) the Songs view
  immediately shows **Scan Device Music** + **Load Demo Tracks**. Demo tracks are
  now built only on explicit tap — never synthesized during boot.
- **Pickers everywhere**: native File System Access directory scan when available
  (Chromium / Android), always with the HTML5
  `<input type="file" webkitdirectory multiple accept="audio/*">` fallback.
  Web Audio (`AudioContext` / `OfflineAudioContext`) is used through prefixed
  fallbacks and feature checks.
- Default route is the Library/Songs view (`#/songs` hash mirror; unknown hashes
  fall back to Songs).

## Responsive system (16:9 → 21:9, foldables, tablets)

The shell in `src/index.css` is a single flex column at `height: 100dvh`
(with `100svh`/`100vh` fallbacks): the header is `flex-shrink: 0` with
`env(safe-area-inset-top)` padding, the middle `.content-scroll` is
`flex: 1; min-height: 0; overflow-y: auto` (the only scroller), and the
mini-player + nav live in a `flex-shrink: 0` bottom dock with
`env(safe-area-inset-bottom)`. Nothing is `position: fixed` over content
except true overlays (Now Playing, EQ sheet).

- **Fluid sizing**: `clamp()` typography, album art at `min(68vw, 34dvh, 340px)`,
  EQ slider height via `--eq-h: clamp(104px, 24dvh, 188px)`, song list height in
  `dvh` clamps — no fixed viewport pixel heights.
- **Breakpoints**: ≤360px (folded foldable), ≤560px phones, ≥768px unfolded
  foldables/tablets, ≥1200px large screens; extra-tall portrait
  (`max-aspect-ratio: 9/18` — 19.5:9/20:9/21:9 phones) gives the list more
  height, and short landscape (`max-height: 560px` — 16:9 landscape /
  split-screen) collapses the hero and switches Now Playing to a two-column
  grid so seek + controls never overlap or scroll off.
- While music plays in the foreground, a **screen wake lock** is held (and
  re-acquired on visibility return, released on pause/hide); screen-off
  playback continues via the dual audio decks + Media Session controls.

## One-tap device scan & sorting

**Scan Device Music** is permission-first and layered by platform
(`src/lib/deviceScan.ts`, scanner in `src/App.tsx`):

1. **Native Android bridge (APK wrappers)** — if the host injects
   `window.ZelixNative` / `ZelixAndroid` / `AndroidBridge`, Zelix calls
   `requestAudioPermission()` (host requests `READ_MEDIA_AUDIO` on Android 13+,
   `READ_EXTERNAL_STORAGE` below) and then `scanDeviceAudio()`, which crawls
   MediaStore across *all* volumes (internal, SD card, Music, Downloads) and
   returns DTOs with content URIs + `DATE_ADDED`.
2. **File System Access (Chromium PWA/WebView)** — one storage-root grant via
   `showDirectoryPicker`, then a recursive crawl of every subfolder (depth 12,
   up to 10 000 files). Never file-by-file picking.
3. **HTML5 fallback (every other browser)** —
   `<input type="file" webkitdirectory multiple accept="audio/*">`, again a
   single folder grant.

During a crawl, tracks merge into the library in batches with a live liquid-glass
progress readout (*"Scanning device audio… N tracks found"*), and metadata +
`dateAdded` persist to IndexedDB so the library survives restarts. A **Rescan**
icon lives in the top bar. If permission is denied or dismissed, a monochrome
prompt explains why audio access is needed (`READ_MEDIA_AUDIO` /
`READ_EXTERNAL_STORAGE`) with **Grant Permission** (retry), **Choose Folder
Instead** (fallback picker) and **Not Now**.

**Sorting** (persisted in `localStorage` as `zelix:sort`, applied in-memory —
no re-scan, 60fps): the library is **Name: A – Z by default** the moment a scan
completes. A glass sort bar directly above the song list (next to the Duration
Filter) offers exactly **Name: A – Z**, **Name: Z – A**, and
**Date Added: Newest First**. Date Added uses the file's `lastModified`
(MediaStore `DATE_ADDED` from native scans), stored as `Track.addedAt` at scan
time — re-scans de-duplicate by name+size+mtime so timestamps never churn.
The play queue always follows the currently sorted order.

> Platform honesty: browsers intentionally have no silent full-disk scan API.
> The one-tap permission grant above *is* the platform's full-device audio
> permission — on the web it takes the form of one storage-root/folder grant
> that Zelix then crawls exhaustively and automatically.

## What you get on first launch

Zelix synthesizes a small **demo library on-device** (OfflineAudioContext → WAV,
cached in IndexedDB) so the player is fully playable instantly — including three
deliberately short clips (a voice note, a ringtone, a notification ping) that prove
the duration filter works. Then scan your real music and it lives alongside it.

## Feature map (spec → implementation)

| Spec | Implementation |
|---|---|
| Zero-login instant launch | `src/App.tsx` — no auth anywhere; library loads from IndexedDB/localStorage |
| Local scanner (MP3/FLAC/WAV/AAC/OGG/M4A) | `src/lib/metadata.ts` — folder/file pickers + drag-and-drop, hand-rolled ID3v2 parser (title/artist/album/APIC art), duration probe, filename fallback |
| Rescan Library | Top-bar refresh + scanner card re-opens the folder picker; files are de-duplicated by name+size+mtime |
| Duration filter | Filter panel: `Hide < 30s`, `Hide < 1 min`, `Show All`, custom min/max `GlassSlider`s — memoized, updates instantly |
| Background / lock-screen playback | `src/lib/audioEngine.ts` — Media Session API (play/pause/next/prev/seek + artwork), dual-deck engine; headphone-disconnect pause via `devicechange` |
| Gapless playback | Standby deck pre-buffers the next track; track-end swaps decks with zero load latency |
| Shuffle / Repeat (3-state) | True randomized queue order (current track pinned first); `Off → All → One` cycle |
| Volume + mute | Glass slider in Now Playing, routed through the Web Audio master gain |
| 5-band / 10-band EQ | 10 × `BiquadFilterNode` (31Hz–16kHz); 5-band mode (60/230/910/3.6k/14k) drives band pairs. Presets: Flat, Bass Boost, Vocal, Rock, Pop, Classical, Electronic, Custom |
| Bass Boost / Virtualizer | Low-shelf knob + Haas-delay stereo widener knob; master bypass switch |
| Playlists & Folders | Local playlists (create, add via `+`), auto-grouped device folders, both persisted |

## Reusable liquid-glass components

- `src/components/Glass.tsx` — `GlassCard`, `GlassSlider` (horizontal + vertical), icon set
- `src/components/EqualizerSheet.tsx` — EQ sheet with presets, band modes, knobs
- `src/components/Player.tsx` — `MiniPlayer` (floating glass) + full-screen `NowPlaying`
- `src/components/SongList.tsx` — virtualized song list
- `src/components/TrackArt.tsx` — embedded-art / generated-cover thumbnail

## 60Hz performance rules (enforced in `src/index.css`)

- Animations touch **only `transform` and `opacity`** (`will-change` on the moving parts).
- `backdrop-filter: blur()` is reserved for floating overlays (mini-player, Now Playing,
  EQ sheet, nav) — the scrolling song list uses a plain translucent surface.
- Long lists are **virtualized** (only visible rows + overscan exist in the DOM).
- Album art is downscaled to 112px once and cached; object URLs are capped and revoked.
- State is split so per-second progress updates never re-render the library list.

## Persistence (all local)

| Data | Store |
|---|---|
| Audio files + extracted metadata/art | IndexedDB (`zelix-db`) |
| Playlists, duration filter, EQ gains/preset, shuffle, repeat, volume | `localStorage` (`zelix:*`) |
| App shell (offline reload) | Service worker cache (`public/sw.js`) |

## Notes on platform limits

This is a web/PWA build: browsers require a user-picked folder (no silent full-disk
scan — that permission model is what keeps it private), and true OS-level foreground
services are native-only. Within the web platform, Zelix uses every available hook —
Media Session, background-capable `<audio>` decks, wake-friendly pre-buffering and
device-disconnect pausing — for uninterrupted screen-off playback. The codebase is
modular (`lib/audioEngine`, `lib/metadata`, `lib/db`) so the same UI/state layers can
be wrapped with Capacitor/TAURI for a native store build without rewrites.
