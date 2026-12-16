import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DurationFilter, EqState, Playlist, RepeatMode, SortMode, Track, View } from './types';
import { EQ_PRESETS, SORT_OPTIONS, fmtTime } from './types';
import { AudioEngine } from './lib/audioEngine';
import { db, loadPref, savePref } from './lib/db';
import { buildDemoLibrary } from './lib/demo';
import { isAudioFile, scanFile } from './lib/metadata';
import { getNativeBridge, hasFileSystemAccessPicker, requestNativeAudioPermission, scanViaNativeBridge } from './lib/deviceScan';
import { GlassCard, Icon } from './components/Glass';
import SongList from './components/SongList';
import { App as CapacitorApp } from '@capacitor/app';
import { isNative, ZelixDevice } from './lib/zxNative';
import { applyThemeToDom, sanitizeTheme, themeById, DEFAULT_THEME, type ThemeId } from './lib/theme';
import { getDeviceProfile, getPerfSettings } from './lib/performance';
import { mediaArtwork } from './lib/visualizerArt';
import { lazy, Suspense } from 'react';

/* Secondary sheets are lazy chunks: they cost nothing at boot/first
   paint and only download/parse on first open (kept mounted afterwards
   so their closing animations still play). */
const SettingsPanelLazy = lazy(() => import('./components/SettingsPanel'));
const EqualizerSheetLazy = lazy(() => import('./components/EqualizerSheet'));
const QueueSheetLazy = lazy(() => import('./components/QueueSheet'));

const LOGO_URL = `${import.meta.env.BASE_URL}brand/zelix-logo.png`;
import { MiniPlayer, NowPlaying } from './components/Player';
import ArtTile from './components/ArtTile';

/* ------------------------------------------------------------------ */
/* Safe persisted-state sanitizers.                                     */
/* A corrupt / stale localStorage entry must NEVER crash first render  */
/* (a thrown initializer = blank screen), so every pref is validated.  */
/* ------------------------------------------------------------------ */
const clampNum = (v: unknown, min: number, max: number, fb: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fb;

function sanitizeEq(raw: unknown): EqState {
  const base: EqState = { enabled: true, mode: '5', gains: [...EQ_PRESETS.Flat], preset: 'Flat', bassBoost: 0, virtualizer: 0 };
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<EqState>;
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : base.enabled,
    mode: r.mode === '10' ? '10' : '5',
    gains: Array.isArray(r.gains)
      ? Array.from({ length: 10 }, (_, i) => clampNum(r.gains![i], -12, 12, 0))
      : [...base.gains],
    preset: typeof r.preset === 'string' && (r.preset in EQ_PRESETS || r.preset === 'Custom') ? r.preset : 'Flat',
    bassBoost: clampNum(r.bassBoost, 0, 100, 0),
    virtualizer: clampNum(r.virtualizer, 0, 100, 0),
  };
}

function sanitizeFilter(raw: unknown): DurationFilter {
  const base: DurationFilter = { preset: 'all', min: 0, max: 3600 };
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<DurationFilter>;
  const preset = r.preset === 'hide30' || r.preset === 'hide60' || r.preset === 'custom' ? r.preset : 'all';
  return { preset, min: clampNum(r.min, 0, 3600, 0), max: clampNum(r.max, 0, 7200, 3600) };
}

function sanitizePlaylists(raw: unknown): Playlist[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (p): p is Playlist =>
      !!p && typeof p === 'object' && typeof (p as Playlist).id === 'string'
      && typeof (p as Playlist).name === 'string' && Array.isArray((p as Playlist).trackIds),
  );
}

function sanitizeRepeat(raw: unknown): RepeatMode {
  return raw === 'all' || raw === 'one' || raw === 'off' ? raw : 'all';
}

/* Persisted sort mode — anything unexpected falls back to the A–Z default. */
function sanitizeSort(raw: unknown): SortMode {
  return raw === 'za' || raw === 'dateAdded' || raw === 'az' ? raw : 'az';
}

/* Natural, case-insensitive title comparison ("Track 2" < "Track 10"). */
const titleCollator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
export function sortTracks(list: Track[], mode: SortMode): Track[] {
  const sorted = [...list]; // never mutate the library itself
  if (mode === 'az') {
    sorted.sort((a, b) => titleCollator.compare(a.title, b.title) || titleCollator.compare(a.artist, b.artist));
  } else if (mode === 'za') {
    sorted.sort((a, b) => titleCollator.compare(b.title, a.title) || titleCollator.compare(a.artist, b.artist));
  } else {
    // Date Added: Newest First — file lastModified / MediaStore DATE_ADDED.
    sorted.sort((a, b) => (b.addedAt - a.addedAt) || titleCollator.compare(a.title, b.title));
  }
  return sorted;
}

/* Default route: Library / Songs. A hash like #/playlists is honoured when
   present (deep-link / WebView restore), anything unknown falls back to Songs. */
function initialView(): View {
  try {
    const h = window.location.hash.replace(/^#\/?/, '');
    if (h === 'playlists' || h === 'folders' || h === 'songs') return h;
  } catch { /* no window.hash access */ }
  return 'songs';
}

function shuffled<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* Recursively collect files from a File System Access directory handle. */
async function collectFromDirectory(dir: unknown, out: File[], depth = 0): Promise<void> {
  if (depth > 12 || out.length >= 10000) return;
  const handle = dir as { values?: () => AsyncIterable<unknown> };
  if (!handle || typeof handle.values !== 'function') return;
  try {
    for await (const entry of handle.values()) {
      const e = entry as { kind?: string; getFile?: () => Promise<File> };
      if (e?.kind === 'file' && typeof e.getFile === 'function') {
        try { out.push(await e.getFile()); } catch { /* unreadable entry */ }
      } else if (e?.kind === 'directory') {
        await collectFromDirectory(e, out, depth + 1);
      }
      if (out.length >= 10000) return;
    }
  } catch { /* permission revoked mid-walk */ }
}

/* Coerce a persisted IndexedDB row into a well-formed Track. Rows written
   by older builds (or partially corrupted) must never crash rendering —
   every field gets a safe default; malformed rows return null. */
function normalizeTrack(raw: unknown): Track | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Partial<Track>;
  if (typeof t.id !== 'string' || !t.id || (!t.blob && !t.uri)) return null;
  const str = (v: unknown, fb: string) => (typeof v === 'string' && v ? v : fb);
  return {
    id: t.id,
    title: str(t.title, 'Untitled'),
    artist: str(t.artist, 'Unknown Artist'),
    album: str(t.album, 'Unknown Album'),
    folder: str(t.folder, 'Device Storage'),
    fileName: str(t.fileName, 'audio'),
    format: str(t.format, 'AUDIO'),
    duration: clampNum(t.duration, 0, 86400, 0),
    size: clampNum(t.size, 0, Number.MAX_SAFE_INTEGER, 0),
    source: t.source === 'local' ? 'local' : 'demo',
    addedAt: clampNum(t.addedAt, 0, Number.MAX_SAFE_INTEGER, 0),
    blob: t.blob,
    uri: typeof t.uri === 'string' && t.uri ? t.uri : undefined,
    sourceUri: typeof t.sourceUri === 'string' && t.sourceUri ? t.sourceUri : undefined,
    // Legacy art/artworkUri fields are intentionally dropped here.
    lyrics: typeof t.lyrics === 'string' && t.lyrics ? t.lyrics.slice(0, 100_000) : undefined,
    lyricsSource: t.lyricsSource === 'embedded' || t.lyricsSource === 'sidecar' || t.lyricsSource === 'manual' ? t.lyricsSource : undefined,
  };
}

export default function App() {
  /* The engine only wraps plain <audio> elements at construction — its
     AudioContext/EQ graph is built lazily inside the first user play
     gesture (see audioEngine.ensureGraph), never at boot. Construction
     is fully guarded, so this cannot throw during first render. */
  const engineRef = useRef<AudioEngine | null>(null);
  if (!engineRef.current) engineRef.current = new AudioEngine();
  const engine = engineRef.current;

  const [tracks, setTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);
  const [demoLoading, setDemoLoading] = useState(false);
  const [seedProgress, setSeedProgress] = useState('');
  const [view, setView] = useState<View>(initialView);
  const [search, setSearch] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>(() => sanitizeSort(loadPref('sort', 'az')));
  const [folderFilter, setFolderFilter] = useState<string | null>(null);
  const [filter, setFilter] = useState<DurationFilter>(() => sanitizeFilter(loadPref('filter', null)));
  const [eq, setEq] = useState<EqState>(() => sanitizeEq(loadPref('eq', null)));
  const [playlists, setPlaylists] = useState<Playlist[]>(() => sanitizePlaylists(loadPref('playlists', null)));
  const [selectedPlaylist, setSelectedPlaylist] = useState<string | null>(null);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [pendingAdd, setPendingAdd] = useState<Track | null>(null);

  const [queue, setQueue] = useState<string[]>([]);
  const [shuffleOrder, setShuffleOrder] = useState<string[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [shuffle, setShuffle] = useState(() => loadPref<unknown>('shuffle', false) === true);
  const [repeat, setRepeat] = useState<RepeatMode>(() => sanitizeRepeat(loadPref('repeat', 'all')));
  const [volume, setVolume] = useState(() => clampNum(loadPref('volume', 0.85), 0, 1, 0.85));
  const [muted, setMuted] = useState(false);
  const [playerOpen, setPlayerOpen] = useState(false);
  const [eqOpen, setEqOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeId>(() => sanitizeTheme(loadPref('theme', DEFAULT_THEME)));
  const [visualizerEnabled, setVisualizerEnabled] = useState<boolean>(() => loadPref<unknown>('visualizer', true) !== false);
  const [sheetsMounted, setSheetsMounted] = useState({ settings: false, eq: false, queue: false });
  const [viewHistory, setViewHistory] = useState<View[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanLabel, setScanLabel] = useState('');
  const [scanPct, setScanPct] = useState(0);
  const [scanFound, setScanFound] = useState(0);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [toast, setToast] = useState('');

  const folderInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const tracksRef = useRef<Track[]>([]);
  const visibleTracksRef = useRef<Track[]>([]);
  const currentTrackIdRef = useRef<string | null>(null);
  const preloadedIdRef = useRef<string | null>(null);
  const toastTimer = useRef<number>(0);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 2600);
  }, []);

  const trackById = useCallback((id: string | null) => tracks.find((t) => t.id === id) || null, [tracks]);
  const currentTrack = trackById(currentId);

  /* ---------- Non-blocking boot ----------
     Render happens immediately (synchronous first paint). Storage is read
     in the background with a hard 2.5s timeout: if IndexedDB is missing,
     blocked or slow, we land on the empty-library UI — never a blank screen
     and never an indefinite spinner. Demo tracks are NOT synthesized here;
     they are an explicit, optional fallback (Load Demo Tracks). */
  useEffect(() => {
    let alive = true;
    const timeout = new Promise<Track[]>((resolve) => { window.setTimeout(() => resolve([]), 2500); });
    Promise.race([db.loadTracks(), timeout])
      .then((stored) => {
        if (!alive) return;
        const rawList = Array.isArray(stored) ? stored : [];
        const hadLegacyArt = rawList.some((t) => {
          const r = t as { art?: unknown; artworkUri?: unknown } | null;
          return !!r && (r.art instanceof Blob || typeof r.artworkUri === 'string');
        });
        const usable = rawList
          .map(normalizeTrack)
          .filter((t): t is Track => t !== null);
        if (usable.length) setTracks(usable);
        // One-time migration: rewrite rows without legacy cover blobs so
        // old extracted artwork stops occupying IndexedDB/RAM.
        if (hadLegacyArt && usable.length) void db.putTracks(usable);
      })
      .catch(() => { /* fall through to empty state */ })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  /* Optional fallback library — only ever built on explicit user tap. */
  const loadDemoTracks = useCallback(async () => {
    if (demoLoading) return;
    setDemoLoading(true);
    setSeedProgress('Synthesizing demo tracks on-device…');
    try {
      const demo = await buildDemoLibrary((done, total) => setSeedProgress(`Synthesizing demo tracks… ${done}/${total}`));
      setTracks((prev) => {
        const known = new Set(prev.map((t) => t.id));
        return [...prev, ...demo.filter((t) => !known.has(t.id))];
      });
      void db.putTracks(demo);
      showToast('Demo tracks loaded — tap one to play');
    } catch {
      showToast('Demo tracks are not supported in this browser — use “Scan Device Music” instead');
    } finally {
      setDemoLoading(false);
      setSeedProgress('');
    }
  }, [demoLoading, showToast]);

  /* Keep the hash route in sync (default #/songs) for WebView restore. */
  useEffect(() => {
    try { window.history.replaceState(null, '', `#/${view}`); } catch { /* file:// */ }
  }, [view]);

  /* Foreground wake lock while playing (released automatically on pause). */
  useEffect(() => {
    if (playing) void engine.requestWakeLock();
    else engine.releaseWakeLock();
  }, [playing, engine]);

  /* ---- Background playback resilience (Android) ----
     Audio focus is owned by Chromium's HTML5 audio stack — Zelix must
     NEVER request it natively (see ZelixDevicePlugin: a second focus
     owner made Android pause the WebView's <audio> ~1s after every
     play). What remains here:
       - becoming-noisy broadcast → deliberate pause (clears intent, so
         recovery can never restart audio into a disconnected route);
       - foreground return → re-assert the full media-session state and
         let the engine resume only if the user never paused. */
  useEffect(() => {
    if (!isNative()) return;
    let noisyHandle: { remove: () => Promise<void> } | null = null;
    let stateHandle: { remove: () => Promise<void> } | null = null;
    let cancelled = false;

    ZelixDevice.addListener('audioBecomingNoisy', () => {
      engine.handleBecomingNoisy();
    }).then((h) => { if (cancelled) void h.remove().catch(() => {}); else noisyHandle = h; }).catch(() => {});

    CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      // Mirror Capacitor's lifecycle into the engine's background mode
      // (visibilitychange covers WebView-level hiding; appState covers
      // activity-level backgrounding on OEMs that keep the page visible
      // to the compositor while paused).
      engine.setBackgroundMode(!isActive);
      if (isActive) engine.recoverIfDesired();
    }).then((h) => { if (cancelled) void h.remove().catch(() => {}); else stateHandle = h; }).catch(() => {});

    return () => {
      cancelled = true;
      if (noisyHandle) void noisyHandle.remove().catch(() => {});
      if (stateHandle) void stateHandle.remove().catch(() => {});
    };
  }, [engine]);

  /* ---------- persistence ---------- */
  useEffect(() => { tracksRef.current = tracks; }, [tracks]);
  /* Detect device capability once at boot: stamps data-perf-tier on
     <html> (CSS budgets) and seeds the shared perf settings used by
     the visualizer, scan batching and state throttles. */
  useEffect(() => { getDeviceProfile(); }, []);
  /* Saved theme: applied to CSS variables + persisted. Picking a swatch
     in Settings previews live via applyThemeToDom directly (no state),
     and closing Settings without Save re-applies this saved theme. */
  useEffect(() => { applyThemeToDom(theme); savePref('theme', theme); }, [theme]);
  useEffect(() => { savePref('visualizer', visualizerEnabled); }, [visualizerEnabled]);
  useEffect(() => { savePref('sort', sortMode); }, [sortMode]);
  useEffect(() => { savePref('playlists', playlists); }, [playlists]);
  useEffect(() => { savePref('filter', filter); }, [filter]);
  useEffect(() => { savePref('eq', eq); engine.applyEq(eq); }, [eq, engine]);
  useEffect(() => { savePref('shuffle', shuffle); }, [shuffle]);
  useEffect(() => { savePref('repeat', repeat); }, [repeat]);
  useEffect(() => { savePref('volume', volume); engine.setVolume(muted ? 0 : volume); }, [volume, muted, engine]);

  /* ---------- filtering + sorting (instant, memoized, no re-scan) ----------
     Default arrangement is Name A–Z as soon as a scan completes; switching
     sort only re-orders the in-memory list, so it stays at 60fps. */
  const visibleTracks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = tracks.filter((t) => {
      if (folderFilter && t.folder !== folderFilter) return false;
      if (q && !`${t.title} ${t.artist} ${t.album} ${t.folder}`.toLowerCase().includes(q)) return false;
      if (t.duration > 0) {
        if (filter.preset === 'hide30' && t.duration < 30) return false;
        if (filter.preset === 'hide60' && t.duration < 60) return false;
        if (filter.preset === 'custom' && (t.duration < filter.min || t.duration > filter.max)) return false;
      }
      return true;
    });
    return sortTracks(filtered, sortMode);
  }, [tracks, search, folderFilter, filter, sortMode]);
  // Latest sorted/filtered list for stable callbacks (avoids re-creating
  // SongList props — and re-rendering the virtualized list — on every tick).
  visibleTracksRef.current = visibleTracks;

  const folders = useMemo(() => {
    const map = new Map<string, Track[]>();
    tracks.forEach((t) => map.set(t.folder, [...(map.get(t.folder) || []), t]));
    return [...map.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [tracks]);

  const totalDuration = useMemo(() => tracks.reduce((a, t) => a + (t.duration || 0), 0), [tracks]);

  /* ---------- playback core ---------- */
  const effectiveQueue = shuffle && shuffleOrder.length ? shuffleOrder : queue;

  const nextId = useCallback((fromQueue: string[], fromId: string | null, wrap: boolean): string | null => {
    if (!fromQueue.length || !fromId) return fromQueue[0] || null;
    const idx = fromQueue.indexOf(fromId);
    if (idx < 0) return fromQueue[0];
    if (idx + 1 < fromQueue.length) return fromQueue[idx + 1];
    return wrap ? fromQueue[0] : null;
  }, []);

  /* Lock-screen / notification metadata: push a placeholder instantly,
     then upgrade to the real embedded/native cover art asynchronously.
     The ref guard stops a slow art decode for a skipped track from
     overwriting the artwork of the track that replaced it. */
  const visualizerRef = useRef(visualizerEnabled);
  visualizerRef.current = visualizerEnabled;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const syncMediaArtwork = useCallback((track: Track) => {
    // Lock screen / notification artwork: the cached visualizer image
    // in the ACTIVE THEME accent (or its static placeholder when the
    // visualizer is off) — generated once per accent, never per track.
    const accent = themeById(themeRef.current).accent;
    engine.updateMediaSession(track, mediaArtwork(visualizerRef.current, accent) || undefined);
  }, [engine]);

  /* Toggle or theme changes refresh the live session artwork at once. */
  useEffect(() => {
    const t = trackById(currentTrackIdRef.current);
    if (t) syncMediaArtwork(t);
  }, [visualizerEnabled, theme, syncMediaArtwork, trackById]);

  const playTrack = useCallback((track: Track, contextIds: string[]) => {
    const ids = contextIds.length ? contextIds : tracks.map((t) => t.id);
    setQueue(ids);
    if (shuffle) {
      setShuffleOrder([track.id, ...shuffled(ids.filter((id) => id !== track.id))]);
    }
    currentTrackIdRef.current = track.id;
    setCurrentId(track.id);
    setPosition(0);
    try {
      engine.load(track, true);
      syncMediaArtwork(track);
    } catch { showToast('Could not play that file on this device'); return; }
    // No optimistic setPlaying(true): the deck's real 'play' event flips
    // state via onPlay, so a broken file never shows a fake "playing" UI.
  }, [engine, shuffle, tracks, showToast, syncMediaArtwork]);

  const advance = useCallback((manual: boolean) => {
    const order = shuffle && shuffleOrder.length ? shuffleOrder : queue;
    if (!order.length) return;
    if (!manual && repeat === 'one') {
      engine.seek(0); engine.play(); return;
    }
    const nid = nextId(order, currentId, manual || repeat === 'all');
    if (!nid) { setPlaying(false); return; }
    const nt = trackById(nid);
    if (!nt) return;
    currentTrackIdRef.current = nid;
    setCurrentId(nid);
    setPosition(0);
    if (!manual && preloadedIdRef.current === nid) {
      engine.swapToPreloaded(true); // gapless deck swap
    } else {
      engine.load(nt, true);
    }
    syncMediaArtwork(nt);
  }, [currentId, engine, nextId, queue, repeat, shuffle, shuffleOrder, trackById, syncMediaArtwork]);

  const step = useCallback((dir: 1 | -1) => {
    const order = shuffle && shuffleOrder.length ? shuffleOrder : queue;
    if (!order.length || !currentId) return;
    if (dir === 1) { advance(true); return; }
    if (engine.time > 3) { engine.seek(0); return; } // prev restarts if >3s in
    const idx = order.indexOf(currentId);
    const pid = order[(idx - 1 + order.length) % order.length];
    const pt = trackById(pid);
    if (!pt) return;
    preloadedIdRef.current = null;
    currentTrackIdRef.current = pid;
    setCurrentId(pid); setPosition(0);
    engine.load(pt, true);
    syncMediaArtwork(pt);
  }, [advance, currentId, engine, queue, shuffle, shuffleOrder, trackById, syncMediaArtwork]);

  // Keep engine callbacks bound to the latest state without rebinding audio elements.
  const advanceRef = useRef(advance); advanceRef.current = advance;
  const stepRef = useRef(step); stepRef.current = step;

  const positionTickRef = useRef(0);
  useEffect(() => {
    engine.onPlay = () => setPlaying(true);
    engine.onPause = () => setPlaying(false);
    engine.onTime = () => {
      // Position state drives only the player chrome, but a state write
      // still re-renders App. Throttle per detected device tier
      // (400/500/800ms): elapsed text and progress stay smooth to the
      // eye, while library/sheets/settings (memoized) never see ticks.
      // Seeks bypass instantly via handleSeekUI. While backgrounded the
      // engine stops calling this entirely (background mode).
      const now = performance.now();
      if (now - positionTickRef.current < getPerfSettings().positionTickMs) return;
      positionTickRef.current = now;
      setPosition(engine.time);
      setDuration(engine.duration || 0);
    };
    engine.onLoaded = () => setDuration(engine.duration || 0);
    engine.onEnded = () => advanceRef.current(false);
    engine.onDeviceDisconnect = () => showToast('Headphones disconnected — playback paused');
    engine.onPlaybackError = (message) => {
      // Playback state comes from the deck events (onPlay/onPause), so a
      // failed load simply never flips to "playing" — and the user is told
      // exactly which file failed and why instead of silence.
      setPlaying(false);
      showToast(message);
    };
    engine.bindMediaSession({
      play: () => engine.play(),
      pause: () => engine.pause(),
      next: () => stepRef.current(1),
      prev: () => stepRef.current(-1),
      seek: (t) => engine.seek(t),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine]);

  /* Gapless pre-buffer: load the next track into the standby deck early. */
  useEffect(() => {
    if (!currentId || repeat === 'one') return;
    const nid = nextId(effectiveQueue, currentId, repeat === 'all');
    const nt = trackById(nid);
    if (nt && nid !== currentId) {
      try { engine.preloadNext(nt); preloadedIdRef.current = nid; } catch { /* noop */ }
    }
  }, [currentId, effectiveQueue, engine, nextId, repeat, trackById]);

  const toggleShuffle = useCallback(() => {
    const nextVal = !shuffle;
    setShuffle(nextVal);
    if (nextVal && queue.length && currentId) setShuffleOrder([currentId, ...shuffled(queue.filter((id) => id !== currentId))]);
    if (nextVal) showToast('Shuffle on — queue randomized');
  }, [shuffle, queue, currentId, showToast]);
  const cycleRepeat = useCallback(() => {
    const nxt: RepeatMode = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off';
    setRepeat(nxt);
    showToast(nxt === 'off' ? 'Repeat off' : nxt === 'all' ? 'Repeat all' : 'Repeat one');
  }, [repeat, showToast]);

  /* Stable UI callbacks — memoized children (SongList, MiniPlayer,
     SettingsPanel, EqualizerSheet) rely on prop identity to skip
     re-renders during the ~4Hz playback position ticks. */
  const handleTogglePlay = useCallback(() => engine.toggle(), [engine]);
  const handleSeekUI = useCallback((t: number) => { engine.seek(t); setPosition(t); }, [engine]);
  const handleVolumeUI = useCallback((v: number) => { setVolume(v); setMuted(false); }, []);
  const handleMuteUI = useCallback(() => setMuted((m) => !m), []);
  const handleNext = useCallback(() => step(1), [step]);
  const handlePrev = useCallback(() => step(-1), [step]);
  const handleOpenEq = useCallback(() => { setSheetsMounted((s) => ({ ...s, eq: true })); setEqOpen(true); }, []);
  const handleCloseEq = useCallback(() => setEqOpen(false), []);
  const handleOpenSettings = useCallback(() => { setSheetsMounted((s) => ({ ...s, settings: true })); setSettingsOpen(true); }, []);
  const handleCloseSettings = useCallback(() => {
    setSettingsOpen(false);
    // Unsaved theme previews are discarded: re-apply the saved theme.
    applyThemeToDom(theme);
  }, [theme]);
  const handleThemePreview = useCallback((id: ThemeId) => applyThemeToDom(id), []);
  const handleThemeSave = useCallback((id: ThemeId) => setTheme(id), []);
  const handleVisualizerChange = useCallback((enabled: boolean) => setVisualizerEnabled(enabled), []);
  const handleExpandPlayer = useCallback(() => setPlayerOpen(true), []);
  const handleClosePlayer = useCallback(() => setPlayerOpen(false), []);
  const handleOpenFiles = useCallback(() => filesInputRef.current?.click(), []);
  const handlePlayFromList = useCallback((t: Track) => {
    playTrack(t, visibleTracksRef.current.map((x) => x.id));
  }, [playTrack]);
  const handleAddToPlaylist = useCallback((t: Track) => setPendingAdd(t), []);

  /* View navigation with a small history stack (Android Back walks it). */
  const changeView = useCallback((next: View) => {
    setView((prev) => {
      if (prev !== next) setViewHistory((h) => [...h.slice(-7), prev]);
      return next;
    });
  }, []);

  /* ---- Queue management ---- */
  const queueTracks = useMemo(() => {
    const order = effectiveQueue;
    const list = order.map((id) => trackById(id)).filter((t): t is Track => !!t);
    return list;
  }, [effectiveQueue, trackById]);

  const nextPreview = useMemo((): { track: Track | null; label: string } => {
    if (!currentId) return { track: null, label: 'Nothing playing' };
    if (repeat === 'one') return { track: currentTrack, label: 'Repeating this track' };
    const order = effectiveQueue;
    const idx = order.indexOf(currentId);
    if (idx < 0) return { track: null, label: 'End of queue' };
    if (idx + 1 < order.length) {
      const remaining = order.length - idx - 1;
      return { track: trackById(order[idx + 1]), label: `${remaining} in queue` };
    }
    if (repeat === 'all' && order.length) return { track: trackById(order[0]), label: 'Repeat All' };
    return { track: null, label: 'End of queue' };
  }, [currentId, currentTrack, effectiveQueue, repeat, trackById]);

  const jumpToQueuedTrack = useCallback((track: Track) => {
    // Play immediately WITHOUT rebuilding the queue order.
    preloadedIdRef.current = null;
    currentTrackIdRef.current = track.id;
    setCurrentId(track.id);
    setPosition(0);
    try {
      engine.load(track, true);
      syncMediaArtwork(track);
    } catch { showToast(`Couldn't play “${track.title}”`); }
    setQueueOpen(false);
  }, [engine, showToast, syncMediaArtwork]);

  const removeFromQueue = useCallback((trackId: string) => {
    if (trackId === currentTrackIdRef.current) return;
    setQueue((q) => q.filter((id) => id !== trackId));
    setShuffleOrder((q) => q.filter((id) => id !== trackId));
  }, []);

  const handleOpenQueue = useCallback(() => {
    setSheetsMounted((s) => ({ ...s, queue: true }));
    setQueueOpen(true);
  }, []);
  const handleCloseQueue = useCallback(() => setQueueOpen(false), []);
  const handleToggleLyrics = useCallback(() => setLyricsOpen((o) => !o), []);

  /* Save manual lyrics per song (persisted in IndexedDB with track). */
  const handleSaveLyrics = useCallback((trackId: string, text: string) => {
    setTracks((prev) => {
      const next = prev.map((t) => t.id === trackId
        ? { ...t, lyrics: text || undefined, lyricsSource: (text ? 'manual' as const : undefined) }
        : t);
      const updated = next.find((t) => t.id === trackId);
      if (updated) void db.putTrack(updated);
      tracksRef.current = next;
      return next;
    });
    showToast(text ? 'Lyrics saved for this song' : 'Lyrics cleared');
  }, [showToast]);

  const getFrequencyData = useCallback(() => engine.getFrequencyData(), [engine]);

  /* ---------- Android hardware Back / gesture ----------
     Back is a "go back one step" action, never an instant exit:
       overlay (playlist picker / permission / queue / lyrics / EQ /
       settings) → close it
       full player → collapse to mini-player
       non-root tab → previous tab in history (else Songs)
       transient library state (folder filter, search) → clear it
       root Songs view → minimize the app (playback keeps running in
       the foreground media service instead of being killed). */
  const overlayStateRef = useRef({ pendingAdd: false, permissionDenied: false, queueOpen: false, lyricsOpen: false, eqOpen: false, settingsOpen: false, playerOpen: false });
  overlayStateRef.current = { pendingAdd: !!pendingAdd, permissionDenied, queueOpen, lyricsOpen, eqOpen, settingsOpen, playerOpen };
  const viewRef = useRef(view); viewRef.current = view;
  const historyRef = useRef<View[]>([]); historyRef.current = viewHistory;

  useEffect(() => {
    if (!isNative()) return;
    let handle: { remove: () => Promise<void> } | null = null;
    let cancelled = false;
    CapacitorApp.addListener('backButton', () => {
      const o = overlayStateRef.current;
      if (o.pendingAdd) { setPendingAdd(null); return; }
      if (o.permissionDenied) { setPermissionDenied(false); return; }
      if (o.queueOpen) { setQueueOpen(false); return; }
      if (o.lyricsOpen) { setLyricsOpen(false); return; }
      if (o.eqOpen) { setEqOpen(false); return; }
      if (o.settingsOpen) { setSettingsOpen(false); return; }
      if (o.playerOpen) { setPlayerOpen(false); return; }
      const hist = historyRef.current;
      if (hist.length) {
        const prev = hist[hist.length - 1];
        setViewHistory(hist.slice(0, -1));
        setView(prev);
        return;
      }
      if (viewRef.current !== 'songs') { setView('songs'); return; }
      if (folderFilter) { setFolderFilter(null); return; }
      if (search) { setSearch(''); return; }
      // Root: keep music alive in the background instead of exiting.
      void CapacitorApp.minimizeApp().catch(() => {});
    }).then((h) => {
      if (cancelled) void h.remove().catch(() => {});
      else handle = h;
    }).catch(() => { /* plugin unavailable — default OS behavior */ });
    return () => {
      cancelled = true;
      if (handle) void handle.remove().catch(() => {});
    };
  }, [folderFilter, search]);

  /* ---------- scanner ----------
     Preferred: native File System Access directory picker (Chromium /
     Android WebView with the API). Universal fallback: the HTML5
     <input type="file" webkitdirectory multiple accept="audio/*"> picker,
     which works in every browser and APK WebView. */
  /* Merge a batch of freshly scanned tracks into the library + IndexedDB.
     Called incrementally during a crawl so the UI count ("142 tracks
     found") and the A–Z list grow live instead of appearing at the end. */
  const mergeScannedTracks = useCallback((batch: Track[]): number => {
    if (!batch.length) return 0;
    // Upsert, not just insert: a rescan must be able to REPAIR tracks
    // stored by older builds (e.g. native tracks saved with an unplayable
    // content:// URI before the convertFileSrc path fix, or newly found
    // embedded art/lyrics). Manual lyrics always survive a rescan.
    const byId = new Map(tracksRef.current.map((t) => [t.id, t]));
    let added = 0;
    const changed: Track[] = [];
    for (const incoming of batch) {
      const existing = byId.get(incoming.id);
      if (!existing) {
        byId.set(incoming.id, incoming);
        changed.push(incoming);
        added++;
      } else {
        const merged: Track = {
          ...incoming,
          lyrics: existing.lyrics && !incoming.lyrics ? existing.lyrics : incoming.lyrics,
          lyricsSource: existing.lyrics && !incoming.lyrics ? existing.lyricsSource : incoming.lyricsSource,
        };
        if (JSON.stringify({ ...merged, blob: undefined, art: undefined })
          !== JSON.stringify({ ...existing, blob: undefined, art: undefined })) {
          byId.set(incoming.id, merged);
          changed.push(merged);
        }
      }
    }
    if (changed.length) {
      tracksRef.current = [...byId.values()];
      setTracks(tracksRef.current);
      void db.putTracks(changed); // metadata + dateAdded persist across restarts
    }
    return added;
  }, []);

  const ingestFiles = useCallback(async (files: File[]) => {
    const audio = files.filter(isAudioFile);
    if (!audio.length) { showToast('No audio files found (MP3, FLAC, WAV, AAC, OGG, M4A, OPUS)'); return; }

    // Sidecar lyrics: a .lrc/.txt sharing the audio file's basename
    // (e.g. "Song.lrc" next to "Song.mp3") attaches to that track when
    // the audio itself carries no embedded lyrics.
    const sidecarKey = (name: string) => name.replace(/\.[^.]+$/, '').trim().toLowerCase();
    const sidecars = new Map<string, File>();
    for (const f of files) {
      if (/\.(lrc|txt)$/i.test(f.name) && f.size > 0 && f.size < 300_000) {
        sidecars.set(sidecarKey(f.name), f);
      }
    }
    const readSidecar = async (audioFile: File): Promise<string | undefined> => {
      const sidecar = sidecars.get(sidecarKey(audioFile.name));
      if (!sidecar) return undefined;
      try {
        const text = (await sidecar.text()).trim();
        return text ? text.slice(0, 100_000) : undefined;
      } catch { return undefined; }
    };
    setScanning(true);
    setScanFound(0);
    let added = 0;
    let batch: Track[] = [];
    const flush = () => { added += mergeScannedTracks(batch); batch = []; setScanFound(added); };
    try {
      for (let i = 0; i < audio.length; i++) {
        setScanLabel(`Scanning device audio… ${added + batch.length} tracks found · ${i + 1}/${audio.length} — ${audio[i].name}`);
        setScanPct(Math.round(((i + 1) / audio.length) * 100));
        try {
          const track = await scanFile(audio[i]);
          if (!track.lyrics) {
            const sidecarText = await readSidecar(audio[i]);
            if (sidecarText) { track.lyrics = sidecarText; track.lyricsSource = 'sidecar'; }
          }
          batch.push(track);
        } catch { /* skip unreadable file */ }
        // Batching/yield rhythm comes from the device tier: constrained
        // devices flush smaller batches and yield more often, so a big
        // scan never long-tasks the renderer (or the audio graph).
        if (batch.length >= getPerfSettings().scanBatchSize) flush();
        if (i % getPerfSettings().scanYieldEvery === getPerfSettings().scanYieldEvery - 1) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      flush();
      showToast(added ? `Scan complete — ${added} new song${added === 1 ? '' : 's'} added, sorted A–Z` : 'Scan complete — your library is already up to date');
    } finally {
      setScanning(false); setScanLabel(''); setScanPct(0);
    }
  }, [mergeScannedTracks, showToast]);

  /* One-tap full device scan.
     1) Native Android bridge (APK): request READ_MEDIA_AUDIO (Android 13+)
        / READ_EXTERNAL_STORAGE (older), then crawl MediaStore on all volumes.
     2) File System Access: one storage-root grant, recursive crawl.
     3) HTML5 fallback: one folder grant via webkitdirectory input.
     Denial at any layer opens the in-app permission prompt with a
     "Grant Permission" retry and a folder-picker fallback. */
  const scanDeviceMusic = useCallback(async () => {
    if (scanning) return;

    const bridge = getNativeBridge();
    if (bridge) {
      const permission = await requestNativeAudioPermission(bridge);
      if (permission === 'denied') { setPermissionDenied(true); return; }
      try {
        setScanning(true); setScanFound(0);
        setScanLabel('Scanning device audio…');
        const nativeTracks = await scanViaNativeBridge(bridge);
        if (nativeTracks) {
          const added = mergeScannedTracks(nativeTracks);
          setScanFound(added);
          setPermissionDenied(false);
          showToast(added ? `Device scan complete — ${added} songs found` : 'Device scan complete — library already up to date');
          return;
        }
      } catch {
        setPermissionDenied(true);
        return;
      } finally {
        setScanning(false); setScanLabel('');
      }
      // Bridge had a permission API but no scanner: fall through to web scan.
    }

    if (hasFileSystemAccessPicker()) {
      const picker = (window as unknown as {
        showDirectoryPicker: (opts?: { mode?: string }) => Promise<unknown>;
      }).showDirectoryPicker;
      try {
        const dir = await picker.call(window, { mode: 'read' });
        setPermissionDenied(false);
        const files: File[] = [];
        setScanLabel('Scanning device audio… crawling folders…');
        await collectFromDirectory(dir, files);
        if (files.length) { void ingestFiles(files); return; }
        showToast('No audio files found in that storage location');
        return;
      } catch (e) {
        const name = e && typeof e === 'object' ? (e as { name?: string }).name : '';
        if (name === 'AbortError' || name === 'NotAllowedError' || name === 'SecurityError') {
          // Denied / dismissed permission grant → in-app prompt with retry.
          setPermissionDenied(true);
          return;
        }
        // Any other failure: fall through to the HTML5 folder picker.
      }
    }
    // Restricted browser / old WebView: one folder grant, crawled automatically.
    folderInputRef.current?.click();
  }, [ingestFiles, mergeScannedTracks, scanning, showToast]);

  const openFolderPickerFallback = useCallback(() => {
    setPermissionDenied(false);
    folderInputRef.current?.click();
  }, []);

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? [...e.target.files] : [];
    e.target.value = '';
    void ingestFiles(files);
  };

  useEffect(() => {
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer?.files?.length) void ingestFiles([...e.dataTransfer.files]);
    };
    const onDrag = (e: DragEvent) => e.preventDefault();
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragover', onDrag);
    return () => { window.removeEventListener('drop', onDrop); window.removeEventListener('dragover', onDrag); };
  }, [ingestFiles]);

  /* ---------- playlists ---------- */
  const createPlaylist = (name?: string, firstTrack?: Track) => {
    const pl: Playlist = {
      id: `pl-${Date.now()}`,
      name: (name || newPlaylistName || 'Untitled Playlist').trim() || 'Untitled Playlist',
      trackIds: firstTrack ? [firstTrack.id] : [],
      createdAt: Date.now(),
    };
    setPlaylists((p) => [pl, ...p]);
    setNewPlaylistName('');
    return pl;
  };
  const addToPlaylist = (playlistId: string, track: Track) => {
    setPlaylists((ps) => ps.map((p) => p.id === playlistId
      ? { ...p, trackIds: p.trackIds.includes(track.id) ? p.trackIds : [...p.trackIds, track.id] }
      : p));
    setPendingAdd(null);
    showToast(`Added to ${playlists.find((p) => p.id === playlistId)?.name || 'playlist'}`);
  };

  const setPreset = useCallback((preset: DurationFilter['preset']) => {
    if (preset === 'custom') setFilter((f) => ({ ...f, preset }));
    else setFilter((f) => ({ ...f, preset, min: preset === 'hide30' ? 30 : preset === 'hide60' ? 60 : 0, max: 3600 }));
  }, []);

  const selectedPlaylistObj = playlists.find((p) => p.id === selectedPlaylist) || null;
  const queuePreview = effectiveQueue.slice(0, 8).map((id) => trackById(id)).filter(Boolean) as Track[];
  const isEmptyLibrary = !loading && tracks.length === 0;

  return (
    <div className="app-shell">
      <div className="ambient" aria-hidden />

      {/* ================= Header — fixed height, never shrinks ================= */}
      <header className="topbar glass-heavy">
        <div className="logo">
          <img className="logo-mark" src={LOGO_URL} alt="Zelix logo" width={40} height={40} />
          <div><strong>ZELIX</strong><span>OFFLINE · NO LOGIN</span></div>
        </div>
        <div className="top-actions">
          {/* Corner Quick Scan — only once music exists, so it never
              crowds the empty-state call to action or the player. */}
          {tracks.length > 0 && (
            <button className="quick-scan-pill glass-heavy" onClick={() => void scanDeviceMusic()} disabled={scanning} aria-label="Quick scan for new music" title="Quick scan">
              <Icon.Refresh />
              <span>{scanning ? `Scanning… ${scanFound}` : 'Quick Scan'}</span>
              {scanning && <i className="quick-scan-progress" style={{ transform: `scaleX(${Math.max(scanPct, 2) / 100})` }} />}
            </button>
          )}
          <button className="icon-btn" aria-label="Open settings" title="Settings" onClick={handleOpenSettings}><Icon.Settings /></button>
        </div>
      </header>

      <input ref={folderInputRef} type="file" hidden multiple accept="audio/*,.mp3,.flac,.wav,.aac,.ogg,.opus,.m4a" onChange={onPick} {...({ webkitdirectory: '', directory: '' } as Record<string, string>)} />
      <input ref={filesInputRef} type="file" hidden multiple accept="audio/*,.mp3,.flac,.wav,.aac,.ogg,.opus,.m4a" onChange={onPick} />

      {/* ================= Scrollable middle — flex:1, min-height:0 ================= */}
      <main className="content-scroll">
        <div className="content-inner">
          {/* ---------- Scanning banner (only while a scan runs) ----------
              Scan / sort / filter controls themselves live in Settings;
              an active Quick Scan still gets a slim, unobtrusive status. */}
          {(scanning || demoLoading) && (
            <div className="scanning-banner glass-card" role="status">
              <div className="scanning-banner-text">
                <strong>{scanning ? `Scanning device audio… ${scanFound} tracks found` : 'Loading demo tracks…'}</strong>
                <span>{scanLabel || seedProgress || 'Preparing…'}</span>
              </div>
              <div className="progress-track scanning-progress"><div className="progress-fill" style={{ transform: `scaleX(${scanning ? Math.max(scanPct, 2) / 100 : 0.35})` }} /></div>
            </div>
          )}

          {/* ---------- Search (library-local, not a setting) ---------- */}
          <div className="search-bar">
            <Icon.Search />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search songs, artists, albums…" aria-label="Search songs" />
            {search && <button className="chip" onClick={() => setSearch('')}>Clear</button>}
          </div>

          {/* ---------- Views (default route: songs) ---------- */}
          {view === 'songs' && (
            <section className="view">
              <div className="view-head"><h2>All Songs</h2><span>{loading ? 'loading…' : `${visibleTracks.length} tracks · virtualized list`}</span></div>

              {/* Active sort/filter summary — tapping opens Settings, where
                  all scan, sort, filter and EQ controls now live. */}
              <div className="library-summary">
                <button className="summary-chip" onClick={handleOpenSettings} aria-label="Open settings to change sort order">
                  <Icon.Sort /> {SORT_OPTIONS.find((o) => o.id === sortMode)?.label}
                </button>
                <button className="summary-chip" onClick={handleOpenSettings} aria-label="Open settings to change duration filter">
                  <Icon.Filter /> {filter.preset === 'all' ? 'Show All' : filter.preset === 'hide30' ? 'Hide < 30s' : filter.preset === 'hide60' ? 'Hide < 1 min' : `${fmtTime(filter.min)} – ${filter.max >= 3600 ? '∞' : fmtTime(filter.max)}`}
                </button>
                {folderFilter && <button className="summary-chip active" onClick={() => setFolderFilter(null)} aria-label="Clear folder filter"><Icon.Folder /> {folderFilter} ✕</button>}
                <span className="sort-count">{visibleTracks.length} songs</span>
              </div>
              {loading ? (
                <div className="skeleton-list" aria-label="Loading your library" role="status">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <div key={i} className="skeleton-row" style={{ animationDelay: `${i * 0.12}s` }}>
                      <span className="sk-art" /><span className="sk-lines"><i /><i /></span><span className="sk-tag" />
                    </div>
                  ))}
                </div>
              ) : isEmptyLibrary ? (
                <div className="empty-library glass-card">
                  <img className="empty-logo" src={LOGO_URL} alt="Zelix logo" width={92} height={92} />
                  <h3>No music found yet</h3>
                  <p>
                    Zelix never needs an account or a connection. Scan the music already on this
                    device — or load the built-in demo tracks to try the player instantly.
                  </p>
                  <div className="scan-actions empty-actions">
                    <button className="btn primary btn-large" onClick={() => void scanDeviceMusic()} disabled={scanning}><Icon.Folder /> Scan Device Music</button>
                    <button className="btn" onClick={() => void loadDemoTracks()} disabled={demoLoading}><Icon.Music /> {demoLoading ? 'Loading…' : 'Load Demo Tracks'}</button>
                  </div>
                  <span className="empty-hint">MP3 · FLAC · WAV · AAC · OGG · M4A · OPUS · Sorted A–Z · Works fully offline</span>
                </div>
              ) : (
                <SongList
                  tracks={visibleTracks}
                  currentId={currentId}
                  playing={playing}
                  onPlay={handlePlayFromList}
                  onAdd={handleAddToPlaylist}
                />
              )}
            </section>
          )}

          {view === 'playlists' && (
            <section className="view">
              <div className="view-head"><h2>Playlists</h2><span>stored locally on this device</span></div>
              <div className="create-row">
                <input value={newPlaylistName} onChange={(e) => setNewPlaylistName(e.target.value)} placeholder="New playlist name…" aria-label="New playlist name" onKeyDown={(e) => e.key === 'Enter' && createPlaylist()} />
                <button className="btn primary" onClick={() => createPlaylist()}><Icon.Plus /> Create</button>
              </div>
              <div className="card-grid">
                {playlists.map((pl) => (
                  <button key={pl.id} className="list-card glass-card" onClick={() => setSelectedPlaylist(pl.id === selectedPlaylist ? null : pl.id)}>
                    <Icon.List />
                    <strong>{pl.name}</strong>
                    <span>{pl.trackIds.length} song{pl.trackIds.length === 1 ? '' : 's'}</span>
                  </button>
                ))}
                {!playlists.length && (
                  <GlassCard className="empty-state"><Icon.List /><h3>No playlists yet</h3><p>Create one above, or tap + on any song.</p></GlassCard>
                )}
              </div>
              {selectedPlaylistObj && (
                <GlassCard className="playlist-detail">
                  <div className="view-head"><h2>{selectedPlaylistObj.name}</h2><span>{selectedPlaylistObj.trackIds.length} songs</span></div>
                  {selectedPlaylistObj.trackIds.map((id) => trackById(id)).filter(Boolean).map((t) => (
                    <button key={t!.id} className="playlist-track" onClick={() => playTrack(t!, selectedPlaylistObj.trackIds)}>
                      <ArtTile track={t!} size={36} />
                      <span>{t!.title} — {t!.artist}</span>
                      <small>{fmtTime(t!.duration)}</small>
                    </button>
                  ))}
                  {!selectedPlaylistObj.trackIds.length && <p className="filter-result" style={{ padding: '0 10px 10px' }}>Empty — tap + on a song to add it here.</p>}
                </GlassCard>
              )}
            </section>
          )}

          {view === 'folders' && (
            <section className="view">
              <div className="view-head"><h2>Folders</h2><span>auto-grouped from your device</span></div>
              {folders.length ? (
                <div className="card-grid">
                  {folders.map(([folder, items]) => (
                    <button key={folder} className="list-card glass-card" onClick={() => { setFolderFilter(folder); changeView('songs'); }}>
                      <Icon.Folder />
                      <strong>{folder}</strong>
                      <span>{items.length} songs · {fmtTime(items.reduce((a, t) => a + t.duration, 0))}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="empty-library glass-card">
                  <span className="empty-icon"><Icon.Folder /></span>
                  <h3>No folders yet</h3>
                  <p>Scan your device music and Zelix will group songs by their folders automatically.</p>
                  <div className="scan-actions empty-actions">
                    <button className="btn primary" onClick={() => void scanDeviceMusic()} disabled={scanning}><Icon.Folder /> Scan Device Music</button>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* ---------- Up next ---------- */}
          {queuePreview.length > 1 && (
            <GlassCard className="queue-strip">
              <h3>UP NEXT {shuffle ? '· SHUFFLED' : ''} {repeat !== 'off' ? `· REPEAT ${repeat.toUpperCase()}` : ''}</h3>
              <ol>
                {queuePreview.map((t) => (
                  <li key={t.id} className={t.id === currentId ? 'now' : ''}>{t.title} — {t.artist} · {fmtTime(t.duration)}</li>
                ))}
              </ol>
            </GlassCard>
          )}
        </div>
      </main>

      {/* ================= Bottom dock — flex-shrink:0, safe-area aware ================= */}
      <div className="bottom-dock">
        <MiniPlayer
          track={currentTrack} playing={playing} position={position} duration={duration || currentTrack?.duration || 0}
          shuffle={shuffle} repeat={repeat} volume={volume} muted={muted}
          onToggle={handleTogglePlay} onNext={handleNext} onPrev={handlePrev}
          onSeek={handleSeekUI}
          onShuffle={toggleShuffle} onRepeat={cycleRepeat}
          onVolume={handleVolumeUI} onMute={handleMuteUI}
          onOpenEq={handleOpenEq} onExpand={handleExpandPlayer}
          getFrequencyData={getFrequencyData}
        />
        <nav className="bottom-nav glass-heavy" aria-label="Main">
          <button className={view === 'songs' ? 'active' : ''} onClick={() => changeView('songs')}><Icon.Music /><span>Songs</span></button>
          <button className={view === 'playlists' ? 'active' : ''} onClick={() => changeView('playlists')}><Icon.List /><span>Playlists</span></button>
          <button className={view === 'folders' ? 'active' : ''} onClick={() => changeView('folders')}><Icon.Folder /><span>Folders</span></button>
          <button onClick={handleOpenSettings}><Icon.Settings /><span>Settings</span></button>
        </nav>
      </div>

      {/* ---------- Permission denied prompt ---------- */}
      {permissionDenied && (
        <div className="sheet-backdrop open" onClick={() => setPermissionDenied(false)}>
          <section className="equalizer-sheet glass-heavy open permission-sheet" onClick={(e) => e.stopPropagation()} role="alertdialog" aria-modal="true" aria-label="Audio permission needed">
            <div className="sheet-grab" />
            <span className="empty-icon"><Icon.Shield /></span>
            <h2>Allow access to your music</h2>
            <p>
              Zelix is an offline player — it can only play songs it is allowed to read.
              Granting audio access lets one scan crawl your internal storage, SD card,
              Music and Downloads folders automatically. Nothing ever leaves this device.
            </p>
            <p className="permission-note">
              On Android this is the <strong>READ_MEDIA_AUDIO</strong> permission (Android 13+)
              or <strong>READ_EXTERNAL_STORAGE</strong> (older versions). In a browser, it is a
              one-time folder grant instead.
            </p>
            <div className="scan-actions permission-actions">
              <button className="btn primary" onClick={() => { setPermissionDenied(false); void scanDeviceMusic(); }}><Icon.Shield /> Grant Permission</button>
              <button className="btn" onClick={openFolderPickerFallback}><Icon.Folder /> Choose Folder Instead</button>
              <button className="btn" onClick={() => setPermissionDenied(false)}>Not Now</button>
            </div>
          </section>
        </div>
      )}

      {/* ---------- Add-to-playlist picker ---------- */}
      {pendingAdd && (
        <div className="sheet-backdrop open" onClick={() => setPendingAdd(null)}>
          <section className="equalizer-sheet glass-heavy open" onClick={(e) => e.stopPropagation()} aria-label="Add to playlist">
            <div className="sheet-grab" />
            <div className="sheet-head"><div><h2>Add to playlist</h2><p>{pendingAdd.title} — {pendingAdd.artist}</p></div></div>
            <div style={{ display: 'grid', gap: 8, marginTop: 16 }}>
              {playlists.map((pl) => (
                <button key={pl.id} className="btn" style={{ justifyContent: 'space-between' }} onClick={() => addToPlaylist(pl.id, pendingAdd)}>
                  <span>{pl.name}</span><span>{pl.trackIds.length} songs</span>
                </button>
              ))}
              <button className="btn primary" onClick={() => { const pl = createPlaylist('Favourites', pendingAdd); setPendingAdd(null); showToast(`Added to ${pl.name}`); }}>
                <Icon.Plus /> New “Favourites” playlist
              </button>
            </div>
          </section>
        </div>
      )}

      {/* ---------- Full-screen player / EQ / queue / settings overlays ---------- */}
      <NowPlaying
        open={playerOpen} onClose={handleClosePlayer}
        track={currentTrack} playing={playing} position={position} duration={duration || currentTrack?.duration || 0}
        shuffle={shuffle} repeat={repeat} volume={volume} muted={muted}
        onToggle={handleTogglePlay} onNext={handleNext} onPrev={handlePrev}
        onSeek={handleSeekUI}
        onShuffle={toggleShuffle} onRepeat={cycleRepeat}
        onVolume={handleVolumeUI} onMute={handleMuteUI}
        onOpenEq={handleOpenEq}
        nextPreview={nextPreview}
        onOpenQueue={handleOpenQueue}
        lyricsOpen={lyricsOpen}
        onToggleLyrics={handleToggleLyrics}
        onSaveLyrics={handleSaveLyrics}
        getFrequencyData={getFrequencyData}
        visualizerEnabled={visualizerEnabled}
        themeAccent={themeById(theme).accent}
      />
      {sheetsMounted.eq && (
        <Suspense fallback={null}>
          <EqualizerSheetLazy eq={eq} onChange={setEq} open={eqOpen} onClose={handleCloseEq} />
        </Suspense>
      )}
      {sheetsMounted.queue && (
        <Suspense fallback={null}>
          <QueueSheetLazy
            open={queueOpen}
            queue={queueTracks}
            currentId={currentId}
            playing={playing}
            repeatLabel={repeat === 'one' ? 'Repeat One' : repeat === 'all' ? 'Repeat All' : 'Repeat Off'}
            onClose={handleCloseQueue}
            onPlayTrack={jumpToQueuedTrack}
            onRemove={removeFromQueue}
          />
        </Suspense>
      )}

      {/* ---------- Settings: all scan / sort / filter / EQ controls ---------- */}
      {sheetsMounted.settings && (
        <Suspense fallback={null}>
          <SettingsPanelLazy
            open={settingsOpen} onClose={handleCloseSettings}
            scanning={scanning} demoLoading={demoLoading}
            scanLabel={scanLabel} scanPct={scanPct} scanFound={scanFound} seedProgress={seedProgress}
            trackCount={tracks.length} folderCount={folders.length} playlistCount={playlists.length}
            totalDuration={totalDuration}
            onScan={scanDeviceMusic} onAddFiles={handleOpenFiles}
            onLoadDemo={loadDemoTracks}
            sortMode={sortMode} onSortChange={setSortMode}
            filter={filter} onPreset={setPreset} onFilterChange={setFilter}
            visibleCount={visibleTracks.length}
            eq={eq} onEqChange={setEq}
            theme={theme} onThemePreview={handleThemePreview} onThemeSave={handleThemeSave}
            visualizerEnabled={visualizerEnabled} onVisualizerChange={handleVisualizerChange}
          />
        </Suspense>
      )}

      {toast && <div className="toast glass-heavy" role="status">{toast}</div>}
    </div>
  );
}
