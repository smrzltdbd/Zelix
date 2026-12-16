# Zelix — Offline Local Music Player

A high-performance, zero-login, offline music player with a minimalist monochrome
liquid-glass UI. No accounts, no cloud, no tracking — Zelix opens straight into
your library and plays audio already on your device.

![Palette](https://img.shields.io/badge/palette-%23050505%20·%20%23121212%20·%20%23FFFFFF%20·%20%23A0A0A0-black)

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
